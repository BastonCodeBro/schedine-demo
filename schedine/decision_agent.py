"""Agente Decision Model: Google Gemini Decision 1 (Decisions API, 0 output tokens).

Valuta le partite imminenti dei campionati principali in modo CIECO ALLE QUOTE
(senza quote dei bookmaker, movimento quote o consigli di mercato) usando solo
dati tecnici, forma, rendimento casa/trasferta, classifica, H2H, riposo,
Dixon-Coles e fatti/assenze dalle notizie.

Restituisce probabilita' calibrate native (1X2, Over 2.5, Over 1.5, BTTS) e
punteggi di rischio/trappola/chiarezza, salvati nella tabella `decisions` per
il portafoglio Davide ("il Calibratore") e per il benchmark Brier/Log-Loss.
"""
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from .dossier import CORE_LEAGUES
from .markets import consensus_probabilities, power_novig

DECISIONS_URL = "https://generativelanguage.googleapis.com/v1beta/decisions"
DEFAULT_MODEL = "gemini-decision-1"
EVERY = 90 * 60
FRESH_NEAR_SECONDS = 4 * 3600
FRESH_FAR_SECONDS = 16 * 3600
MAX_MATCHES = 36
TPM_SAFE_BUDGET = 38000


def decision_key(cfg=None):
    return os.environ.get("GEMINI_API_KEY") or ((cfg or {}).get("gemini_api_key") or "")


def decision_model(cfg=None):
    return os.environ.get("DECISION_MODEL") or ((cfg or {}).get("decision_model") or DEFAULT_MODEL)


def _post_decision(key, body, timeout=45):
    req = urllib.request.Request(
        DECISIONS_URL,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def gemini_decide(input_text, questions, db, cfg=None, label="decision", timeout=45):
    """Chiama POST /v1beta/decisions. Restituisce (resp_dict, None) oppure (None, error_msg)."""
    key = decision_key(cfg)
    if not key:
        return None, "chiave GEMINI_API_KEY mancante"
    blocked_until = float(db.get_meta("decision_blocked_until", 0) or 0)
    if time.time() < blocked_until:
        return None, "quota decision model temporaneamente in pausa"

    model = decision_model(cfg)
    body = {"model": model, "input": input_text, "questions": questions}
    last_err = None
    retried_429 = False
    for attempt in range(3):
        try:
            resp = _post_decision(key, body, timeout=timeout)
            return resp, None
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "replace")
            code_str = ""
            msg = raw
            try:
                err_obj = json.loads(raw).get("error") or {}
                code_str = str(err_obj.get("code") or "")
                msg = str(err_obj.get("message") or raw)
            except Exception:
                pass
            last_err = f"HTTP {e.code}{(' ' + code_str) if code_str else ''}: {msg[:180]}"
            print(f"[{label}] {last_err}")
            if e.code == 400:
                return None, last_err
            if e.code == 429:
                if not retried_429:
                    retried_429 = True
                    time.sleep(5)
                    continue
                db.set_meta("decision_blocked_until", time.time() + 3600)
                return None, last_err
            if e.code in (500, 503) and attempt < 2:
                time.sleep(10 * (attempt + 1))
                continue
            return None, last_err
        except Exception as e:
            last_err = f"{type(e).__name__}: {e}"
            print(f"[{label}] {last_err}")
            if attempt < 1:
                time.sleep(3)
                continue
            return None, last_err
    return None, last_err or "errore sconosciuto"


