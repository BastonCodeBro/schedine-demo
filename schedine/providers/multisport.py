"""Provider gratuito multi-sport via ESPN (Basket NBA/NCAAB + Tennis ATP/WTA).

Nessuna API key richiesta: legge gli scoreboard pubblici ESPN per calendario, quote ESPN BET,
stato fisico/infortuni NBA, BPI predictor, back-to-back e risultati finali per la refertazione.
"""
import json
import math
import re
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from ..markets import EST_BOOK, EST_MARGIN, consensus_probabilities
from ..silenzio import ignored

NBA_SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
NBA_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={eid}"
NCAAB_SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard"
NCAAB_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/summary?event={eid}"
ESPN_BASKET_SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/{slug}/scoreboard"
ESPN_BASKET_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/{slug}/summary?event={eid}"
NCAA_BASKET_SLUGS = {"mens-college-basketball", "womens-college-basketball"}
EUROLEAGUE_GAMES = "https://api-live.euroleague.net/v2/competitions/{comp}/seasons/{season}/games?limit=400"
EUROLEAGUE_GAME = "https://api-live.euroleague.net/v2/competitions/{comp}/seasons/{season}/games/{code}"
ATP_SB = "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard"
WTA_SB = "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard"
ATP_RANKINGS = "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/rankings"
WTA_RANKINGS = "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/rankings"
RANKINGS_TTL = 12 * 3600

# Ulteriori leghe basket disponibili gratuitamente su ESPN: (espn_slug, id_prefix, league_key, label, country, require_odds, max_games)
EXTRA_ESPN_BASKET = (
    ("wnba", "wnba", "wnba", "WNBA", "USA", False, 16),
    ("womens-college-basketball", "ncaaw", "ncaaw", "NCAA Basket F", "USA", True, 16),
    ("nba-development", "gleague", "gleague", "NBA G League", "USA", False, 14),
    ("nbl", "nbl", "nbl", "NBL Australia", "Australia", False, 12),
    ("fiba", "fiba", "fiba", "FIBA Basket", "Mondo", False, 12),
)

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; CombiBet/2.0)"}
DEAD_STATUSES = {
    "STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_CANCELLED",
    "STATUS_ABANDONED", "STATUS_SUSPENDED", "STATUS_WALKOVER", "STATUS_RETIRED",
}
FINAL_STATUSES = {"STATUS_FINAL", "STATUS_FINAL_OT", "STATUS_FULL_TIME"}
SUMMARY_TTL = 4 * 3600


def _fetch(url, timeout=14):
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:
        return None


def _us_to_dec(v):
    if v is None:
        return None
    s = str(v).strip().upper()
    if s in ("", "EVEN", "EV", "PK", "PICK"):
        return 2.0 if s in ("EVEN", "EV", "PK", "PICK") else None
    try:
        n = float(s)
    except (TypeError, ValueError):
        return None
    if n == 0:
        return None
    dec = (1.0 + n / 100.0) if n > 0 else (1.0 + 100.0 / abs(n))
    return round(dec, 2) if 1.02 <= dec <= 50.0 else None


def _half_line(val):
    """Accetta solo linee a mezzo punto (es. -4.5, 224.5) per evitare ambiguità, o converte .0 in None."""
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if abs((abs(f) * 2) % 2 - 1.0) > 1e-6:
        return None
    return round(f, 1)


def _est_two_way(p_home, margin=EST_MARGIN):
    p1 = max(0.05, min(0.95, float(p_home)))
    p2 = 1.0 - p1
    o1 = round(max(1.03, min(25.0, 1.0 / (p1 * (1.0 + margin)))), 2)
    o2 = round(max(1.03, min(25.0, 1.0 / (p2 * (1.0 + margin)))), 2)
    return {"1": {EST_BOOK: o1}, "2": {EST_BOOK: o2}}


def _parse_wl(rec):
    m = re.match(r"^\s*(\d+)-(\d+)", str(rec or ""))
    if not m:
        return None
    w, l = int(m.group(1)), int(m.group(2))
    if w + l < 2:
        return None
    return w / (w + l)


def _parse_basket_odds(comp, p_home_fallback=0.54, include_lines=True):
    """Estrae quote ML, Spread (AH) e Totale (OU) da ESPN pickcenter/odds, con fallback stimato pulito."""
    odds = {}
    for o in comp.get("odds") or []:
        book = ((o.get("provider") or {}).get("name") or "ESPN BET").strip()
        if book == "Draft Kings":
            book = "DraftKings"
        ml = o.get("moneyline") or {}
        h_ml = _us_to_dec((ml.get("home") or {}).get("close", {}).get("odds")
                          or (ml.get("home") or {}).get("open", {}).get("odds")
                          or (o.get("homeTeamOdds") or {}).get("moneyLine"))
        a_ml = _us_to_dec((ml.get("away") or {}).get("close", {}).get("odds")
                          or (ml.get("away") or {}).get("open", {}).get("odds")
                          or (o.get("awayTeamOdds") or {}).get("moneyLine"))
        if h_ml and a_ml:
            odds.setdefault("ML", {}).setdefault("1", {})[book] = h_ml
            odds.setdefault("ML", {}).setdefault("2", {})[book] = a_ml

        if include_lines:
            # Spread casa (es. -4.5 -> AH-4.5): richiede quote reali per entrambi i lati (mai fallback 1.91 finti)
            sp_val = o.get("spread")
            ps = o.get("pointSpread") or {}
            h_sp_line = _half_line((ps.get("home") or {}).get("close", {}).get("line") or sp_val)
            if h_sp_line is not None and abs(h_sp_line) <= 28.5:
                h_sp_odds = _us_to_dec((ps.get("home") or {}).get("close", {}).get("odds")
                                       or (o.get("homeTeamOdds") or {}).get("spreadOdds"))
                a_sp_odds = _us_to_dec((ps.get("away") or {}).get("close", {}).get("odds")
                                       or (o.get("awayTeamOdds") or {}).get("spreadOdds"))
                if h_sp_odds and a_sp_odds:
                    mkt_ah = f"AH{h_sp_line:+g}"
                    odds.setdefault(mkt_ah, {}).setdefault("1", {})[book] = h_sp_odds
                    odds.setdefault(mkt_ah, {}).setdefault("2", {})[book] = a_sp_odds

            # Over/Under punti totali (es. 224.5 -> OU224.5): richiede quote reali per entrambi i lati
            tot_line = _half_line(o.get("overUnder"))
            if tot_line is not None and 90.5 <= tot_line <= 285.5:
                tot_obj = o.get("total") or {}
                ov_odds = _us_to_dec((tot_obj.get("over") or {}).get("close", {}).get("odds") or o.get("overOdds"))
                un_odds = _us_to_dec((tot_obj.get("under") or {}).get("close", {}).get("odds") or o.get("underOdds"))
                if ov_odds and un_odds:
                    mkt_ou = f"OU{tot_line:g}"
                    odds.setdefault(mkt_ou, {}).setdefault("Over", {})[book] = ov_odds
                    odds.setdefault(mkt_ou, {}).setdefault("Under", {})[book] = un_odds

    if "ML" not in odds and p_home_fallback is not None:
        odds["ML"] = _est_two_way(p_home_fallback)
    return odds


