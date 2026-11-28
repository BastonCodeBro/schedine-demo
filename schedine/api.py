"""Dati per la dashboard: usati dal server locale e dall'esportazione statica (cloud)."""
import json
import time

from . import learning
from .markets import EST_BOOK, market_label


def state(engine):
    db = engine.db
    bots = db.q(
        """SELECT b.*,
             (SELECT COUNT(*) FROM slips WHERE bot_id=b.id) AS n,
             (SELECT COUNT(*) FROM slips WHERE bot_id=b.id AND status='won') AS won,
             (SELECT COUNT(*) FROM slips WHERE bot_id=b.id AND status='lost') AS lost,
             (SELECT COUNT(*) FROM slips WHERE bot_id=b.id AND status='pending') AS pending,
             (SELECT COALESCE(SUM(stake),0) FROM slips WHERE bot_id=b.id AND status='pending') AS at_risk,
             (SELECT COALESCE(SUM(stake),0) FROM slips WHERE bot_id=b.id AND status!='pending') AS staked,
             (SELECT COALESCE(SUM(payout),0) FROM slips WHERE bot_id=b.id AND status!='pending') AS returned,
             (SELECT COALESCE(MAX(payout),0) FROM slips WHERE bot_id=b.id) AS best,
             (SELECT AVG((l.odds * l.close_prob - 1.0) * 100.0) FROM legs l JOIN slips s ON s.id=l.slip_id
              WHERE s.bot_id=b.id AND l.close_prob IS NOT NULL AND l.close_prob > 0) AS clv,
             (SELECT COUNT(*) FROM legs l JOIN slips s ON s.id=l.slip_id
              WHERE s.bot_id=b.id AND l.close_prob IS NOT NULL AND l.close_prob > 0) AS clv_n
           FROM bots b ORDER BY rowid""")
    for b in bots:
        b["equity"] = round(b["bankroll"] + b["at_risk"], 2)
        b["profit"] = round(b["returned"] - b["staked"], 2)
        b["roi"] = round(100 * b["profit"] / b["staked"], 2) if b["staked"] else 0.0
        b["clv"] = round(b["clv"], 2) if b["clv"] is not None else None
    return {
        "mode": engine.provider.name, "mode_label": engine.provider.label,
        "clock": engine.provider.clock_label(), "running": engine.running,
        "tick_seconds": engine.tick_seconds, "ticks": engine.ticks,
        "error": engine.last_error, "provider": engine.provider.status(),
        "ai_status": db.get_meta("ai_status"),
        "intel_status": db.get_meta("intel_status"),
        "intel_count": db.one("SELECT COUNT(*) AS n FROM intel")["n"] if _has(db, "intel") else 0,
        "intel_cal": learning.intel_calibration(db) if _has(db, "intel") else {"samples": 0, "hits": 0, "hit_rate": None, "scale": 1.0},
        "open_events": db.one("SELECT COUNT(*) AS n FROM events WHERE status='open'")["n"],
        "bots": bots,
        "slips": db.one("SELECT COUNT(*) AS n FROM slips")["n"],
        "legs": db.one("SELECT COUNT(*) AS n FROM legs")["n"],
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


def _has(db, table):
    return bool(db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)))