def _fmt_team(side_label, team_name, st, rank, espn_form, injuries):
    lines = [f"{side_label}: {team_name}"]
    if rank and rank.get("rank"):
        lines.append(
            f"  Standing: rank {rank.get('rank')}/{rank.get('total', '?')}, "
            f"pts {rank.get('pts', '?')}, GD {rank.get('gd', '?')}"
        )
    if st and st.get("n"):
        lines.append(
            f"  Recent 5: form {st.get('form5', '?')}, ppg {st.get('ppg5', 0):.2f} "
            f"(last10 ppg {st.get('ppg10', 0):.2f}), goals_for/g {st.get('gf5', 0):.2f}, "
            f"goals_against/g {st.get('ga5', 0):.2f}, clean_sheets_5 {st.get('cs5', 0)}, "
            f"failed_to_score_5 {st.get('fts5', 0)}"
        )
        if st.get("split_n"):
            venue = "Home" if side_label == "HOME" else "Away"
            lines.append(
                f"  {venue} split ({st.get('split_n')}g): form {st.get('split_form5', '?')}, "
                f"ppg {st.get('split_ppg', 0):.2f}, gf/g {st.get('split_gf', 0):.2f}, "
                f"ga/g {st.get('split_ga', 0):.2f}, over2.5_rate {round(st.get('split_over25', 0) * 100)}%"
            )
        lines.append(
            f"  Rates 10g: over2.5 {round(st.get('over25_10', 0) * 100)}%, "
            f"btts {round(st.get('btts_10', 0) * 100)}%"
        )
        streaks = []
        if st.get("win_streak", 0) >= 2:
            streaks.append(f"win_streak={st['win_streak']}")
        if st.get("loss_streak", 0) >= 2:
            streaks.append(f"loss_streak={st['loss_streak']}")
        if st.get("winless_streak", 0) >= 3:
            streaks.append(f"winless_streak={st['winless_streak']}")
        if st.get("unbeaten_streak", 0) >= 3:
            streaks.append(f"unbeaten_streak={st['unbeaten_streak']}")
        if streaks:
            lines.append("  Streaks: " + ", ".join(streaks))
        if st.get("rest_days") is not None:
            lines.append(
                f"  Schedule: rest_days={st['rest_days']}, games_last_14d={st.get('games_14d', 0)}"
            )
    elif espn_form:
        lines.append(f"  Recent ESPN form: {espn_form}")
    if injuries:
        lines.append("  Absences/Injuries: " + ", ".join(str(x) for x in injuries[:5]))
    return "\n".join(lines)