def _extract_nba_summary(data, home_id, away_id):
    """Estrae infortuni, predictor BPI, ultime 5 gare (punti fatti/subiti) e H2H dal summary NBA ESPN."""
    if not isinstance(data, dict):
        return {}
    out = {"injuries_home": [], "injuries_away": []}

    # Infortuni
    for grp in data.get("injuries") or []:
        tid = str((grp.get("team") or {}).get("id") or "")
        side = "home" if tid == str(home_id) else ("away" if tid == str(away_id) else None)
        if not side:
            continue
        lst = []
        for inj in grp.get("injuries") or []:
            ath = (inj.get("athlete") or {}).get("displayName") or ""
            st = (inj.get("status") or "").strip()
            if not ath:
                continue
            # Tieni Out / Doubtful / Questionable / Day-To-Day
            pos = ((inj.get("athlete") or {}).get("position") or {}).get("abbreviation") or ""
            lbl = f"{ath}" + (f" ({pos})" if pos else "") + (f" - {st}" if st else "")
            if lbl not in lst:
                lst.append(lbl)
        out[f"injuries_{side}"] = lst[:8]

    # Predictor (ESPN BPI)
    pred = data.get("predictor") or {}
    try:
        hp = float((pred.get("homeTeam") or {}).get("gameProjection"))
        if 1.0 <= hp <= 99.0:
            out["predictor_home_pct"] = round(hp, 1)
    except (TypeError, ValueError):
        pass

    # Ultime 5 gare (punti fatti, subiti, margine, forma)
    for item in data.get("lastFiveGames") or []:
        tid = str((item.get("team") or {}).get("id") or "")
        side = "home" if tid == str(home_id) else ("away" if tid == str(away_id) else None)
        if not side:
            continue
        pts_for, pts_ag, form = [], [], []
        for ev in (item.get("events") or [])[:5]:
            sc = str(ev.get("score") or "")
            m = re.match(r"^\s*(\d+)\s*-\s*(\d+)", sc)
            res = str(ev.get("gameResult") or "").upper()[:1]
            if res in ("W", "L"):
                form.append(res)
            if m:
                a_s, b_s = int(m.group(1)), int(m.group(2))
                # In ESPN lastFiveGames score e' spesso "winner-loser" o "team-opp": usiamo gameResult per orientarlo
                if res == "W":
                    pf, pa = max(a_s, b_s), min(a_s, b_s)
                elif res == "L":
                    pf, pa = min(a_s, b_s), max(a_s, b_s)
                else:
                    pf, pa = a_s, b_s
                pts_for.append(pf)
                pts_ag.append(pa)
        if pts_for:
            n = len(pts_for)
            ppg = round(sum(pts_for) / n, 1)
            pa_avg = round(sum(pts_ag) / n, 1)
            out[f"{side}_stats"] = {
                "n": n,
                "ppg5": ppg,
                "pa5": pa_avg,
                "margin5": round(ppg - pa_avg, 1),
                "form5": "".join(form),
            }

    # Season series (H2H stagionale)
    ss = data.get("seasonseries") or []
    if isinstance(ss, list) and ss:
        s0 = ss[0] if isinstance(ss[0], dict) else {}
        summary_txt = s0.get("summary") or s0.get("description") or ""
        if summary_txt:
            out["h2h"] = {"n": len(s0.get("events") or []), "summary": summary_txt, "recent": [summary_txt]}

    # Quote pickcenter extra se presenti nel summary
    if data.get("pickcenter"):
        out["pickcenter"] = data["pickcenter"]

    return out

