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
CALL_EVERY = 2 * 3600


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
    raw_sb = db.get_meta("ai_search_blocked", {})
    if isinstance(raw_sb, (int, float)):
        search_blocked = {}
    else:
        search_blocked = {m: t for m, t in (raw_sb or {}).items() if t > time.time()}
    use_search = False
    while models and len(tried) < 8 and time.time() - started < budget_s:
        model = next((m for m in models if m not in tried), None)
        if model is None:
            break
        tried.append(model)
        use_search = bool(search and time.time() >= search_blocked.get(model, 0))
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
                text = re.sub(r"```(?:json)?\s*|\s*```", "", text).strip()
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
                if use_search and e.code in (400, 429):   # ricerca non disponibile su questo modello: bloccala solo su di lui per 6h
                    use_search = False
                    search_blocked[model] = time.time() + 6 * 3600
                    db.set_meta("ai_search_blocked", search_blocked)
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
    db.set_meta("ai_search_blocked", search_blocked)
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
        ("GGNG", None)]


def _track_record(db, bot_id="ia"):
    from .learning import summary_for_ai
    return summary_for_ai(db, bot_id)


def _fmt_side_dossier(lbl, st, rank, inj):
    bits = []
    if rank and rank.get("rank"):
        bits.append(f"{rank['rank']}°/{rank.get('total', '?')} ({rank.get('pts', '?')}pt, DR {rank.get('gd', '?')})")
    if st and st.get("n"):
        bits.append(f"ultime5 {st.get('form5', '?')} ({st.get('ppg5', 0):.1f}pt/g, gf {st.get('gf5', 0):.1f}/gs {st.get('ga5', 0):.1f})")
        if st.get("split_n"):
            bits.append(f"sede {st.get('split_form5', '?')} ({st.get('split_ppg', 0):.1f}pt/g)")
        if st.get("rest_days") is not None:
            bits.append(f"riposo {st['rest_days']}gg")
    if inj:
        bits.append("assenze: " + ", ".join(inj[:3]))
    return f"  {lbl}: " + (" | ".join(bits) if bits else "n/d")


def _menu(cands, used, ctx, max_events=28):
    from .dossier import CORE_LEAGUES
    by_event = {}
    for c in cands:
        ev = c.event
        if ev["id"] in used:
            continue
        if ev.get("provider") != "sim" and ev.get("league_key") not in CORE_LEAGUES:
            continue
        by_event.setdefault(ev["id"], []).append(c)
    intel = ctx.get("intel") or {}
    dossiers = ctx.get("dossiers") or {}
    ratings = ctx.get("ratings")
    # prima le partite con notizie analizzate e dossier completi
    events = sorted(by_event.values(),
                    key=lambda cs: (cs[0].event["id"] in intel, cs[0].event["id"] in dossiers, sum(1 for c in cs if c.real)),
                    reverse=True)[:max_events]
    lines, index = [], {}
    for n, cs in enumerate(events, 1):
        ev = cs[0].event
        ex = ev.get("extra") or {}
        dos = dossiers.get(ev["id"]) or {}
        it = intel.get(ev["id"]) or {}
        lines.append(f"\nP{n} | {ev['league']} | {ev['home']} - {ev['away']} | {ev['kickoff'][:16].replace('T', ' ')} UTC")
        lines.append(_fmt_side_dossier(f"CASA {ev['home']}", dos.get("home_stats"), dos.get("rank_home"), it.get("assenze_casa") or dos.get("injuries_home")))
        lines.append(_fmt_side_dossier(f"OSPITE {ev['away']}", dos.get("away_stats"), dos.get("rank_away"), it.get("assenze_ospite") or dos.get("injuries_away")))
        if dos.get("h2h"):
            h2 = dos["h2h"]
            lines.append(f"  H2H: {', '.join(h2.get('recent') or [])} (media gol {h2.get('avg_goals', '?')})")
        if dos.get("flags"):
            lines.append("  segnali: " + ", ".join(dos["flags"]))
        if it:
            avoid_txt = f" | SCONSIGLIATO: {','.join(it['sconsigliato_su'])}" if it.get("sconsigliato_su") else ""
            lines.append(f"  notizie/social: {it.get('sintesi', '')} [imp.casa {it.get('impatto_casa', 0):+}, "
                         f"gol {it.get('impatto_gol', 0):+}, fid {it.get('fiducia', 0)}{avoid_txt}]")
        elif ex.get("home_form") or ex.get("home_rec"):
            lines.append(f"  forma ESPN: casa {ex.get('home_form', '?')} ({ex.get('home_rec', '')}), "
                         f"ospite {ex.get('away_form', '?')} ({ex.get('away_rec', '')})")
        lam = ratings.predict(ev) if ratings else None
        if lam:
            lines.append(f"  modello Dixon-Coles: gol attesi {lam[0]:.2f} - {lam[1]:.2f}")
        for mkt, only in MENU:
            for c in cs:
                if not c.real:
                    continue
                if c.market == mkt and (only is None or c.sel == only):
                    sharp = f", sharp {c.sharp * 100:.0f}%" if c.sharp else ""
                    lines.append(f"  {mkt}:{c.sel} @{c.odds:.2f} prob {c.prob * 100:.0f}%{sharp}")
                    index[(f"P{n}", mkt, c.sel)] = c
    return "\n".join(lines), index