def _build_blind_input(ev, dos, intel_item):
    """Costruisce il contesto tecnico per gemini-decision-1 ESCLUDENDO tassativamente quote e mercato."""
    dos = dos or {}
    it = intel_item or {}
    hs = dos.get("home_stats") or {}
    aws = dos.get("away_stats") or {}
    rh = dos.get("rank_home") or {}
    ra = dos.get("rank_away") or {}

    lines = [
        f"MATCH: {ev['home']} vs {ev['away']}",
        f"COMPETITION: {ev.get('league', '')} ({ev.get('country', '')})",
        f"KICKOFF_UTC: {str(ev.get('kickoff') or '')[:16].replace('T', ' ')}",
    ]

    # Confronti pre-calcolati in codice (best practice Decisions API)
    diffs = []
    if rh.get("rank") and ra.get("rank"):
        try:
            diffs.append(f"rank_diff_away_minus_home={int(ra['rank']) - int(rh['rank'])}")
        except (TypeError, ValueError):
            pass
    if rh.get("pts") is not None and ra.get("pts") is not None:
        try:
            diffs.append(f"points_diff_home_minus_away={int(rh['pts']) - int(ra['pts'])}")
        except (TypeError, ValueError):
            pass
    if hs.get("n") and aws.get("n"):
        diffs.append(f"ppg5_diff_home_minus_away={hs.get('ppg5', 0) - aws.get('ppg5', 0):+.2f}")
        avg_g5 = 0.5 * (hs.get("gf5", 0) + hs.get("ga5", 0) + aws.get("gf5", 0) + aws.get("ga5", 0))
        diffs.append(f"combined_recent_goals_per_match={avg_g5:.2f}")
        diffs.append(
            f"combined_over25_rate_10g={round(50 * (hs.get('over25_10', 0.5) + aws.get('over25_10', 0.5)))}%"
        )
        diffs.append(
            f"combined_btts_rate_10g={round(50 * (hs.get('btts_10', 0.5) + aws.get('btts_10', 0.5)))}%"
        )
    hr, ar = hs.get("rest_days"), aws.get("rest_days")
    if hr is not None and ar is not None:
        if hr <= 3 and ar - hr >= 2:
            diffs.append(f"fatigue_disadvantage=HOME (home {hr}d vs away {ar}d)")
        elif ar <= 3 and hr - ar >= 2:
            diffs.append(f"fatigue_disadvantage=AWAY (away {ar}d vs home {hr}d)")
        else:
            diffs.append(f"rest_balance=home_{hr}d_vs_away_{ar}d")
    if diffs:
        lines.append("PRECOMPUTED_SIGNALS: " + " | ".join(diffs))

    inj_h = it.get("assenze_casa") or dos.get("injuries_home") or []
    inj_a = it.get("assenze_ospite") or dos.get("injuries_away") or []
    lines.append(_fmt_team("HOME", ev["home"], hs, rh, dos.get("espn_form_home"), inj_h))
    lines.append(_fmt_team("AWAY", ev["away"], aws, ra, dos.get("espn_form_away"), inj_a))

    if dos.get("h2h"):
        h2 = dos["h2h"]
        rec = ", ".join(h2.get("recent") or []) or h2.get("summary", "")
        lines.append(
            f"H2H: games={h2.get('n', 0)}, home_w={h2.get('home_w', 0)}, draws={h2.get('draws', 0)}, "
            f"away_w={h2.get('away_w', 0)}, avg_goals={h2.get('avg_goals', '?')}, recent=[{rec}]"
        )

    if dos.get("model_lh") is not None and dos.get("model_la") is not None:
        mp = dos.get("model_probs") or {}
        m1 = mp.get("1X2") or {}
        mo = mp.get("OU2.5") or {}
        mg = mp.get("GGNG") or {}
        lines.append(
            f"STATISTICAL_DIXON_COLES_PRIOR: expected_goals={dos['model_lh']:.2f}-{dos['model_la']:.2f}, "
            f"1X2=({round(m1.get('1', 0)*100)}%/{round(m1.get('X', 0)*100)}%/{round(m1.get('2', 0)*100)}%), "
            f"Over2.5={round(mo.get('Over', 0)*100)}%, BTTS_Yes={round(mg.get('GG', 0)*100)}%"
        )

    if dos.get("flags"):
        lines.append("AUTOMATIC_FLAGS: " + ", ".join(dos["flags"]))

    if dos.get("weather"):
        w = dos["weather"]
        lines.append(
            f"WEATHER: {w.get('label', '')}, temp={w.get('temp_c', '?')}C, "
            f"rain={w.get('rain_mm', 0)}mm, wind={w.get('wind_kmh', 0)}km/h, adverse={bool(w.get('adverse'))}"
        )

    if dos.get("lineups"):
        fm = dos["lineups"]
        for side, lbl in (("home", "HOME_LINEUP"), ("away", "AWAY_LINEUP")):
            if isinstance(fm, dict) and fm.get(side):
                xi = fm[side].get("xi") or []
                if xi:
                    lines.append(f"{lbl} ({fm[side].get('formation', '')}): " + ", ".join(xi[:11]))

    if dos.get("af_advice"):
        lines.append(f"STAT_NOTE: {dos['af_advice']}")

    if it:
        news_bits = []
        if it.get("sintesi"):
            news_bits.append(f"Summary: {it['sintesi']}")
        if it.get("notizie_chiave"):
            news_bits.append("Key facts: " + "; ".join(str(x) for x in it["notizie_chiave"][:4]))
        if it.get("sconsigliato_su"):
            news_bits.append("Red flags on outcomes: " + ", ".join(str(x) for x in it["sconsigliato_su"]))
        if it.get("fiducia") is not None:
            news_bits.append(f"News reliability: {round(float(it['fiducia']) * 100)}%")
        if news_bits:
            lines.append("TEAM_NEWS_CONTEXT:\n  " + "\n  ".join(news_bits))

    return "\n".join(lines)


