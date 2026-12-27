"""Dati per la dashboard: usati dal server locale e dall'esportazione statica (cloud)."""
from datetime import datetime, timedelta, timezone
import json
import re
import time
import unicodedata
import zlib

from . import learning
from .db import ESITO_SQL
from .dossier import CORE_LEAGUES
from .markets import EST_BOOK, market_label, settle_leg
from .silenzio import ignored


def _norm_team(name):
    s = unicodedata.normalize("NFD", str(name or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _logo_from_extra(ex, side):
    url = (ex or {}).get(f"{side}_logo") or ""
    if url:
        return url
    tid = (ex or {}).get(f"{side}_id")
    return f"https://a.espncdn.com/i/teamlogos/soccer/500/{tid}.png" if tid else ""


def _team_logos_map(db):
    explicit, fallback = {}, {}
    for r in db.q("SELECT home, away, extra_json FROM events WHERE extra_json IS NOT NULL AND extra_json != ''"):
        ex = json.loads(r.get("extra_json") or "null") or {}
        for side in ("home", "away"):
            key = _norm_team(r.get(side))
            if not key:
                continue
            url = ex.get(f"{side}_logo") or ""
            if url and key not in explicit:
                explicit[key] = url
            elif not url and ex.get(f"{side}_id") and key not in fallback:
                fallback[key] = f"https://a.espncdn.com/i/teamlogos/soccer/500/{ex[f'{side}_id']}.png"
    fallback.update(explicit)
    return fallback


def _resolve_logo(ex, side, team_name, logos_map):
    return _logo_from_extra(ex, side) or logos_map.get(_norm_team(team_name), "")


def _extract_real_market_odds(closing_odds, raw_odds):
    """Estrae (mkt, sels, avg_prices) per 1X2 completo o ML completo da closing_odds_json (priorita')
    oppure da event_odds.odds_json filtrando solo bookmaker reali (!= EST_BOOK)."""
    if isinstance(closing_odds, dict):
        for cand_mkt, cand_sels in (("1X2", ("1", "X", "2")), ("ML", ("1", "2"))):
            md = closing_odds.get(cand_mkt)
            if not isinstance(md, dict):
                continue
            avg_prices = {}
            ok = True
            for s in cand_sels:
                entry = md.get(s)
                raw_o = entry.get("o") if isinstance(entry, dict) else entry
                try:
                    price = float(raw_o)
                except (TypeError, ValueError):
                    ok = False
                    break
                if price <= 1.0:
                    ok = False
                    break
                avg_prices[s] = price
            if ok:
                return cand_mkt, cand_sels, avg_prices
    if isinstance(raw_odds, dict):
        for cand_mkt, cand_sels in (("1X2", ("1", "X", "2")), ("ML", ("1", "2"))):
            md = raw_odds.get(cand_mkt)
            if not isinstance(md, dict):
                continue
            avg_prices = {}
            ok = True
            for s in cand_sels:
                books = md.get(s)
                if not isinstance(books, dict):
                    ok = False
                    break
                real_p = [float(p) for b, p in books.items() if b != EST_BOOK and p and float(p) > 1.0]
                if not real_p:
                    ok = False
                    break
                avg_prices[s] = sum(real_p) / len(real_p)
            if ok:
                return cand_mkt, cand_sels, avg_prices
    return None, None, None


def _random_benchmark(db):
    """Confronto base onesto: scommessa fissa da 10 € su un esito scelto in modo deterministico (pseudo-casuale)
    tra le partite finite con quote reali su tutti gli esiti di 1X2 o ML (da closing_odds_json o event_odds)."""
    if not _has(db, "events"):
        return None
    has_ev_odds = _has(db, "event_odds")
    if has_ev_odds:
        rows = db.q(
            """SELECT e.id, e.score_json, e.closing_odds_json, o.odds_json
               FROM events e LEFT JOIN event_odds o ON o.event_id = e.id
               WHERE e.status='finished' AND e.score_json IS NOT NULL AND e.score_json != ''
                 AND ((e.closing_odds_json IS NOT NULL AND e.closing_odds_json != '')
                      OR (o.odds_json IS NOT NULL AND o.odds_json != ''))"""
        )
    else:
        rows = db.q(
            """SELECT e.id, e.score_json, e.closing_odds_json, NULL AS odds_json
               FROM events e
               WHERE e.status='finished' AND e.score_json IS NOT NULL AND e.score_json != ''
                 AND e.closing_odds_json IS NOT NULL AND e.closing_odds_json != ''"""
        )
    n = won = lost = 0
    staked = returned = 0.0
    for r in rows:
        try:
            score = json.loads(r["score_json"] or "null")
            closing = json.loads(r["closing_odds_json"] or "null") if r["closing_odds_json"] else None
            raw = json.loads(r["odds_json"] or "null") if r["odds_json"] else None
        except (TypeError, ValueError):
            continue
        if not isinstance(score, dict):
            continue
        mkt, cand_sels, avg_prices = _extract_real_market_odds(closing, raw)
        if not mkt:
            continue
        pick = cand_sels[zlib.crc32(str(r["id"]).encode("utf-8")) % len(cand_sels)]
        res = settle_leg(mkt, pick, score)
        if res not in ("won", "lost"):
            continue
        n += 1
        staked += 10.0
        if res == "won":
            won += 1
            returned += 10.0 * avg_prices[pick]
        else:
            lost += 1
    if not n:
        return None
    return {
        "n": n,
        "won": won,
        "lost": lost,
        "roi": round(100.0 * (returned - staked) / staked, 2),
        "win_rate": round(100.0 * won / n, 1),
    }


def _odds_quality_summary(db):
    """Riepilogo schedine chiuse degli agenti: solo quote reali vs almeno una quota stimata."""
    out = {}
    for key, op in (("real", "NOT EXISTS"), ("estimated", "EXISTS")):
        r = db.one(
            f"""SELECT COUNT(*) AS n,
                       SUM(CASE WHEN {ESITO_SQL}='won' THEN 1 ELSE 0 END) AS won,
                       SUM(CASE WHEN {ESITO_SQL}='lost' THEN 1 ELSE 0 END) AS lost,
                       COALESCE(SUM(stake), 0) AS staked,
                       COALESCE(SUM(payout), 0) AS returned
                FROM slips s
                WHERE s.status!='pending'
                  AND {op} (SELECT 1 FROM legs l WHERE l.slip_id = s.id AND l.bookmaker = ?)""",
            (EST_BOOK,),
        ) or {}
        staked = float(r.get("staked") or 0.0)
        returned = float(r.get("returned") or 0.0)
        won = int(r.get("won") or 0)
        lost = int(r.get("lost") or 0)
        settled = won + lost
        out[key] = {
            "n": int(r.get("n") or 0),
            "roi": round(100.0 * (returned - staked) / staked, 2) if staked else 0.0,
            "win_rate": round(100.0 * won / settled, 1) if settled else 0.0,
        }
    return out


def state(engine):
    db = engine.db
    bots = db.q("SELECT b.* FROM bots b ORDER BY rowid")
    slip_agg = {
        r["bot_id"]: r
        for r in db.q(
            """SELECT bot_id,
                      COUNT(*) AS n,
                      SUM(CASE WHEN {e}='won' THEN 1 ELSE 0 END) AS won,
                      SUM(CASE WHEN {e}='lost' THEN 1 ELSE 0 END) AS lost,
                      SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
                      COALESCE(SUM(CASE WHEN status='pending' THEN stake ELSE 0 END), 0) AS at_risk,
                      COALESCE(SUM(CASE WHEN status!='pending' THEN stake ELSE 0 END), 0) AS staked,
                      COALESCE(SUM(CASE WHEN status!='pending' THEN payout ELSE 0 END), 0) AS returned,
                      COALESCE(MAX(payout), 0) AS best
               FROM slips GROUP BY bot_id""".format(e=ESITO_SQL)
        )
    }
    clv_agg = {
        r["bot_id"]: r
        for r in db.q(
            """SELECT s.bot_id,
                      AVG((l.odds * l.close_prob - 1.0) * 100.0) AS clv,
                      COUNT(*) AS clv_n
               FROM legs l JOIN slips s ON s.id=l.slip_id
               WHERE l.close_prob IS NOT NULL AND l.close_prob > 0
               GROUP BY s.bot_id"""
        )
    }
    from .strategies import ALL_BOTS
    sports_by_bot = {b.id: list(getattr(b, "sports", ("soccer",))) for b in ALL_BOTS}
    for b in bots:
        sa = slip_agg.get(b["id"]) or {}
        ca = clv_agg.get(b["id"]) or {}
        b["sports"] = sports_by_bot.get(b["id"], ["soccer"])
        b["n"] = sa.get("n") or 0
        b["won"] = sa.get("won") or 0
        b["lost"] = sa.get("lost") or 0
        b["settled"] = b["won"] + b["lost"]
        b["win_rate"] = round(100.0 * b["won"] / b["settled"], 1) if b["settled"] else 0.0
        b["pending"] = sa.get("pending") or 0
        b["at_risk"] = sa.get("at_risk") or 0
        b["staked"] = sa.get("staked") or 0
        b["returned"] = sa.get("returned") or 0
        b["best"] = sa.get("best") or 0
        b["clv"] = round(ca["clv"], 2) if ca.get("clv") is not None else None
        b["clv_n"] = ca.get("clv_n") or 0
        b["equity"] = round(b["bankroll"] + b["at_risk"], 2)
        b["profit"] = round(b["returned"] - b["staked"], 2)
        b["roi"] = round(100 * b["profit"] / b["staked"], 2) if b["staked"] else 0.0
    period_bots = {}
    for days in (7, 30):
        rows_p = db.q(
            f"""SELECT bot_id,
                       SUM(CASE WHEN {ESITO_SQL}='won' THEN 1 ELSE 0 END) AS won,
                       SUM(CASE WHEN {ESITO_SQL}='lost' THEN 1 ELSE 0 END) AS lost,
                       COALESCE(SUM(CASE WHEN status!='pending' THEN stake ELSE 0 END), 0) AS staked,
                       COALESCE(SUM(CASE WHEN status!='pending' THEN payout ELSE 0 END), 0) AS returned
                FROM slips
                WHERE status!='pending' AND datetime(settled_at) >= datetime('now', ?)
                GROUP BY bot_id""",
            (f"-{days} days",),
        )
        period_bots[str(days)] = [
            {
                "id": r["bot_id"],
                "won": int(r["won"] or 0),
                "lost": int(r["lost"] or 0),
                "staked": round(float(r["staked"] or 0.0), 2),
                "returned": round(float(r["returned"] or 0.0), 2),
                "profit": round(float(r["returned"] or 0.0) - float(r["staked"] or 0.0), 2),
            }
            for r in rows_p
        ]
    return {
        "mode": engine.provider.name, "mode_label": engine.provider.label,
        "clock": engine.provider.clock_label(), "running": engine.running,
        "tick_seconds": engine.tick_seconds, "ticks": engine.ticks,
        "error": engine.last_error, "provider": engine.provider.status(),
        "ai_status": db.get_meta("ai_status"),
        "decision_status": db.get_meta("decision_status"),
        "esperto_status": db.get_meta("esperto_status"),
        "intel_status": db.get_meta("intel_status"),
        "intel_count": db.one("SELECT COUNT(*) AS n FROM intel")["n"] if _has(db, "intel") else 0,
        "decision_count": db.one("SELECT COUNT(*) AS n FROM decisions")["n"] if _has(db, "decisions") else 0,
        "dossier_count": db.one("SELECT COUNT(*) AS n FROM dossiers")["n"] if _has(db, "dossiers") else 0,
        "core_leagues_count": len(CORE_LEAGUES),
        "intel_cal": learning.intel_calibration(db) if _has(db, "intel") else {"samples": 0, "hits": 0, "hit_rate": None, "scale": 1.0},
        "decision_cal": learning.decision_calibration(db),
        "open_events": db.one("SELECT COUNT(*) AS n FROM events WHERE status='open'")["n"],
        "bots": bots,
        "period_bots": period_bots,
        "random_benchmark": _random_benchmark(db),
        "slips": db.one("SELECT COUNT(*) AS n FROM slips")["n"],
        "legs": db.one("SELECT COUNT(*) AS n FROM legs")["n"],
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


def _has(db, table):
    return bool(db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)))


def _history_points(rows, limit=400):
    """Punti del grafico: di ogni tratto in cui il saldo non cambia bastano il primo e l'ultimo (la linea e' identica).
    I saldi cambiano di rado, i giri sono uno ogni 15 minuti: senza questo il file era venti volte piu' grande."""
    pts = [r for i, r in enumerate(rows)
           if i in (0, len(rows) - 1) or r["equity"] != rows[i - 1]["equity"] or r["equity"] != rows[i + 1]["equity"]]
    step = -(-len(pts) // limit) or 1
    out = pts[::step]
    if pts and out[-1] is not pts[-1]:
        out.append(pts[-1])
    return out


def history(engine):
    out = {}
    for b in engine.db.q("SELECT id FROM bots"):
        rows = engine.db.q("SELECT ts, equity FROM history WHERE bot_id=? ORDER BY rowid", (b["id"],))
        out[b["id"]] = [[r["ts"], r["equity"]] for r in _history_points(rows)]
    return out


def slips(engine, bot="", status="", limit=40, logos_map=None):
    db = engine.db
    where, args = [], []
    if bot:
        where.append("s.bot_id=?")
        args.append(bot)
    if status:
        where.append("s.status=?")
        args.append(status)
    sql = ("SELECT s.*, b.name AS bot_name, p.post, p.reaction FROM slips s JOIN bots b ON b.id=s.bot_id "
           "LEFT JOIN slip_posts p ON p.slip_id=s.id "
           + ("WHERE " + " AND ".join(where) if where else "")
           + " ORDER BY s.id DESC LIMIT ?")
    rows = db.q(sql, args + [int(limit)])
    if rows:
        logos_map = logos_map if logos_map is not None else _team_logos_map(db)
        id_list = [r["id"] for r in rows]
        marks = ",".join("?" * len(id_list))
        dos_join = "LEFT JOIN dossiers d ON d.event_id=l.event_id" if _has(db, "dossiers") else ""
        dos_sel = ", d.data AS dossier" if _has(db, "dossiers") else ""
        legs = db.q(f"""SELECT l.*, e.league, e.country, e.home, e.away, e.kickoff, e.score_json, e.extra_json,
                               i.data AS intel{dos_sel}
                        FROM legs l LEFT JOIN events e ON e.id=l.event_id
                        LEFT JOIN intel i ON i.event_id=l.event_id {dos_join}
                        WHERE l.slip_id IN ({marks}) ORDER BY l.id""", id_list)
        by = {}
        for l in legs:
            l["market_label"] = market_label(l["market"])
            l["estimated"] = l["bookmaker"] == EST_BOOK
            l["score"] = json.loads(l.pop("score_json") or "null")
            ex = json.loads(l.pop("extra_json") or "null") or {}
            l["sport"] = ex.get("sport") or "soccer"
            l["espn_id"] = ex.get("espn_id") or (l["event_id"].replace("espn-", "") if str(l.get("event_id", "")).startswith("espn-") else "")
            l["home_logo"] = _resolve_logo(ex, "home", l.get("home"), logos_map)
            l["away_logo"] = _resolve_logo(ex, "away", l.get("away"), logos_map)
            l["clv"] = round((l["odds"] * l["close_prob"] - 1) * 100, 1) if l.get("close_prob") else None
            it = json.loads(l.pop("intel") or "null")
            dos = json.loads(l.pop("dossier", None) or "null") or {}
            l["news"] = it.get("sintesi") if it and it.get("sintesi") else None
            l["notizie"] = (it or {}).get("notizie_chiave") or []
            l["titoli"] = (it or {}).get("titoli") or []
            l["home_form"] = (dos.get("home_stats") or {}).get("form5") or ex.get("home_form") or ""
            l["away_form"] = (dos.get("away_stats") or {}).get("form5") or ex.get("away_form") or ""
            l["home_rank"] = (dos.get("rank_home") or {}).get("rank")
            l["away_rank"] = (dos.get("rank_away") or {}).get("rank")
            l["assenze_casa"] = (it or {}).get("assenze_casa") or dos.get("injuries_home") or []
            l["assenze_ospite"] = (it or {}).get("assenze_ospite") or dos.get("injuries_away") or []
            l["has_dossier"] = bool(dos or it)
            by.setdefault(l["slip_id"], []).append(l)
        for r in rows:
            r["legs"] = by.get(r["id"], [])
            sys_raw = r.pop("system_json", None)
            r["system"] = json.loads(sys_raw) if sys_raw else None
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
                   GROUP BY e.country, e.league ORDER BY slips DESC""")


def bot_detail(engine, bot_id, bot_state=None, logos_map=None):
    """Storico completo di un portafoglio."""
    db = engine.db
    st = bot_state if bot_state is not None else next((b for b in state(engine)["bots"] if b["id"] == bot_id), None)
    if not st:
        return {"error": "portafoglio non trovato"}
    rows = db.q("SELECT ts, equity FROM history WHERE bot_id=? ORDER BY rowid", (bot_id,))
    step = max(1, len(rows) // 600)
    eq = rows[::step]
    if rows and eq[-1] is not rows[-1]:
        eq.append(rows[-1])
    daily = db.q(f"""SELECT substr(settled_at,1,10) AS day, COUNT(*) AS n, SUM({ESITO_SQL}='won') AS won,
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
    done = db.q(f"SELECT {ESITO_SQL} AS status FROM slips WHERE bot_id=? AND {ESITO_SQL} IN ('won','lost') "
                "ORDER BY settled_at DESC, id DESC", (bot_id,))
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
            "decision_cal": learning.decision_calibration(db) if bot_id == "decision" else None,
            "tournament": learning.model_tournament(db) if bot_id == "ottimizza" else None,
            "slips": slips(engine, bot=bot_id, limit=500, logos_map=logos_map)}


def intel_feed(engine, limit=40, logos_map=None):
    """Notizie, social e Dossier analizzati per le partite ancora aperte, con eventuali giocate collegate."""
    db = engine.db
    if not _has(db, "intel"):
        return []
    dos_join = "LEFT JOIN dossiers d ON d.event_id=i.event_id" if _has(db, "dossiers") else ""
    dos_sel = ", d.data AS dossier" if _has(db, "dossiers") else ""
    dec_join = "LEFT JOIN decisions dc ON dc.event_id=i.event_id" if _has(db, "decisions") else ""
    dec_sel = ", dc.data AS decision_data" if _has(db, "decisions") else ""
    rows = db.q(
        f"""SELECT i.event_id, i.at, i.data, e.home, e.away, e.league, e.country, e.kickoff, e.extra_json{dos_sel}{dec_sel}
            FROM intel i JOIN events e ON e.id=i.event_id {dos_join} {dec_join}
            WHERE e.status='open'""")
    if not rows:
        return []
    logos_map = logos_map if logos_map is not None else _team_logos_map(db)
    marks = ",".join("?" * len(rows))
    bets_rows = db.q(
        f"""SELECT l.event_id, s.bot_id, s.id AS slip_id, b.name AS bot_name, l.market, l.selection, l.odds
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
            "bot_id": br["bot_id"], "bot_name": br["bot_name"], "slip_id": br["slip_id"],
            "market": br["market"], "selection": br["selection"], "odds": br["odds"],
        })
    out = []
    from . import decision_agent
    dcal = learning.decision_calibration(db) if _has(db, "decisions") else {}
    for r in rows:
        d = json.loads(r["data"] or "{}")
        dos = json.loads(r.get("dossier") or "null") or {}
        dec = json.loads(r.get("decision_data") or "null")
        if dec:
            dec = decision_agent.apply_calibration(dec, dcal)  # le probabilita' corrette, come le usano gli agenti
        ex = json.loads(r.get("extra_json") or "null") or {}
        bets = by_ev.get(r["event_id"], [])
        ic = float(d.get("impatto_casa") or 0)
        ig = float(d.get("impatto_gol") or 0)
        conf = float(d.get("fiducia") or 0)
        score = abs(ic) + abs(ig) * 12.0 + (3.0 if bets else 0.0)
        hs = dos.get("home_stats") or {}
        aws = dos.get("away_stats") or {}
        out.append({
            "_score": score,
            "event_id": r["event_id"],
            "espn_id": ex.get("espn_id") or dos.get("espn_id") or r["event_id"].replace("espn-", ""),
            "home_logo": _resolve_logo(ex, "home", r["home"], logos_map),
            "away_logo": _resolve_logo(ex, "away", r["away"], logos_map),
            "home": r["home"], "away": r["away"],
            "league": r["league"], "country": r["country"], "kickoff": r["kickoff"],
            "analyzed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(r["at"])),
            "impatto_casa": ic, "impatto_gol": ig, "fiducia": conf,
            "sintesi": d.get("sintesi", ""), "notizie_chiave": d.get("notizie_chiave") or [],
            "titoli": d.get("titoli") or [],
            "assenze_casa": d.get("assenze_casa") or dos.get("injuries_home") or [],
            "assenze_ospite": d.get("assenze_ospite") or dos.get("injuries_away") or [],
            "sconsigliato_su": d.get("sconsigliato_su") or [],
            "consiglio_mercato": d.get("consiglio_mercato") or "",
            "home_form": hs.get("form5") or ex.get("home_form") or "",
            "away_form": aws.get("form5") or ex.get("away_form") or "",
            "rank_home": dos.get("rank_home"),
            "rank_away": dos.get("rank_away"),
            "model_lh": dos.get("model_lh"),
            "model_la": dos.get("model_la"),
            "h2h": dos.get("h2h"),
            "flags": dos.get("flags") or [],
            "weather": dos.get("weather"),
            "similar_matches": dos.get("similar_matches"),
            "decision": {
                "probs": {"1X2": (dec.get("probs") or {}).get("1X2"), "OU2.5": (dec.get("probs") or {}).get("OU2.5"), "GGNG": (dec.get("probs") or {}).get("GGNG")},
                "checks": dec.get("checks") or {},
            } if dec else None,
            "fonti": d.get("fonti", 0), "bets": bets,
        })
    out.sort(key=lambda x: (x["_score"], x["fiducia"]), reverse=True)
    for x in out:
        x.pop("_score", None)
    return out[:int(limit)]


PLAY_MARKETS = ("1X2", "ML", "DC", "DNB", "OU1.5", "OU2.5", "OU3.5", "GGNG", "MG", "HT1X2", "SCORER")


def _catalog_markets():
    """Tutti i mercati giocabili, nell'ordine della dashboard: prima i principali, poi tutti gli altri."""
    from .markets import MARKETS
    rest = [m for m in MARKETS if m not in PLAY_MARKETS]
    return list(PLAY_MARKETS) + rest
TOP_LEAGUES = {"700", "740", "730", "720", "710", "775", "776", "20296", "715", "725", "3907", "3911",
               "770", "760", "630", "3931", "3914", "3921", "3927", "3918", "3954", "3901", "3955",
               "nba", "euroleague", "eurocup", "ncaab", "wnba", "nbl", "fiba", "atp", "wta"}


def events_catalog(engine, logos_map=None):
    """Palinsesto delle partite future giocabili (Calcio + Basket + Tennis) con migliore quota per esito."""
    from datetime import datetime, timedelta, timezone
    db = engine.db
    intel_ids = {r["event_id"] for r in db.q("SELECT event_id FROM intel")} if _has(db, "intel") else set()
    dec_ids = {r["event_id"] for r in db.q("SELECT event_id FROM decisions")} if _has(db, "decisions") else set()
    dos_map = {}
    if _has(db, "dossiers"):
        for r in db.q("SELECT event_id, data FROM dossiers"):
            dos_map[r["event_id"]] = json.loads(r["data"] or "{}")
    cutoff = (datetime.now(timezone.utc) + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M")
    events = [
        ev for ev in db.open_events()
        if (ev.get("kickoff") or "")[:16] > cutoff and ("1X2" in (ev.get("odds") or {}) or "ML" in (ev.get("odds") or {}))
    ]
    events.sort(key=lambda ev: ((ev.get("kickoff") or "")[:10], 0 if ev.get("league_key") in TOP_LEAGUES else 1, ev.get("kickoff") or ""))
    logos_map = logos_map if logos_map is not None else _team_logos_map(db)
    out = []
    all_mkts = _catalog_markets()
    base_mkts = set(all_mkts)
    used_mkts = set(all_mkts)
    for ev in events:
        ev_odds = ev.get("odds") or {}
        ex = ev.get("extra") or {}
        sc_meta = ex.get("scorers") or {}
        mkts = {}
        # Include sia i mercati standard sia linee dinamiche Basket/Tennis (es. AH-4.5, OU224.5) senza mutare base_mkts
        order_mkts = list(all_mkts) + [m for m in ev_odds if m not in base_mkts]
        for mkt in order_mkts:
            sels = ev_odds.get(mkt)
            if not sels:
                continue
            packed = {}
            for sel, books in sels.items():
                if not books:
                    continue
                book, price = max(books.items(), key=lambda kv: kv[1])
                if price and price > 1.0:
                    entry = {"o": round(float(price), 2), "b": book, "e": (book == EST_BOOK)}
                    if mkt == "SCORER":
                        si = sc_meta.get(sel) or {}
                        if si.get("side") in ("home", "away"):
                            entry["sd"] = "H" if si["side"] == "home" else "A"
                        if si.get("xi"):
                            entry["xi"] = True
                    packed[sel] = entry
            if packed:
                mkts[mkt] = packed
                used_mkts.add(mkt)
        if "1X2" not in mkts and "ML" not in mkts:
            continue
        dos = dos_map.get(ev["id"]) or {}
        sp = ev.get("sport") or ex.get("sport") or "soccer"
        out.append({
            "id": ev["id"],
            "sport": sp,
            "espn_id": ex.get("espn_id") or dos.get("espn_id") or ev["id"].replace("espn-", ""),
            "home_logo": _resolve_logo(ex, "home", ev["home"], logos_map),
            "away_logo": _resolve_logo(ex, "away", ev["away"], logos_map),
            "league_key": ev.get("league_key", ""),
            "league": ev["league"], "country": ev.get("country", ""),
            "home": ev["home"], "away": ev["away"], "kickoff": ev["kickoff"],
            "has_intel": ev["id"] in intel_ids,
            "has_decision": ev["id"] in dec_ids,
            "has_dossier": ev["id"] in dos_map,
            "is_core": ev.get("league_key") in CORE_LEAGUES or sp in ("basketball", "tennis"),
            "home_form": (dos.get("home_stats") or {}).get("form5") or ex.get("home_form") or "",
            "away_form": (dos.get("away_stats") or {}).get("form5") or ex.get("away_form") or "",
            "home_rank": (dos.get("rank_home") or {}).get("rank") or ex.get("home_rank"),
            "away_rank": (dos.get("rank_away") or {}).get("rank") or ex.get("away_rank"),
            "weather": dos.get("weather"),
            "odds": mkts,
        })
    return {"labels": {m: market_label(m) for m in used_mkts}, "events": out}


def _slim_decision_for_public(dec):
    """Mantiene i campi usati dal frontend/Check IA scartando snap e debug interni."""
    if not isinstance(dec, dict):
        return None
    views = {}
    for vn, v in (dec.get("views") or {}).items():
        if not isinstance(v, dict) or not isinstance(v.get("probs"), dict):
            continue
        vp = {m: v["probs"][m] for m in ("1X2", "OU2.5", "GGNG") if v["probs"].get(m)}
        if vp:
            views[vn] = {"probs": vp}
    out = {
        "model": dec.get("model"),
        "top_1x2": dec.get("top_1x2"),
        "probs": dec.get("probs"),
        "conf": dec.get("conf"),
        "checks": dec.get("checks"),
    }
    if views:
        out["views"] = views
    return out


def dossiers_map(engine, logos_map=None):
    """Mappa completa {event_id: dossier + intel + giocate} per modale Dossier e vista Live."""
    from . import decision_agent
    db = engine.db
    intel_rows = {r["event_id"]: json.loads(r["data"] or "{}") for r in db.q("SELECT event_id, data FROM intel")} if _has(db, "intel") else {}
    dos_rows = {r["event_id"]: json.loads(r["data"] or "{}") for r in db.q("SELECT event_id, data FROM dossiers")} if _has(db, "dossiers") else {}
    dec_rows = {r["event_id"]: json.loads(r["data"] or "{}") for r in db.q("SELECT event_id, data FROM decisions")} if _has(db, "decisions") else {}
    all_ids = set(intel_rows) | set(dos_rows) | set(dec_rows)
    if not all_ids:
        return {}
    logos_map = logos_map if logos_map is not None else _team_logos_map(db)
    dcal = learning.decision_calibration(db) if dec_rows else {}
    marks = ",".join("?" * len(all_ids))
    ev_rows = {r["id"]: r for r in db.q(f"SELECT id, home, away, league, country, kickoff, status, extra_json FROM events WHERE id IN ({marks})", list(all_ids))}
    cutoff_past = (datetime.now(timezone.utc) - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M")
    keep_ids = [
        eid for eid, ev in ev_rows.items()
        if ev.get("status") == "open" or (ev.get("kickoff") or "")[:16] >= cutoff_past
    ]
    if not keep_ids:
        return {}
    kmarks = ",".join("?" * len(keep_ids))
    bets_by_ev = {}
    for br in db.q(f"""SELECT l.event_id, s.bot_id, s.id AS slip_id, b.name AS bot_name, l.market, l.selection, l.odds, l.status, s.note
                        FROM legs l JOIN slips s ON s.id=l.slip_id JOIN bots b ON b.id=s.bot_id
                        WHERE l.event_id IN ({kmarks}) ORDER BY s.id DESC""", keep_ids):
        bets_by_ev.setdefault(br["event_id"], []).append({
            "bot_id": br["bot_id"], "bot_name": br["bot_name"], "slip_id": br["slip_id"],
            "market": br["market"], "selection": br["selection"],
            "odds": br["odds"], "status": br["status"], "note": br["note"] or "",
        })
    out = {}
    for eid in keep_ids:
        ev = ev_rows[eid]
        dos = dos_rows.get(eid) or {}
        it = intel_rows.get(eid) or {}
        dec = dec_rows.get(eid) or None
        if dec:
            dec = _slim_decision_for_public(decision_agent.apply_calibration(dec, dcal))
        ex = json.loads(ev.get("extra_json") or "null") or {}
        out[eid] = {
            **dos,
            "event_id": eid,
            "home_logo": _resolve_logo(ex, "home", ev["home"], logos_map),
            "away_logo": _resolve_logo(ex, "away", ev["away"], logos_map),
            "home": ev["home"], "away": ev["away"],
            "league": ev["league"], "country": ev["country"],
            "kickoff": ev["kickoff"], "status": ev["status"],
            "intel": it or None,
            "decision": dec,
            "bets": bets_by_ev.get(eid, []),
        }
    return out


_CHAT_MKTS = (
    "1X2", "ML", "DC", "DNB", "OU1.5", "OU2.5", "OU3.5", "OU4.5", "GGNG", "MG", "COMBO",
    "HT1X2", "HTOU0.5", "HTOU1.5", "HOU0.5", "AOU0.5", "HOU1.5", "AOU1.5",
    "AH-0.5", "AH+0.5", "AH-1.5", "AH+1.5", "AH-2.5", "AH+2.5", "PD", "CS", "SCORER",
)


def chat_context(engine, st=None, sl=None, intl=None, cat=None, dos_map=None):
    """Contesto compatto in un solo file (data/chat_context.json) per la chat Leo su Supabase."""
    st = st if st is not None else state(engine)
    sl = sl if sl is not None else slips(engine, limit=100)
    intl = intl if intl is not None else intel_feed(engine)
    cat = cat if cat is not None else events_catalog(engine)
    dos_map = dos_map if dos_map is not None else dossiers_map(engine)

    chat_state = {
        "bots": [
            {
                "id": b.get("id"), "name": b.get("name"), "equity": b.get("equity"),
                "bankroll": b.get("bankroll"), "roi": b.get("roi"),
                "won": b.get("won"), "lost": b.get("lost"), "pending": b.get("pending"),
            }
            for b in (st.get("bots") or [])
        ]
    }
    chat_slips = [
        {
            "id": s.get("id"), "bot_id": s.get("bot_id"), "bot_name": s.get("bot_name"),
            "status": s.get("status"), "stake": s.get("stake"), "payout": s.get("payout"),
            "total_odds": s.get("total_odds"),
            "legs": [
                {"home": l.get("home"), "away": l.get("away"), "market": l.get("market"),
                 "selection": l.get("selection"), "odds": l.get("odds")}
                for l in (s.get("legs") or [])[:6]
            ],
        }
        for s in (sl or [])[:80]
    ]
    mkt_set = set(_CHAT_MKTS)
    chat_events = []
    playable_ids = set()
    for ev in (cat.get("events") or []):
        eid = ev.get("id")
        if not eid:
            continue
        playable_ids.add(eid)
        odds = {}
        sp = ev.get("sport") or "soccer"
        for mk, sels in (ev.get("odds") or {}).items():
            if not isinstance(sels, dict):
                continue
            if mk not in mkt_set and not (sp in ("basketball", "tennis") and mk.startswith(("AH", "OU"))):
                continue
            if mk == "SCORER" and len(sels) > 10:
                top_sc = sorted(sels.items(), key=lambda kv: float((kv[1] or {}).get("o") or 99))[:10]
                odds[mk] = dict(top_sc)
            else:
                odds[mk] = sels
        chat_events.append({
            "id": eid, "sport": sp, "home": ev.get("home"), "away": ev.get("away"),
            "league": ev.get("league"), "country": ev.get("country"),
            "kickoff": ev.get("kickoff"), "odds": odds,
        })

    chat_dossiers = {}
    for eid in playable_ids:
        d = dos_map.get(eid)
        if not isinstance(d, dict):
            continue
        it = d.get("intel") if isinstance(d.get("intel"), dict) else None
        dec = d.get("decision") if isinstance(d.get("decision"), dict) else None
        slim_dos = {
            "home": d.get("home"), "away": d.get("away"), "league": d.get("league"),
            "rank_home": d.get("rank_home"), "rank_away": d.get("rank_away"),
            "espn_form_home": d.get("espn_form_home"), "espn_form_away": d.get("espn_form_away"),
            "h2h": d.get("h2h"), "weather": d.get("weather"), "flags": d.get("flags") or [],
            "injuries_home": d.get("injuries_home") or [],
            "injuries_away": d.get("injuries_away") or [],
            "missing_scorers_home": d.get("missing_scorers_home") or [],
            "missing_scorers_away": d.get("missing_scorers_away") or [],
            "missing_goal_share_home": d.get("missing_goal_share_home") or 0.0,
            "missing_goal_share_away": d.get("missing_goal_share_away") or 0.0,
        }
        hs = d.get("home_stats") or {}
        aws = d.get("away_stats") or {}
        hs_slim = {k: hs[k] for k in ("form5", "xgf5", "xga5", "xpts_diff") if hs.get(k) is not None}
        as_slim = {k: aws[k] for k in ("form5", "xgf5", "xga5", "xpts_diff") if aws.get(k) is not None}
        if hs_slim:
            slim_dos["home_stats"] = hs_slim
        if as_slim:
            slim_dos["away_stats"] = as_slim
        if isinstance(d.get("clubelo"), dict):
            slim_dos["clubelo"] = d["clubelo"]
        if dec:
            dp = dec.get("probs") or {}
            slim_dos["decision"] = {
                "probs": {k: dp[k] for k in ("1X2", "ML") if dp.get(k)},
                "checks": {"trap_prob": (dec.get("checks") or {}).get("trap_prob")},
            }
        bets = d.get("bets") or []
        if bets:
            slim_dos["bets"] = [
                {"bot_id": b.get("bot_id"), "bot_name": b.get("bot_name"),
                 "market": b.get("market"), "selection": b.get("selection")}
                for b in bets[:6]
            ]
        if it:
            slim_dos["intel"] = {
                "sintesi": it.get("sintesi"),
                "assenze_casa": it.get("assenze_casa") or [],
                "assenze_ospite": it.get("assenze_ospite") or [],
                "consiglio_mercato": it.get("consiglio_mercato") or "",
            }
        chat_dossiers[eid] = slim_dos

    chat_models = {}
    try:
        from . import model_rank
        chat_models = model_rank.chat_models_config(engine.db)
    except Exception:
        chat_models = {}

    return {
        "state": chat_state,
        "slips": chat_slips,
        "intel": intl or [],
        "events": chat_events,
        "labels": cat.get("labels") or {},
        "dossiers": chat_dossiers,
        "chat_models": chat_models,
    }


def social_feed(engine):
    """Post di aggiornamento, commenti, risposte e condivisioni degli agenti."""
    from . import social
    return social.feed(engine.db)


def agent_follows(engine):
    """Chi seguono gli agenti (altri agenti e persone)."""
    from . import social
    return social.follows_export(engine.db)


_BOT_KEYS = ("bot_id", "bot", "author", "follower", "target", "to")


def _scrub_bots(obj, hidden, scrub_dict_keys=False):
    """Toglie dai dati pubblicati tutto cio' che riguarda gli agenti nascosti dalla dashboard:
    elementi di liste con bot_id/autore/follower/id nascosto e, solo dove richiesto (es. history.json),
    chiavi di dizionari col loro id (senza toccare chiavi come 'decision' nei dossier!)."""
    def about_hidden(x):
        if not isinstance(x, dict):
            return False
        ref = x.get("ref") if isinstance(x.get("ref"), dict) else {}
        if any(str(d.get(k)) in hidden for d in (x, ref) for k in _BOT_KEYS if d.get(k) is not None):
            return True
        if "id" in x and str(x.get("id")) in hidden and any(k in x for k in ("roi", "win_rate", "equity", "staked", "profit")):
            return True
        # commenti e reazioni sotto i post di un agente nascosto (post_key "agente:123")
        parts = str(x.get("post_key") or "").split(":")
        return bool(parts) and (parts[0] in hidden or (len(parts) > 2 and parts[0] in ("st", "upd") and parts[1] in hidden))

    if isinstance(obj, list):
        return [_scrub_bots(x, hidden, scrub_dict_keys=scrub_dict_keys) for x in obj if not about_hidden(x)]
    if isinstance(obj, dict):
        return {k: _scrub_bots(v, hidden, scrub_dict_keys=scrub_dict_keys)
                for k, v in obj.items() if not (scrub_dict_keys and str(k) in hidden)}
    return obj


def calibration(engine):
    """Dati trasparenti di calibrazione modelli, torneo log-loss, CLV dei bot e copertura xG."""
    db = engine.db
    dcal = learning.decision_calibration(db)
    ical = learning.intel_calibration(db)
    tourney = learning.model_tournament(db)
    st = state(engine)
    bots_clv = []
    for b in st.get("bots") or []:
        if b.get("settled", 0) == 0 and b.get("pending", 0) == 0:
            continue
        bots_clv.append({
            "id": b["id"],
            "name": b["name"],
            "roi": b.get("roi", 0.0),
            "win_rate": b.get("win_rate", 0.0),
            "settled": b.get("settled", 0),
            "clv": b.get("clv"),
            "clv_n": b.get("clv_n", 0),
        })
    bots_clv.sort(key=lambda x: (x["clv"] is None, -(x["clv"] or 0.0), -(x["roi"] or 0.0)))
    xg_stats = {"total_results": 0, "with_xg": 0, "with_sot": 0}
    if _has(db, "results"):
        try:
            r = db.one("""SELECT COUNT(*) AS tot,
                                 SUM(CASE WHEN xg_h IS NOT NULL AND xg_h >= 0 THEN 1 ELSE 0 END) AS xg,
                                 SUM(CASE WHEN sot_h IS NOT NULL AND sot_h >= 0 THEN 1 ELSE 0 END) AS sot
                          FROM results""")
            if r:
                xg_stats = {
                    "total_results": int(r.get("tot") or 0),
                    "with_xg": int(r.get("xg") or 0),
                    "with_sot": int(r.get("sot") or 0),
                }
        except Exception as _ign:
            ignored("api.calibration", _ign)
    return {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tournament": tourney,
        "decision_cal": {
            "samples": dcal.get("samples", 0),
            "evaluated_total": dcal.get("evaluated_total", 0),
            "brier_decision": dcal.get("brier_decision"),
            "brier_calibrated": dcal.get("brier_calibrated"),
            "brier_market": dcal.get("brier_market"),
            "brier_dixon": dcal.get("brier_dixon"),
            "brier_blend": dcal.get("brier_blend"),
            "logloss_decision": dcal.get("logloss_decision"),
            "logloss_calibrated": dcal.get("logloss_calibrated"),
            "logloss_market": dcal.get("logloss_market"),
            "beats_market_pct": dcal.get("beats_market_pct"),
            "blend_weight": dcal.get("blend_weight"),
            "bins": dcal.get("bins") or [],
            "views": dcal.get("views") or {},
            "note": dcal.get("note") or "",
        },
        "intel_cal": ical,
        "bots_clv": bots_clv,
        "xg_stats": xg_stats,
        "odds_quality": _odds_quality_summary(db),
    }


def _slim_settled_slips(sl_list):
    """Riduce il peso JSON delle schedine chiuse rimuovendo campi intel pesanti non usati in storico."""
    drop_keys = ("titoli", "notizie", "assenze_casa", "assenze_ospite")
    out = []
    for s in sl_list:
        if s.get("status") == "pending":
            out.append(s)
            continue
        sc = dict(s)
        legs = []
        for lg in s.get("legs") or []:
            lc = {k: v for k, v in lg.items() if k not in drop_keys}
            if isinstance(lc.get("news"), str) and len(lc["news"]) > 160:
                lc["news"] = lc["news"][:157] + "..."
            legs.append(lc)
        sc["legs"] = legs
        out.append(sc)
    return out


# Campi che dipendono dalla partita e non dalla singola giocata
_LEG_MATCH_KEYS = ("league", "country", "home", "away", "kickoff", "score", "sport", "espn_id", "home_logo", "away_logo",
                   "news", "notizie", "titoli", "home_form", "away_form", "home_rank", "away_rank",
                   "assenze_casa", "assenze_ospite", "has_dossier")


def compact_slips(sl_list):
    """Le stesse schedine con i dati di ogni partita scritti una volta sola: {"events": {id: ...}, "slips": [...]}.
    Il sito le ricompone (unpackSlips in 12-avvio-admin.js). Se una giocata ha un dato diverso, lo tiene per se'."""
    events, out = {}, []
    for s in sl_list:
        legs = []
        for lg in s.get("legs") or []:
            eid = lg.get("event_id")
            shared = {k: lg[k] for k in _LEG_MATCH_KEYS if k in lg}
            base = events.setdefault(eid, shared)
            leg = {k: v for k, v in lg.items() if k not in _LEG_MATCH_KEYS and k != "slip_id"}
            leg.update({k: v for k, v in shared.items() if k not in base or base[k] != v})
            missing = [k for k in base if k not in lg]
            if missing:
                leg["_no"] = missing
            legs.append(leg)
        out.append({**s, "legs": legs})
    return {"events": events, "slips": out}


def export_static(engine, out_dir, slips_limit=140):
    """Scrive i file JSON letti dalla dashboard pubblicata (GitHub Pages)."""
    import os
    os.makedirs(out_dir, exist_ok=True)
    st = state(engine)
    logos_map = _team_logos_map(engine.db)
    bots_by_id = {b["id"]: b for b in st.get("bots") or []}
    all_sl = slips(engine, limit=max(int(slips_limit), 240), logos_map=logos_map)
    sl_slim = _slim_settled_slips(all_sl)
    sl_data = sl_slim[: int(slips_limit)]
    sl_archive = sl_slim[int(slips_limit):] if len(sl_slim) > int(slips_limit) else []
    intl_data = intel_feed(engine, logos_map=logos_map)
    cat_data = events_catalog(engine, logos_map=logos_map)
    dos_data = dossiers_map(engine, logos_map=logos_map)
    cal_data = calibration(engine)
    files = {"state.json": st, "history.json": history(engine),
             "slips.json": sl_data, "markets.json": markets(engine),
             "leagues.json": leagues(engine), "intel.json": intl_data,
             "events.json": cat_data,
             "dossiers.json": dos_data,
             "calibration.json": cal_data,
             "chat_context.json": chat_context(engine, st=st, sl=sl_data, intl=intl_data, cat=cat_data, dos_map=dos_data),
             "social.json": social_feed(engine),
             "follows.json": agent_follows(engine)}
    if sl_archive:
        files["slips_archive.json"] = sl_archive
    try:
        from . import usage
        hidden = usage.bots_hidden()
    except Exception:
        hidden = set()
    for b in engine.db.q("SELECT id FROM bots"):
        if b["id"] in hidden:
            path = os.path.join(out_dir, f"bot_{b['id']}.json")
            if os.path.exists(path):
                os.remove(path)
            continue
        files[f"bot_{b['id']}.json"] = bot_detail(engine, b["id"], bot_state=bots_by_id.get(b["id"]), logos_map=logos_map)
    if hidden:
        st["bots"] = [b for b in st.get("bots") or [] if str(b.get("id")) not in hidden]
        cc_bots = (files.get("chat_context.json") or {}).get("state", {}).get("bots")
        if isinstance(cc_bots, list):
            files["chat_context.json"]["state"]["bots"] = [b for b in cc_bots if str(b.get("id")) not in hidden]
        files = {
            name: (data if name.startswith("bot_") else _scrub_bots(data, hidden, scrub_dict_keys=(name == "history.json")))
            for name, data in files.items()
        }
    # slips.json resta per la chat Leo, la dashboard admin e le app aperte da prima; il sito legge la versione compatta
    files["slips_compact.json"] = compact_slips(files["slips.json"])
    for name, data in files.items():
        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return st
