"""Misura sulle partite gia' refertate quali regole degli agenti battono davvero il mercato.

    python scripts/analisi_agenti.py state/schedine.db

Stampa solo numeri aggregati (mai testi, ricordi o commenti delle persone): si puo' leggere nel log pubblico.
  1. letture del Decision Model: peso ottimale contro il mercato, per lettura e per mercato (fuori campione);
  2. vantaggio reale (esito - probabilita' di mercato) per ampiezza dello scarto, trappola e chiarezza;
  3. rendimento vero delle selezioni giocate: per agente, mercato, quota, bookmaker, con CLV;
  4. rendimento delle schedine per agente e per numero di partite;
  5. prova a vuoto: che cosa giocherebbero adesso gli agenti con questo codice (senza salvare nulla, senza IA)."""
import json
import math
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from schedine import learning as L  # noqa: E402
from schedine.db import DB  # noqa: E402

MKTS = {"1X2": ("1", "X", "2"), "OU1.5": ("Over", "Under"), "OU2.5": ("Over", "Under"), "OU3.5": ("Over", "Under"),
        "GGNG": ("GG", "NG")}


def _hit(o, mkt, sel):
    if mkt == "1X2":
        return o["1X2"] == sel
    yes = MKTS[mkt][0]
    return bool(o[mkt]) == (sel == yes)


def _row(label, vals):
    n = len(vals)
    if not n:
        return
    m = sum(vals) / n
    sd = math.sqrt(sum((v - m) ** 2 for v in vals) / max(1, n - 1))
    print(f"   {label:46s} n={n:5d}  media {m:+.4f}  (errore std {sd / math.sqrt(n):.4f})")


def letture(db):
    by = defaultdict(list)
    for r in db.q("SELECT model, data, score_json FROM decisions WHERE score_json IS NOT NULL ORDER BY at"):
        try:
            d, sc = json.loads(r["data"] or "{}"), json.loads(r["score_json"] or "null")
        except ValueError:
            continue
        if sc and sc.get("h") is not None and sc.get("a") is not None and (d.get("market_snap") or {}).get("1X2") \
                and (d.get("probs") or {}).get("1X2"):
            by[str(r["model"])].append((d, L._dec_outcomes(sc)))
    for model, samples in by.items():
        print(f"\n== {model}: {len(samples)} partite con quote di mercato")
        ens, views = L._walk_forward_oos(samples, include_views=True)
        reads = {"media (ens)": ens}
        for v in ("full", "stats", "news"):
            reads[v] = [x.get(v) for x in views]
        print("-- peso ottimale contro il mercato (Brier): w=0 significa che il mercato basta da solo")
        for name, ps in reads.items():
            for mkt, sels in MKTS.items():
                num = den = 0.0
                n = 0
                for (d, o), p in zip(samples, ps):
                    m, q = (d["market_snap"].get(mkt) or {}), ((p or {}).get(mkt) or {})
                    if not all(s in m and s in q for s in sels):
                        continue
                    n += 1
                    for s in sels:
                        diff = q[s] - m[s]
                        num += (float(_hit(o, mkt, s)) - m[s]) * diff
                        den += diff * diff
                if n:
                    print(f"   {name:12s} {mkt:6s} n={n:5d}  w*={num / den if den else 0:+.3f}")
        print("-- vantaggio reale (esito - prob. mercato) per scarto lettura-mercato, media calibrata")
        edges = defaultdict(list)
        filt = defaultdict(list)
        for i, (d, o) in enumerate(samples):
            ck = d.get("checks") or {}
            trap, clar = float(ck.get("trap_prob") or 0.5), float(ck.get("data_clarity") or 0)
            for mkt, sels in MKTS.items():
                m, q = d["market_snap"].get(mkt) or {}, (ens[i] or {}).get(mkt) or {}
                for s in sels:
                    if s not in m or s not in q:
                        continue
                    gap, y = q[s] - m[s], float(_hit(o, mkt, s)) - m[s]
                    lo = max(-0.15, min(0.15, math.floor(gap / 0.05) * 0.05))
                    edges[(("1X2" if mkt == "1X2" else "gol"), round(lo, 2))].append(y)
                    if gap < 0.025:
                        continue
                    vp = [((views[i].get(v) or {}).get(mkt) or {}).get(s) for v in ("full", "stats", "news")]
                    odds = 1 / m[s]
                    if 1.3 <= odds <= 5:
                        filt["scarto >= 2.5 punti"].append(y)
                        filt["  + trappola <= 0.35"].extend([y] if trap <= 0.35 else [])
                        filt["  + trappola > 0.48"].extend([y] if trap > 0.48 else [])
                        filt["  + chiarezza >= 2.0"].extend([y] if clar >= 2 else [])
                        filt["  + chiarezza < 1.5"].extend([y] if clar < 1.5 else [])
                        filt["  + tutte e tre le letture sopra il mercato"].extend(
                            [y] if all(p is not None and p > m[s] + 0.02 for p in vp) else [])
                        filt["  + letture in disaccordo"].extend(
                            [y] if any(p is not None and p < m[s] for p in vp) else [])
                        dx = ((d.get("model_snap") or {}).get(mkt) or {}).get(s)
                        if dx is not None:
                            filt["  + Dixon-Coles d'accordo (sopra il mercato)"].extend([y] if dx > m[s] else [])
                            filt["  + Dixon-Coles contrario"].extend([y] if dx <= m[s] else [])
                        filt["  + quota 1.3-2.0" if odds < 2 else ("  + quota 2.0-3.0" if odds < 3 else "  + quota 3.0-5.0")].append(y)
                        filt["  + scarto >= 10 punti"].extend([y] if gap >= 0.10 else [])
        for k in sorted(edges):
            _row(f"{k[0]} scarto da {k[1]:+.2f}", edges[k])
        print("-- filtri sulle selezioni che il Decision Model preferisce")
        for k, v in filt.items():
            _row(k, v)