def _build_questions(home, away):
    return {
        "result_1x2": {
            "type": "choice",
            "instructions": f"Based only on the team strength, form, venue splits, injuries, rest, H2H, and news provided, what is the 90-minute match result between {home} (home) and {away} (away)?",
            "criteria": {
                "away_win": f"{away} wins in 90 minutes.",
                "draw": "The match ends in a draw after 90 minutes.",
                "home_win": f"{home} wins in 90 minutes.",
            },
        },
        "over_25": {
            "type": "noul",
            "instructions": f"Will {home} vs {away} have 3 or more total goals in 90 minutes (Over 2.5 goals)?",
            "criteria": {
                "true_description": "Total goals in 90 minutes is 3 or more (Over 2.5).",
                "false_description": "Total goals in 90 minutes is 2 or fewer (Under 2.5).",
            },
        },
        "over_15": {
            "type": "noul",
            "instructions": f"Will {home} vs {away} have 2 or more total goals in 90 minutes (Over 1.5 goals)?",
            "criteria": {
                "true_description": "Total goals in 90 minutes is 2 or more (Over 1.5).",
                "false_description": "Total goals in 90 minutes is 0 or 1 (Under 1.5).",
            },
        },
        "btts": {
            "type": "noul",
            "instructions": f"Will both {home} and {away} score at least one goal in 90 minutes (Both Teams To Score - Yes)?",
            "criteria": {
                "true_description": "Both teams score at least one goal in 90 minutes (BTTS Yes).",
                "false_description": "At least one team fails to score in 90 minutes (BTTS No).",
            },
        },
        "home_edge": {
            "type": "score",
            "instructions": f"Rate the overall footballing edge between {home} (home) and {away} (away) based on form, venue split, standing, H2H, and team news.",
            "criteria": [
                f"Clear advantage for {away} (away).",
                f"Slight edge for {away} (away).",
                "Balanced / even matchup.",
                f"Slight edge for {home} (home).",
                f"Clear advantage for {home} (home).",
            ],
        },
        "goal_tempo": {
            "type": "score",
            "instructions": f"Rate the expected goal tempo and openness of {home} vs {away}.",
            "criteria": [
                "Very tight, low-scoring defensive matchup.",
                "Moderate/cautious pace with average-to-low scoring.",
                "Open matchup with solid attacking output.",
                "High-tempo, open game with strong multi-goal potential.",
            ],
        },
        "home_risk": {
            "type": "score",
            "instructions": f"How severe are negative risk factors for {home} (form crisis, losing streak, key absences, fatigue, or red flags)?",
            "criteria": [
                "No significant risk: healthy, rested, and stable form.",
                "Minor manageable concerns or slight dip.",
                "Notable issues: poor recent form, fatigue, or important absences.",
                "Severe crisis or heavy squad depletion.",
            ],
        },
        "away_risk": {
            "type": "score",
            "instructions": f"How severe are negative risk factors for {away} (form crisis, losing streak, key absences, fatigue, or red flags)?",
            "criteria": [
                "No significant risk: healthy, rested, and stable form.",
                "Minor manageable concerns or slight dip.",
                "Notable issues: poor recent form, fatigue, or important absences.",
                "Severe crisis or heavy squad depletion.",
            ],
        },
        "trap_match": {
            "type": "noul",
            "instructions": f"Is {home} vs {away} a high-variance trap match where signals conflict strongly or lineups/motivation create high unpredictability?",
            "criteria": {
                "true_description": "High-variance trap match with contradictory signals, heavy rotation uncertainty, or coin-flip unpredictability.",
                "false_description": "Clear, readable matchup where form, venue, and team news align coherently.",
            },
        },
        "data_clarity": {
            "type": "score",
            "instructions": f"How complete and convergent are the pre-match signals provided for {home} vs {away}?",
            "criteria": [
                "Sparse or missing evidence.",
                "Mixed or weak directional evidence.",
                "Solid, coherent evidence across form and metrics.",
                "Strong, clear convergence across form, splits, model, and news.",
            ],
        },
    }


def _market_snap(ev):
    """Snapshot delle probabilita' di mercato (preferendo Pinnacle/exchange su mercati esclusivi) per il benchmark Brier."""
    odds = ev.get("odds") or {}
    fair = consensus_probabilities(odds)
    snap = {}
    for mkt in ("1X2", "OU2.5", "OU1.5", "GGNG"):
        sels = odds.get(mkt) or {}
        if not sels:
            continue
        names = list(sels)
        sharp_probs = []
        books = set().union(*[set(v) for v in sels.values()])
        for b in books:
            if b == "Pinnacle" or "(exchange)" in b:
                prices = [sels[s].get(b) for s in names]
                if all(prices):
                    pn = power_novig({s: p for s, p in zip(names, prices)})
                    if pn:
                        sharp_probs.append(pn)
        if sharp_probs:
            snap[mkt] = {s: round(sum(p[s] for p in sharp_probs) / len(sharp_probs), 4) for s in names}
        elif fair.get(mkt):
            snap[mkt] = {s: round(float(v), 4) for s, v in fair[mkt].items()}
    return snap


