"""Test per multi-sport (Basket & Tennis), 30 agenti, Dixon-Coles regolarizzato, backoff NVIDIA e Gatekeeper Decision 2."""
import os
import random
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from schedine import decision_agent, markets, model, posts, social
from schedine.db import DB
from schedine.providers import multisport, oddsapi
from schedine.strategies import ALL_BOTS, Candidate, build_candidates
from schedine.strategies.multisport_bots import Fabio, Kobe, Martina


class TestMultisportAndUpgrades(unittest.TestCase):
    def test_30_bots_avatars_and_sport_specialization(self):
        self.assertEqual(len(ALL_BOTS), 30)
        by_id = {b.id: b for b in ALL_BOTS}
        self.assertIn("basket", by_id)
        self.assertIn("tennis", by_id)
        self.assertIn("multisport", by_id)
        self.assertEqual(by_id["basket"].sports, ("basketball",))
        self.assertEqual(by_id["tennis"].sports, ("tennis",))
        self.assertEqual(set(by_id["multisport"].sports), {"soccer", "basketball", "tennis"})
        self.assertEqual(set(by_id["decision"].sports), {"soccer", "basketball", "tennis"})
        self.assertEqual(set(by_id["value"].sports), {"soccer", "basketball", "tennis"})
        self.assertEqual(by_id["goal"].sports, ("soccer",))

        avatars_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "schedine", "static", "avatars")
        for fn in ("kobe.svg", "martina.svg", "fabio.svg"):
            self.assertTrue(os.path.isfile(os.path.join(avatars_dir, fn)), f"Manca avatar {fn}")
        for bid in ("basket", "tennis", "multisport"):
            self.assertIn(bid, posts.PERSONAS)
            self.assertIn(bid, posts.TEMPERAMENT)
            self.assertIn(bid, posts.RIVALS)
            self.assertIn(bid, social.WIN_REACT)
            self.assertIn(bid, social.REACT_TASTE)

    def test_ml_market_settlement_and_labels(self):
        self.assertEqual(markets.settle_leg("ML", "1", {"h": 112, "a": 105}), "won")
        self.assertEqual(markets.settle_leg("ML", "2", {"h": 112, "a": 105}), "lost")
        self.assertEqual(markets.settle_leg("ML", "1", {"h": 100, "a": 100}), "void")
        self.assertEqual(markets.settle_leg("AH-4.5", "1", {"h": 112, "a": 105}), "won")
        self.assertEqual(markets.settle_leg("AH-4.5", "2", {"h": 112, "a": 108}), "won")
        self.assertEqual(markets.settle_leg("OU224.5", "Over", {"h": 118, "a": 110}), "won")
        self.assertEqual(markets.settle_leg("OU224.5", "Under", {"h": 118, "a": 110}), "lost")
        self.assertEqual(markets.settle_leg("AH-1.5", "1", {"h": 2, "a": 0}), "won")
        self.assertEqual(markets.settle_leg("AH-1.5", "1", {"h": 2, "a": 1}), "lost")
        self.assertEqual(markets.market_label("ML"), "Testa a testa (1/2)")
        self.assertIn("224.5", markets.market_label("OU224.5"))
        self.assertIn("-4.5", markets.market_label("AH-4.5"))
        self.assertEqual(markets.pick_side("ML", "1"), "1")
        self.assertEqual(markets.pick_side("ML", "2"), "2")

    def test_multisport_basket_and_tennis_parsers(self):
        comp = {
            "odds": [{
                "provider": {"name": "ESPN BET"},
                "moneyline": {"home": {"close": {"odds": "-150"}}, "away": {"close": {"odds": "+130"}}},
                "spread": -4.5,
                "overUnder": 224.5,
                "pointSpread": {
                    "home": {"close": {"odds": "-110"}},
                    "away": {"close": {"odds": "-110"}},
                },
                "total": {
                    "over": {"close": {"odds": "-110"}},
                    "under": {"close": {"odds": "-110"}},
                },
            }]
        }
        odds = multisport._parse_basket_odds(comp)
        self.assertIn("ML", odds)
        self.assertIn("AH-4.5", odds)
        self.assertIn("OU224.5", odds)
        self.assertAlmostEqual(odds["ML"]["1"]["ESPN BET"], 1.67, places=2)
        self.assertAlmostEqual(odds["ML"]["2"]["ESPN BET"], 2.30, places=2)
        # Senza quote reali su spread/total non inventa 1.91
        odds_bare = multisport._parse_basket_odds({
            "odds": [{"provider": {"name": "ESPN BET"}, "spread": -4.5, "overUnder": 224.5}]
        })
        self.assertNotIn("AH-4.5", odds_bare)
        self.assertNotIn("OU224.5", odds_bare)

        tennis_ok = {
            "status": {"type": {"name": "STATUS_FINAL", "completed": True, "shortDetail": "Final"}},
            "competitors": [
                {"order": 1, "winner": True, "linescores": [{"value": 6}, {"value": 7}]},
                {"order": 2, "winner": False, "linescores": [{"value": 4}, {"value": 5}]},
            ],
        }
        self.assertEqual(multisport._parse_tennis_sets(tennis_ok), {"h": 2, "a": 0, "hth": None, "hta": None})

        tennis_ret = {
            "status": {"type": {"name": "STATUS_FINAL", "completed": True, "shortDetail": "Final (RET)"}},
            "competitors": tennis_ok["competitors"],
        }
        self.assertIsNone(multisport._parse_tennis_sets(tennis_ret))

    def test_oddsapi_convert_two_way_and_spreads(self):
        oe = {
            "home_team": "Boston Celtics",
            "away_team": "Miami Heat",
            "bookmakers": [{
                "key": "pinnacle",
                "title": "Pinnacle",
                "markets": [
                    {"key": "h2h", "outcomes": [
                        {"name": "Boston Celtics", "price": 1.55},
                        {"name": "Miami Heat", "price": 2.55},
                    ]},
                    {"key": "spreads", "outcomes": [
                        {"name": "Boston Celtics", "point": -5.5, "price": 1.93},
                        {"name": "Miami Heat", "point": 5.5, "price": 1.93},
                    ]},
                    {"key": "totals", "outcomes": [
                        {"name": "Over", "point": 221.5, "price": 1.91},
                        {"name": "Under", "point": 221.5, "price": 1.95},
                    ]},
                ],
            }],
        }
        conv = oddsapi._convert(oe)
        self.assertIn("ML", conv)
        self.assertNotIn("1X2", conv)
        self.assertEqual(conv["ML"]["1"]["Pinnacle"], 1.55)
        self.assertEqual(conv["AH-5.5"]["1"]["Pinnacle"], 1.93)
        self.assertEqual(conv["OU221.5"]["Over"]["Pinnacle"], 1.91)
        # Swap sides (tennis invertito)
        conv_sw = oddsapi._convert(oe, swap_sides=True)
        self.assertEqual(conv_sw["ML"]["1"]["Pinnacle"], 2.55)
        self.assertEqual(conv_sw["ML"]["2"]["Pinnacle"], 1.55)

    def test_dixon_coles_regularized_bounds(self):
        # Anche con squadra dominante, i parametri e i lambda restano regolarizzati (niente overconfidence estrema)
        self.assertEqual(model._clamp(0.10), 0.50)
        self.assertEqual(model._clamp(5.00), 1.95)
        self.assertGreaterEqual(model.SHRINK, 7.0)
        self.assertGreaterEqual(model.SHRINK_SPLIT, 7.5)

    def test_decision_agent_multisport_and_gatekeeper(self):
        qs_b = decision_agent._build_questions(
            "Lakers", "Celtics", rubric=True, sport="basketball",
            spread_line=("AH-3.5", -3.5), total_line=("OU228.5", 228.5),
        )
        self.assertIn("winner_ml", qs_b)
        self.assertIn("home_covers", qs_b)
        self.assertIn("over_total", qs_b)
        parsed = decision_agent._parse_answers(
            {
                "answers": {
                    "winner_ml": {"probabilities": {"home_win": 0.62, "away_win": 0.38}, "confidence": 0.7},
                    "home_covers": {"noul": 0.57, "confidence": 0.6},
                    "over_total": {"noul": 0.54, "confidence": 0.58},
                    "home_edge": {"score": 2.6},
                    "goal_tempo": {"score": 2.2},
                    "home_risk": {"score": 0.5},
                    "away_risk": {"score": 1.0},
                    "trap_match": {"noul": 0.25},
                    "data_clarity": {"score": 2.3},
                },
                "usage": {"total_input_tokens": 180},
            },
            sport="basketball", spread_line=("AH-3.5", -3.5), total_line=("OU228.5", 228.5),
        )
        self.assertIsNotNone(parsed)
        self.assertAlmostEqual(parsed["probs"]["ML"]["1"], 0.62, places=2)
        self.assertAlmostEqual(parsed["probs"]["AH-3.5"]["1"], 0.57, places=2)
        self.assertAlmostEqual(parsed["probs"]["OU228.5"]["Over"], 0.54, places=2)

        # Gatekeeper: blocca una gamba con red_flag >= 0.72 e tiene una gamba sana (e usa la cache!)
        with tempfile.TemporaryDirectory() as td:
            db = DB(os.path.join(td, "t.db"))
            try:
                ev1 = {"id": "espn-nba-1", "sport": "basketball", "home": "Lakers", "away": "Heat",
                       "league": "NBA", "country": "USA", "kickoff": "2026-12-20T01:00:00Z", "odds": {}, "extra": {"sport": "basketball"}}
                ev2 = {"id": "espn-nba-2", "sport": "basketball", "home": "Celtics", "away": "Knicks",
                       "league": "NBA", "country": "USA", "kickoff": "2026-12-20T02:00:00Z", "odds": {}, "extra": {"sport": "basketball"}}
                c1 = Candidate(ev1, "ML", "1", {"Pinnacle": 1.80}, 0.55, sharp=0.55)
                c2 = Candidate(ev2, "ML", "1", {"Pinnacle": 1.75}, 0.58, sharp=0.58)
                calls = {"n": 0}

                def fake_decide(_inp, _qs, _db, **_kw):
                    calls["n"] += 1
                    if calls["n"] == 1:
                        return {"_model": "gemini-decision-2", "answers": {
                            "red_flag_0": {"noul": 0.82}, "play_fit_0": {"score": 0.8}, "variance_trap_0": {"noul": 0.7},
                        }}, None
                    return {"_model": "gemini-decision-2", "answers": {
                        "red_flag_0": {"noul": 0.15}, "play_fit_0": {"score": 2.6}, "variance_trap_0": {"noul": 0.2},
                    }}, None

                with mock.patch("schedine.decision_agent.decision_key", return_value="fake-key"), \
                        mock.patch("schedine.decision_agent.gemini_decide", side_effect=fake_decide):
                    kept, rej = decision_agent.verify_slip_legs(db, [c1, c2], dossiers={}, intel_map={})
                    self.assertEqual(len(kept), 1)
                    self.assertEqual(kept[0].event["id"], "espn-nba-2")
                    self.assertEqual(len(rej), 1)
                    self.assertEqual(calls["n"], 2)
                    # Seconda chiamata: 100% dalla cache, 0 nuove chiamate API
                    kept2, rej2 = decision_agent.verify_slip_legs(db, [c1, c2], dossiers={}, intel_map={})
                    self.assertEqual(len(kept2), 1)
                    self.assertEqual(len(rej2), 1)
                    self.assertEqual(calls["n"], 2)
            finally:
                db.conn.close()

    def test_new_specialist_bots_generate_slips(self):
        ko = (datetime.now(timezone.utc) + timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%SZ")
        evs = [
            {
                "id": "espn-nba-101", "provider": "sim", "sport": "basketball", "league_key": "nba",
                "league": "NBA", "country": "USA", "home": "Boston Celtics", "away": "Chicago Bulls",
                "kickoff": ko, "odds": {"ML": {"1": {"Pinnacle": 1.68}, "2": {"Pinnacle": 2.35}}},
                "extra": {"sport": "basketball"},
            },
            {
                "id": "espn-nba-102", "provider": "sim", "sport": "basketball", "league_key": "nba",
                "league": "NBA", "country": "USA", "home": "Denver Nuggets", "away": "Utah Jazz",
                "kickoff": ko, "odds": {"ML": {"1": {"Pinnacle": 1.72}, "2": {"Pinnacle": 2.25}}},
                "extra": {"sport": "basketball"},
            },
            {
                "id": "espn-atp-201", "provider": "sim", "sport": "tennis", "league_key": "atp",
                "league": "ATP Doha", "country": "ATP", "home": "Jannik Sinner", "away": "Alex de Minaur",
                "kickoff": ko, "odds": {"ML": {"1": {"Pinnacle": 1.55}, "2": {"Pinnacle": 2.65}}},
                "extra": {"sport": "tennis", "surface": "Hard"},
            },
            {
                "id": "espn-atp-202", "provider": "sim", "sport": "tennis", "league_key": "atp",
                "league": "ATP Doha", "country": "ATP", "home": "Carlos Alcaraz", "away": "Andrey Rublev",
                "kickoff": ko, "odds": {"ML": {"1": {"Pinnacle": 1.62}, "2": {"Pinnacle": 2.45}}},
                "extra": {"sport": "tennis", "surface": "Hard"},
            },
            {
                "id": "espn-soc-301", "provider": "sim", "sport": "soccer", "league_key": "730",
                "league": "Serie A", "country": "Italia", "home": "Inter", "away": "Verona",
                "kickoff": ko, "odds": {"1X2": {"1": {"Pinnacle": 1.60}, "X": {"Pinnacle": 4.2}, "2": {"Pinnacle": 6.0}}},
                "extra": {"sport": "soccer"},
            },
        ]
        cands = build_candidates(evs)
        decisions = {
            "espn-nba-101": {"probs": {"ML": {"1": 0.70, "2": 0.30}}, "checks": {"trap_prob": 0.2, "data_clarity": 2.3}},
            "espn-nba-102": {"probs": {"ML": {"1": 0.68, "2": 0.32}}, "checks": {"trap_prob": 0.25, "data_clarity": 2.1}},
            "espn-atp-201": {"probs": {"ML": {"1": 0.76, "2": 0.24}}, "checks": {"trap_prob": 0.2, "data_clarity": 2.2}},
            "espn-atp-202": {"probs": {"ML": {"1": 0.72, "2": 0.28}}, "checks": {"trap_prob": 0.22, "data_clarity": 2.1}},
            "espn-soc-301": {"probs": {"1X2": {"1": 0.73, "X": 0.17, "2": 0.10}}, "checks": {"trap_prob": 0.2, "data_clarity": 2.2}},
        }
        dossiers = {ev["id"]: {"sport": ev["sport"], "flags": []} for ev in evs}
        ctx = {"left": 3, "decisions": decisions, "dossiers": dossiers, "intel": {}, "profiles": {}, "has_gemini": False}
        rng = random.Random(42)

        b_cands = [c for c in cands if c.event["sport"] == "basketball"]
        t_cands = [c for c in cands if c.event["sport"] == "tennis"]
        slips_k = Kobe().make_slips(b_cands, 1000.0, rng, set(), dict(ctx))
        slips_m = Martina().make_slips(t_cands, 1000.0, rng, set(), dict(ctx))
        slips_f = Fabio().make_slips(cands, 1000.0, rng, set(), dict(ctx))
        self.assertTrue(slips_k, "Kobe deve produrre almeno una schedina basket")
        self.assertTrue(slips_m, "Martina deve produrre almeno una schedina tennis")
        self.assertTrue(slips_f, "Fabio deve produrre almeno una schedina cross-sport")
        # La prima schedina di Fabio deve combinare almeno 2 sport diversi
        f_sports = {leg.event["sport"] for leg in slips_f[0][1]}
        self.assertGreaterEqual(len(f_sports), 2)

    def test_scorers_lineup_refresh_and_benched_guardrail(self):
        from schedine.dossier import dossier_guardrail
        odds = {
            "SCORER": {
                "Lautaro Martinez": {markets.EST_BOOK: 2.30},
                "Marcus Thuram": {markets.EST_BOOK: 2.80},
                "Mehdi Taremi": {markets.EST_BOOK: 3.10},
            }
        }
        extra = {
            "lh": 2.0,
            "la": 0.9,
            "scorers": {
                "Lautaro Martinez": {"side": "home", "share": 0.30},
                "Marcus Thuram": {"side": "home", "share": 0.24},
                "Mehdi Taremi": {"side": "home", "share": 0.16},
            },
        }
        lineups = {
            "home": {"xi": ["Yann Sommer", "Lautaro Martinez", "Marcus Thuram", "Nicolo Barella", "Federico Dimarco",
                            "Alessandro Bastoni", "Hakan Calhanoglu", "Henrikh Mkhitaryan", "Denzel Dumfries", "Stefan de Vrij", "Benjamin Pavard"]},
            "away": {"xi": ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11"]},
        }
        new_meta = markets.refresh_scorers_with_lineups(odds, extra, lineups)
        self.assertIsNotNone(new_meta)
        self.assertIn("Lautaro Martinez", odds["SCORER"])
        self.assertNotIn("Mehdi Taremi", odds["SCORER"])  # in panchina -> rimosso
        self.assertTrue(new_meta["Lautaro Martinez"]["xi"])

        dos = {"lineups": lineups, "benched_scorers_home": [{"name": "Mehdi Taremi", "share": 0.16}]}
        ok_xi, _, _ = dossier_guardrail(dos, None, "SCORER", "Lautaro Martinez", 2.15)
        ok_bench, _, why = dossier_guardrail(dos, None, "SCORER", "Mehdi Taremi", 3.10)
        self.assertTrue(ok_xi)
        self.assertFalse(ok_bench)
        self.assertTrue(any("panchina" in w or "titolari" in w for w in why))

    def test_euroleague_season_helper(self):
        self.assertEqual(multisport._euroleague_season("E", datetime(2026, 12, 17, tzinfo=timezone.utc)), "E2026")
        self.assertEqual(multisport._euroleague_season("U", datetime(2027, 2, 10, tzinfo=timezone.utc)), "U2026")

    def test_timeout_fails_over_immediately_without_url_retry(self):
        from schedine import ai_agent
        from schedine.db import DB
        db = DB(":memory:")
        calls = []

        def fake_call(key, model, prompt, **kw):
            calls.append((model, kw.get("use_url_context")))
            if model == "gemini-3.8-flash":
                raise TimeoutError("The read operation timed out")
            return {"ok": True}

        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.8-flash", "gemini-3.6-flash"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake_call), \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            data, used = ai_agent.gemini_json(
                "p", db, cfg={"gemini_api_key": "k"}, role="intel", url_context=True, allow_fallback=False
            )
        self.assertEqual(data, {"ok": True})
        self.assertEqual(used, "gemini-3.6-flash + url")
        # gemini-3.8-flash deve essere provato UNA sola volta (niente secondo giro senza url_context dopo timeout)
        self.assertEqual([m for m, _ in calls].count("gemini-3.8-flash"), 1)
        ai_agent._note_latency(db, "openrouter:slow", 40.0)
        ai_agent._note_latency(db, "openrouter:slow", 106.0)
        self.assertGreater(ai_agent._latency(db)["openrouter:slow"], 80.0)


if __name__ == "__main__":
    unittest.main()
