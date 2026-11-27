"""Agente IA: Google Gemini (piano gratuito) sceglie le schedine.

Chiave gratuita: https://aistudio.google.com/apikey -> variabile d'ambiente GEMINI_API_KEY
(su GitHub: Settings > Secrets > Actions > GEMINI_API_KEY).
Per restare nei limiti gratuiti l'agente viene interpellato al massimo ogni 4 ore.
"""
import json
import os
import time
import urllib.error
import urllib.request

from .markets import market_label

API = "https://generativelanguage.googleapis.com/v1beta"
CALL_EVERY = 4 * 3600
MENU = [("1X2", None), ("DC", None), ("DNB", None), ("OU1.5", None), ("OU2.5", None), ("OU3.5", None),
        ("GGNG", None), ("MG", "2-4"), ("MG", "1-3"), ("COMBO", None), ("HT1X2", None)]


def _post(url, key, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read().decode("utf-8"))


def _pick_model(key, wanted):
    """Usa il modello richiesto; se non esiste prende il miglior modello 'flash' disponibile."""
    req = urllib.request.Request(f"{API}/models?pageSize=200", headers={"x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=30) as r:
        models = json.loads(r.read().decode("utf-8")).get("models", [])
    names = [m["name"].split("/")[-1] for m in models
             if "generateContent" in m.get("supportedGenerationMethods", [])]
    if wanted in names:
        return wanted
    flash = [n for n in names if "flash" in n and "lite" not in n and "image" not in n
             and "tts" not in n and "live" not in n and "exp" not in n]
    stable = [n for n in flash if "preview" not in n] or flash
    return sorted(stable, reverse=True)[0] if stable else names[0]


def _menu(cands, used, max_events=28):
    """Prepara l'elenco di partite e quote da mostrare all'IA."""
    by_event = {}
    for c in cands:
        if c.event["id"] in used:
            continue
        by_event.setdefault(c.event["id"], []).append(c)
    # prima le partite con piu' quote reali (campionati piu' importanti)
    events = sorted(by_event.values(), key=lambda cs: -sum(1 for c in cs if c.real))[:max_events]
    lines, index = [], {}
    for n, cs in enumerate(events, 1):
        ev = cs[0].event
        lines.append(f"\nP{n} | {ev['league']} | {ev['home']} - {ev['away']} | {ev['kickoff'][:16].replace('T', ' ')} UTC")
        for mkt, only in MENU:
            for c in cs:
                if c.market == mkt and (only is None or c.sel == only):
                    tag = "" if c.real else " (stima)"
                    lines.append(f"  {mkt}:{c.sel} @{c.odds:.2f} prob {c.prob * 100:.0f}%{tag}")
                    index[(f"P{n}", mkt, c.sel)] = c
    return "\n".join(lines), index


PROMPT = """Sei un analista di scommesse calcistiche che gestisce un portafoglio DEMO con soldi virtuali
(nessun denaro reale, è un gioco). Saldo attuale: {bankroll:.2f} EUR.
Oggi puoi ancora giocare al massimo {left} schedine.

Qui sotto ci sono partite reali con le quote migliori disponibili e la probabilità stimata
(media dei bookmaker senza margine). "(stima)" = quota calcolata da un modello, non da un bookmaker.
Codici mercato: 1X2 esito finale, DC doppia chance, DNB draw no bet, OUx Under/Over x gol,
GGNG goal/no goal, MG multigol (gol totali nell'intervallo), COMBO esito+U/O 2.5, HT1X2 primo tempo.
{menu}

Componi da 1 a {left} schedine (ognuna con 1-4 selezioni, al massimo una selezione per partita),
cercando il miglior rendimento atteso nel lungo periodo. Puntata per schedina: tra 0.5 e 3
(percentuale del saldo). Usa la tua conoscenza delle squadre e del calcio.
Rispondi SOLO con JSON in questo formato:
{{"schedine": [{{"puntata_pct": 1.0, "selezioni": [{{"partita": "P1", "mercato": "1X2", "esito": "1"}}],
  "motivazione": "spiegazione breve in italiano"}}]}}"""


def ask_gemini(cands, bankroll, used, ctx):
    key = os.environ.get("GEMINI_API_KEY") or (ctx.get("cfg") or {}).get("gemini_api_key", "")
    db = ctx["db"]
    if not key:
        db.set_meta("ai_status", "Chiave GEMINI_API_KEY mancante: l'agente IA è in pausa.")
        return []
    last = db.get_meta("ai_last_call", 0)
    if time.time() - last < CALL_EVERY or ctx["left"] <= 0:
        return []
    menu, index = _menu(cands, used)
    if not index:
        return []
    db.set_meta("ai_last_call", time.time())
    left = min(ctx["left"], 2)
    try:
        model = db.get_meta("ai_model") or _pick_model(key, (ctx.get("cfg") or {}).get("gemini_model", "gemini-2.5-flash"))
        body = {"contents": [{"parts": [{"text": PROMPT.format(bankroll=bankroll, left=left, menu=menu)}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.4}}
        try:
            resp = _post(f"{API}/models/{model}:generateContent", key, body)
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            model = _pick_model(key, "")
            resp = _post(f"{API}/models/{model}:generateContent", key, body)
        db.set_meta("ai_model", model)
        text = "".join(p.get("text", "") for p in resp["candidates"][0]["content"]["parts"])
        data = json.loads(text[text.find("{"): text.rfind("}") + 1])
    except urllib.error.HTTPError as e:
        db.set_meta("ai_status", f"Errore Gemini HTTP {e.code}: {e.read()[:200].decode('utf-8', 'replace')}")
        db.set_meta("ai_model", None)
        return []
    except Exception as e:
        db.set_meta("ai_status", f"Errore agente IA: {type(e).__name__}: {e}")
        return []
    out = []
    for s in (data.get("schedine") or [])[:left]:
        legs, seen = [], set()
        for sel in s.get("selezioni") or []:
            c = index.get((str(sel.get("partita")), str(sel.get("mercato")), str(sel.get("esito"))))
            if c and c.event["id"] not in seen:
                legs.append(c)
                seen.add(c.event["id"])
        if not legs:
            continue
        try:
            pct = min(3.0, max(0.5, float(s.get("puntata_pct", 1))))
        except (TypeError, ValueError):
            pct = 1.0
        note = str(s.get("motivazione", ""))[:600]
        out.append((max(1.0, round(bankroll * pct / 100 * 2) / 2), legs, note))
    db.set_meta("ai_status", f"Ultima analisi con {model}: {len(out)} schedine proposte "
                             f"({time.strftime('%d/%m %H:%M', time.gmtime())} UTC).")
    return out


def describe(c):
    return f"{c.event['home']} - {c.event['away']}: {market_label(c.market)} {c.sel} @{c.odds}"
