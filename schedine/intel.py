"""Intelligence condivisa: Gemini legge notizie e social delle partite e ne stima l'impatto.

Ogni 4 ore, per le partite piu' interessanti delle prossime 30 ore:
  1. raccoglie notizie (Google News), post (Bluesky), forma e classifica (ESPN)
  2. Gemini (con la ricerca Google, se il piano gratuito la concede) valuta assenze, turnover,
     motivazioni, cambi di allenatore, clima: quanto cambia la probabilita' di vittoria della squadra
     di casa e il numero di gol rispetto a quanto dicono gia' le quote
  3. il risultato viene salvato e usato da TUTTI i portafogli
"""
import json
import os
import time
from datetime import datetime, timedelta

from . import news
from .ai_agent import gemini_json
from .markets import market_probabilities

EVERY = 4 * 3600
MAX_MATCHES = 32
BATCH = 8
TOP_LEAGUES = {"700", "740", "730", "720", "710", "775", "776", "20296", "715", "725", "3907", "3911",
               "770", "760", "630"}

PROMPT = """Sei l'analista di notizie di una squadra di scommettitori (gioco DEMO con soldi virtuali).
Per ogni partita qui sotto hai: probabilità attuali del mercato, movimento delle quote, forma,
classifica, titoli di giornali di tutto il mondo e post dai social. Se puoi, usa anche la ricerca Google
per verificare formazioni, infortuni e squalifiche delle ultime ore.

Valuta per ogni partita: assenze di giocatori importanti (infortuni, squalifiche, nazionali), turnover
per impegni di coppa, motivazioni (salvezza, titolo, derby, partita inutile), cambi di allenatore,
crisi societarie, clima tra i tifosi, meteo estremo.
ATTENZIONE: le quote incorporano già le notizie note da giorni. Segnala solo ciò che il mercato
potrebbe NON aver ancora prezzato del tutto. Se non c'è nulla di rilevante metti 0.{calibration}

{matches}

Rispondi SOLO con JSON:
{{"partite": [{{"id": "M1", "impatto_casa": 0, "impatto_gol": 0.0, "fiducia": 0.5,
  "sintesi": "una frase in italiano", "notizie_chiave": ["fatto 1", "fatto 2"]}}]}}
dove impatto_casa = punti percentuali da aggiungere alla probabilità di vittoria della squadra di casa
(da -15 a +15; negativo = favorisce l'ospite), impatto_gol = gol in più (o in meno) attesi in totale
(da -0.6 a +0.6), fiducia = quanto sei sicuro (da 0 a 1)."""


def load(db):
    rows = db.q("""SELECT i.event_id, i.data FROM intel i JOIN events e ON e.id=i.event_id
                   WHERE e.status='open'""")
    return {r["event_id"]: json.loads(r["data"]) for r in rows}


def _describe(n, ev, info):
    ex = ev.get("extra") or {}
    lines = [f"M{n} | {ev['league']} | {ev['home']} - {ev['away']} | {ev['kickoff'][:16].replace('T', ' ')} UTC"]
    o = ev["odds"].get("1X2", {})
    if o:
        imp = {s: 1 / max(b.values()) for s, b in o.items() if b}
        tot = sum(imp.values()) or 1
        lines.append("  mercato 1X2: " + ", ".join(f"{s} {100 * v / tot:.0f}%" for s, v in imp.items()))
    if ex.get("open_1x2"):
        lines.append(f"  quote d'apertura DraftKings: {ex['open_1x2']}")
    if ex.get("home_form"):
        lines.append(f"  forma: casa {ex.get('home_form')} ({ex.get('home_rec', '')}), "
                     f"ospite {ex.get('away_form')} ({ex.get('away_rec', '')})")
    for team, games in (info.get("ultime5") or {}).items():
        lines.append(f"  ultime 5 {team}: {'; '.join(games)}")
    if info.get("classifica"):
        lines.append(f"  classifica: {' | '.join(info['classifica'])}")
    for t in (info.get("notizie") or []) + (info.get("notizie_espn") or []):
        lines.append(f"  NEWS: {t}")
    for p in info.get("social") or []:
        lines.append(f"  SOCIAL: {p}")
    return "\n".join(lines)


