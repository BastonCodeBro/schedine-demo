"""Provider gratuito multi-sport via ESPN (Basket NBA/NCAAB + Tennis ATP/WTA).

Nessuna API key richiesta: legge gli scoreboard pubblici ESPN per calendario, quote ESPN BET,
stato fisico/infortuni NBA, BPI predictor, back-to-back e risultati finali per la refertazione.
"""
import json
import math
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from ..markets import EST_BOOK, EST_MARGIN

NBA_SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
NBA_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={eid}"
NCAAB_SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard"
NCAAB_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/summary?event={eid}"
ATP_SB = "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard"
WTA_SB = "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard"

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


def _parse_basket_odds(comp, p_home_fallback=0.54):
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

        # Spread casa (es. -4.5 -> AH-4.5)
        sp_val = o.get("spread")
        ps = o.get("pointSpread") or {}
        h_sp_line = _half_line((ps.get("home") or {}).get("close", {}).get("line") or sp_val)
        if h_sp_line is not None and abs(h_sp_line) <= 28.5:
            h_sp_odds = _us_to_dec((ps.get("home") or {}).get("close", {}).get("odds")
                                   or (o.get("homeTeamOdds") or {}).get("spreadOdds")) or 1.91
            a_sp_odds = _us_to_dec((ps.get("away") or {}).get("close", {}).get("odds")
                                   or (o.get("awayTeamOdds") or {}).get("spreadOdds")) or 1.91
            mkt_ah = f"AH{h_sp_line:+g}"
            odds.setdefault(mkt_ah, {}).setdefault("1", {})[book] = h_sp_odds
            odds.setdefault(mkt_ah, {}).setdefault("2", {})[book] = a_sp_odds

        # Over/Under punti totali (es. 224.5 -> OU224.5)
        tot_line = _half_line(o.get("overUnder"))
        if tot_line is not None and 90.5 <= tot_line <= 285.5:
            tot_obj = o.get("total") or {}
            ov_odds = _us_to_dec((tot_obj.get("over") or {}).get("close", {}).get("odds") or o.get("overOdds")) or 1.91
            un_odds = _us_to_dec((tot_obj.get("under") or {}).get("close", {}).get("odds") or o.get("underOdds")) or 1.91
            mkt_ou = f"OU{tot_line:g}"
            odds.setdefault(mkt_ou, {}).setdefault("Over", {})[book] = ov_odds
            odds.setdefault(mkt_ou, {}).setdefault("Under", {})[book] = un_odds

    if "ML" not in odds:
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

    played_by_day = {}  # date_str -> set(team_id)
    raw_events = []
    for day_str, data in fetched:
        for e in (data or {}).get("events") or []:
            comp = (e.get("competitions") or [{}])[0]
            comps = comp.get("competitors") or []
            for c in comps:
                tid = str((c.get("team") or {}).get("id") or "")
                if tid:
                    played_by_day.setdefault(day_str, set()).add(tid)
            if (e.get("status") or {}).get("type", {}).get("state") == "pre":
                raw_events.append(e)

    seen = {}
    summ_cache = (db.get_meta("ms_nba_summaries") or {}) if db is not None else {}
    now_ts = time.time()
    summ_cache = {k: v for k, v in summ_cache.items() if now_ts - float((v or {}).get("t") or 0) < SUMMARY_TTL}
    need_summary = []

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

            gday = kick.date()
            prev_day = (gday - timedelta(days=1)).isoformat()
            prev2_day = (gday - timedelta(days=2)).isoformat()
            h_b2b = hid in played_by_day.get(prev_day, set())
            a_b2b = aid in played_by_day.get(prev_day, set())
            h_rest = 1 if h_b2b else (2 if hid in played_by_day.get(prev2_day, set()) else 3)
            a_rest = 1 if a_b2b else (2 if aid in played_by_day.get(prev2_day, set()) else 3)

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
        except Exception:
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
    days = [now, now + timedelta(days=1)]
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
            except Exception:
                continue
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