def _parse_decision(ev, resp, dos):
    ans = (resp or {}).get("answers") or {}
    r1 = ans.get("result_1x2") or {}
    pr = r1.get("probabilities") or {}
    p1 = float(pr.get("home_win") or 0.0)
    px = float(pr.get("draw") or 0.0)
    p2 = float(pr.get("away_win") or 0.0)
    tot = p1 + px + p2
    if tot <= 0:
        return None
    p1, px, p2 = p1 / tot, px / tot, p2 / tot

    o25 = ans.get("over_25") or {}
    o15 = ans.get("over_15") or {}
    btts = ans.get("btts") or {}
    p_o25 = min(0.99, max(0.01, float(o25.get("noul") or 0.5)))
    p_o15 = min(0.99, max(0.01, float(o15.get("noul") or 0.72)))
    p_gg = min(0.99, max(0.01, float(btts.get("noul") or 0.5)))

    dnb_den = p1 + p2
    probs = {
        "1X2": {"1": round(p1, 4), "X": round(px, 4), "2": round(p2, 4)},
        "DC": {
            "1X": round(min(0.99, p1 + px), 4),
            "X2": round(min(0.99, px + p2), 4),
            "12": round(min(0.99, p1 + p2), 4),
        },
        "DNB": {
            "1": round(p1 / dnb_den if dnb_den > 0 else 0.5, 4),
            "2": round(p2 / dnb_den if dnb_den > 0 else 0.5, 4),
        },
        "OU2.5": {"Over": round(p_o25, 4), "Under": round(1.0 - p_o25, 4)},
        "OU1.5": {"Over": round(p_o15, 4), "Under": round(1.0 - p_o15, 4)},
        "GGNG": {"GG": round(p_gg, 4), "NG": round(1.0 - p_gg, 4)},
    }
    conf = {
        "1X2": round(float(r1.get("confidence") or max(p1, px, p2)), 4),
        "OU2.5": round(float(o25.get("confidence") or max(p_o25, 1.0 - p_o25)), 4),
        "OU1.5": round(float(o15.get("confidence") or max(p_o15, 1.0 - p_o15)), 4),
        "GGNG": round(float(btts.get("confidence") or max(p_gg, 1.0 - p_gg)), 4),
    }
    checks = {
        "home_edge": round(float((ans.get("home_edge") or {}).get("score") or 2.0), 3),
        "goal_tempo": round(float((ans.get("goal_tempo") or {}).get("score") or 1.5), 3),
        "home_risk": round(float((ans.get("home_risk") or {}).get("score") or 1.0), 3),
        "away_risk": round(float((ans.get("away_risk") or {}).get("score") or 1.0), 3),
        "trap_prob": round(float((ans.get("trap_match") or {}).get("noul") or 0.5), 3),
        "data_clarity": round(float((ans.get("data_clarity") or {}).get("score") or 1.5), 3),
    }
    tokens = int(((resp or {}).get("usage") or {}).get("total_input_tokens") or 0)
    dos = dos or {}
    return {
        "model": decision_model(),
        "tokens": tokens,
        "top_1x2": {"home_win": "1", "draw": "X", "away_win": "2"}.get(r1.get("choice"), "1"),
        "probs": probs,
        "conf": conf,
        "checks": checks,
        "market_snap": _market_snap(ev),
        "model_snap": dos.get("model_probs") or {},
    }, tokens


def load(db):
    rows = db.q(
        """SELECT d.event_id, d.data FROM decisions d
           JOIN events e ON e.id=d.event_id WHERE e.status='open'"""
    )
    out = {}
    for r in rows:
        try:
            out[r["event_id"]] = json.loads(r["data"] or "{}")
        except Exception:
            pass
    return out


