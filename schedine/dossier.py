"""Dossier Partita condiviso e paletti oggettivi per tutti gli agenti.

Raccoglie in un'unica struttura per ogni partita:
- Forma ultime 5 e 10 gare, punti/partita, gol fatti/subiti, clean sheet, siccita' gol, % Over 2.5, % GG
- Rendimento separato Casa (per la squadra di casa) e Trasferta (per l'ospite)
- Giorni di riposo dall'ultima partita e gare negli ultimi 14 giorni (fatica di coppa)
- Scontri diretti (H2H) dai risultati storici ed ESPN
- Classifica (posizione, punti, DR) e formazioni/infortuni (da ESPN / API-Football)
- Previsioni del modello Dixon-Coles vs quote attuali e movimento quote
- Guardrail oggettivo (`dossier_guardrail`) che impedisce scommesse assurde o contro-segnale
"""
import json
import re
import time
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from .markets import consensus_probabilities, market_probabilities
from .silenzio import ignored

CORE_LEAGUES = {
    # Top 5 Europa + Coppe Europee + Mondiale
    "730", "700", "740", "720", "710",
    "775", "776", "20296", "606",
    # Seconde divisioni Top 5
    "3931", "3914", "3921", "3927", "3926",
    # Altri campionati europei affidabili
    "725", "715", "3901", "3946", "735", "3907", "3911", "3955", "3913", "3960", "3945",
    # Coppe nazionali principali
    "3956", "3918", "3920", "3951", "3954",
    # Top Americhe & Mondo
    "630", "745", "770", "760", "21231", "783",
}


def _match_outcome(gf, ga):
    return "W" if gf > ga else ("D" if gf == ga else "L")


def _pts(res):
    return 3 if res == "W" else (1 if res == "D" else 0)


