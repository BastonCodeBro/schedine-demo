"""Test per i 4 miglioramenti alle quote stimate:
1. Curva d'aggio realistica stile ADM e fitting multi-linea.
2. Calibrazione per campionato di `rho` (Dixon-Coles) e `ht_share` (gol 1° tempo) dai risultati in DB.
3. Blend Elo/Dixon-Coles + Decision Model calibrato sui campionati senza quote reali con blocco anti-circolarita'.
4. Affinamento marcatori con infortuni/formazioni Dossier + ruoli AI (rigoristi / rischio panchina).
"""
import json
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

from schedine import decision_agent
from schedine.db import DB
from schedine.engine import Engine
from schedine.markets import (
    EST_BOOK,
    add_estimated_markets,
    add_scorer_markets,
    blend_estimated_odds_with_decision,
    consensus_probabilities,
    est_price,
    fit_lambdas,
    is_ai_estimated,
    market_pricing,
    market_probabilities,
    refine_scorers_with_dossier,
)
from schedine.model import Ratings
from schedine.strategies.base import build_candidates
from schedine.strategies.decision import Davide
from schedine.strategies.ottimali import Vera
from schedine.strategies.squadra_decision import Ugo


def test_adm_margin_curve_and_roundtrip():
    m_1x2, a_1x2 = market_pricing("1X2")
    m_ht, _ = market_pricing("HT1X2")
    m_combo, _ = market_pricing("COMBO")
    m_cs, a_cs = market_pricing("CS")
    m_sc, _ = market_pricing("SCORER")
    assert m_1x2 < m_ht < m_combo < m_cs <= m_sc
    assert a_1x2 == 0.0 and a_cs > 0.0

    # Monotonicita' e nessun arbitraggio negativo (quota mai sopra il fair 1/p)
    p_hi, p_lo = 0.50, 0.05
    q_hi = est_price(p_hi, "CS")
    q_lo = est_price(p_lo, "CS")
    assert q_hi < q_lo
    assert q_hi <= 1.0 / p_hi
    assert q_lo <= 1.0 / p_lo

    # Risultato esatto e Combo hanno quote sensibilmente piu' basse (realistiche ADM) del vecchio 7% fisso
    old_flat_cs = round(1.0 / (0.05 * 1.07), 2)
    assert q_lo < old_flat_cs - 2.0

    # Round-trip consensus_probabilities su mercati non esclusivi stimati (DC, MG)
    odds = add_estimated_markets({}, 1.6, 1.1)
    fair = consensus_probabilities(odds)
    true_probs = market_probabilities(1.6, 1.1)
    assert abs(fair["DC"]["1X"] - true_probs["DC"]["1X"]) < 0.02
    assert abs(fair["MG"]["2-4"] - true_probs["MG"]["2-4"]) < 0.02


def test_multiline_fit_lambdas_and_overwrite_est_preserves_real_books():
    true_lh, true_la, rho = 1.85, 0.95, -0.12
    probs = market_probabilities(true_lh, true_la, rho=rho)
    f1 = probs["1X2"]
    extra_ou = [
        (1.5, probs["OU1.5"]["Over"]),
        (2.5, probs["OU2.5"]["Over"]),
        (3.5, probs["OU3.5"]["Over"]),
    ]
    lh, la = fit_lambdas(f1["1"], f1["X"], f1["2"], 2.5, probs["OU2.5"]["Over"], extra_ou=extra_ou, rho=rho)
    assert abs(lh - true_lh) < 0.03
    assert abs(la - true_la) < 0.03

    # overwrite_est=True aggiorna solo mercati EST_BOOK, mai bookmaker reali
    odds = {
        "1X2": {"1": {"Pinnacle": 1.65}, "X": {"Pinnacle": 4.10}, "2": {"Pinnacle": 5.20}},
        "GGNG": {"GG": {EST_BOOK: 9.99}, "NG": {EST_BOOK: 9.99}},
    }
    add_estimated_markets(odds, lh, la, ht_share=0.42, rho=rho, overwrite_est=True)
    assert odds["1X2"]["1"]["Pinnacle"] == 1.65
    assert EST_BOOK not in odds["1X2"]["1"]
    assert odds["GGNG"]["GG"][EST_BOOK] != 9.99