PROMPT = """Sei Sofia, analista calcistica professionista. Gestisci un portafoglio DEMO con soldi virtuali.
Saldo attuale: {bankroll:.2f} EUR. Oggi puoi giocare ancora al massimo {left} schedine.

Il tuo storico recente (impara dai tuoi errori):
{history}

Partite dei campionati principali nei prossimi 3 giorni (72 ore) con DOSSIER COMPLETO
(classifica, forma 5/10 gare, rendimento casa/trasferta, riposo, assenze/infortuni, H2H, modello Dixon-Coles, notizie e quote reali):
Codici: 1X2, DC doppia chance, DNB draw no bet, OUx Under/Over x gol, GGNG goal/no goal.
{menu}

REGOLE FERREE DI QUALITÀ:
1. Gioca SOLO quando forma, andamento casa/trasferta, classifica, notizie/assenze e quote puntano nella stessa direzione.
2. Non giocare MAI un esito indicato in SCONSIGLIATO, né su una squadra in crisi di forma o decimata dalle assenze.
3. VIETATO GIOCARE SINGOLE: ogni schedina deve avere almeno 2 selezioni su partite diverse (max una selezione per partita).
4. Ragiona su un orizzonte di 2-3 giorni: puoi combinare partite di oggi, domani e dopodomani per costruire schedine solide e coinvolgenti:
   - "multipla": da 2 a 5 selezioni (doppie, triple, quadruple) su quote coerenti (1.30-3.20).
   - "sistema": da 3 a 5 selezioni con correzione d'errore ("2/3", "3/4", "4/5", "3/5"), integrali ("trixie", "yankee") oppure con fisse ("fisse", mettendo le 1-2 fisse come prime selezioni nella lista e specificando "fisse": 1 o 2).
5. Verifica con la ricerca Google eventuali formazioni ufficiali o assenze dell'ultima ora se possibile.
6. Se non trovi almeno 2 selezioni davvero convincenti, restituisci 0 schedine.

Componi da 0 a {left} schedine (preferisci 1 sistema ragionato + 1 multipla, o 2 multiple/sistemi diversi).
Puntata per schedina tra 1.0 e 3.5 (% del saldo).
Rispondi SOLO con JSON valido:
{{"schedine": [{{
  "tipo": "sistema",
  "sistema": "3/4",
  "fisse": 0,
  "puntata_pct": 2.5,
  "selezioni": [
    {{"partita": "P1", "mercato": "1X2", "esito": "1"}},
    {{"partita": "P2", "mercato": "OU2.5", "esito": "Over"}},
    {{"partita": "P3", "mercato": "DC", "esito": "1X"}},
    {{"partita": "P4", "mercato": "GGNG", "esito": "GG"}}
  ],
  "motivazione": "spiegazione concreta in italiano citando forma, classifica/casa-trasferta e notizie"
}}]}}"""