class TeamHistoryIndex:
    """Indicizza una volta per tick tutta la tabella results per calcoli istantanei di forma, split, H2H e riposo."""

    def __init__(self, db):
        self.by_team = defaultdict(list)
        self.by_pair = defaultdict(list)
        self.team_ppg = {}
        try:
            rows = db.q("SELECT day, league_key, home_id, away_id, home, away, hg, ag, xg_h, xg_a, sot_h, sot_a FROM results ORDER BY day DESC")
        except Exception:
            rows = db.q("SELECT day, league_key, home_id, away_id, home, away, hg, ag FROM results ORDER BY day DESC")
        for r in rows:
            hid, aid = str(r["home_id"] or ""), str(r["away_id"] or "")
            if not hid or not aid:
                continue
            day = r["day"]
            hg, ag = int(r["hg"]), int(r["ag"])
            xg_h = r.get("xg_h")
            xg_a = r.get("xg_a")
            sot_h = r.get("sot_h")
            sot_a = r.get("sot_a")
            self.by_team[hid].append((day, True, aid, r["away"], hg, ag, xg_h, xg_a, sot_h, sot_a))
            self.by_team[aid].append((day, False, hid, r["home"], ag, hg, xg_a, xg_h, sot_a, sot_h))
            pair = (hid, aid) if hid < aid else (aid, hid)
            self.by_pair[pair].append((day, hid, aid, hg, ag))
        # Forza media di ciascuna squadra (PPG sulle ultime 15 gare) per calcolare Strength of Schedule (0 API)
        for tid, games in self.by_team.items():
            sample = games[:15]
            if len(sample) >= 3:
                self.team_ppg[tid] = round(sum(_pts(_match_outcome(g[4], g[5])) for g in sample) / len(sample), 2)

    def team_stats(self, team_id, match_day, side):
        """side: 'home' o 'away'. Calcola forma 5/10, split sede, strisce, gol, Over/GG e riposo."""
        tid = str(team_id or "")
        hist = [g for g in self.by_team.get(tid, ()) if g[0] < match_day]
        if not hist:
            return {}
        last5 = hist[:5]
        last10 = hist[:10]
        res5 = [_match_outcome(g[4], g[5]) for g in last5]

        def _agg(games):
            n = len(games)
            if not n:
                return 0.0, 0.0, 0.0, 0.0, 0.0
            pts = sum(_pts(_match_outcome(g[4], g[5])) for g in games)
            gf = sum(g[4] for g in games)
            ga = sum(g[5] for g in games)
            ov = sum(1 for g in games if g[4] + g[5] >= 3)
            gg = sum(1 for g in games if g[4] > 0 and g[5] > 0)
            return round(pts / n, 2), round(gf / n, 2), round(ga / n, 2), round(ov / n, 2), round(gg / n, 2)

        ppg5, gf5, ga5, _, _ = _agg(last5)
        ppg10, gf10, ga10, ov10, gg10 = _agg(last10)

        # Strisce correnti
        win_s = loss_s = unb_s = winless_s = 0
        for g in hist:
            r = _match_outcome(g[4], g[5])
            if r == "W":
                win_s += 1
            else:
                break
        for g in hist:
            r = _match_outcome(g[4], g[5])
            if r == "L":
                loss_s += 1
            else:
                break
        for g in hist:
            r = _match_outcome(g[4], g[5])
            if r in ("W", "D"):
                unb_s += 1
            else:
                break
        for g in hist:
            r = _match_outcome(g[4], g[5])
            if r in ("D", "L"):
                winless_s += 1
            else:
                break

        want_home = side == "home"
        split_games = [g for g in hist if g[1] == want_home][:8]
        s_ppg, s_gf, s_ga, s_ov, _ = _agg(split_games)
        s_res = [_match_outcome(g[4], g[5]) for g in split_games[:5]]

        # Riposo e densita' calendario
        rest_days = None
        games_14d = 0
        try:
            md = date.fromisoformat(match_day[:10])
            rest_days = (md - date.fromisoformat(hist[0][0])).days
            cut14 = (md - timedelta(days=14)).isoformat()
            games_14d = sum(1 for g in hist if g[0] >= cut14)
        except Exception as _ign:
            ignored("dossier.team_stats", _ign)

        out_stats = {
            "n": len(hist),
            "form5": "".join(res5),
            "ppg5": ppg5,
            "ppg10": ppg10,
            "gf5": gf5,
            "ga5": ga5,
            "gf10": gf10,
            "ga10": ga10,
            "over25_10": ov10,
            "btts_10": gg10,
            "cs5": sum(1 for g in last5 if g[5] == 0),
            "fts5": sum(1 for g in last5 if g[4] == 0),
            "win_streak": win_s,
            "loss_streak": loss_s,
            "unbeaten_streak": unb_s,
            "winless_streak": winless_s,
            "split_n": len(split_games),
            "split_form5": "".join(s_res),
            "split_ppg": s_ppg,
            "split_gf": s_gf,
            "split_ga": s_ga,
            "split_over25": s_ov,
            "split_w": sum(1 for g in split_games if g[4] > g[5]),
            "split_d": sum(1 for g in split_games if g[4] == g[5]),
            "split_l": sum(1 for g in split_games if g[4] < g[5]),
            "rest_days": rest_days,
            "games_14d": games_14d,
        }
        xg_valid = [g for g in last5 if len(g) >= 8 and g[6] is not None and g[7] is not None and g[6] >= 0 and g[7] >= 0]
        if len(xg_valid) >= 2:
            gf_xg = sum(float(g[4]) for g in xg_valid) / len(xg_valid)
            out_stats["xgf5"] = round(sum(float(g[6]) for g in xg_valid) / len(xg_valid), 2)
            out_stats["xga5"] = round(sum(float(g[7]) for g in xg_valid) / len(xg_valid), 2)
            out_stats["xg_overperf5"] = round(gf_xg - out_stats["xgf5"], 2)
        sot_valid = [g for g in last5 if len(g) >= 10 and g[8] is not None and g[8] >= 0]
        if len(sot_valid) >= 2:
            out_stats["sot5"] = round(sum(float(g[8]) for g in sot_valid) / len(sot_valid), 1)
        # Strength of Schedule: forza media degli avversari affrontati nelle ultime 5 partite (PPG medio avversari)
        opp_ppgs = [self.team_ppg[g[2]] for g in last5 if g[2] in self.team_ppg]
        if len(opp_ppgs) >= 3:
            avg_opp = round(sum(opp_ppgs) / len(opp_ppgs), 2)
            out_stats["opp_ppg5"] = avg_opp
            # PPG aggiustato: bonus/malus in base a quanto gli avversari erano sopra/sotto la media 1.35
            out_stats["adj_ppg5"] = round(max(0.0, min(3.0, ppg5 + (avg_opp - 1.35) * 0.65)), 2)
        return out_stats

    def h2h(self, home_id, away_id, match_day):
        hid, aid = str(home_id or ""), str(away_id or "")
        if not hid or not aid:
            return None
        pair = (hid, aid) if hid < aid else (aid, hid)
        games = [g for g in self.by_pair.get(pair, ()) if g[0] < match_day][:6]
        if not games:
            return None
        hw = dr = aw = tot_g = 0
        recent = []
        for day, h, a, hg, ag in games:
            tot_g += hg + ag
            if hg == ag:
                dr += 1
            elif (h == hid and hg > ag) or (a == hid and ag > hg):
                hw += 1
            else:
                aw += 1
            recent.append(f"{day[5:]}: {hg}-{ag}" if h == hid else f"{day[5:]}: {ag}-{hg}")
        return {
            "n": len(games),
            "home_w": hw,
            "draws": dr,
            "away_w": aw,
            "avg_goals": round(tot_g / len(games), 2),
            "recent": recent[:4],
        }