def _fetch_nba_games(db, now, horizon_h=96):
    """Scarica gare NBA (ieri per back-to-back + oggi..+3gg) e arricchisce le imminenti col summary."""
    days = [now + timedelta(days=d) for d in (-1, 0, 1, 2, 3)]

    def _sb(day):
        return day.strftime("%Y-%m-%d"), _fetch(f"{NBA_SB}?dates={day:%Y%m%d}")

    with ThreadPoolExecutor(max_workers=4) as pool:
        fetched = list(pool.map(_sb, days))

    team_kicks = {}  # team_id -> list[(event_id, kick_utc)]
    raw_events = []
    for _day_str, data in fetched:
        for e in (data or {}).get("events") or []:
            eid_raw = str(e.get("id") or "")
            try:
                ek = datetime.strptime(e["date"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            except Exception:
                ek = None
            comp = (e.get("competitions") or [{}])[0]
            comps = comp.get("competitors") or []
            if ek is not None:
                for c in comps:
                    tid = str((c.get("team") or {}).get("id") or "")
                    if tid:
                        team_kicks.setdefault(tid, []).append((eid_raw, ek))
            if (e.get("status") or {}).get("type", {}).get("state") == "pre":
                raw_events.append(e)

    seen = {}
    summ_cache = (db.get_meta("ms_nba_summaries") or {}) if db is not None else {}
    now_ts = time.time()
    summ_cache = {k: v for k, v in summ_cache.items() if now_ts - float((v or {}).get("t") or 0) < SUMMARY_TTL}
    need_summary = []

    def _rest_info(tid, cur_eid, cur_kick):
        """Calcola (b2b, rest_days) dalla distanza reale in ore UTC dalla partita precedente."""
        prevs = [k for oid, k in team_kicks.get(tid, ()) if oid != cur_eid and k < cur_kick]
        if not prevs:
            return False, 3
        dt_h = (cur_kick - max(prevs)).total_seconds() / 3600.0
        if 12.0 <= dt_h <= 34.0:
            return True, 1
        if 34.0 < dt_h <= 60.0:
            return False, 2
        return False, 3

    for e in raw_events:
        try:
            comp = e["competitions"][0]
            kick = datetime.strptime(e["date"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            if kick <= now or kick > now + timedelta(hours=horizon_h):
                continue
            hc = next(t for t in comp["competitors"] if t.get("homeAway") == "home")
            ac = next(t for t in comp["competitors"] if t.get("homeAway") == "away")
            hid, aid = str(hc["team"]["id"]), str(ac["team"]["id"])
            home, away = hc["team"]["displayName"], ac["team"]["displayName"]
            h_rec = ((hc.get("records") or [{}])[0] or {}).get("summary", "")
            a_rec = ((ac.get("records") or [{}])[0] or {}).get("summary", "")
            h_wp, a_wp = _parse_wl(h_rec), _parse_wl(a_rec)
            # Stima fallback ML basata su W% + leggero vantaggio casa (+0.04)
            p_home_fb = 0.54
            if h_wp is not None and a_wp is not None:
                p_home_fb = max(0.18, min(0.84, 0.54 + 0.65 * (h_wp - a_wp)))

            h_b2b, h_rest = _rest_info(hid, str(e.get("id") or ""), kick)
            a_b2b, a_rest = _rest_info(aid, str(e.get("id") or ""), kick)

            ev_id = "espn-nba-" + str(e["id"])
            odds = _parse_basket_odds(comp, p_home_fallback=p_home_fb)
            ev = {
                "id": ev_id,
                "provider": "real",
                "sport": "basketball",
                "league_key": "nba",
                "league": "NBA",
                "country": "USA",
                "home": home,
                "away": away,
                "kickoff": kick.strftime("%Y-%m-%dT%H:%M:00Z"),
                "odds": odds,
                "extra": {
                    "sport": "basketball",
                    "espn_sport_path": "basketball/nba",
                    "espn_id": str(e["id"]),
                    "date": e["date"][:10],
                    "league_slug": "basketball.nba",
                    "home_id": hid,
                    "away_id": aid,
                    "home_logo": hc["team"].get("logo", ""),
                    "away_logo": ac["team"].get("logo", ""),
                    "home_rec": h_rec,
                    "away_rec": a_rec,
                    "home_win_pct": round(h_wp, 3) if h_wp is not None else None,
                    "away_win_pct": round(a_wp, 3) if a_wp is not None else None,
                    "home_b2b": h_b2b,
                    "away_b2b": a_b2b,
                    "home_rest_days": h_rest,
                    "away_rest_days": a_rest,
                },
            }
            seen[ev_id] = ev
            if kick <= now + timedelta(hours=36) and str(e["id"]) not in summ_cache:
                need_summary.append((ev_id, str(e["id"]), hid, aid))
        except Exception as _ign:
            ignored("providers.multisport._fetch_nba_games", _ign)
            continue

    # Arricchisci con summary NBA (infortuni, BPI, ultime 5, pickcenter) max 16 gare/giro
    if need_summary:
        def _get_s(item):
            ev_id, eid, hid, aid = item
            data = _fetch(NBA_SUMMARY.format(eid=eid), timeout=12)
            return ev_id, eid, _extract_nba_summary(data, hid, aid) if data else None

        with ThreadPoolExecutor(max_workers=4) as pool:
            for _ev_id, eid, sdata in pool.map(_get_s, need_summary[:16]):
                if sdata is not None:
                    summ_cache[eid] = {"t": now_ts, "d": sdata}
        if db is not None:
            db.set_meta("ms_nba_summaries", summ_cache)

    for ev in seen.values():
        eid = ev["extra"]["espn_id"]
        sc = (summ_cache.get(eid) or {}).get("d")
        if not sc:
            continue
        if sc.get("injuries_home"):
            ev["extra"]["injuries_home"] = sc["injuries_home"]
        if sc.get("injuries_away"):
            ev["extra"]["injuries_away"] = sc["injuries_away"]
        if sc.get("predictor_home_pct") is not None:
            ev["extra"]["predictor_home_pct"] = sc["predictor_home_pct"]
            # Se avevamo solo stima fallback, migliorala col BPI predictor
            if set(ev["odds"].get("ML", {}).get("1", {})) == {EST_BOOK}:
                ev["odds"]["ML"] = _est_two_way(sc["predictor_home_pct"] / 100.0)
        if sc.get("home_stats"):
            ev["extra"]["home_stats"] = sc["home_stats"]
        if sc.get("away_stats"):
            ev["extra"]["away_stats"] = sc["away_stats"]
        if sc.get("h2h"):
            ev["extra"]["h2h"] = sc["h2h"]
        if sc.get("pickcenter"):
            parsed = _parse_basket_odds({"odds": sc["pickcenter"]})
            for mkt, sels in parsed.items():
                for sel, books in sels.items():
                    real_books = {b: p for b, p in books.items() if b != EST_BOOK}
                    if real_books:
                        ev["odds"].setdefault(mkt, {}).setdefault(sel, {}).update(real_books)
                        ev["odds"][mkt][sel].pop(EST_BOOK, None)

    return list(seen.values())


def _fetch_ncaab_games(now, horizon_h=48, max_games=20):
    """Scarica le principali gare NCAA Basketball (con quote reali ESPN o squadre rankate)."""
    days = ([now - timedelta(days=1)] if now.hour < 7 else []) + [now, now + timedelta(days=1)]
    out = []
    seen = set()
    for day in days:
        data = _fetch(f"{NCAAB_SB}?dates={day:%Y%m%d}&limit=80")
        for e in (data or {}).get("events") or []:
            if len(out) >= max_games:
                break
            try:
                if (e.get("status") or {}).get("type", {}).get("state") != "pre":
                    continue
                comp = e["competitions"][0]
                if not comp.get("odds"):
                    continue  # su NCAAB teniamo solo partite con quote reali ESPN per alta qualità
                kick = datetime.strptime(e["date"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
                if kick <= now or kick > now + timedelta(hours=horizon_h):
                    continue
                hc = next(t for t in comp["competitors"] if t.get("homeAway") == "home")
                ac = next(t for t in comp["competitors"] if t.get("homeAway") == "away")
                ev_id = "espn-ncaab-" + str(e["id"])
                if ev_id in seen:
                    continue
                seen.add(ev_id)
                h_rec = ((hc.get("records") or [{}])[0] or {}).get("summary", "")
                a_rec = ((ac.get("records") or [{}])[0] or {}).get("summary", "")
                h_wp, a_wp = _parse_wl(h_rec), _parse_wl(a_rec)
                p_fb = 0.56 if (h_wp is None or a_wp is None) else max(0.18, min(0.84, 0.56 + 0.6 * (h_wp - a_wp)))
                out.append({
                    "id": ev_id,
                    "provider": "real",
                    "sport": "basketball",
                    "league_key": "ncaab",
                    "league": "NCAA Basket",
                    "country": "USA",
                    "home": hc["team"]["displayName"],
                    "away": ac["team"]["displayName"],
                    "kickoff": kick.strftime("%Y-%m-%dT%H:%M:00Z"),
                    "odds": _parse_basket_odds(comp, p_home_fallback=p_fb),
                    "extra": {
                        "sport": "basketball",
                        "espn_sport_path": "basketball/mens-college-basketball",
                        "espn_id": str(e["id"]),
                        "date": e["date"][:10],
                        "league_slug": "basketball.ncaab",
                        "home_id": str(hc["team"]["id"]),
                        "away_id": str(ac["team"]["id"]),
                        "home_logo": hc["team"].get("logo", ""),
                        "away_logo": ac["team"].get("logo", ""),
                        "home_rec": h_rec,
                        "away_rec": a_rec,
                        "home_win_pct": round(h_wp, 3) if h_wp is not None else None,
                        "away_win_pct": round(a_wp, 3) if a_wp is not None else None,
                    },
                })
            except Exception as _ign:
                ignored("providers.multisport._fetch_ncaab_games", _ign)
                continue
    return out


def _fetch_espn_basket_league(slug, prefix, league_key, league_name, country, now, horizon_h=72, require_odds=False, max_games=14):
    """Scarica gare imminenti da una lega basket ESPN aggiuntiva (WNBA, NCAAW, G League, NBL, FIBA)."""
    days = ([now - timedelta(days=1)] if now.hour < 7 else []) + [now, now + timedelta(days=1), now + timedelta(days=2)]
    base = ESPN_BASKET_SB.format(slug=slug)
    out, seen = [], set()
    for day in days:
        if len(out) >= max_games:
            break
        data = _fetch(f"{base}?dates={day:%Y%m%d}&limit=60", timeout=10)
        for e in (data or {}).get("events") or []:
            if len(out) >= max_games:
                break
            try:
                if (e.get("status") or {}).get("type", {}).get("state") != "pre":
                    continue
                comp = e["competitions"][0]
                if require_odds and not comp.get("odds"):
                    continue
                kick = datetime.strptime(e["date"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
                if kick <= now or kick > now + timedelta(hours=horizon_h):
                    continue
                hc = next(t for t in comp["competitors"] if t.get("homeAway") == "home")
                ac = next(t for t in comp["competitors"] if t.get("homeAway") == "away")
                ev_id = f"espn-{prefix}-{e['id']}"
                if ev_id in seen:
                    continue
                seen.add(ev_id)
                h_rec = ((hc.get("records") or [{}])[0] or {}).get("summary", "")
                a_rec = ((ac.get("records") or [{}])[0] or {}).get("summary", "")
                h_wp, a_wp = _parse_wl(h_rec), _parse_wl(a_rec)
                p_fb = 0.55 if (h_wp is None or a_wp is None) else max(0.18, min(0.84, 0.55 + 0.6 * (h_wp - a_wp)))
                out.append({
                    "id": ev_id,
                    "provider": "real",
                    "sport": "basketball",
                    "league_key": league_key,
                    "league": league_name,
                    "country": country,
                    "home": hc["team"]["displayName"],
                    "away": ac["team"]["displayName"],
                    "kickoff": kick.strftime("%Y-%m-%dT%H:%M:00Z"),
                    "odds": _parse_basket_odds(comp, p_home_fallback=p_fb),
                    "extra": {
                        "sport": "basketball",
                        "espn_sport_path": f"basketball/{slug}",
                        "espn_id": str(e["id"]),
                        "date": e["date"][:10],
                        "league_slug": f"basketball.{slug}",
                        "home_id": str(hc["team"]["id"]),
                        "away_id": str(ac["team"]["id"]),
                        "home_logo": hc["team"].get("logo", ""),
                        "away_logo": ac["team"].get("logo", ""),
                        "home_rec": h_rec,
                        "away_rec": a_rec,
                        "home_win_pct": round(h_wp, 3) if h_wp is not None else None,
                        "away_win_pct": round(a_wp, 3) if a_wp is not None else None,
                    },
                })
            except Exception as _ign:
                ignored("providers.multisport._fetch_espn_basket_league", _ign)
                continue
    return out


def _euroleague_season(comp, now):
    yr = now.year if now.month >= 8 else now.year - 1
    return f"{comp}{yr}"


def _fetch_euroleague_comp(comp, prefix, league_key, league_name, now, horizon_h=120):
    """Scarica calendario, forma, W-L, riposo e H2H da Euroleague / EuroCup API ufficiale (gratuita)."""
    season = _euroleague_season(comp, now)
    data = _fetch(EUROLEAGUE_GAMES.format(comp=comp, season=season), timeout=14)
    games = (data or {}).get("data") or []
    if not games:
        return []

    # Indicizza partite gia' giocate nella stagione per statistiche W-L, ultime 5, B2B e H2H
    history = {}   # club_code -> list of (dt_str, pf, pa, won)
    h2h_map = {}   # frozenset({c1, c2}) -> list of (date, h_name, hs, a_name, as)
    for g in games:
        if not g.get("played"):
            continue
        loc = g.get("local") or {}
        rd = g.get("road") or {}
        lc = (loc.get("club") or {}).get("code") or ""
        rc = (rd.get("club") or {}).get("code") or ""
        ls, rs = loc.get("score"), rd.get("score")
        dt = str(g.get("utcDate") or g.get("date") or "")[:16]
        if not lc or not rc or ls is None or rs is None:
            continue
        try:
            ls, rs = int(ls), int(rs)
        except (TypeError, ValueError):
            continue
        history.setdefault(lc, []).append((dt, ls, rs, ls > rs))
        history.setdefault(rc, []).append((dt, rs, ls, rs > ls))
        h2h_map.setdefault(frozenset((lc, rc)), []).append(
            f"{(loc.get('club') or {}).get('abbreviatedName') or lc} {ls}-{rs} {(rd.get('club') or {}).get('abbreviatedName') or rc}"
        )

    for lst in history.values():
        lst.sort(key=lambda x: x[0])

    def _team_summary(code, kick_dt):
        lst = history.get(code) or []
        if not lst:
            return "", None, {}, None, False
        wins = sum(1 for x in lst if x[3])
        losses = len(lst) - wins
        rec = f"{wins}-{losses}"
        wp = wins / len(lst)
        last5 = lst[-5:]
        ppg5 = round(sum(x[1] for x in last5) / len(last5), 1)
        pa5 = round(sum(x[2] for x in last5) / len(last5), 1)
        form5 = "".join("W" if x[3] else "L" for x in last5)
        st = {"n": len(last5), "ppg5": ppg5, "pa5": pa5, "margin5": round(ppg5 - pa5, 1), "form5": form5}
        rest_days, b2b = None, False
        try:
            last_dt = datetime.strptime(lst[-1][0][:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
            rest_days = max(1, (kick_dt.date() - last_dt.date()).days)
            b2b = rest_days <= 1
        except Exception as _ign:
            ignored("providers.multisport._team_summary", _ign)
        return rec, round(wp, 3), st, rest_days, b2b

    out, seen = [], set()
    for g in games:
        if g.get("played"):
            continue
        dt_raw = str(g.get("utcDate") or g.get("date") or "")
        if len(dt_raw) < 16:
            continue
        try:
            kick = datetime.strptime(dt_raw[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
        except Exception as _ign:
            ignored("providers.multisport._fetch_euroleague_comp", _ign)
            continue
        if kick <= now or kick > now + timedelta(hours=horizon_h):
            continue
        loc = g.get("local") or {}
        rd = g.get("road") or {}
        lc = loc.get("club") or {}
        rc = rd.get("club") or {}
        home = (lc.get("name") or "").strip()
        away = (rc.get("name") or "").strip()
        gcode = g.get("gameCode")
        if not home or not away or gcode is None:
            continue
        ev_id = f"{prefix}-{season}-{gcode}"
        if ev_id in seen:
            continue
        seen.add(ev_id)

        h_code, a_code = lc.get("code") or "", rc.get("code") or ""
        h_rec, h_wp, h_st, h_rest, h_b2b = _team_summary(h_code, kick)
        a_rec, a_wp, a_st, a_rest, a_b2b = _team_summary(a_code, kick)

        # Stima ML + Spread + Totale coerenti con media punti Eurolega (~162 pts) in attesa di The Odds API
        p_home = 0.57
        if h_wp is not None and a_wp is not None:
            p_home = max(0.18, min(0.85, 0.57 + 0.60 * (h_wp - a_wp)))
        odds = {"ML": _est_two_way(p_home)}
        if h_st.get("n") and a_st.get("n"):
            exp_tot = 0.5 * (h_st["ppg5"] + h_st["pa5"] + a_st["ppg5"] + a_st["pa5"])
            tot_line = round(exp_tot * 2) / 2
            if tot_line == int(tot_line):
                tot_line += 0.5
            if 125.5 <= tot_line <= 205.5:
                odds[f"OU{tot_line:g}"] = {
                    "Over": {EST_BOOK: 1.87},
                    "Under": {EST_BOOK: 1.87},
                }
            exp_margin = 0.5 * (h_st["margin5"] - a_st["margin5"]) + 3.0
            sp_line = -round(exp_margin) - 0.5 if exp_margin >= 0 else round(abs(exp_margin)) + 0.5
            if abs(sp_line) <= 18.5:
                odds[f"AH{sp_line:+g}"] = {"1": {EST_BOOK: 1.87}, "2": {EST_BOOK: 1.87}}

        h2h_list = h2h_map.get(frozenset((h_code, a_code))) or []
        h2h_obj = {"n": len(h2h_list), "summary": "; ".join(h2h_list[-3:]), "recent": h2h_list[-3:]} if h2h_list else None
        h_logo = (lc.get("images") or {}).get("crest") or ""
        a_logo = (rc.get("images") or {}).get("crest") or ""
        out.append({
            "id": ev_id,
            "provider": "real",
            "sport": "basketball",
            "league_key": league_key,
            "league": league_name,
            "country": "Europa",
            "home": home,
            "away": away,
            "kickoff": kick.strftime("%Y-%m-%dT%H:%M:00Z"),
            "odds": odds,
            "extra": {
                "sport": "basketball",
                "el_comp": comp,
                "el_season": season,
                "el_code": int(gcode),
                "date": dt_raw[:10],
                "league_slug": f"basketball.{league_key}",
                "home_id": h_code,
                "away_id": a_code,
                "home_logo": h_logo,
                "away_logo": a_logo,
                "home_rec": h_rec,
                "away_rec": a_rec,
                "home_win_pct": h_wp,
                "away_win_pct": a_wp,
                "home_stats": h_st,
                "away_stats": a_st,
                "home_b2b": h_b2b,
                "away_b2b": a_b2b,
                "home_rest_days": h_rest,
                "away_rest_days": a_rest,
                "h2h": h2h_obj,
            },
        })
    return out


def _detect_surface(tourney_name):
    low = str(tourney_name or "").lower()
    if any(k in low for k in ("roland", "french", "rome", "roma", "madrid", "monte", "barcelona", "clay", "terra", "hamburg", "buenos aires", "rio", "estoril", "kitzbuhel", "bastad")):
        return "Clay"
    if any(k in low for k in ("wimbledon", "halle", "queen", "eastbourne", "mallorca", "stuttgart", "s-hertogenbosch", "grass")):
        return "Grass"
    if any(k in low for k in ("indoor", "vienna", "basel", "paris", "rotterdam", "marseille", "montpellier", "metz", "stockholm", "antwerp", "finals")):
        return "Indoor Hard"
    return "Hard"


def _norm_player_name(name):
    s = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().lower()
    return " ".join(re.findall(r"[a-z0-9]+", s))


def _parse_tennis_rankings(data):
    """Estrae (by_id, by_name) dal primo gruppo valido dell'endpoint ESPN /rankings."""
    by_id, by_name = {}, {}
    if not isinstance(data, dict):
        return by_id, by_name
    for grp in data.get("rankings") or []:
        ranks = (grp or {}).get("ranks") or []
        if not ranks:
            continue
        for item in ranks:
            if not isinstance(item, dict):
                continue
            try:
                rk = int(item.get("current"))
            except (TypeError, ValueError):
                continue
            if not 1 <= rk <= 1500:
                continue
            ath = item.get("athlete") or {}
            aid = str(ath.get("id") or "").strip()
            if aid:
                by_id[aid] = rk
            nm = _norm_player_name(ath.get("displayName") or "")
            if nm and nm not in by_name:
                by_name[nm] = rk
        if by_id or by_name:
            break
    return by_id, by_name


def _load_tennis_rankings(db):
    """Carica i ranking mondiali ATP/WTA da cache (12h) o ESPN /rankings (salva solo sul thread principale)."""
    urls = {"atp": ATP_RANKINGS, "wta": WTA_RANKINGS}
    raw_cache = (db.get_meta("ms_tennis_rankings") or {}) if db is not None else {}
    cache = raw_cache if isinstance(raw_cache, dict) else {}
    now_ts = time.time()
    out, todo = {}, {}
    for tour, url in urls.items():
        ent = cache.get(tour)
        if (
            isinstance(ent, dict)
            and ent.get("by_id")
            and now_ts - float(ent.get("t") or 0) < RANKINGS_TTL
        ):
            out[tour] = {"by_id": ent["by_id"], "by_name": ent.get("by_name") or {}}
        else:
            todo[tour] = url
    updated = False
    if todo:
        def _dl(item):
            t, u = item
            return t, _fetch(u, timeout=12)

        with ThreadPoolExecutor(max_workers=2) as pool:
            fetched = list(pool.map(_dl, todo.items()))
        for tour, data in fetched:
            by_id, by_name = _parse_tennis_rankings(data)
            if len(by_id) >= 20:
                cache[tour] = {"t": now_ts, "by_id": by_id, "by_name": by_name}
                out[tour] = {"by_id": by_id, "by_name": by_name}
                updated = True
            else:
                prev = cache.get(tour)
                if isinstance(prev, dict) and prev.get("by_id"):
                    out[tour] = {"by_id": prev["by_id"], "by_name": prev.get("by_name") or {}}
                else:
                    out[tour] = {"by_id": {}, "by_name": {}}
    if updated and db is not None:
        db.set_meta("ms_tennis_rankings", cache)
    return out


def _tennis_prob_from_ranks(r1, r2):
    """Probabilita' stimata di vittoria player 1 da ranking mondiali ATP/WTA (log-diff regolare).
    Restituisce None se almeno un ranking manca: mai stimare 50/50 alla cieca."""
    if not r1 or not r2 or r1 <= 0 or r2 <= 0:
        return None
    # Un ranking migliore (piu' basso) da' vantaggio; scala logaritmica morbida
    diff = math.log(r2 + 4.0) - math.log(r1 + 4.0)
    p = 1.0 / (1.0 + math.exp(-0.95 * diff))
    return max(0.12, min(0.88, p))


def _tennis_set_handicaps(p1):
    """Stima (AH-1.5, AH+1.5) per match best-of-3 dalla probabilita' di vittoria p1."""
    p1 = max(0.05, min(0.95, float(p1)))
    p_20 = max(0.05, min(0.86, p1 * (0.45 + 0.38 * p1)))
    p_02 = max(0.05, min(0.86, (1.0 - p1) * (0.45 + 0.38 * (1.0 - p1))))
    return _est_two_way(p_20), _est_two_way(1.0 - p_02)


def _has_real_books(sels):
    return isinstance(sels, dict) and any(
        bool(set(books) - {EST_BOOK})
        for books in sels.values()
        if isinstance(books, dict)
    )


def finalize_tennis_odds(ev):
    """Dopo il merge con The Odds API: ricalcola AH±1.5 (best-of-3) dalle quote reali o scarta le stime senza ranking."""
    if not isinstance(ev, dict):
        return False
    odds = ev.setdefault("odds", {})
    ex = ev.get("extra") or {}
    best_of = int(ex.get("best_of") or 3)
    ml = odds.get("ML") or {}
    has_real_ml = all(bool(set(ml.get(s) or {}) - {EST_BOOK}) for s in ("1", "2"))

    if has_real_ml:
        for s in ("1", "2"):
            if isinstance(ml.get(s), dict):
                ml[s].pop(EST_BOOK, None)
        p1_real = (consensus_probabilities({"ML": ml}).get("ML") or {}).get("1")
        if best_of == 3 and p1_real is not None:
            ah_m15, ah_p15 = _tennis_set_handicaps(p1_real)
            if not _has_real_books(odds.get("AH-1.5")):
                odds["AH-1.5"] = ah_m15
            if not _has_real_books(odds.get("AH+1.5")):
                odds["AH+1.5"] = ah_p15
        return True

    p1 = _tennis_prob_from_ranks(ex.get("home_rank"), ex.get("away_rank"))
    if p1 is None:
        for mkt in list(odds):
            if not _has_real_books(odds[mkt]):
                odds.pop(mkt, None)
        return bool(odds)

    odds["ML"] = _est_two_way(p1)
    if best_of == 3:
        ah_m15, ah_p15 = _tennis_set_handicaps(p1)
        if not _has_real_books(odds.get("AH-1.5")):
            odds["AH-1.5"] = ah_m15
        if not _has_real_books(odds.get("AH+1.5")):
            odds["AH+1.5"] = ah_p15
    return True


def _fetch_tennis_tour(tour, url, now, horizon_h=72, rankings=None):
    """Scarica i match di singolare imminenti ATP o WTA dallo scoreboard ESPN."""
    data = _fetch(url)
    if not isinstance(data, dict):
        return []
    rk_by_id = (rankings or {}).get("by_id") or {}
    rk_by_name = (rankings or {}).get("by_name") or {}
    out = []
    seen = set()
    tour_u = tour.upper()
    for ev in data.get("events") or []:
        t_name = (ev.get("name") or ev.get("shortName") or tour_u).strip()
        surface = _detect_surface(t_name)
        best_of = 5 if (tour == "atp" and any(k in t_name.lower() for k in ("australian open", "french open", "roland garros", "wimbledon", "us open"))) else 3
        for grp in ev.get("groupings") or []:
            slug = ((grp.get("grouping") or {}).get("slug") or "").lower()
            if "singles" not in slug:
                continue  # solo singolare maschile/femminile (evita doppi)
            if tour == "atp" and "women" in slug:
                continue
            if tour == "wta" and "men" in slug and "women" not in slug:
                continue
            for comp in grp.get("competitions") or []:
                try:
                    st = (comp.get("status") or {}).get("type") or {}
                    if st.get("state") != "pre":
                        continue
                    rnd = (comp.get("round") or {}).get("displayName") or ""
                    if "qual" in rnd.lower():
                        continue  # evita qualificazioni rumorose senza quote/ranking
                    cdate = comp.get("date") or comp.get("startDate") or ev.get("date") or ""
                    if len(cdate) < 16:
                        continue
                    kick = datetime.strptime(cdate[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
                    if kick <= now or kick > now + timedelta(hours=horizon_h):
                        continue
                    comps = comp.get("competitors") or []
                    if len(comps) != 2:
                        continue
                    c1, c2 = sorted(comps, key=lambda x: int(x.get("order") or 9))
                    p1_name = ((c1.get("athlete") or {}).get("displayName") or "").strip()
                    p2_name = ((c2.get("athlete") or {}).get("displayName") or "").strip()
                    if not p1_name or not p2_name or "TBD" in (p1_name, p2_name):
                        continue
                    cid = str(comp.get("id") or "")
                    if not cid:
                        continue
                    ev_id = f"espn-{tour}-{cid}"
                    if ev_id in seen:
                        continue
                    seen.add(ev_id)

                    p1_id = str((c1.get("athlete") or {}).get("id") or c1.get("id") or "").strip()
                    p2_id = str((c2.get("athlete") or {}).get("id") or c2.get("id") or "").strip()

                    def _world_rank(pid, pname):
                        raw = rk_by_id.get(pid) if pid else None
                        if raw is None:
                            raw = rk_by_name.get(_norm_player_name(pname))
                        try:
                            iv = int(raw)
                            return iv if 1 <= iv <= 1500 else None
                        except (TypeError, ValueError):
                            return None

                    def _seed(c):
                        v = c.get("curatedRank")
                        if isinstance(v, dict):
                            v = v.get("current")
                        try:
                            iv = int(v)
                            return iv if 1 <= iv <= 64 else None
                        except (TypeError, ValueError):
                            return None

                    r1, r2 = _world_rank(p1_id, p1_name), _world_rank(p2_id, p2_name)
                    s1, s2 = _seed(c1), _seed(c2)
                    p1 = _tennis_prob_from_ranks(r1, r2)
                    odds = _parse_basket_odds(comp, p_home_fallback=p1, include_lines=False)
                    # Set handicap stimato solo se best-of-3, ML presente e non gia' quotato
                    if best_of == 3 and "ML" in odds and "AH-1.5" not in odds:
                        p1_eff = (consensus_probabilities({"ML": odds["ML"]}).get("ML") or {}).get("1")
                        if p1_eff is not None:
                            ah_m15, ah_p15 = _tennis_set_handicaps(p1_eff)
                            odds["AH-1.5"] = ah_m15
                            if "AH+1.5" not in odds:
                                odds["AH+1.5"] = ah_p15

                    out.append({
                        "id": ev_id,
                        "provider": "real",
                        "sport": "tennis",
                        "league_key": tour,
                        "league": f"{tour_u} {t_name}" if tour_u.lower() not in t_name.lower() else t_name,
                        "country": tour_u,
                        "home": p1_name,
                        "away": p2_name,
                        "kickoff": kick.strftime("%Y-%m-%dT%H:%M:00Z"),
                        "odds": odds,
                        "extra": {
                            "sport": "tennis",
                            "espn_sport_path": f"tennis/{tour}",
                            "espn_id": cid,
                            "tourney_id": str(ev.get("id") or ""),
                            "date": cdate[:10],
                            "league_slug": f"tennis.{tour}",
                            "surface": surface,
                            "round": rnd,
                            "best_of": best_of,
                            "home_id": p1_id,
                            "away_id": p2_id,
                            "home_rank": r1,
                            "away_rank": r2,
                            "home_seed": s1,
                            "away_seed": s2,
                            "home_rec": f"#{r1}" if r1 else (f"Seed {s1}" if s1 else ""),
                            "away_rec": f"#{r2}" if r2 else (f"Seed {s2}" if s2 else ""),
                            "home_logo": ((c1.get("athlete") or {}).get("flag") or {}).get("href", ""),
                            "away_logo": ((c2.get("athlete") or {}).get("flag") or {}).get("href", ""),
                        },
                    })
                except Exception as _ign:
                    ignored("providers.multisport._fetch_tennis_tour", _ign)
                    continue
    return out

def upcoming(db, now=None, catalog_h=96):
    """Restituisce eventi imminenti Basket (NBA, Eurolega, EuroCup, NCAAB, WNBA, NCAAW, G League, NBL, FIBA)
    e Tennis (ATP + WTA)."""
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    horizon_h = min(int(catalog_h or 96), 96)
    events = []
    counts = {}

    try:
        nba = _fetch_nba_games(db, now, horizon_h=horizon_h)
        events.extend(nba)
        counts["NBA"] = len(nba)
    except Exception as e:
        print(f"[multisport] NBA saltato: {type(e).__name__}: {e}")

    try:
        ncaab = _fetch_ncaab_games(now, horizon_h=min(horizon_h, 48))
        events.extend(ncaab)
        counts["NCAAB"] = len(ncaab)
    except Exception as e:
        print(f"[multisport] NCAAB saltato: {type(e).__name__}: {e}")

    # Ranking mondiali ATP/WTA caricati sul thread principale (db.set_meta non e' thread-safe)
    try:
        tennis_ranks = _load_tennis_rankings(db)
    except Exception as e:
        print(f"[multisport] ranking tennis saltati: {type(e).__name__}: {e}")
        tennis_ranks = {}

    # Eurolega + EuroCup (API ufficiale gratuita) + altre leghe basket ESPN + Tennis ATP/WTA in parallelo
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = {
            "Eurolega": pool.submit(_fetch_euroleague_comp, "E", "el", "euroleague", "Eurolega", now, min(int(catalog_h or 168), 168)),
            "EuroCup": pool.submit(_fetch_euroleague_comp, "U", "ec", "eurocup", "EuroCup", now, min(int(catalog_h or 168), 168)),
            "ATP": pool.submit(_fetch_tennis_tour, "atp", ATP_SB, now, min(horizon_h, 72), tennis_ranks.get("atp")),
            "WTA": pool.submit(_fetch_tennis_tour, "wta", WTA_SB, now, min(horizon_h, 72), tennis_ranks.get("wta")),
        }
        for slug, pref, lkey, lname, cty, req_odds, max_g in EXTRA_ESPN_BASKET:
            futs[lname] = pool.submit(
                _fetch_espn_basket_league, slug, pref, lkey, lname, cty, now,
                min(horizon_h, 72), req_odds, max_g,
            )
        for lbl, fut in futs.items():
            try:
                res = fut.result()
                events.extend(res)
                if res:
                    counts[lbl] = len(res)
            except Exception as e:
                print(f"[multisport] {lbl} saltato: {type(e).__name__}: {e}")

    if events:
        summary = ", ".join(f"{k} {v}" for k, v in counts.items() if v)
        print(f"[multisport] trovati {len(events)} eventi ({summary})")
    return events


def _parse_tennis_sets(comp, allow_winner_only=False):
    """Calcola set vinti (h_sets, a_sets) per una competizione tennis finita.
    Non fabbrica mai 2-0 se mancano i linescores: restituisce None (o winner_only oltre la finestra di grazia)."""
    st_name = ((comp.get("status") or {}).get("type") or {}).get("name", "")
    st_detail = str(((comp.get("status") or {}).get("type") or {}).get("shortDetail") or "").lower()
    if st_name in DEAD_STATUSES or "ret" in st_detail or "w/o" in st_detail or "walkover" in st_detail:
        return None
    comps = sorted(comp.get("competitors") or [], key=lambda x: int(x.get("order") or 9))
    if len(comps) != 2:
        return None
    ls1 = comps[0].get("linescores") or []
    ls2 = comps[1].get("linescores") or []
    if not ls1 or not ls2:
        if allow_winner_only:
            if comps[0].get("winner") is True:
                return {"h": 1, "a": 0, "hth": None, "hta": None, "winner_only": True}
            if comps[1].get("winner") is True:
                return {"h": 0, "a": 1, "hth": None, "hta": None, "winner_only": True}
        return None
    s1 = s2 = 0
    for a, b in zip(ls1, ls2):
        va, vb = float(a.get("value") or 0), float(b.get("value") or 0)
        if max(va, vb) < 6:
            return None  # set incompleto / ritiro non segnalato
        if va > vb:
            s1 += 1
        elif vb > va:
            s2 += 1
    if s1 == 0 and s2 == 0:
        return None
    # Controllo coerenza col flag winner di ESPN (esclude ritiri parziali non marcati nello status)
    if comps[0].get("winner") is True and s1 <= s2:
        return None
    if comps[1].get("winner") is True and s2 <= s1:
        return None
    return {"h": s1, "a": s2, "hth": None, "hta": None}


def _finish_espn_basket_comp(db, ev, comp, st):
    """Applica esito/annullamento di una competition basket ESPN. Ritorna 'done', 'cancelled' o None."""
    name = (st or {}).get("name", "")
    if name in DEAD_STATUSES:
        db.finish_event(ev["id"], None, status="cancelled", commit=False)
        return "cancelled"
    if (st or {}).get("completed") and (name in FINAL_STATUSES or "FINAL" in name):
        comps = (comp or {}).get("competitors") or []
        hc = next((t for t in comps if t.get("homeAway") == "home"), None)
        ac = next((t for t in comps if t.get("homeAway") == "away"), None)
        if hc and ac:
            try:
                hs_raw, as_raw = hc.get("score"), ac.get("score")
                if hs_raw is None or str(hs_raw).strip() == "" or as_raw is None or str(as_raw).strip() == "":
                    return None
                h, a = int(float(hs_raw)), int(float(as_raw))
                if h <= 0 or a <= 0 or h == a:
                    return None
                score = {"h": h, "a": a, "hth": None, "hta": None}
                db.finish_event(ev["id"], score, status="finished", commit=False)
                return "done"
            except (TypeError, ValueError):
                pass
    return None


def resolve_events(db, due_events):
    """Referta gli eventi Basket (ESPN + Eurolega/EuroCup) e Tennis scaduti."""
    if not due_events:
        return 0
    now = datetime.now(timezone.utc)
    basket_by_path = {}  # espn_sport_path -> {map: {espn_id: ev}, days: set}
    euro_due = []        # eventi Eurolega / EuroCup (el-* / ec-*)
    tennis_by_tour = {}  # atp|wta -> {map: {comp_id: ev}, days: set}
    for ev in due_events:
        ex = ev.get("extra") or {}
        sp = ex.get("sport") or ev.get("sport") or "soccer"
        if str(ev["id"]).startswith(("el-", "ec-")) or ex.get("el_comp"):
            euro_due.append(ev)
            continue
        eid = str(ex.get("espn_id") or "")
        if not eid:
            eid = re.sub(r"^espn-(nba|ncaab|wnba|ncaaw|gleague|nbl|fiba|atp|wta)-", "", str(ev["id"]))
        if sp == "basketball":
            path = ex.get("espn_sport_path") or ("basketball/mens-college-basketball" if ev["id"].startswith("espn-ncaab-") else "basketball/nba")
            if path == "basketball/ncaab":
                path = "basketball/mens-college-basketball"
            bucket = basket_by_path.setdefault(path, {"map": {}, "days": set()})
            bucket["map"][eid] = ev
            try:
                k = datetime.strptime(ev["kickoff"][:10], "%Y-%m-%d")
                bucket["days"].update({k - timedelta(days=1), k, k + timedelta(days=1)})
            except Exception as _ign:
                ignored("providers.multisport.resolve_events", _ign)
        elif sp == "tennis":
            tour = "wta" if (ev["id"].startswith("espn-wta-") or ev.get("league_key") == "wta") else "atp"
            bucket = tennis_by_tour.setdefault(tour, {"map": {}, "days": set()})
            bucket["map"][eid] = ev
            try:
                k = datetime.strptime(ev["kickoff"][:10], "%Y-%m-%d")
                bucket["days"].update({k - timedelta(days=1), k, k + timedelta(days=1)})
            except Exception as _ign:
                ignored("providers.multisport.resolve_events", _ign)

    done = 0
    cancelled = 0
    for path, bucket in basket_by_path.items():
        slug = path.split("/", 1)[1] if "/" in path else "nba"
        base_url = ESPN_BASKET_SB.format(slug=slug)
        # Su NCAA senza groups=50 lo scoreboard ESPN restituisce solo le 5-10 partite Top-25/featured:
        # le altre gare (es. NCAAW non rankate) spariscono e restano bloccate fino allo scadere dei 4 giorni.
        sb_extra = "&groups=50&limit=300" if slug in NCAA_BASKET_SLUGS else "&limit=100"
        resolved_ids = set()
        for day in sorted(bucket["days"]):
            data = _fetch(f"{base_url}?dates={day:%Y%m%d}{sb_extra}")
            for e in (data or {}).get("events") or []:
                eid = str(e.get("id") or "")
                ev = bucket["map"].get(eid)
                if not ev or eid in resolved_ids:
                    continue
                comp = (e.get("competitions") or [{}])[0]
                st = (e.get("status") or {}).get("type") or {}
                outcome = _finish_espn_basket_comp(db, ev, comp, st)
                if outcome == "done":
                    done += 1
                    resolved_ids.add(eid)
                elif outcome == "cancelled":
                    cancelled += 1
                    resolved_ids.add(eid)
        # Fallback diretto su /summary?event= per qualsiasi partita assente dallo scoreboard (es. divisioni minori / cambio data)
        for eid, ev in bucket["map"].items():
            if eid in resolved_ids:
                continue
            summ = _fetch(ESPN_BASKET_SUMMARY.format(slug=slug, eid=eid), timeout=10)
            comp = ((summ or {}).get("header") or {}).get("competitions", [{}])[0] if isinstance(summ, dict) else {}
            st = (comp.get("status") or {}).get("type") or {}
            outcome = _finish_espn_basket_comp(db, ev, comp, st)
            if outcome == "done":
                done += 1
                resolved_ids.add(eid)
            elif outcome == "cancelled":
                cancelled += 1
                resolved_ids.add(eid)

    for ev in euro_due:
        ex = ev.get("extra") or {}
        comp = ex.get("el_comp") or ("E" if str(ev["id"]).startswith("el-") else "U")
        parts = str(ev["id"]).split("-")
        season = ex.get("el_season") or (parts[1] if len(parts) >= 3 else "")
        code = ex.get("el_code") or (parts[2] if len(parts) >= 3 else "")
        if not (comp and season and code):
            continue
        g = _fetch(EUROLEAGUE_GAME.format(comp=comp, season=season, code=code), timeout=10)
        if not isinstance(g, dict):
            continue
        if g.get("played"):
            ls = (g.get("local") or {}).get("score")
            rs = (g.get("road") or {}).get("score")
            if ls is not None and rs is not None:
                try:
                    h, a = int(ls), int(rs)
                    if h > 0 and a > 0 and h != a:
                        score = {"h": h, "a": a, "hth": None, "hta": None}
                        db.finish_event(ev["id"], score, status="finished", commit=False)
                        done += 1
                except (TypeError, ValueError):
                    pass

    for tour, bucket in tennis_by_tour.items():
        base_url = ATP_SB if tour == "atp" else WTA_SB
        tmap = bucket["map"]
        resolved_ids = set()
        # Controlla prima le date del match (±1g) e solo se resta qualcosa lo scoreboard corrente senza data
        urls = [f"{base_url}?dates={day:%Y%m%d}" for day in sorted(bucket["days"])] + [base_url]
        for url in urls:
            if len(resolved_ids) >= len(tmap):
                break
            data = _fetch(url)
            for ev_t in (data or {}).get("events") or []:
                for grp in ev_t.get("groupings") or []:
                    for comp in grp.get("competitions") or []:
                        cid = str(comp.get("id") or "")
                        ev = tmap.get(cid)
                        if not ev or cid in resolved_ids:
                            continue
                        st = (comp.get("status") or {}).get("type") or {}
                        name = st.get("name", "")
                        if name in DEAD_STATUSES:
                            db.finish_event(ev["id"], None, status="cancelled", commit=False)
                            cancelled += 1
                            resolved_ids.add(cid)
                        elif st.get("completed"):
                            ko_dt = None
                            try:
                                ko_dt = datetime.fromisoformat(str(ev.get("kickoff") or "").replace("Z", "+00:00"))
                                if ko_dt.tzinfo is None:
                                    ko_dt = ko_dt.replace(tzinfo=timezone.utc)
                            except Exception:
                                ko_dt = None
                            allow_wo = bool(ko_dt and (now - ko_dt).total_seconds() >= 6 * 3600)
                            score = _parse_tennis_sets(comp, allow_winner_only=allow_wo)
                            if score:
                                db.finish_event(ev["id"], score, status="finished", commit=False)
                                done += 1
                                resolved_ids.add(cid)
                            elif allow_wo:
                                db.finish_event(ev["id"], None, status="cancelled", commit=False)
                                cancelled += 1
                                resolved_ids.add(cid)

    if done or cancelled:
        db.commit()
        extra_msg = f" ({cancelled} annullati)" if cancelled else ""
        print(f"[multisport] eventi Basket/Tennis refertati: {done}{extra_msg}")
    return done
