"""Intelligenza artificiale: Google Gemini (piano gratuito).

Chiave gratuita: https://aistudio.google.com/apikey -> variabile d'ambiente GEMINI_API_KEY
(su GitHub: Settings > Secrets > Actions > GEMINI_API_KEY).

gemini_json() sceglie da solo il modello: prova prima la generazione piu' recente (Gemini 4),
salta per 24 ore i modelli senza quota gratuita (errore 429) e riprova quelli sovraccarichi (503).
Viene usata da:
  - intel.py: analisi di notizie e social delle partite (per tutti i portafogli)
  - Sofia (ask_gemini): compone le schedine
"""
import json
import os
import re
import time
import urllib.error
import urllib.request

API = "https://generativelanguage.googleapis.com/v1beta"
CALL_EVERY = 4 * 3600


def _post(url, key, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=150) as r:
        return json.loads(r.read().decode("utf-8"))


def _version(name):
    """'gemini-3.8-flash' -> (3, 8): per ordinare i modelli dal piu' recente."""
    m = re.match(r"gemini-(\d+)(?:\.(\d+))?", name)
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


def _candidate_models(key, wanted, last_ok, hinted=()):
    req = urllib.request.Request(f"{API}/models?pageSize=200", headers={"x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=30) as r:
        models = json.loads(r.read().decode("utf-8")).get("models", [])
    names = [m["name"].split("/")[-1] for m in models
             if "generateContent" in m.get("supportedGenerationMethods", [])]
    bad = ("image", "tts", "live", "audio", "embedding", "computer", "robotics", "thinking", "omni",
           "transcribe", "customtools", "banana", "nano")
    ok = [n for n in names if not any(b in n for b in bad)]
    tier = lambda n: 1 if "-pro" in n else 0
    core = sorted([n for n in ok if re.fullmatch(r"gemini-\d+(\.\d+)?-[a-z]+(-preview.*|-\d+|-latest)?", n)
                   and "lite" not in n],
                  key=lambda n: (_version(n), tier(n), "preview" not in n), reverse=True)
    lite = sorted([n for n in ok if "flash-lite" in n and n.startswith("gemini-")],
                  key=lambda n: (_version(n), "preview" not in n), reverse=True)
    gemma = sorted([n for n in ok if n.startswith("gemma") and "it" in n], reverse=True)
    order = [wanted, *hinted] + core + [last_ok] + lite + gemma[:2]
    seen, out = set(), []
    for n in order:
        if n and n in names and n not in seen:
            seen.add(n)
            out.append(n)
    return out


def gemini_key(ctx=None):
    return os.environ.get("GEMINI_API_KEY") or ((ctx or {}).get("cfg") or {}).get("gemini_api_key", "")


def gemini_json(prompt, db, cfg=None, search=False, label="ia", budget_s=420):
    """Chiede a Gemini una risposta JSON. Restituisce (dati, modello) oppure (None, errori)."""
    key = os.environ.get("GEMINI_API_KEY") or (cfg or {}).get("gemini_api_key", "")
    if not key:
        return None, "chiave GEMINI_API_KEY mancante"
    errors = []
    try:
        models = _candidate_models(key, (cfg or {}).get("gemini_model", ""), db.get_meta("ai_model"))
    except Exception as e:
        return None, f"elenco modelli non disponibile: {type(e).__name__}: {e}"
    blocked = {m: t for m, t in (db.get_meta("ai_blocked") or {}).items() if t > time.time()}
    models = [m for m in models if m not in blocked]
    tried, started, data, model = [], time.time(), None, None
    search_ok = search and time.time() >= db.get_meta("ai_search_blocked", 0)
    use_search = search_ok
    while models and len(tried) < 8 and time.time() - started < budget_s:
        model = next((m for m in models if m not in tried), None)
        if model is None:
            break
        tried.append(model)
        use_search = search_ok
        for attempt in range(4):
            gen = {"temperature": 0.3}
            body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": gen}
            if use_search and not model.startswith("gemma"):
                body["tools"] = [{"google_search": {}}]       # ricerca Google in tempo reale
            elif not model.startswith("gemma"):
                gen["responseMimeType"] = "application/json"
            try:
                resp = _post(f"{API}/models/{model}:generateContent", key, body)
                parts = resp["candidates"][0]["content"]["parts"]
                text = "".join(p.get("text", "") for p in parts if not p.get("thought")) or "".join(p.get("text", "") for p in parts)
                data = json.loads(text[text.find("{"): text.rfind("}") + 1])
                break
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")
                try:
                    detail = json.loads(detail)["error"]["message"]
                except Exception:
                    pass
                errors.append(f"{model}{' +ricerca' if use_search else ''}: HTTP {e.code} {detail[:140]}")
                hint = re.search(r"use models/([\w.-]+)", detail)
                if hint and hint.group(1) not in tried and hint.group(1) not in models:
                    models.insert(models.index(model) + 1, hint.group(1))
                if use_search and e.code in (400, 429):   # ricerca non disponibile: si riprova senza per 24h
                    use_search = False
                    search_ok = False
                    db.set_meta("ai_search_blocked", time.time() + 24 * 3600)
                    continue
                if e.code == 429:
                    blocked[model] = time.time() + 24 * 3600
                if e.code in (500, 503) and attempt < 3:
                    time.sleep(20 * (attempt + 1))
                    continue
                break
            except Exception as e:
                errors.append(f"{model}: {type(e).__name__}: {e}")
                if use_search:
                    use_search = False
                    continue
                break
        if data is not None:
            break
    db.set_meta("ai_blocked", blocked)
    for e in errors:
        print(f"[{label}] scartato:", e[:200])
    used = (model + (" + ricerca Google" if use_search else "")) if data is not None else "nessuno"
    print(f"[{label}] modello usato:", used)
    if data is None:
        return None, " | ".join(errors)[:900] or "nessun modello disponibile"
    db.set_meta("ai_model", model)
    return data, used


# --- Sofia ------------------------------------------------------------------------------
MENU = [("1X2", None), ("DC", None), ("DNB", None), ("OU1.5", None), ("OU2.5", None), ("OU3.5", None),
        ("GGNG", None), ("MG", "2-4"), ("COMBO", None), ("HT1X2", None)]


def _track_record(db, bot_id="ia", n=40):
    rows = db.q("""SELECT s.status, s.stake, s.payout, s.total_odds,
                          (SELECT GROUP_CONCAT(l.market || ':' || l.selection || '@' || l.odds || '=' || l.status, ', ')
                           FROM legs l WHERE l.slip_id=s.id) AS legs
                   FROM slips s WHERE s.bot_id=? AND s.status IN ('won','lost','void')
                   ORDER BY s.id DESC LIMIT ?""", (bot_id, n))
    if not rows:
        return "Nessuna schedina ancora refertata."
    staked = sum(r["stake"] for r in rows)
    ret = sum(r["payout"] for r in rows)
    won = sum(1 for r in rows if r["status"] == "won")
    lines = [f"Ultime {len(rows)} schedine: {won} vinte, ROI {100 * (ret - staked) / staked:+.1f}%."]
    for r in rows[:8]:
        lines.append(f"- {r['status'].upper()} quota {r['total_odds']}: {r['legs']}")
    return "\n".join(lines)


def _menu(cands, used, ctx, max_events=25):
    by_event = {}
    for c in cands:
        if c.event["id"] not in used:
            by_event.setdefault(c.event["id"], []).append(c)
    intel = ctx.get("intel") or {}
    ratings = ctx.get("ratings")
    # prima le partite con notizie analizzate e con piu' quote reali
    events = sorted(by_event.values(),
                    key=lambda cs: (cs[0].event["id"] in intel, sum(1 for c in cs if c.real)),
                    reverse=True)[:max_events]
    lines, index = [], {}
    for n, cs in enumerate(events, 1):
        ev = cs[0].event
        ex = ev.get("extra") or {}
        lines.append(f"\nP{n} | {ev['league']} | {ev['home']} - {ev['away']} | {ev['kickoff'][:16].replace('T', ' ')} UTC")
        if ex.get("home_form") or ex.get("home_rec"):
            lines.append(f"  forma (ultime 5) casa {ex.get('home_form', '?')} ({ex.get('home_rec', '')}), "
                         f"ospite {ex.get('away_form', '?')} ({ex.get('away_rec', '')})")
        it = intel.get(ev["id"])
        if it:
            lines.append(f"  notizie/social: {it.get('sintesi', '')} [impatto casa {it.get('impatto_casa', 0):+}, "
                         f"gol {it.get('impatto_gol', 0):+}, fiducia {it.get('fiducia', 0)}]")
        lam = ratings.predict(ev) if ratings else None
        if lam:
            lines.append(f"  modello di Luca: gol attesi {lam[0]:.2f} - {lam[1]:.2f}")
        for mkt, only in MENU:
            for c in cs:
                if c.market == mkt and (only is None or c.sel == only):
                    tag = "" if c.real else " (stima)"
                    sharp = f", sharp {c.sharp * 100:.0f}%" if c.sharp else ""
                    lines.append(f"  {mkt}:{c.sel} @{c.odds:.2f} prob {c.prob * 100:.0f}%{sharp}{tag}")
                    index[(f"P{n}", mkt, c.sel)] = c
    return "\n".join(lines), index


PROMPT = """Sei Sofia, analista professionista di scommesse calcistiche. Gestisci un portafoglio DEMO con
soldi virtuali (nessun denaro reale, è un gioco). Saldo attuale: {bankroll:.2f} EUR.
Oggi puoi giocare ancora al massimo {left} schedine.

Il tuo storico recente (impara dai tuoi errori):
{history}

Partite reali in programma, con: forma, sintesi di notizie e social, gol attesi del modello statistico,
quote migliori disponibili, probabilità di mercato (media bookmaker senza margine) e "sharp"
(Pinnacle/exchange, la più affidabile). "(stima)" = quota calcolata da un modello, non da un bookmaker.
Codici: 1X2, DC doppia chance, DNB draw no bet, OUx Under/Over x gol, GGNG goal/no goal,
MG multigol, COMBO esito+U/O 2.5, HT1X2 primo tempo.
{menu}

Cerca le situazioni in cui le informazioni (assenze, forma, motivazioni, notizie dell'ultima ora che
puoi verificare anche con la ricerca Google) rendono una quota più alta del dovuto. Evita le multiple
lunghe: il margine del bookmaker si moltiplica. Se non trovi valore, gioca meno o niente.
Componi da 0 a {left} schedine (1-3 selezioni ciascuna, max una selezione per partita).
Puntata per schedina tra 0.5 e 3 (percentuale del saldo), più alta quando sei più sicura del valore.
Rispondi SOLO con JSON:
{{"schedine": [{{"puntata_pct": 1.0, "selezioni": [{{"partita": "P1", "mercato": "1X2", "esito": "1"}}],
  "motivazione": "spiegazione breve in italiano con le notizie decisive"}}]}}"""


def ask_gemini(cands, bankroll, used, ctx):
    db = ctx["db"]
    if not gemini_key(ctx):
        db.set_meta("ai_status", "Chiave GEMINI_API_KEY mancante: Sofia è in pausa.")
        return []
    force = os.environ.get("AI_FORCE", "").lower() == "true"
    if (time.time() < db.get_meta("ai_next_call", 0) and not force) or ctx["left"] <= 0:
        return []
    menu, index = _menu(cands, used, ctx)
    if not index:
        return []
    left = min(ctx["left"], 3)
    prompt = PROMPT.format(bankroll=bankroll, left=left, menu=menu, history=_track_record(db))
    data, info = gemini_json(prompt, db, ctx.get("cfg"), search=True, label="sofia")
    if data is None:
        db.set_meta("ai_status", "Errore Gemini (riprovo al prossimo giro). " + info)
        db.set_meta("ai_next_call", time.time() + 50 * 60)
        return []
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
        out.append((max(1.0, round(bankroll * pct / 100 * 2) / 2), legs, str(s.get("motivazione", ""))[:700]))
    db.set_meta("ai_status", f"Sofia ha usato {info}: {len(out)} schedine "
                             f"({time.strftime('%d/%m %H:%M', time.gmtime())} UTC).")
    return out