def _roi(rows):
    n = len(rows)
    roi = 100 * sum((o - 1) if w else -1 for o, w, _, _ in rows) / n
    exp = 100 * sum(o * p - 1 for o, _, p, _ in rows) / n
    clv = [100 * (o * c - 1) for o, _, _, c in rows if c]
    return n, 100 * sum(w for _, w, _, _ in rows) / n, roi, exp, (sum(clv) / len(clv) if clv else None), len(clv)


def giocate(db):
    legs = db.q("""SELECT s.bot_id, l.market, l.odds, l.bookmaker, l.prob, l.close_prob, l.status, l.slip_id
                   FROM legs l JOIN slips s ON s.id=l.slip_id WHERE l.status IN ('won','lost') AND l.odds > 1""")
    groups = {"agente": defaultdict(list), "mercato": defaultdict(list), "quota": defaultdict(list), "fonte": defaultdict(list)}
    for r in legs:
        real = r["bookmaker"] != L.EST_BOOK
        t = (float(r["odds"]), r["status"] == "won", float(r["prob"] or 0), float(r["close_prob"] or 0) if real else 0.0)
        groups["agente"][r["bot_id"]].append(t)
        groups["mercato"][r["market"] + ("" if real else " ~")].append(t)
        groups["quota"][L.odds_bucket(t[0]) + ("" if real else " ~")].append(t)
        groups["fonte"]["quote vere" if real else "quote stimate"].append(t)
    for g, d in groups.items():
        print(f"\n== selezioni refertate per {g} (~ = quota stimata)")
        for k, rows in sorted(d.items(), key=lambda kv: -len(kv[1])):
            if len(rows) < 8:
                continue
            n, win, roi, exp, clv, cn = _roi(rows)
            print(f"   {k:28s} n={n:5d}  vinte {win:4.1f}%  ROI {roi:+6.1f}%  atteso {exp:+6.1f}%  CLV "
                  + (f"{clv:+5.1f}% (n={cn})" if clv is not None else "-"))
    print("\n== schedine chiuse per agente")
    by, nl = defaultdict(list), defaultdict(list)
    for r in db.q("""SELECT s.bot_id, s.stake, s.payout, s.system_json, (SELECT COUNT(*) FROM legs l WHERE l.slip_id=s.id) AS n
                     FROM slips s WHERE s.status IN ('won','lost')"""):
        by[r["bot_id"]].append((r["stake"], r["payout"] or 0))
        nl[("sistema " if r["system_json"] else "multipla ") + str(r["n"])].append((r["stake"], r["payout"] or 0))
    for title, d in (("", by), ("per tipo", nl)):
        if title:
            print(f"\n== schedine chiuse {title}")
        for k, rows in sorted(d.items(), key=lambda kv: -sum(p - s for s, p in kv[1])):
            st = sum(s for s, _ in rows)
            print(f"   {k:20s} n={len(rows):4d}  puntato {st:8.1f}  netto {sum(p - s for s, p in rows):+8.1f}  "
                  f"ROI {100 * sum(p - s for s, p in rows) / st if st else 0:+6.1f}%")


def prova_ia(db, evs, shared, cands):
    """L'Esperto e Sofia dal vivo sullo stato vero, senza salvare nulla: consuma 2 richieste del modello forte."""
    import time

    from schedine import ai_agent, decision_agent, esperto
    from schedine.strategies.base import price_value
    cfg = {}
    soccer = [c for c in cands if c.real]
    for f in (-.02, -.03, -.04, -.05):
        ok = [c for c in soccer if price_value(c) >= f]
        print(f"   prezzo >= {f:+.0%}: {len(ok)} esiti in {len({c.event['id'] for c in ok})} partite")
    db.set_meta("esperto_next", 0)
    db.set_meta("ai_next_call", 0)
    t0 = time.time()
    raw = esperto.update(db, evs, cfg, decision_agent.load(db), dossiers=shared["dossiers"], intel_map=shared["intel"])
    print(f"[esperto] {time.time() - t0:.0f}s: {db.get_meta('esperto_status')}")
    diffs, avoid = [], 0
    for r in raw.values():
        v = (r.get("views") or {}).get("esperto")
        mk = (r.get("market_snap") or {}).get("1X2")
        if v and mk:
            diffs.append(max(abs(v["probs"]["1X2"][k] - mk[k]) for k in ("1", "X", "2")))
            avoid += len(v["evita"])
    if diffs:
        print(f"[esperto] scarto massimo dal mercato (che non vede): medio {100 * sum(diffs) / len(diffs):.1f} punti, "
              f"il piu' grande {100 * max(diffs):.1f}; esiti sconsigliati {avoid}")
    shared = dict(shared, decisions=decision_agent.calibrate_all(raw, shared["decision_cal"]), has_gemini=True, cfg=cfg, left=3)
    vetoed = [c for c in soccer if esperto.veto(c, shared)]
    print(f"[esperto] esiti con quote vere bocciati: {len(vetoed)} su {len(soccer)}")
    t0 = time.time()
    out = ai_agent.ask_gemini(cands, 1000.0, set(), shared)
    print(f"[sofia] {time.time() - t0:.0f}s: {db.get_meta('ai_status')}")
    for s in out:
        vals = [price_value(c) for c in s[1]]
        print(f"   {'sistema' if s[3] else 'multipla'} da {len(s[1])}, quote {[c.odds for c in s[1]]}, mercati {[c.market for c in s[1]]}, "
              f"valore medio {100 * sum(vals) / len(vals):+.1f}%, puntata {s[0]}")