def history(engine):
    out = {}
    for b in engine.db.q("SELECT id FROM bots"):
        rows = engine.db.q("SELECT ts, equity FROM history WHERE bot_id=? ORDER BY rowid", (b["id"],))
        step = max(1, len(rows) // 400)
        pts = rows[::step]
        if rows and pts[-1] is not rows[-1]:
            pts.append(rows[-1])
        out[b["id"]] = [[r["ts"], r["equity"]] for r in pts]
    return out


def slips(engine, bot="", status="", limit=40):
    db = engine.db
    where, args = [], []
    if bot:
        where.append("s.bot_id=?"); args.append(bot)
    if status:
        where.append("s.status=?"); args.append(status)
    sql = ("SELECT s.*, b.name AS bot_name FROM slips s JOIN bots b ON b.id=s.bot_id "
           + ("WHERE " + " AND ".join(where) if where else "")
           + " ORDER BY s.id DESC LIMIT ?")
    rows = db.q(sql, args + [int(limit)])
    if rows:
        ids = ",".join(str(r["id"]) for r in rows)
        legs = db.q(f"""SELECT l.*, e.league, e.country, e.home, e.away, e.kickoff, e.score_json, i.data AS intel
                        FROM legs l LEFT JOIN events e ON e.id=l.event_id LEFT JOIN intel i ON i.event_id=l.event_id
                        WHERE l.slip_id IN ({ids}) ORDER BY l.id""")
        by = {}
        for l in legs:
            l["market_label"] = market_label(l["market"])
            l["estimated"] = l["bookmaker"] == EST_BOOK
            l["score"] = json.loads(l.pop("score_json") or "null")
            l["clv"] = round((l["odds"] * l["close_prob"] - 1) * 100, 1) if l.get("close_prob") else None
            it = json.loads(l.pop("intel") or "null")
            l["news"] = it.get("sintesi") if it and abs(it.get("impatto_casa", 0)) + abs(it.get("impatto_gol", 0)) > 0 else None
            by.setdefault(l["slip_id"], []).append(l)
        for r in rows:
            r["legs"] = by.get(r["id"], [])
    return rows


def markets(engine):
    rows = engine.db.q("""SELECT market, COUNT(*) AS n, SUM(status='won') AS won,
                          SUM(prob) AS exp_won, AVG(odds) AS avg_odds,
                          SUM(CASE WHEN status='won' THEN odds-1 ELSE -1 END) AS flat
                   FROM legs WHERE status IN ('won','lost') GROUP BY market ORDER BY n DESC""")
    for r in rows:
        r["label"] = market_label(r["market"])
        r["hit"] = round(100 * r["won"] / r["n"], 1)
        r["exp_hit"] = round(100 * r["exp_won"] / r["n"], 1)
        r["flat_roi"] = round(100 * r["flat"] / r["n"], 1)
        r["avg_odds"] = round(r["avg_odds"], 2)
    return rows


def leagues(engine):
    return engine.db.q("""SELECT e.country, e.league, COUNT(DISTINCT l.slip_id) AS slips,
                          SUM(l.status='won') AS won, SUM(l.status='lost') AS lost
                   FROM legs l JOIN events e ON e.id=l.event_id
                   GROUP BY e.league ORDER BY slips DESC""")


def bot_detail(engine, bot_id):
    """Storico completo di un portafoglio."""
    db = engine.db
    st = next((b for b in state(engine)["bots"] if b["id"] == bot_id), None)
    if not st:
        return {"error": "portafoglio non trovato"}
    rows = db.q("SELECT ts, equity FROM history WHERE bot_id=? ORDER BY rowid", (bot_id,))
    step = max(1, len(rows) // 600)
    eq = rows[::step]
    if rows and eq[-1] is not rows[-1]:
        eq.append(rows[-1])
    daily = db.q("""SELECT substr(settled_at,1,10) AS day, COUNT(*) AS n, SUM(status='won') AS won,
                           SUM(stake) AS staked, SUM(payout) AS returned, SUM(payout)-SUM(stake) AS profit
                    FROM slips WHERE bot_id=? AND status!='pending' GROUP BY day ORDER BY day DESC LIMIT 120""",
                 (bot_id,))
    mk = db.q("""SELECT l.market, COUNT(*) AS n, SUM(l.status='won') AS won, AVG(l.odds) AS avg_odds
                 FROM legs l JOIN slips s ON s.id=l.slip_id
                 WHERE s.bot_id=? AND l.status IN ('won','lost') GROUP BY l.market ORDER BY n DESC""", (bot_id,))
    for r in mk:
        r["label"] = market_label(r["market"])
        r["hit"] = round(100 * r["won"] / r["n"], 1)
        r["avg_odds"] = round(r["avg_odds"], 2)
    done = db.q("SELECT status FROM slips WHERE bot_id=? AND status IN ('won','lost') ORDER BY id DESC", (bot_id,))
    streak, kind = 0, None
    for r in done:
        if kind is None:
            kind = r["status"]
        if r["status"] != kind:
            break
        streak += 1
    agg = db.one("""SELECT AVG(total_odds) AS avg_odds, AVG(stake) AS avg_stake, MIN(payout - stake) AS worst
                    FROM slips WHERE bot_id=? AND status!='pending'""", (bot_id,))
    return {"bot": st, "equity": [[r["ts"], r["equity"]] for r in eq], "daily": daily, "markets": mk,
            "streak": {"n": streak, "kind": kind}, "avg_odds": round(agg["avg_odds"] or 0, 2),
            "avg_stake": round(agg["avg_stake"] or 0, 2), "worst": round(agg["worst"] or 0, 2),
            "learning": learning.BotProfile(db, bot_id).report(),
            "slips": slips(engine, bot=bot_id, limit=500)}


def intel_feed(engine, limit=40):
    """Notizie e social analizzati per le partite ancora aperte, con eventuali giocate collegate."""
    db = engine.db
    if not _has(db, "intel"):
        return []
    rows = db.q(
        """SELECT i.event_id, i.at, i.data, e.home, e.away, e.league, e.country, e.kickoff
           FROM intel i JOIN events e ON e.id=i.event_id
           WHERE e.status='open'""")
    if not rows:
        return []
    marks = ",".join("?" * len(rows))
    bets_rows = db.q(
        f"""SELECT l.event_id, s.bot_id, b.name AS bot_name, l.market, l.selection, l.odds
            FROM legs l JOIN slips s ON s.id=l.slip_id JOIN bots b ON b.id=s.bot_id
            WHERE l.event_id IN ({marks}) ORDER BY s.id DESC""",
        [r["event_id"] for r in rows])
    by_ev, seen = {}, set()
    for br in bets_rows:
        k = (br["event_id"], br["bot_id"], br["market"], br["selection"])
        if k in seen:
            continue
        seen.add(k)
        by_ev.setdefault(br["event_id"], []).append({
            "bot_id": br["bot_id"], "bot_name": br["bot_name"],
            "market": br["market"], "selection": br["selection"], "odds": br["odds"],
        })
    out = []
    for r in rows:
        d = json.loads(r["data"] or "{}")
        bets = by_ev.get(r["event_id"], [])
        ic = float(d.get("impatto_casa") or 0)
        ig = float(d.get("impatto_gol") or 0)
        conf = float(d.get("fiducia") or 0)
        score = abs(ic) + abs(ig) * 12.0 + (2.0 if bets else 0.0)
        out.append({
            "_score": score,
            "event_id": r["event_id"], "home": r["home"], "away": r["away"],
            "league": r["league"], "country": r["country"], "kickoff": r["kickoff"],
            "analyzed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(r["at"])),
            "impatto_casa": ic, "impatto_gol": ig, "fiducia": conf,
            "sintesi": d.get("sintesi", ""), "notizie_chiave": d.get("notizie_chiave") or [],
            "fonti": d.get("fonti", 0), "bets": bets,
        })
    out.sort(key=lambda x: (x["_score"], x["fiducia"]), reverse=True)
    for x in out:
        x.pop("_score", None)
    return out[:int(limit)]


PLAY_MARKETS = ("1X2", "DC", "DNB", "OU1.5", "OU2.5", "OU3.5", "GGNG", "MG", "HT1X2")
TOP_LEAGUES = {"700", "740", "730", "720", "710", "775", "776", "20296", "715", "725", "3907", "3911",
               "770", "760", "630", "3931", "3914", "3921", "3927", "3918", "3954", "3901", "3955"}


def events_catalog(engine):
    """Palinsesto delle partite future giocabili con migliore quota per esito."""
    from datetime import datetime, timedelta
    db = engine.db
    intel_ids = {r["event_id"] for r in db.q("SELECT event_id FROM intel")} if _has(db, "intel") else set()
    cutoff = (datetime.utcnow() + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M")
    events = [ev for ev in db.open_events() if (ev.get("kickoff") or "")[:16] > cutoff and "1X2" in (ev.get("odds") or {})]
    events.sort(key=lambda ev: ((ev.get("kickoff") or "")[:10], 0 if ev.get("league_key") in TOP_LEAGUES else 1, ev.get("kickoff") or ""))
    out = []
    for ev in events:
        mkts = {}
        for mkt in PLAY_MARKETS:
            sels = (ev.get("odds") or {}).get(mkt)
            if not sels:
                continue
            packed = {}
            for sel, books in sels.items():
                if not books:
                    continue
                book, price = max(books.items(), key=lambda kv: kv[1])
                if price and price > 1.0:
                    packed[sel] = {"o": round(float(price), 2), "b": book, "e": (book == EST_BOOK)}
            if packed:
                mkts[mkt] = packed
        if "1X2" not in mkts:
            continue
        out.append({
            "id": ev["id"], "league_key": ev.get("league_key", ""),
            "league": ev["league"], "country": ev.get("country", ""),
            "home": ev["home"], "away": ev["away"], "kickoff": ev["kickoff"],
            "has_intel": ev["id"] in intel_ids, "odds": mkts,
        })
    return {"labels": {m: market_label(m) for m in PLAY_MARKETS}, "events": out}


def export_static(engine, out_dir, slips_limit=300):
    """Scrive i file JSON letti dalla dashboard pubblicata (GitHub Pages)."""
    import os
    os.makedirs(out_dir, exist_ok=True)
    files = {"state.json": state(engine), "history.json": history(engine),
             "slips.json": slips(engine, limit=slips_limit), "markets.json": markets(engine),
             "leagues.json": leagues(engine), "intel.json": intel_feed(engine),
             "events.json": events_catalog(engine)}
    for b in engine.db.q("SELECT id FROM bots"):
        files[f"bot_{b['id']}.json"] = bot_detail(engine, b["id"])
    for name, data in files.items():
        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
