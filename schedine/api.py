"""Dati per la dashboard: usati dal server locale e dall'esportazione statica (cloud)."""
import json
import time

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
             (SELECT COALESCE(MAX(payout),0) FROM slips WHERE bot_id=b.id) AS best
           FROM bots b ORDER BY rowid""")
    for b in bots:
        b["equity"] = round(b["bankroll"] + b["at_risk"], 2)
        b["profit"] = round(b["returned"] - b["staked"], 2)
        b["roi"] = round(100 * b["profit"] / b["staked"], 2) if b["staked"] else 0.0
    return {
        "mode": engine.provider.name, "mode_label": engine.provider.label,
        "clock": engine.provider.clock_label(), "running": engine.running,
        "tick_seconds": engine.tick_seconds, "ticks": engine.ticks,
        "error": engine.last_error, "provider": engine.provider.status(),
        "ai_status": db.get_meta("ai_status"),
        "open_events": db.one("SELECT COUNT(*) AS n FROM events WHERE status='open'")["n"],
        "bots": bots,
        "slips": db.one("SELECT COUNT(*) AS n FROM slips")["n"],
        "legs": db.one("SELECT COUNT(*) AS n FROM legs")["n"],
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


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
        legs = db.q(f"""SELECT l.*, e.league, e.country, e.home, e.away, e.kickoff, e.score_json
                        FROM legs l LEFT JOIN events e ON e.id=l.event_id
                        WHERE l.slip_id IN ({ids}) ORDER BY l.id""")
        by = {}
        for l in legs:
            l["market_label"] = market_label(l["market"])
            l["estimated"] = l["bookmaker"] == EST_BOOK
            l["score"] = json.loads(l.pop("score_json") or "null")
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


def export_static(engine, out_dir, slips_limit=300):
    """Scrive i file JSON letti dalla dashboard pubblicata (GitHub Pages)."""
    import os
    os.makedirs(out_dir, exist_ok=True)
    files = {"state.json": state(engine), "history.json": history(engine),
             "slips.json": slips(engine, limit=slips_limit), "markets.json": markets(engine),
             "leagues.json": leagues(engine)}
    for name, data in files.items():
        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