def test_league_calibration_rho_and_ht_share(tmp_path):
    db = DB(str(tmp_path / "cal.db"))
    today = date.today()
    rows = []
    # Campionato A ("low_draw"): molti 0-0 e 1-1 + pochi gol nel 1° tempo (~35%)
    teams_a = [f"ta{i}" for i in range(10)]
    idx = 0
    for r_i in range(70):
        h = teams_a[r_i % 10]
        a = teams_a[(r_i + 1 + (r_i // 10)) % 10]
        if h == a:
            a = teams_a[(r_i + 2) % 10]
        day = (today - timedelta(days=5 + (r_i % 50))).isoformat()
        # Molti 0-0 e 1-1 per spingere rho in negativo; quasi tutti i gol nel 2° tempo
        pattern = [(0, 0, 0, 0), (1, 1, 0, 1), (0, 0, 0, 0), (1, 1, 0, 0), (2, 1, 1, 0), (0, 2, 0, 1)]
        hg, ag, hth, hta = pattern[r_i % len(pattern)]
        rows.append((f"ra-{idx}", day, "L_A", h, a, h, a, hg, ag, hth, hta))
        idx += 1

    # Campionato B ("open_ht"): pochi 0-0/1-1 (tanti 1-0/0-1/3-1) + tantissimi gol nel 1° tempo (~60%)
    teams_b = [f"tb{i}" for i in range(10)]
    for r_i in range(70):
        h = teams_b[r_i % 10]
        a = teams_b[(r_i + 1 + (r_i // 10)) % 10]
        if h == a:
            a = teams_b[(r_i + 2) % 10]
        day = (today - timedelta(days=5 + (r_i % 50))).isoformat()
        pattern = [(1, 0, 1, 0), (0, 1, 0, 1), (3, 1, 2, 1), (2, 0, 2, 0), (1, 2, 1, 1), (2, 2, 1, 1)]
        hg, ag, hth, hta = pattern[r_i % len(pattern)]
        rows.append((f"rb-{idx}", day, "L_B", h, a, h, a, hg, ag, hth, hta))
        idx += 1

    with db.lock:
        db.conn.executemany(
            "INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, hth, hta) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            rows,
        )
        # Aggiungi anche un evento finito su L_B gia' presente in results (deve essere deduplicato)
        db.conn.execute(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json, extra_json) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (rows[-1][0], "real", "L_B", "League B", "EU", "tb0", "tb1", "2026-10-01T15:00", "finished",
             json.dumps({"h": 2, "a": 2, "hth": 1, "hta": 1}), "{}"),
        )
        db.conn.commit()

    ratings = Ratings(db)
    rho_a, ht_a = ratings.league_params("L_A")
    rho_b, ht_b = ratings.league_params("L_B")
    rho_def, ht_def = ratings.league_params("UNKNOWN")

    assert (rho_def, ht_def) == (-0.08, 0.45)
    assert rho_a < rho_b
    assert ht_a < 0.45 < ht_b
    assert -0.16 <= rho_a <= 0.04 and -0.16 <= rho_b <= 0.04
    assert 0.37 <= ht_a <= 0.53 and 0.37 <= ht_b <= 0.53


def test_decision_blend_idempotent_and_anticircularity():
    # Evento SENZA quote reali 1X2 (solo Stima)
    odds_est = add_estimated_markets({}, 1.35, 1.25)
    ev = {
        "id": "ev-minor-1",
        "provider": "real",
        "league_key": "9999",
        "league": "Minor League",
        "home": "Alfa",
        "away": "Beta",
        "kickoff": "2026-12-20T18:00",
        "odds": odds_est,
        "extra": {"lh": 1.35, "la": 1.25, "est_src": "elo"},
    }
    dec = {
        "probs": {
            "1X2": {"1": 0.62, "X": 0.22, "2": 0.16},
            "OU2.5": {"Over": 0.64, "Under": 0.36},
        },
        "checks": {"data_clarity": 2.2, "trap_prob": 0.20, "home_edge": 2.8, "goal_tempo": 2.0},
    }

    old_q1 = ev["odds"]["1X2"]["1"][EST_BOOK]
    changed = blend_estimated_odds_with_decision(ev, dec)
    assert changed is True
    assert is_ai_estimated(ev) is True
    assert ev["extra"]["est_src"] == "ai_blend"
    assert ev["extra"]["base_lh"] == 1.35
    assert ev["extra"]["lh"] > 1.35
    # La quota dell'1 deve scendere perche' il Decision Model vede la casa molto favorita
    assert ev["odds"]["1X2"]["1"][EST_BOOK] < old_q1

    # Idempotenza: una seconda chiamata con gli stessi dati non altera di nuovo le quote
    q1_after = ev["odds"]["1X2"]["1"][EST_BOOK]
    changed_again = blend_estimated_odds_with_decision(ev, dec)
    assert changed_again is False
    assert ev["odds"]["1X2"]["1"][EST_BOOK] == q1_after

    # Evento CON quote reali: mai toccato dal blend
    ev_real = {
        "id": "ev-real-1",
        "provider": "real",
        "league_key": "730",
        "home": "Inter",
        "away": "Milan",
        "kickoff": "2026-12-20T18:00",
        "odds": {"1X2": {"1": {"DraftKings": 2.10}, "X": {"DraftKings": 3.30}, "2": {"DraftKings": 3.50}}},
        "extra": {"lh": 1.5, "la": 1.1, "est_src": "quote"},
    }
    assert blend_estimated_odds_with_decision(ev_real, dec) is False
    assert is_ai_estimated(ev_real) is False

    # Blocco anti-circolarita': Davide, Ugo e Vera non scommettono mai su quote ai_blend
    cands = build_candidates([ev])
    ctx = {
        "decisions": {ev["id"]: dec},
        "dossiers": {ev["id"]: {"home_stats": {"n": 10}, "away_stats": {"n": 10}}},
        "decision_cal": {"blend_weight": 0.4},
        "profiles": {},
        "left": 3,
        "by_event": {ev["id"]: cands},
        "_tournament": {"weights": (0.0, 0.0, 1.0), "best": "Decision"},
    }
    import random
    rng = random.Random(42)
    assert Davide().make_slips(cands, 1000, rng, set(), ctx) == []
    assert Ugo().make_slips(cands, 1000, rng, set(), ctx) == []
    assert Vera().make_slips(cands, 1000, rng, set(), ctx) == []


def test_scorer_refinement_injuries_lineups_and_ai_roles():
    odds = {}
    h_sc = [
        {"name": "Lautaro Martinez", "share": 0.30},
        {"name": "Marcus Thuram", "share": 0.24},
        {"name": "Hakan Calhanoglu", "share": 0.16},
    ]
    a_sc = [
        {"name": "Rafael Leao", "share": 0.26},
        {"name": "Christian Pulisic", "share": 0.22},
    ]
    meta = add_scorer_markets(odds, 1.8, 1.2, h_sc, a_sc)
    extra = {"lh": 1.8, "la": 1.2, "scorers": meta}
    orig_calha = odds["SCORER"]["Hakan Calhanoglu"][EST_BOOK]
    orig_leao = odds["SCORER"]["Rafael Leao"][EST_BOOK]

    dos = {
        "injuries_home": ["Marcus Thuram (thigh injury - out)"],
        "injuries_away": ["Christian Pulisic (doubtful, 50/50)"],
    }
    ai_roles = {
        "home_pen": "Hakan Calhanoglu",
        "away_bench_risk": "Rafael Leao",
    }
    new_meta = refine_scorers_with_dossier(odds, extra, dossier=dos, ai_roles=ai_roles)
    assert new_meta is not None
    # Thuram infortunato fuori -> rimosso
    assert "Marcus Thuram" not in odds["SCORER"]
    # Calhanoglu rigorista + redistribuzione share -> quota piu' bassa
    assert odds["SCORER"]["Hakan Calhanoglu"][EST_BOOK] < orig_calha
    assert new_meta["Hakan Calhanoglu"]["pen"] is True
    # Leao a rischio panchina AI -> quota piu' alta
    assert odds["SCORER"]["Rafael Leao"][EST_BOOK] > orig_leao
    assert new_meta["Rafael Leao"]["doubtful"] is True
    # Pulisic in dubbio -> resta nel mercato ma con quota piu' alta
    assert "Christian Pulisic" in odds["SCORER"]
    assert new_meta["Christian Pulisic"]["doubtful"] is True

    # Idempotenza: rieseguendo con gli stessi dati non accumula boost/sconti
    extra["scorers"] = new_meta
    assert refine_scorers_with_dossier(odds, extra, dossier=dos, ai_roles=ai_roles) is None


def test_evaluate_scorers_decision_api_cache_and_engine_refine(tmp_path):
    db = DB(str(tmp_path / "eng.db"))
    ko_iso = (datetime.now(timezone.utc) + timedelta(hours=4)).strftime("%Y-%m-%dT%H:%M")

    # 1) Partita Core League con quote reali e marcatori (testa evaluate_scorers + cache)
    ev_core = {
        "id": "espn-core-1",
        "provider": "real",
        "league_key": "730",
        "league": "Serie A",
        "country": "Italy",
        "home": "Inter",
        "away": "Milan",
        "kickoff": ko_iso,
        "odds": {"1X2": {"1": {"DraftKings": 1.95}, "X": {"DraftKings": 3.40}, "2": {"DraftKings": 3.80}}},
        "extra": {"lh": 1.7, "la": 1.1, "est_src": "quote"},
    }
    sc_meta = add_scorer_markets(
        ev_core["odds"], 1.7, 1.1,
        [{"name": "Lautaro Martinez", "share": 0.30}, {"name": "Hakan Calhanoglu", "share": 0.16}],
        [{"name": "Rafael Leao", "share": 0.25}, {"name": "Christian Pulisic", "share": 0.22}],
    )
    ev_core["extra"]["scorers"] = sc_meta
    db.upsert_event(ev_core)

    # 2) Partita minore senza quote reali (testa blend Decision Model + persistenza su SQLite)
    odds_minor = add_estimated_markets({}, 1.3, 1.2)
    ev_minor = {
        "id": "espn-minor-2",
        "provider": "real",
        "league_key": "9999",
        "league": "Minor Cup",
        "country": "EU",
        "home": "Nord",
        "away": "Sud",
        "kickoff": ko_iso,
        "odds": odds_minor,
        "extra": {"lh": 1.3, "la": 1.2, "est_src": "elo"},
    }
    db.upsert_event(ev_minor)

    fake_resp = {
        "answers": {
            "home_pen": {"choice": "Hakan Calhanoglu", "confidence": 0.82},
            "away_pen": {"choice": "Christian Pulisic", "confidence": 0.75},
            "home_bench_risk": {"choice": "none", "confidence": 0.90},
        },
        "_model": "gemini-decision-2",
    }

    calls = {"n": 0}

    def _fake_decide(*args, **kwargs):
        calls["n"] += 1
        return fake_resp, None

    cfg = {"db_path": str(tmp_path / "eng.db"), "mode": "sim", "gemini_api_key": "test-key"}
    eng = Engine(cfg)
    eng.provider.name = "real"
    eng.provider.now = lambda: datetime.now(timezone.utc)

    shared = {
        "has_gemini": True,
        "ratings": None,
        "decision_cal": {"blend_weight": 0.38},
        "dossiers": {
            ev_core["id"]: {"injuries_home": ["Lautaro Martinez (out)"], "injuries_away": []},
            ev_minor["id"]: {},
        },
        "decisions": {
            ev_minor["id"]: {
                "probs": {
                    "1X2": {"1": 0.58, "X": 0.24, "2": 0.18},
                    "OU2.5": {"Over": 0.60, "Under": 0.40},
                },
                "checks": {"data_clarity": 2.0},
            }
        },
    }

    open_evs = db.open_events()
    with patch.object(decision_agent, "gemini_decide", side_effect=_fake_decide):
        upd = eng._refine_estimated_odds(open_evs, shared)
        assert ev_core["id"] in upd
        assert ev_minor["id"] in upd
        assert calls["n"] == 1

        # Seconda chiamata: cache 12h su evaluate_scorers -> 0 nuove chiamate API!
        eng._refine_estimated_odds(db.open_events(), shared)
        assert calls["n"] == 1

    # Verifica persistenza reale su SQLite
    saved_by_id = {e["id"]: e for e in db.open_events()}
    assert saved_by_id[ev_minor["id"]]["extra"]["est_src"] == "ai_blend"
    assert saved_by_id[ev_minor["id"]]["extra"]["ai_estimated"] is True
    assert "Lautaro Martinez" not in saved_by_id[ev_core["id"]]["odds"]["SCORER"]
    assert saved_by_id[ev_core["id"]]["extra"]["scorers"]["Hakan Calhanoglu"]["pen"] is True