def _needs_core_refresh(db, events):
    now = datetime.utcnow()
    lo = (now + timedelta(minutes=20)).strftime("%Y-%m-%dT%H:%M")
    mid = (now + timedelta(hours=14)).strftime("%Y-%m-%dT%H:%M")
    hi = (now + timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M")
    have_near = {r["event_id"] for r in db.q("SELECT event_id FROM decisions WHERE at > ?", (time.time() - 6 * 3600,))}
    have_far = {r["event_id"] for r in db.q("SELECT event_id FROM decisions WHERE at > ?", (time.time() - FRESH_FAR_SECONDS,))}
    for ev in events:
        if ev.get("league_key") not in CORE_LEAGUES:
            continue
        k = (ev.get("kickoff") or "")[:16]
        if not (lo < k < hi):
            continue
        if k < mid and ev["id"] not in have_near:
            return True
        if k >= mid and ev["id"] not in have_far:
            return True
    return False


def update(db, events, cfg=None, priority_ids=None, dossiers=None, intel_map=None):
    """Valuta con gemini-decision-1 le partite Core League fino a 72h (cieco alle quote)."""
    if not decision_key(cfg):
        db.set_meta("decision_status", "Chiave GEMINI_API_KEY mancante: Davide è in pausa.")
        return load(db)

    force = (
        os.environ.get("DECISION_FORCE", "").lower() == "true"
        or os.environ.get("AI_FORCE", "").lower() == "true"
    )
    next_at = float(db.get_meta("decision_next_call", 0) or 0)
    need_core = _needs_core_refresh(db, events)
    if time.time() < next_at and not force and not need_core:
        return load(db)

    dossiers = dossiers or {}
    intel_map = intel_map or {}
    prio = set(priority_ids or ())
    fresh_near = {r["event_id"] for r in db.q("SELECT event_id FROM decisions WHERE at > ?", (time.time() - FRESH_NEAR_SECONDS,))}
    fresh_far = {r["event_id"] for r in db.q("SELECT event_id FROM decisions WHERE at > ?", (time.time() - FRESH_FAR_SECONDS,))}
    now = datetime.utcnow()
    pool = []
    for ev in events:
        if ev.get("league_key") not in CORE_LEAGUES:
            continue
        eid = ev["id"]
        if eid not in dossiers:
            continue
        try:
            k = datetime.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M")
        except Exception:
            continue
        if not (now + timedelta(minutes=20) < k < now + timedelta(hours=72)):
            continue
        is_near = k < now + timedelta(hours=14)
        if eid in (fresh_near if is_near else fresh_far):
            continue
        pool.append((eid in prio, eid in intel_map, k < now + timedelta(hours=24), -k.timestamp(), ev))

    pool.sort(key=lambda x: x[:4], reverse=True)
    chosen = [p[4] for p in pool[:MAX_MATCHES]]
    if not chosen:
        db.set_meta("decision_next_call", time.time() + EVERY)
        return load(db)

    model = decision_model(cfg)
    saved, tot_tokens, errors = 0, 0, []
    window_start, window_tokens = time.time(), 0

    for ev in chosen:
        eid = ev["id"]
        dos = dossiers.get(eid)
        it = intel_map.get(eid)
        input_text = _build_blind_input(ev, dos, it)
        questions = _build_questions(ev["home"], ev["away"])

        if window_tokens >= TPM_SAFE_BUDGET:
            elapsed = time.time() - window_start
            if elapsed < 60:
                time.sleep(60 - elapsed + 1)
            window_start, window_tokens = time.time(), 0

        resp, err = gemini_decide(input_text, questions, db, cfg=cfg, label="decision")
        if err:
            errors.append(err)
            if "quota" in err.lower() or "429" in err:
                break
            continue
        parsed = _parse_decision(ev, resp, dos)
        if not parsed:
            continue
        rec, tok = parsed
        tot_tokens += tok
        window_tokens += tok
        db.x(
            "INSERT OR REPLACE INTO decisions(event_id, at, model, input_tokens, data, score_json, home, away, league, kickoff) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            (eid, time.time(), model, tok, json.dumps(rec, ensure_ascii=False, separators=(",", ":")),
             None, ev.get("home", ""), ev.get("away", ""), ev.get("league", ""), ev.get("kickoff", "")),
        )
        saved += 1

    db.set_meta("decision_next_call", time.time() + EVERY)
    if saved:
        db.set_meta(
            "decision_status",
            f"Davide ha valutato {saved} partite con {model} "
            f"({tot_tokens:,} token input, 0 output) — {time.strftime('%d/%m %H:%M', time.gmtime())} UTC.",
        )
    elif errors:
        db.set_meta("decision_status", f"Decision 1 temporaneamente non riuscito: {errors[0][:220]}")
    print(f"[decision] partite valutate: {saved}, token input: {tot_tokens}")
    return load(db)