def _norm_team(name):
    return " ".join(str(name or "").lower().replace("-", " ").replace(".", " ").split())


def _norm_player_name(name):
    s = unicodedata.normalize("NFD", str(name or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _match_missing_scorers(injuries, scorers_meta, side):
    """Incrocia la lista infortuni con le quote gol dei marcatori ESPN sul lato scelto ('home'|'away')."""
    if not injuries or not isinstance(scorers_meta, dict):
        return [], 0.0
    inj_norms = [_norm_player_name(x) for x in injuries if str(x or "").strip()]
    inj_norms = [x for x in inj_norms if x]
    if not inj_norms:
        return [], 0.0
    hits = []
    for pname, info in scorers_meta.items():
        if not isinstance(info, dict) or info.get("side") != side:
            continue
        share = float(info.get("share") or 0.0)
        if share < 0.10:
            continue
        pn = _norm_player_name(pname)
        if not pn:
            continue
        tokens = pn.split()
        last = tokens[-1] if tokens else ""
        matched = False
        for inj in inj_norms:
            if re.search(rf"\b{re.escape(pn)}\b", inj):
                matched = True
                break
            if len(last) >= 4 and re.search(rf"\b{re.escape(last)}\b", inj):
                matched = True
                break
        if matched:
            hits.append({"name": str(pname), "share": round(share, 3)})
    hits.sort(key=lambda x: x["share"], reverse=True)
    top = hits[:4]
    total_share = round(sum(x["share"] for x in top), 3)
    return top, total_share


def _match_benched_scorers(lineups, scorers_meta, side):
    """Confronta le formazioni ufficiali ESPN (~60 min prima) con i top scorer della squadra:
    se un bomber chiave (share >= 14%) NON e' tra gli 11 titolari, lo segnala subito."""
    if not isinstance(lineups, dict) or not isinstance(scorers_meta, dict):
        return [], 0.0
    xi_raw = ((lineups.get(side) or {}).get("xi")) or []
    if len(xi_raw) < 9:
        return [], 0.0
    xi_norms = [_norm_player_name(x) for x in xi_raw if str(x or "").strip()]
    xi_lasts = {xn.split()[-1] for xn in xi_norms if xn.split() and len(xn.split()[-1]) >= 4}
    benched = []
    for pname, info in scorers_meta.items():
        if not isinstance(info, dict) or info.get("side") != side:
            continue
        share = float(info.get("share") or 0.0)
        if share < 0.14:
            continue
        pn = _norm_player_name(pname)
        if not pn:
            continue
        toks = pn.split()
        last = toks[-1] if toks else ""
        in_xi = any(pn in xn or xn in pn for xn in xi_norms) or (len(last) >= 4 and last in xi_lasts)
        if not in_xi:
            benched.append({"name": str(pname), "share": round(share, 3), "reason": "not_in_xi"})
    benched.sort(key=lambda x: x["share"], reverse=True)
    top = benched[:3]
    return top, round(sum(x["share"] for x in top), 3)


def _compute_stakes(rank_info):
    """Posta in palio stimata dalla classifica (0 chiamate API): titolo, Europa, salvezza o meta' classifica."""
    if not isinstance(rank_info, dict) or not rank_info.get("rank") or not rank_info.get("total"):
        return None
    try:
        rk = int(rank_info["rank"])
        tot = int(rank_info["total"])
        gp = int(rank_info.get("gp") or 0)
    except (TypeError, ValueError):
        return None
    if tot < 8:
        return None
    late = gp >= 18
    if rk <= 2:
        return "title_race_high" if late else "title_race"
    if rk <= max(4, round(tot * 0.28)):
        return "europe_race_high" if late else "europe_race"
    if rk >= tot - max(2, round(tot * 0.18)):
        return "relegation_fight_high" if late else "relegation_fight"
    return "mid_table_low_stakes" if gp >= 24 else "mid_table"


def _merge_fd_stats(ts, fd_side):
    """Integra le statistiche Football-Data (xG, xPTS, tiri, corner, cartellini) dentro home_stats/away_stats."""
    if not isinstance(fd_side, dict) or not fd_side:
        return ts
    out = dict(ts or {})
    if out.get("xgf5") is None and fd_side.get("xgf5") is not None:
        out["xgf5"] = fd_side["xgf5"]
    if out.get("xga5") is None and fd_side.get("xga5") is not None:
        out["xga5"] = fd_side["xga5"]
    if out.get("xgf5") is not None and out.get("gf5") is not None and out.get("xg_overperf5") is None:
        out["xg_overperf5"] = round(float(out["gf5"]) - float(out["xgf5"]), 2)
    if out.get("sot5") is None and fd_side.get("sot5") is not None:
        out["sot5"] = fd_side["sot5"]
    for k in ("xgf_season", "xga_season", "xpts", "xpts_diff", "shots5", "shots_a5", "sot_a5", "corners5", "corners_a5", "cards5"):
        if fd_side.get(k) is not None:
            out[k] = fd_side[k]
    return out


def _find_standing(standings_map, team_name):
    if not standings_map or not team_name:
        return None
    low = team_name.lower().strip()
    if low in standings_map:
        return standings_map[low]
    t_norm = _norm_team(team_name)
    if not t_norm:
        return None
    for k, v in standings_map.items():
        if _norm_team(k) == t_norm:
            return v
    if len(t_norm) < 4:
        return None
    best = None
    for k, v in standings_map.items():
        kn = _norm_team(k)
        if len(kn) >= 4 and (t_norm in kn or kn in t_norm):
            diff = abs(len(kn) - len(t_norm))
            if best is None or diff < best[0]:
                best = (diff, v)
    return best[1] if best else None


def _market_move(ev):
    ex = ev.get("extra") or {}
    op = ex.get("open_1x2") or {}
    o1 = ev.get("odds", {}).get("1X2", {})
    if not op or not o1:
        return {}
    now_best = {s: max(b.values()) for s, b in o1.items() if b}
    if not all(op.get(s) and now_best.get(s) for s in ("1", "X", "2")):
        return {}
    to = sum(1 / op[s] for s in ("1", "X", "2"))
    tn = sum(1 / now_best[s] for s in ("1", "X", "2"))
    return {s: round(((1 / now_best[s]) / tn - (1 / op[s]) / to) * 100, 1) for s in ("1", "X", "2")}


def _compute_flags(hs, aws, model_lh, model_la, clubelo=None):
    flags = []
    if hs:
        if hs.get("loss_streak", 0) >= 3 or (hs.get("n", 0) >= 5 and hs.get("ppg5", 3) <= 0.6 and hs.get("winless_streak", 0) >= 4):
            flags.append("home_crisis")
        if hs.get("win_streak", 0) >= 3 or (hs.get("n", 0) >= 5 and hs.get("ppg5", 0) >= 2.2):
            flags.append("home_hot")
        if hs.get("n", 0) >= 5 and hs.get("fts5", 0) >= 3:
            flags.append("home_scoring_drought")
        if (hs.get("xg_overperf5") is not None and hs["xg_overperf5"] >= 0.55) or (hs.get("xpts_diff") is not None and hs["xpts_diff"] >= 4.5):
            flags.append("home_overperforming_xg")
        elif (hs.get("xg_overperf5") is not None and hs["xg_overperf5"] <= -0.55) or (hs.get("xpts_diff") is not None and hs["xpts_diff"] <= -4.5):
            flags.append("home_underperforming_xg")
    if aws:
        if aws.get("loss_streak", 0) >= 3 or (aws.get("n", 0) >= 5 and aws.get("ppg5", 3) <= 0.6 and aws.get("winless_streak", 0) >= 4):
            flags.append("away_crisis")
        if aws.get("win_streak", 0) >= 3 or (aws.get("n", 0) >= 5 and aws.get("ppg5", 0) >= 2.2):
            flags.append("away_hot")
        if aws.get("n", 0) >= 5 and aws.get("fts5", 0) >= 3:
            flags.append("away_scoring_drought")
        if (aws.get("xg_overperf5") is not None and aws["xg_overperf5"] >= 0.55) or (aws.get("xpts_diff") is not None and aws["xpts_diff"] >= 4.5):
            flags.append("away_overperforming_xg")
        elif (aws.get("xg_overperf5") is not None and aws["xg_overperf5"] <= -0.55) or (aws.get("xpts_diff") is not None and aws["xpts_diff"] <= -4.5):
            flags.append("away_underperforming_xg")
    hr, ar = (hs or {}).get("rest_days"), (aws or {}).get("rest_days")
    hg14, ag14 = (hs or {}).get("games_14d", 0), (aws or {}).get("games_14d", 0)
    if hr is not None and hr <= 3 and hg14 >= 4 and (ar is None or ar - hr >= 2):
        flags.append("home_fatigue")
    if ar is not None and ar <= 3 and ag14 >= 4 and (hr is None or hr - ar >= 2):
        flags.append("away_fatigue")

    if isinstance(clubelo, dict) and clubelo.get("elo_diff") is not None:
        if clubelo["elo_diff"] >= 120:
            flags.append("elo_edge_home")
        elif clubelo["elo_diff"] <= -120:
            flags.append("elo_edge_away")

    if hs and aws and hs.get("n", 0) >= 6 and aws.get("n", 0) >= 6:
        avg_ov = 0.5 * (hs.get("over25_10", 0.5) + aws.get("over25_10", 0.5))
        tot_lam = (model_lh + model_la) if (model_lh and model_la) else None
        if avg_ov >= 0.65 and (tot_lam is None or tot_lam >= 2.75):
            flags.append("high_scoring_env")
        elif avg_ov <= 0.35 and (tot_lam is None or tot_lam <= 2.25):
            flags.append("low_scoring_env")
    return flags


def load_dossiers(db, event_ids=None):
    if event_ids is not None:
        ids = list(event_ids)
        if not ids:
            return {}
        marks = ",".join("?" * len(ids))
        rows = db.q(f"SELECT event_id, data FROM dossiers WHERE event_id IN ({marks})", ids)
    else:
        rows = db.q("""SELECT d.event_id, d.data FROM dossiers d
                       JOIN events e ON e.id=d.event_id WHERE e.status='open'""")
    return {r["event_id"]: json.loads(r["data"]) for r in rows}


def build_dossiers(db, events, ratings=None, cfg=None, summaries=None, af_data=None, horizon_h=72,
                   weather_map=None, similar_map=None, history_index=None, fd_data=None, clubelo_data=None):
    """Costruisce e aggiorna i Dossier Partita per le gare imminenti e salva in SQLite."""
    idx = history_index if history_index is not None else TeamHistoryIndex(db)
    existing = load_dossiers(db, [e["id"] for e in events])
    now = datetime.now(timezone.utc)
    cutoff = (now + timedelta(hours=horizon_h)).strftime("%Y-%m-%dT%H:%M")
    summaries = summaries or {}
    af_data = af_data or {}
    weather_map = weather_map or {}
    similar_map = similar_map or {}
    fd_data = fd_data or {}
    clubelo_data = clubelo_data or {}

    out = {}
    to_save = []
    now_ts = time.time()
    for ev in events:
        eid = ev["id"]
        ex = ev.get("extra") or {}
        sp = ev.get("sport") or ex.get("sport") or "soccer"
        is_core = ev.get("league_key") in CORE_LEAGUES or sp in ("basketball", "tennis")
        if (ev.get("kickoff") or "")[:16] > cutoff and not is_core and eid not in summaries:
            continue
        prev = existing.get(eid) or {}
        if sp in ("basketball", "tennis"):
            fair = consensus_probabilities(ev.get("odds") or {})
            inj_h = ex.get("injuries_home") or prev.get("injuries_home") or []
            inj_a = ex.get("injuries_away") or prev.get("injuries_away") or []
            flags = []
            if ex.get("home_b2b"):
                flags.append("home_fatigue")
                flags.append("home_b2b")
            if ex.get("away_b2b"):
                flags.append("away_fatigue")
                flags.append("away_b2b")
            if sum(1 for x in inj_h if "out" in str(x).lower()) >= 2:
                flags.append("home_injuries")
            if sum(1 for x in inj_a if "out" in str(x).lower()) >= 2:
                flags.append("away_injuries")
            dos = {
                "sport": sp,
                "is_core": True,
                "espn_id": ex.get("espn_id", ""),
                "home_rec": ex.get("home_rec", ""),
                "away_rec": ex.get("away_rec", ""),
                "home_win_pct": ex.get("home_win_pct"),
                "away_win_pct": ex.get("away_win_pct"),
                "home_b2b": bool(ex.get("home_b2b")),
                "away_b2b": bool(ex.get("away_b2b")),
                "home_rest_days": ex.get("home_rest_days"),
                "away_rest_days": ex.get("away_rest_days"),
                "predictor_home_pct": ex.get("predictor_home_pct"),
                "surface": ex.get("surface", ""),
                "round": ex.get("round", ""),
                "best_of": ex.get("best_of", 3),
                "rank_home_num": ex.get("home_rank"),
                "rank_away_num": ex.get("away_rank"),
                "home_stats": ex.get("home_stats") or prev.get("home_stats") or {},
                "away_stats": ex.get("away_stats") or prev.get("away_stats") or {},
                "h2h": ex.get("h2h") or prev.get("h2h"),
                "injuries_home": inj_h,
                "injuries_away": inj_a,
                "market_ml": {k: round(v, 3) for k, v in (fair.get("ML") or {}).items()},
                "flags": flags,
            }
            out[eid] = dos
            to_save.append((eid, now_ts, json.dumps(dos, ensure_ascii=False, separators=(",", ":"))))
            continue
        day = (ev.get("kickoff") or "")[:10] or now.strftime("%Y-%m-%d")

        hs = idx.team_stats(ex.get("home_id"), day, "home")
        aws = idx.team_stats(ex.get("away_id"), day, "away")
        fd_ev = fd_data.get(eid) or {}
        if fd_ev:
            hs = _merge_fd_stats(hs, fd_ev.get("home"))
            aws = _merge_fd_stats(aws, fd_ev.get("away"))
        h2h = idx.h2h(ex.get("home_id"), ex.get("away_id"), day)

        summ = summaries.get(eid) or {}
        if not h2h and summ.get("h2h_espn"):
            he = summ["h2h_espn"]
            h2h = {"n": len(he.get("games") or []), "summary": he.get("summary", ""), "recent": he.get("games") or []}
        elif not h2h and prev.get("h2h"):
            h2h = prev.get("h2h")

        smap = summ.get("standings_map") or {}
        rank_h = _find_standing(smap, ev["home"]) or prev.get("rank_home")
        rank_a = _find_standing(smap, ev["away"]) or prev.get("rank_away")

        ev_lineups = None
        if ev.get("lineups_json"):
            try:
                ev_lineups = json.loads(ev["lineups_json"]) if isinstance(ev["lineups_json"], str) else ev["lineups_json"]
            except Exception:
                ev_lineups = None
        lineups = summ.get("formazioni") or ev_lineups or prev.get("lineups")
        summ_inj = summ.get("injuries") if isinstance(summ.get("injuries"), dict) else {}
        af = af_data.get(eid) or {}
        inj_h = summ_inj.get("home") or af.get("injuries_home") or prev.get("injuries_home") or []
        inj_a = summ_inj.get("away") or af.get("injuries_away") or prev.get("injuries_away") or []
        af_advice = af.get("af_advice") or prev.get("af_advice") or ""

        referee = summ.get("referee") or prev.get("referee") or ""
        ref_stats = prev.get("referee_stats")
        if referee and fd_ev.get("refs"):
            from .providers import footballdata
            ref_stats = footballdata.match_referee(referee, fd_ev["refs"]) or ref_stats
        clubelo = clubelo_data.get(eid) or prev.get("clubelo")

        lam = ratings.predict(ev) if ratings else None
        model_probs = None
        if lam:
            rho_l, ht_l = ratings.league_params(ev.get("league_key")) if hasattr(ratings, "league_params") else (-0.08, 0.45)
            mp = market_probabilities(*lam, ht_share=ht_l, rho=rho_l)
            model_probs = {
                "1X2": {k: round(v, 3) for k, v in mp["1X2"].items()},
                "OU2.5": {k: round(v, 3) for k, v in mp["OU2.5"].items()},
                "GGNG": {k: round(v, 3) for k, v in mp["GGNG"].items()},
            }
        fair = consensus_probabilities(ev.get("odds") or {})
        mkt_1x2 = {k: round(v, 3) for k, v in (fair.get("1X2") or {}).items()}
        mkt_ou25 = {k: round(v, 3) for k, v in (fair.get("OU2.5") or {}).items()}

        model_lh = round(lam[0], 2) if lam else None
        model_la = round(lam[1], 2) if lam else None
        scorers_meta = ex.get("scorers_base") or ex.get("scorers") or prev.get("scorers_meta") or {}
        ms_h, mshare_h = _match_missing_scorers(inj_h, scorers_meta, "home")
        ms_a, mshare_a = _match_missing_scorers(inj_a, scorers_meta, "away")
        bench_h, bshare_h = _match_benched_scorers(lineups, scorers_meta, "home")
        bench_a, bshare_a = _match_benched_scorers(lineups, scorers_meta, "away")
        # Unisci i bomber assenti per infortunio e quelli lasciati fuori dagli 11 titolari ufficiali (senza doppioni)
        seen_h = {_norm_player_name(x["name"]) for x in ms_h}
        for b in bench_h:
            if _norm_player_name(b["name"]) not in seen_h:
                ms_h.append(b)
                mshare_h = round(mshare_h + b["share"], 3)
        seen_a = {_norm_player_name(x["name"]) for x in ms_a}
        for b in bench_a:
            if _norm_player_name(b["name"]) not in seen_a:
                ms_a.append(b)
                mshare_a = round(mshare_a + b["share"], 3)

        flags = _compute_flags(hs, aws, model_lh, model_la, clubelo=clubelo)
        if mshare_h >= 0.20 and "home_key_scorer_out" not in flags:
            flags.append("home_key_scorer_out")
        if mshare_a >= 0.20 and "away_key_scorer_out" not in flags:
            flags.append("away_key_scorer_out")

        dos = {
            "is_core": is_core,
            "espn_id": ex.get("espn_id", ""),
            "espn_form_home": ex.get("home_form", ""),
            "espn_form_away": ex.get("away_form", ""),
            "espn_rec_home": ex.get("home_rec", ""),
            "espn_rec_away": ex.get("away_rec", ""),
            "home_stats": hs,
            "away_stats": aws,
            "rank_home": rank_h,
            "rank_away": rank_a,
            "stakes_home": _compute_stakes(rank_h),
            "stakes_away": _compute_stakes(rank_a),
            "h2h": h2h,
            "lineups": lineups,
            "injuries_home": inj_h,
            "injuries_away": inj_a,
            "missing_scorers_home": ms_h,
            "missing_scorers_away": ms_a,
            "benched_scorers_home": bench_h,
            "benched_scorers_away": bench_a,
            "missing_goal_share_home": mshare_h,
            "missing_goal_share_away": mshare_a,
            "af_advice": af_advice,
            "referee": referee,
            "referee_stats": ref_stats,
            "clubelo": clubelo,
            "model_lh": model_lh,
            "model_la": model_la,
            "model_probs": model_probs,
            "market_1x2": mkt_1x2,
            "market_ou25": mkt_ou25,
            "move_1x2": _market_move(ev),
            "flags": flags,
            "weather": weather_map.get(eid) or prev.get("weather"),
            "similar_matches": similar_map.get(eid) or prev.get("similar_matches"),
        }
        out[eid] = dos
        to_save.append((eid, now_ts, json.dumps(dos, ensure_ascii=False, separators=(",", ":"))))

    if to_save:
        with db.lock:
            db.conn.executemany("INSERT OR REPLACE INTO dossiers VALUES(?,?,?)", to_save)
            db.conn.commit()
    return out


def dossier_guardrail(dossier, intel_item, market, sel, odds, model_p=None, market_p=None):
    """Paletto oggettivo condiviso: blocca scommesse contraddittorie, su squadre in crisi o quote alte infondate.

    Restituisce (ok: bool, ev_penalty: float, warnings: list[str]).
    """
    warnings = []
    ev_pen = 0.0
    dos = dossier or {}
    flags = set(dos.get("flags") or ())
    it = intel_item or {}

    # 1. Veto esplicito dall'analisi notizie (sconsigliato_su) e assenza marcatore
    avoid = {str(x).strip().lower() for x in (it.get("sconsigliato_su") or ())}
    if sel.lower() in avoid or f"{market}:{sel}".lower() in avoid:
        return False, 0.0, [f"esito {sel} sconsigliato dalle notizie"]
    if market == "SCORER":
        import re as _re
        sel_norm = _norm_player_name(sel)
        sel_parts = [p for p in sel_norm.split() if len(p) >= 4]
        sc_side = ((dos.get("scorers_meta") or {}).get(sel) or {}).get("side")

        def _player_match(text):
            tn = _norm_player_name(text)
            if not tn:
                return False
            if sel_norm and _re.search(rf"\b{_re.escape(sel_norm)}\b", tn):
                return True
            if sel_parts and _re.search(rf"\b{_re.escape(sel_parts[-1])}\b", tn):
                return True
            return False

        inj_pool = (
            (list(it.get("assenze_casa") or ()) + list(dos.get("injuries_home") or ())) if sc_side == "home"
            else (list(it.get("assenze_ospite") or ()) + list(dos.get("injuries_away") or ())) if sc_side == "away"
            else (list(it.get("assenze_casa") or ()) + list(it.get("assenze_ospite") or ())
                  + list(dos.get("injuries_home") or ()) + list(dos.get("injuries_away") or ()))
        )
        if any(_player_match(x) for x in inj_pool):
            return False, 0.0, [f"marcatore {sel} tra gli assenti/infortunati"]
        # Blocca anche marcatori in panchina / fuori dagli 11 titolari quando escono le formazioni ufficiali
        benched = (
            list(dos.get("benched_scorers_home") or ()) if sc_side == "home"
            else list(dos.get("benched_scorers_away") or ()) if sc_side == "away"
            else list(dos.get("benched_scorers_home") or ()) + list(dos.get("benched_scorers_away") or ())
        )
        for b in benched:
            if _player_match((b or {}).get("name") or ""):
                return False, 0.0, [f"marcatore {sel} in panchina nelle formazioni ufficiali"]
        lu = dos.get("lineups")
        if isinstance(lu, dict):
            sides = (sc_side,) if sc_side in ("home", "away") else ("home", "away")
            xi_all = [str(p) for s in sides for p in ((lu.get(s) or {}).get("xi") or [])]
            if len(xi_all) >= (9 if sc_side in ("home", "away") else 18):
                if not any(_player_match(x) for x in xi_all):
                    return False, 0.0, [f"marcatore {sel} non presente negli 11 titolari ufficiali"]
        if odds > 5.0:
            return False, 0.0, ["marcatore a quota troppo alta"]
        return True, 0.0, warnings

    side = None
    if (market in ("1X2", "ML", "DNB", "HT1X2") or market.startswith("AH")) and sel in ("1", "2"):
        side = sel
    elif market == "DC" and sel == "1X":
        side = "1"
    elif market == "DC" and sel == "X2":
        side = "2"
    elif market == "COMBO" and sel[:1] in ("1", "2"):
        side = sel[:1]
    over_bet = ((market in ("OU2.5", "OU3.5", "OU4.5", "OU5.5", "OU6.5") and sel == "Over")
                or (market == "COMBO" and sel.endswith("Over")) or (market == "MG" and sel in ("3-5", "4-6")))

    if side and ((side == "1" and ("home" in avoid or "1" in avoid)) or (side == "2" and ("away" in avoid or "2" in avoid))):
        return False, 0.0, [f"lato {side} sconsigliato dalle notizie"]

    ic = float(it.get("impatto_casa") or 0)
    fid = float(it.get("fiducia") or 0)
    inj_h = len(it.get("assenze_casa") or dos.get("injuries_home") or ())
    inj_a = len(it.get("assenze_ospite") or dos.get("injuries_away") or ())
    mshare_h = float(dos.get("missing_goal_share_home") or 0.0)
    mshare_a = float(dos.get("missing_goal_share_away") or 0.0)

    # 2. Veto crisi di forma / striscia negativa sul lato giocato
    if side == "1" and "home_crisis" in flags and "away_crisis" not in flags:
        if not (ic >= 6.0 and fid >= 0.75):
            return False, 0.0, ["squadra di casa in crisi di forma"]
    if side == "2" and "away_crisis" in flags and "home_crisis" not in flags:
        if not (ic <= -6.0 and fid >= 0.75):
            return False, 0.0, ["squadra ospite in crisi di forma"]

    # 3. Veto assenze pesanti, marcatori chiave out o impatto notizie contro la giocata
    if side == "1":
        if mshare_h >= 0.38 and ic < 3.0:
            return False, 0.0, ["attacco di casa decimato (marcatori chiave assenti)"]
        if (ic <= -2.5 and fid >= 0.55) or (inj_h >= 3 and ic < 0 and fid >= 0.35):
            return False, 0.0, ["assenze/notizie negative contro la squadra di casa"]
        if mshare_h >= 0.22:
            ev_pen += 0.03
            warnings.append("marcatore chiave casa assente")
    if side == "2":
        if mshare_a >= 0.38 and ic > -3.0:
            return False, 0.0, ["attacco ospite decimato (marcatori chiave assenti)"]
        if (ic >= 2.5 and fid >= 0.55) or (inj_a >= 3 and ic > 0 and fid >= 0.35):
            return False, 0.0, ["assenze/notizie negative contro la squadra ospite"]
        if mshare_a >= 0.22:
            ev_pen += 0.03
            warnings.append("marcatore chiave ospite assente")

    # 4. Veto pareggi / quote alte senza forte supporto oggettivo
    if market == "1X2" and sel == "X" and odds > 3.60:
        if not (model_p is not None and model_p >= 0.28 and "home_hot" not in flags and "away_hot" not in flags):
            return False, 0.0, ["pareggio ad alta quota non supportato"]
    if odds > 3.80:
        has_model = model_p is not None and market_p is not None and model_p >= market_p + 0.04
        has_news = fid >= 0.70 and ((side == "1" and ic >= 4.0) or (side == "2" and ic <= -4.0))
        if not (has_model or has_news):
            return False, 0.0, ["quota alta senza supporto convergente"]

    # 5. Coerenza modello-mercato su mercati principali
    if model_p is not None and market_p is not None and market not in ("DC", "CS", "PD"):
        if model_p < market_p - 0.08:
            return False, 0.0, ["modello statistico nettamente contrario"]

    # 6. Penalita' fatica / siccita' gol
    if side == "1" and "home_fatigue" in flags:
        ev_pen += 0.025
        warnings.append("fatica calendario casa")
    if side == "2" and "away_fatigue" in flags:
        ev_pen += 0.025
        warnings.append("fatica calendario ospite")

    if over_bet:
        if "low_scoring_env" in flags or ("home_scoring_drought" in flags and "away_scoring_drought" in flags):
            return False, 0.0, ["tendenza gol fortemente contraria all'Over"]
        if mshare_h + mshare_a >= 0.35:
            ev_pen += 0.03
            warnings.append("marcatori chiave assenti su entrambi i lati")
        if "home_scoring_drought" in flags or "away_scoring_drought" in flags:
            ev_pen += 0.025
            warnings.append("siccita' gol recente")
    if market in ("OU1.5", "OU2.5") and sel == "Under" and "high_scoring_env" in flags:
        ev_pen += 0.025
        warnings.append("entrambe squadre ad alto ritmo Over")

    return True, round(ev_pen, 4), warnings