def prova(db, ia=False):
    import random
    import time
    from datetime import datetime, timedelta, timezone

    from schedine import decision_agent, dossier, intel
    from schedine.model import Ratings
    from schedine.strategies import ALL_BOTS, build_candidates
    now = datetime.now(timezone.utc)
    lo, hi = now + timedelta(minutes=20), now + timedelta(hours=72)
    evs = [e for e in db.open_events()
           if lo < datetime.strptime(e["kickoff"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc) < hi]
    cands = build_candidates(evs)
    real = [c for c in cands if c.real]
    val = [(c.sharp or c.prob) * c.odds - 1 for c in real]
    print(f"\n== prova a vuoto: {len(evs)} partite, {len(real)} selezioni con quote vere; valore >= 0: "
          f"{sum(v >= 0 for v in val)}, >= -1%: {sum(v >= -.01 for v in val)}, >= -3%: {sum(v >= -.03 for v in val)}")
    t0 = time.time()
    dcal = L.decision_calibration(db)
    t1 = time.time()
    tour = L.model_tournament(db)
    t2 = time.time()
    L._dec_cache.clear()
    L._tourney_cache.clear()
    L.decision_calibration(db)
    L.model_tournament(db)
    print(f"calibrazione {t1 - t0:.1f}s, torneo {t2 - t1:.1f}s, giro dopo {time.time() - t2:.2f}s; "
          f"pesi {dcal.get('blend_weight')} {dcal.get('blend_by_market')}; torneo: {tour.get('best')}")
    cache = db.get_meta("oa_cache") or {}
    by_event = {}
    for c in cands:
        by_event.setdefault(c.event["id"], []).append(c)
    shared = {"db": db, "cfg": {}, "ratings": Ratings(db), "intel": intel.load(db), "dossiers": dossier.load_dossiers(db),
              "decisions": decision_agent.calibrate_all(decision_agent.load(db), dcal), "has_gemini": False,
              "oa_age_h": (time.time() - cache["t"]) / 3600 if cache.get("t") else 99.0, "news_cache": {}, "_real_odds": {},
              "_view_cache": {}, "deadline": None, "intel_cal": L.intel_calibration(db), "decision_cal": dcal,
              "profiles": {b.id: L.BotProfile(db, b.id) for b in ALL_BOTS}, "by_event": by_event}
    if ia:
        return prova_ia(db, evs, shared, cands)
    tot = []
    for bot in ALL_BOTS:
        if bot.id == "ia":
            continue  # Sofia chiede ai modelli: qui non si chiama nessuno
        sports = set(getattr(bot, "sports", ("soccer",)))
        mine = [c for c in cands if (c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer") in sports]
        try:
            slips = bot.make_slips(mine, 1000.0, random.Random(1), set(), dict(shared, left=bot.daily_max))[:bot.daily_max]
        except Exception as e:
            print(f"   {bot.id:14s} ERRORE {type(e).__name__}: {e}")
            continue
        legs = [c for sl in slips for c in sl[1]]
        vals = [(c.sharp or c.prob) * c.odds - 1 for c in legs]
        tot += vals
        print(f"   {bot.id:14s} schedine {len(slips)}  selezioni {len(legs):2d}  stimate {sum(not c.real for c in legs):2d}  valore medio "
              + (f"{100 * sum(vals) / len(vals):+5.1f}%" if vals else "-"))
    if tot:
        print(f"   TOTALE selezioni {len(tot)}, valore medio {100 * sum(tot) / len(tot):+.2f}%")


def main():
    db = DB(sys.argv[1])
    if len(sys.argv) > 2 and sys.argv[2] in ("prova", "ia"):
        prova(db, ia=sys.argv[2] == "ia")
        return
    print("schedine:", db.one("SELECT COUNT(*) n, MIN(created_at) da, MAX(created_at) a FROM slips"))
    letture(db)
    giocate(db)
    prova(db)


if __name__ == "__main__":
    main()
