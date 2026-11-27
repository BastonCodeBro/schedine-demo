"""Agente IA: Google Gemini (piano gratuito) sceglie le schedine.

Chiave gratuita: https://aistudio.google.com/apikey -> variabile d'ambiente GEMINI_API_KEY
(su GitHub: Settings > Secrets > Actions > GEMINI_API_KEY).
Per restare nei limiti gratuiti l'agente viene interpellato al massimo ogni 4 ore.
"""
import json
import os
import re
import time
import urllib.error
import urllib.request


API = "https://generativelanguage.googleapis.com/v1beta"
CALL_EVERY = 4 * 3600
MENU = [("1X2", None), ("DC", None), ("DNB", None), ("OU1.5", None), ("OU2.5", None), ("OU3.5", None),
        ("GGNG", None), ("MG", "2-4"), ("MG", "1-3"), ("COMBO", None), ("HT1X2", None)]


def _post(url, key, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode("utf-8"))


def _version(name):
    """'gemini-3.8-flash' -> (3, 8): per ordinare i modelli dal piu' recente."""
    m = re.match(r"gemini-(\d+)(?:\.(\d+))?", name)
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


def _candidate_models(key, wanted, last_ok, hinted=()):
    """Modelli da provare in ordine: quello richiesto, poi i Gemini della generazione piu' recente
    (es. 4.x: prima 'pro', poi 'flash'; stabili prima delle anteprime), poi le generazioni precedenti,
    i 'flash-lite' e i Gemma. Se un modello non e' incluso nel piano gratuito (errore 429) si passa al
    successivo, quindi appena Google rende gratuito un modello piu' nuovo l'agente lo usa da solo."""
    req = urllib.request.Request(f"{API}/models?pageSize=200", headers={"x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=30) as r:
        models = json.loads(r.read().decode("utf-8")).get("models", [])
    names = [m["name"].split("/")[-1] for m in models
             if "generateContent" in m.get("supportedGenerationMethods", [])]
    print("[ia] modelli disponibili:", ", ".join(sorted(n for n in names if n.startswith("gemini"))))
    top = max((_version(n) for n in names), default=(0, 0))
    for m in models:
        n = m["name"].split("/")[-1]
        if _version(n) == top:
            print(f"[ia]   {n}: {m.get('displayName', '')} - {(m.get('description') or '')[:160]}")
    bad = ("image", "tts", "live", "audio", "embedding", "computer", "robotics", "thinking", "omni")
    ok = [n for n in names if not any(b in n for b in bad)]
    tier = lambda n: 1 if "-pro" in n else 0
    # tutti i "gemini-<versione>-<nome>" (pro, flash, ma anche i nomi in codice come gemini-4-neon)
    core = sorted([n for n in ok if re.fullmatch(r"gemini-\d+(\.\d+)?-[a-z]+(-preview.*|-\d+|-latest)?", n)
                   and "lite" not in n and "transcribe" not in n],
                  key=lambda n: (_version(n), tier(n), "preview" not in n), reverse=True)
    lite = sorted([n for n in ok if re.fullmatch(r"gemini-\d+(\.\d+)?-flash-lite(-preview.*|-\d+)?", n)],
                  key=lambda n: (_version(n), "preview" not in n), reverse=True)
    other = sorted([n for n in ok if "flash" in n and n not in core and n not in lite],
                   key=_version, reverse=True)
    gemma = sorted([n for n in ok if n.startswith("gemma") and "it" in n], reverse=True)
    order = [wanted, *hinted] + core + [last_ok] + lite + other + gemma[:2]
    seen, out = set(), []
    for n in order:
        if n and n in names and n not in seen:
            seen.add(n)
            out.append(n)
    return out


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
    force = os.environ.get("AI_FORCE", "").lower() == "true"
    if (time.time() < db.get_meta("ai_next_call", 0) and not force) or ctx["left"] <= 0:
        return []
    menu, index = _menu(cands, used)
    if not index:
        return []
    left = min(ctx["left"], 2)
    prompt = PROMPT.format(bankroll=bankroll, left=left, menu=menu)
    errors, data, model = [], None, None
    try:
        models = _candidate_models(key, (ctx.get("cfg") or {}).get("gemini_model", ""), db.get_meta("ai_model"))
    except Exception as e:
        models = []
        errors.append(f"elenco modelli: {type(e).__name__}: {e}")
    # modelli senza quota gratuita (429): saltati per 24 ore per non sprecare chiamate
    blocked = {m: t for m, t in (db.get_meta("ai_blocked") or {}).items() if t > time.time()}
    models = [m for m in models if m not in blocked]
    tried, started = [], time.time()
    while models and len(tried) < 8 and time.time() - started < 420:
        model = next((m for m in models if m not in tried), None)
        if model is None:
            break
        tried.append(model)
        gen = {"temperature": 0.4}
        if not model.startswith("gemma"):
            gen["responseMimeType"] = "application/json"
        body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": gen}
        for attempt in range(3):  # 503 = sovraccarico momentaneo: riprova dopo una pausa
            try:
                resp = _post(f"{API}/models/{model}:generateContent", key, body)
                text = "".join(p.get("text", "") for p in resp["candidates"][0]["content"]["parts"])
                data = json.loads(text[text.find("{"): text.rfind("}") + 1])
                break
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")
                try:
                    detail = json.loads(detail)["error"]["message"]
                except Exception:
                    pass
                errors.append(f"{model}: HTTP {e.code} {detail[:140]}")
                hint = re.search(r"use models/([\w.-]+)", detail)
                if hint and hint.group(1) not in tried and hint.group(1) not in models:
                    models.insert(models.index(model) + 1, hint.group(1))
                if e.code == 429:
                    blocked[model] = time.time() + 24 * 3600
                if e.code in (500, 503) and attempt < 2:
                    time.sleep(20 * (attempt + 1))
                    continue
                break
            except Exception as e:
                errors.append(f"{model}: {type(e).__name__}: {e}")
                break
        if data is not None:
            break
    db.set_meta("ai_blocked", blocked)
    for e in errors:
        print("[ia] scartato:", e[:200])
    print("[ia] modello usato:", model if data is not None else "nessuno")
    if data is None:
        db.set_meta("ai_status", "Errore Gemini (riprovo al prossimo giro). " + " | ".join(errors)[:900])
        db.set_meta("ai_model", None)
        db.set_meta("ai_next_call", time.time() + 50 * 60)
        return []
    db.set_meta("ai_model", model)
    db.set_meta("ai_next_call", time.time() + CALL_EVERY)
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