def _tennis_prob_from_ranks(r1, r2):
    """Probabilita' stimata di vittoria player 1 da ranking/seed ATP/WTA (log-diff regolare)."""
    if not r1 or not r2 or r1 <= 0 or r2 <= 0:
        return 0.50
    # Un ranking migliore (piu' basso) da' vantaggio; scala logaritmica morbida
    diff = math.log(r2 + 4.0) - math.log(r1 + 4.0)
    p = 1.0 / (1.0 + math.exp(-1.15 * diff))
    return max(0.16, min(0.84, p))


def _fetch_tennis_tour(tour, url, now, horizon_h=72):
    """Scarica i match di singolare imminenti ATP o WTA dallo scoreboard ESPN."""
    data = _fetch(url)
    if not isinstance(data, dict):
        return []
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
                continue  # solo singolare maschile/femminile (evita doppi e qualificazioni rumorose)
            for comp in grp.get("competitions") or []:
                try:
                    st = (comp.get("status") or {}).get("type") or {}
                    if st.get("state") != "pre":
                        continue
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

                    def _rk(c):
                        for k in ("curatedRank", "rank"):
                            v = c.get(k)
                            if isinstance(v, dict):
                                v = v.get("current")
                            try:
                                iv = int(v)
                                if 1 <= iv <= 1500:
                                    return iv
                            except (TypeError, ValueError):
                                pass
                        return None

                    r1, r2 = _rk(c1), _rk(c2)
                    p1 = _tennis_prob_from_ranks(r1, r2)
                    odds = _parse_basket_odds(comp, p_home_fallback=p1)
                    # Set handicap stimato solo se best-of-3 e non gia' quotato
                    if best_of == 3 and "AH-1.5" not in odds:
                        p_20 = max(0.08, min(0.75, p1 * (0.45 + 0.38 * p1)))
                        p_02 = max(0.08, min(0.75, (1.0 - p1) * (0.45 + 0.38 * (1.0 - p1))))
                        odds["AH-1.5"] = _est_two_way(p_20)
                        odds["AH+1.5"] = _est_two_way(1.0 - p_02)

                    rnd = (comp.get("round") or {}).get("displayName") or ""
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
                            "home_id": str((c1.get("athlete") or {}).get("id") or c1.get("id") or ""),
                            "away_id": str((c2.get("athlete") or {}).get("id") or c2.get("id") or ""),
                            "home_rank": r1,
                            "away_rank": r2,
                            "home_rec": f"#{r1}" if r1 else "",
                            "away_rec": f"#{r2}" if r2 else "",
                            "home_logo": ((c1.get("athlete") or {}).get("flag") or {}).get("href", ""),
                            "away_logo": ((c2.get("athlete") or {}).get("flag") or {}).get("href", ""),
                        },
                    })
                except Exception:
                    continue
    return out


def upcoming(db, now=None, catalog_h=96):
    """Restituisce eventi imminenti Basket (NBA + top NCAAB) e Tennis (ATP + WTA)."""
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    horizon_h = min(int(catalog_h or 96), 96)
    events = []
    try:
        nba = _fetch_nba_games(db, now, horizon_h=horizon_h)
        events.extend(nba)
    except Exception as e:
        print(f"[multisport] NBA saltato: {type(e).__name__}: {e}")
        nba = []
    try:
        ncaab = _fetch_ncaab_games(now, horizon_h=min(horizon_h, 48))
        events.extend(ncaab)
    except Exception as e:
        print(f"[multisport] NCAAB saltato: {type(e).__name__}: {e}")
        ncaab = []
    atp, wta = [], []
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_atp = pool.submit(_fetch_tennis_tour, "atp", ATP_SB, now, min(horizon_h, 72))
            f_wta = pool.submit(_fetch_tennis_tour, "wta", WTA_SB, now, min(horizon_h, 72))
            atp, wta = f_atp.result(), f_wta.result()
        events.extend(atp)
        events.extend(wta)
    except Exception as e:
        print(f"[multisport] Tennis saltato: {type(e).__name__}: {e}")
    if events:
        print(f"[multisport] trovati {len(events)} eventi (NBA {len(nba)}, NCAAB {len(ncaab)}, ATP {len(atp)}, WTA {len(wta)})")
    return events