def ask_gemini(cands, bankroll, used, ctx):
    from . import systems
    from .dossier import dossier_guardrail
    from .markets import market_probabilities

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
    dossiers = ctx.get("dossiers") or {}
    intel = ctx.get("intel") or {}
    ratings = ctx.get("ratings")
    mcache = {}
    out = []
    used_in_call = set()
    orphan_legs = []
    for s in (data.get("schedine") or [])[:left]:
        legs, seen_slip = [], set()
        for sel in (s.get("selezioni") or [])[:6]:
            c = index.get((str(sel.get("partita")), str(sel.get("mercato")), str(sel.get("esito"))))
            if not c:
                continue
            eid = c.event["id"]
            if eid in seen_slip or eid in used_in_call:
                continue
            if eid not in mcache and ratings:
                lam = ratings.predict(c.event)
                mcache[eid] = market_probabilities(*lam) if lam else None
            mp = mcache.get(eid) and mcache[eid].get(c.market, {}).get(c.sel)
            ok, _, _ = dossier_guardrail(dossiers.get(eid), intel.get(eid), c.market, c.sel, c.odds,
                                         model_p=mp, market_p=c.sharp or c.prob)
            if ok:
                legs.append(c)
                seen_slip.add(eid)
        if len(legs) == 1:
            if legs[0].event["id"] not in used_in_call:
                orphan_legs.append((legs[0], str(s.get("motivazione", ""))))
            continue
        if len(legs) < 2:
            continue
        for c in legs:
            used_in_call.add(c.event["id"])
        try:
            pct = min(3.5, max(1.0, float(s.get("puntata_pct", 2.0))))
        except (TypeError, ValueError):
            pct = 2.0
        stake = max(1.0, round(bankroll * pct / 100 * 2) / 2)
        tipo = str(s.get("tipo") or "").strip().lower()
        sys_code = str(s.get("sistema") or "").strip().lower()
        try:
            bankers = int(s.get("fisse") or 0)
        except (TypeError, ValueError):
            bankers = 0
        sys_spec = None
        if tipo == "sistema" or (sys_code and sys_code != "multipla" and len(legs) >= 3):
            sys_spec = systems.adapt_system(sys_code or "3/4", [c.odds for c in legs], stake, bankers=bankers)
        motiv = str(s.get("motivazione", "")).strip()
        if sys_spec:
            prefix = systems.describe_system(sys_spec)
            note = f"{prefix}. {motiv}" if motiv else prefix
        else:
            note = motiv
        out.append((stake, legs, note[:700], sys_spec))

    if len(out) < left and len(orphan_legs) >= 2:
        comb_legs = []
        notes = []
        for c, m in orphan_legs[:4]:
            if c.event["id"] not in used_in_call:
                comb_legs.append(c)
                used_in_call.add(c.event["id"])
                if m:
                    notes.append(m[:180])
        if len(comb_legs) >= 2:
            stake = max(1.0, round(bankroll * 0.018 * 2) / 2)
            sys_spec = systems.adapt_system("2/3", [c.odds for c in comb_legs], stake) if len(comb_legs) >= 3 else None
            base_note = " / ".join(notes) if notes else "Combinazione delle migliori selezioni su orizzonte 72h"
            if sys_spec:
                note = f"{systems.describe_system(sys_spec)}. {base_note}"
            else:
                note = f"Multipla ragionata ({len(comb_legs)} selezioni): {base_note}"
            out.append((stake, comb_legs, note[:700], sys_spec))

    db.set_meta("ai_status", f"Sofia ha usato {info}: {len(out)} schedine "
                             f"({time.strftime('%d/%m %H:%M', time.gmtime())} UTC).")
    return out