def update(db, events, cfg=None, priority_ids=None):
    """Aggiorna l'analisi se sono passate 4 ore. Restituisce {id_evento: analisi} per le partite aperte."""
    force = os.environ.get("AI_FORCE", "").lower() == "true"
    key = os.environ.get("GEMINI_API_KEY") or (cfg or {}).get("gemini_api_key", "")
    if not key or (time.time() - db.get_meta("intel_last", 0) < EVERY and not force):
        return load(db)
    now = datetime.utcnow()
    fresh = {r["event_id"] for r in db.q("SELECT event_id FROM intel WHERE at > ?", (time.time() - 6 * 3600,))}
    prio = set(priority_ids or ())
    pool = []
    for ev in events:
        k = datetime.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M")
        if not now + timedelta(minutes=30) < k < now + timedelta(hours=30) or ev["id"] in fresh:
            continue
        books = len(set().union(*[set(b) for b in ev["odds"].get("1X2", {}).values()]) or [])
        pool.append(((ev["id"] in prio), (ev.get("league_key") in TOP_LEAGUES), books, -k.timestamp(), ev))
    pool.sort(key=lambda x: x[:4], reverse=True)
    chosen = [p[4] for p in pool[:MAX_MATCHES]]
    if not chosen:
        db.set_meta("intel_last", time.time())
        return load(db)
    print(f"[intel] raccolgo notizie e social per {len(chosen)} partite")
    infos = {}
    for ev in chosen:
        try:
            infos[ev["id"]] = news.gather(ev)
        except Exception as e:
            print(f"[intel] notizie non disponibili per {ev['home']}-{ev['away']}: {e}")
            infos[ev["id"]] = {}
    from .learning import intel_calibration
    cal_note = intel_calibration(db).get("prompt_note", "")
    saved, model_used = 0, None
    for i in range(0, len(chosen), BATCH):
        batch = chosen[i:i + BATCH]
        text = "\n\n".join(_describe(n, ev, infos.get(ev["id"], {})) for n, ev in enumerate(batch, 1))
        data, info = gemini_json(PROMPT.format(matches=text, calibration=cal_note), db, cfg, search=True, label="intel", budget_s=300)
        if data is None:
            db.set_meta("intel_status", f"Analisi notizie non riuscita: {info[:300]}")
            continue
        model_used = info
        for item in data.get("partite") or []:
            try:
                ev = batch[int(str(item.get("id", "M0")).lstrip("Mm")) - 1]
            except (ValueError, IndexError):
                continue
            clean = {
                "impatto_casa": max(-15.0, min(15.0, float(item.get("impatto_casa") or 0))),
                "impatto_gol": max(-0.6, min(0.6, float(item.get("impatto_gol") or 0))),
                "fiducia": max(0.0, min(1.0, float(item.get("fiducia") or 0))),
                "sintesi": str(item.get("sintesi", ""))[:300],
                "notizie_chiave": [str(x)[:200] for x in (item.get("notizie_chiave") or [])][:4],
                "fonti": len(infos.get(ev["id"], {}).get("notizie") or []) + len(infos.get(ev["id"], {}).get("social") or []),
            }
            db.x("INSERT OR REPLACE INTO intel VALUES(?,?,?)", (ev["id"], time.time(), json.dumps(clean)))
            saved += 1
    db.set_meta("intel_last", time.time())
    if saved:
        db.set_meta("intel_status", f"Notizie e social analizzati per {saved} partite con {model_used} "
                                    f"({time.strftime('%d/%m %H:%M', time.gmtime())} UTC).")
    print(f"[intel] partite analizzate: {saved}")
    return load(db)


def news_delta(event, item, cache, scale=1.0):
    """Di quanto le notizie spostano la probabilita' di ogni esito: {mercato: {esito: delta}}."""
    if not item or not item.get("fiducia"):
        return {}
    eid = event["id"]
    if eid in cache:
        return cache[eid]
    ex = event.get("extra") or {}
    lh, la = ex.get("lh"), ex.get("la")
    if not lh or not la:
        cache[eid] = {}
        return {}
    f = item["fiducia"]
    shift = item["impatto_casa"] / 100 * f * 3.0 * scale  # ~ +1 punto % = +3% di gol attesi casa
    goals = item["impatto_gol"] * f * scale
    nh, na = lh * (1 + shift), la * (1 - shift)
    k = max(0.2, (nh + na + goals)) / (nh + na)
    base = market_probabilities(lh, la)
    adj = market_probabilities(max(0.05, nh * k), max(0.05, na * k))
    cache[eid] = {m: {s: adj[m][s] - p for s, p in sels.items()} for m, sels in base.items()}
    return cache[eid]