def _parse_tennis_sets(comp):
    """Calcola set vinti (h_sets, a_sets) per una competizione tennis finita. None se ritiro/walkover."""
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
        # Fallback su flag winner se linescores assenti ma stato completato regolare
        if comps[0].get("winner") is True:
            return {"h": 2, "a": 0, "hth": None, "hta": None}
        if comps[1].get("winner") is True:
            return {"h": 0, "a": 2, "hth": None, "hta": None}
        return None
    s1 = s2 = 0
    for a, b in zip(ls1, ls2):
        va, vb = float(a.get("value") or 0), float(b.get("value") or 0)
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


def resolve_events(db, due_events):
    """Referta gli eventi Basket e Tennis scaduti interrogando gli scoreboard ESPN dedicati."""
    if not due_events:
        return 0
    basket_by_path = {}  # espn_sport_path -> {espn_id: ev, days: set}
    tennis_by_tour = {}  # atp|wta -> {comp_id: ev}
    for ev in due_events:
        ex = ev.get("extra") or {}
        sp = ex.get("sport") or ev.get("sport") or "soccer"
        eid = str(ex.get("espn_id") or "")
        if not eid:
            eid = re.sub(r"^espn-(nba|ncaab|atp|wta)-", "", str(ev["id"]))
        if sp == "basketball":
            path = ex.get("espn_sport_path") or ("basketball/ncaab" if ev["id"].startswith("espn-ncaab-") else "basketball/nba")
            if path == "basketball/ncaab":
                path = "basketball/mens-college-basketball"
            bucket = basket_by_path.setdefault(path, {"map": {}, "days": set()})
            bucket["map"][eid] = ev
            try:
                k = datetime.strptime(ev["kickoff"][:10], "%Y-%m-%d")
                bucket["days"].update({k - timedelta(days=1), k, k + timedelta(days=1)})
            except Exception:
                pass
        elif sp == "tennis":
            tour = "wta" if (ev["id"].startswith("espn-wta-") or ev.get("league_key") == "wta") else "atp"
            tennis_by_tour.setdefault(tour, {})[eid] = ev

    done = 0
    for path, bucket in basket_by_path.items():
        base_url = NBA_SB if path.endswith("/nba") else NCAAB_SB
        for day in sorted(bucket["days"]):
            data = _fetch(f"{base_url}?dates={day:%Y%m%d}&limit=100")
            for e in (data or {}).get("events") or []:
                ev = bucket["map"].get(str(e.get("id") or ""))
                if not ev:
                    continue
                st = (e.get("status") or {}).get("type") or {}
                name = st.get("name", "")
                if name in DEAD_STATUSES:
                    db.finish_event(ev["id"], None, status="cancelled", commit=False)
                elif st.get("completed") and (name in FINAL_STATUSES or "FINAL" in name):
                    comp = (e.get("competitions") or [{}])[0]
                    comps = comp.get("competitors") or []
                    hc = next((t for t in comps if t.get("homeAway") == "home"), None)
                    ac = next((t for t in comps if t.get("homeAway") == "away"), None)
                    if hc and ac:
                        try:
                            score = {"h": int(hc.get("score") or 0), "a": int(ac.get("score") or 0), "hth": None, "hta": None}
                            db.finish_event(ev["id"], score, status="finished", commit=False)
                            done += 1
                        except (TypeError, ValueError):
                            pass

    for tour, tmap in tennis_by_tour.items():
        data = _fetch(ATP_SB if tour == "atp" else WTA_SB)
        for ev_t in (data or {}).get("events") or []:
            for grp in ev_t.get("groupings") or []:
                for comp in grp.get("competitions") or []:
                    ev = tmap.get(str(comp.get("id") or ""))
                    if not ev:
                        continue
                    st = (comp.get("status") or {}).get("type") or {}
                    name = st.get("name", "")
                    if name in DEAD_STATUSES:
                        db.finish_event(ev["id"], None, status="cancelled", commit=False)
                    elif st.get("completed"):
                        score = _parse_tennis_sets(comp)
                        db.finish_event(ev["id"], score, status="finished" if score else "cancelled", commit=False)
                        if score:
                            done += 1

    if done:
        db.commit()
        print(f"[multisport] eventi Basket/Tennis refertati: {done}")
    return done
