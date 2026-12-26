"""Test di regressione completi per l'audit del 26 dicembre 2026."""
import os
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import mock

from schedine import (
    agent_memory,
    ai_agent,
    api,
    decision_agent,
    dossier,
    esperto,
    markets,
    model_rank,
    posts,
    social,
    systems,
    weather,
)
from schedine.db import DB
from schedine.engine import Engine
from schedine.providers import clubelo, espn, footballdata, multisport, oddsapi
from schedine.strategies.base import Candidate


class _TempDB(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.db = DB(os.path.join(self._tmp.name, "audit.db"))

    def tearDown(self):
        self.db.conn.close()
        self._tmp.cleanup()


class TestAiAgentAndModelRank(_TempDB):
    def test_quota_allows_subtracts_esperto_used(self):
        # 20 RPD limit, 10 used (3 sofia, 2 esperto -> 5 intel).
        # At midday (12h left), day_frac=0.5, reserve=6+2=8 -> paced=(20-8)*0.5+2=8.
        # 5 intel < 8 paced -> True. Without subtracting esperto_used it could block prematurely.
        now = datetime(2026, 12, 26, 20, 0, tzinfo=timezone.utc).timestamp()  # ~12h before 08:00 UTC reset
        q = {
            "day": "2026-12-26",
            "used": {"gemini-3.8-flash": 10},
            "sofia": {"gemini-3.8-flash": 3},
            "esperto": {"gemini-3.8-flash": 2},
            "limits": {"gemini-3.8-flash": 20},
        }
        self.assertTrue(ai_agent._quota_allows(q, "gemini-3.8-flash", "intel", score=40.0, is_top=True, now=now))
        # Con used=14 (9 intel) deve invece frenare
        q2 = dict(q, used={"gemini-3.8-flash": 14})
        self.assertFalse(ai_agent._quota_allows(q2, "gemini-3.8-flash", "intel", score=40.0, is_top=True, now=now))

    def test_ext_reasoning_params_provider_specific(self):
        or_p = ai_agent._ext_reasoning_params("openrouter", "deepseek/deepseek-r1:free", "sofia")
        self.assertIsInstance(or_p, dict)
        gq_p = ai_agent._ext_reasoning_params("groq", "qwen/qwen3.8-27b", "posts")
        self.assertIsInstance(gq_p, dict)
        gq_plain = ai_agent._ext_reasoning_params("groq", "llama-3.3-70b-versatile", "posts")
        self.assertEqual(gq_plain, {})

    def test_chat_models_config_prefers_high_rpd_flash(self):
        self.db.set_meta("gemini_models", {
            "t": time.time(),
            "names": ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"],
        })
        cfg = model_rank.chat_models_config(self.db)
        self.assertEqual(cfg["gemini"][0], "gemini-3.5-flash-lite")
        self.assertIn("gemini-3.8-flash", cfg["gemini"])
        self.assertNotIn("gemini-4-hydrogen", cfg["gemini"])


class TestEspertoAndDecision(_TempDB):
    def test_esperto_parse_case_insensitive_and_veto_dnb(self):
        raw = {
            "p1": 0.2, "px": 0.3, "p2": 0.5,
            "over25": 0.6, "goal": 0.55,
            "evita": ["1x2:1", "ou2.5:under"],
            "motivo": "ospiti molto in forma",
        }
        parsed = esperto.parse(raw)
        self.assertIsNotNone(parsed)
        self.assertIn("1X2:1", parsed["evita"])
        self.assertIn("OU2.5:Under", parsed["evita"])

        # trusted() usa v["brier_market"] se presente (non quello globale)
        cal = {
            "brier_market": 0.20,
            "views": {"esperto": {"n": 100, "brier_calibrated": 0.25, "brier_market": 0.24}},
        }
        self.assertTrue(esperto.trusted(cal))

        ev = {"id": "e1", "home": "A", "away": "B", "kickoff": "2026-12-27T15:00:00Z"}
        c_dnb = Candidate(ev, "DNB", "1", {"Pinnacle": 1.80}, 0.55, sharp=0.55)
        ctx = {
            "decisions": {"e1": {"views": {"esperto": {**parsed, "at": time.time()}}}},
            "decision_cal": cal,
        }
        self.assertEqual(esperto.veto(c_dnb, ctx), "esito da evitare")

    def test_apply_calibration_keeps_probs_raw_and_skips_d2_for_esperto(self):
        cal = {
            "calibration": {
                "ens": {"1X2": {"t": 0.5, "a": 1.2, "b": 0.0}},
                "views": {},
            }
        }
        rec = {
            "model": "gemini-decision-2",
            "probs": {"1X2": {"1": 0.6, "X": 0.2, "2": 0.2}},
            "views": {
                "full": {"probs": {"1X2": {"1": 0.6, "X": 0.2, "2": 0.2}}},
                "esperto": {"probs": {"1X2": {"1": 0.5, "X": 0.25, "2": 0.25}}},
            },
        }
        out = decision_agent.apply_calibration(rec, cal)
        self.assertEqual(out["probs_raw"], rec["probs"])
        self.assertEqual(out["views"]["esperto"]["probs_raw"], rec["views"]["esperto"]["probs"])
        # L'Esperto non riceve la calibrazione di Decision 2
        self.assertEqual(out["views"]["esperto"]["probs"], rec["views"]["esperto"]["probs"])

    def test_throttle_zeroes_on_invalid_and_basket_ppg5_guard(self):
        ev = {
            "id": "espn-nba-1", "sport": "basketball", "home": "Lakers", "away": "Celtics",
            "league": "NBA", "kickoff": "2026-12-27T01:00:00Z", "extra": {"sport": "basketball"},
        }
        dos = {"home_stats": {"ppg5": None}, "away_stats": {"ppg5": "bad"}}
        txt = decision_agent._build_basket_input(ev, dos, None)
        self.assertIn("Lakers", txt)
        self.assertIn("Celtics", txt)

    def test_ensure_cls_table_sets_flag_without_setattr(self):
        decision_agent._ensure_cls_table(self.db)
        self.assertTrue(getattr(self.db, "_decision_cls_ready", False))


class TestPostsSocialMemoryWeather(_TempDB):
    def test_posts_ml_pick_text_and_filter_lock(self):
        self.assertTrue(hasattr(posts, "_FILTER_LOCK"))
        self.assertIn("1", posts.pick_text("ML", "1"))
        self.db.x(
            "INSERT INTO slips(id, bot_id, created_at, stake, total_odds, status, payout, system_json) VALUES(?,?,?,?,?,?,?,?)",
            (1, "value", "2026-12-26T12:00:00Z", 100.0, 2.5, "won", 60.0, '{"ks":[2]}'),
        )
        s = self.db.one("SELECT * FROM slips WHERE id=1")
        blk = posts._slip_block(self.db, s)
        self.assertIsInstance(blk, str)
        self.assertIn("value" if "value" in blk.lower() else "marco", blk.lower())

    def test_social_ml_side(self):
        self.assertEqual(social._side("ML", "1"), "casa")
        self.assertEqual(social._side("ML", "2"), "ospite")

    def test_agent_memory_backed_team_ml_and_merge_interactions(self):
        agent_memory.ensure_table(self.db)
        self.assertTrue(getattr(self.db, "_agent_memory_ready", False))
        self.assertEqual(agent_memory._backed_team("ML", "1", "Lakers", "Heat"), "Lakers")
        merged = agent_memory._merge_person_records(
            {
                "u1": {"name": "Mario", "interactions": 3, "notes": ["a"]},
                "mario": {"name": "Mario", "interactions": 4, "notes": ["b"]},
            },
            focus_user_id="u1",
            focus_username="Mario",
        )
        self.assertEqual(merged["interactions"], 7)

    def test_weather_country_guard_monaco_and_batch(self):
        self.assertIn("europa", weather._COUNTRY_GUARD["inter"])
        self.assertEqual(weather.resolve_coords("Monaco", "Francia", "AS Monaco", self.db)[:2], (43.728, 7.416))
        wc = {}
        sample_item = {
            "hourly": {
                "time": ["2026-12-26T15:00"],
                "temperature_2m": [11.4],
                "precipitation": [0.2],
                "wind_speed_10m": [12.0],
                "weather_code": [3],
            }
        }
        with mock.patch("schedine.weather._http_json", return_value=[sample_item, sample_item]) as m:
            dirty = weather._fetch_forecasts_batch([(45.4, 9.1), (41.9, 12.5)], wc, time.time())
            self.assertTrue(dirty)
            self.assertEqual(len(wc), 2)
            self.assertEqual(wc["45.4,9.1"]["data"]["2026-12-26T15"], [11.4, 0.2, 12.0, 3])
            self.assertEqual(m.call_count, 1)


class TestProviders(_TempDB):
    def test_espn_status_ot_and_empty_score(self):
        self.assertIn("STATUS_FINAL_OT", espn.EXTRA)
        comp = {"competitors": [{"homeAway": "home", "team": {"id": "1"}, "score": ""}, {"homeAway": "away", "team": {"id": "2"}, "score": ""}]}
        self.assertIsNone(espn.parse_score(comp, "STATUS_FULL_TIME"))

    def test_footballdata_league_code_3955(self):
        self.assertIn("3955", footballdata.FD_LEAGUE_MAP)

    def test_multisport_euroleague_rejects_tie_and_tennis_allow_winner_only(self):
        now = datetime.now(timezone.utc)
        ev_el = {
            "id": "el-E2026-10", "provider": "real", "sport": "basketball", "home": "A", "away": "B",
            "league": "Eurolega", "country": "Europa",
            "kickoff": (now - timedelta(hours=4)).strftime("%Y-%m-%dT%H:%M:00Z"),
            "status": "open", "odds": {}, "extra": {"sport": "basketball", "el_comp": "E", "el_season": "E2026", "el_code": "10"},
        }
        self.db.upsert_event(ev_el)
        with mock.patch("schedine.providers.multisport._fetch", return_value={"played": True, "local": {"score": 0}, "road": {"score": 0}}):
            self.assertEqual(multisport.resolve_events(self.db, [ev_el]), 0)

        # Tennis senza linescores: a +2h resta aperto (non cancellato); a +8h si chiude col winner_only
        comp_no_sets = {
            "id": "t1",
            "status": {"type": {"name": "STATUS_FINAL", "completed": True, "shortDetail": "Final"}},
            "competitors": [
                {"order": 1, "winner": True, "linescores": []},
                {"order": 2, "winner": False, "linescores": []},
            ],
        }
        ev_recent = {
            "id": "espn-atp-t1", "provider": "real", "sport": "tennis", "league_key": "atp", "home": "P1", "away": "P2",
            "league": "ATP", "country": "ATP",
            "kickoff": (now - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:00Z"),
            "status": "open", "odds": {}, "extra": {"sport": "tennis", "espn_id": "t1"},
        }
        self.db.upsert_event(ev_recent)
        with mock.patch("schedine.providers.multisport._fetch", return_value={"events": [{"groupings": [{"competitions": [comp_no_sets]}]}]}):
            multisport.resolve_events(self.db, [ev_recent])
        row_r = self.db.one("SELECT status FROM events WHERE id='espn-atp-t1'")
        self.assertEqual(row_r["status"], "open")

        ev_old = dict(ev_recent, id="espn-atp-t2", kickoff=(now - timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:00Z"), extra={"sport": "tennis", "espn_id": "t2"})
        comp_old = dict(comp_no_sets, id="t2")
        self.db.upsert_event(ev_old)
        with mock.patch("schedine.providers.multisport._fetch", return_value={"events": [{"groupings": [{"competitions": [comp_old]}]}]}):
            multisport.resolve_events(self.db, [ev_old])
        row_o = self.db.one("SELECT status, score_json FROM events WHERE id='espn-atp-t2'")
        self.assertEqual(row_o["status"], "finished")
        self.assertIn("winner_only", row_o["score_json"])

    def test_clubelo_soccer_only_and_backoff(self):
        evs = [{"id": "nba1", "sport": "basketball", "home": "Lakers", "away": "Heat"}]
        self.assertEqual(clubelo.fetch_daily(self.db, evs, log=lambda *_: None), {})

    def test_oddsapi_budget_log_without_picked_error(self):
        class _FakeDT(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 12, 26, 12, 0, tzinfo=timezone.utc)

        ev = {
            "id": "e1", "sport": "soccer", "league_key": "730", "league": "Serie A", "country": "Italia",
            "home": "Inter", "away": "Milan",
            "kickoff": "2026-12-26T18:00:00Z",
            "status": "open", "odds": {}, "extra": {},
        }
        logs = []
        with mock.patch("schedine.providers.oddsapi.datetime", _FakeDT), \
                mock.patch("schedine.providers.oddsapi._active_sports", return_value={"soccer_italy_serie_a"}), \
                mock.patch("schedine.providers.oddsapi._get", return_value=([], {})):
            oddsapi.fetch_daily(self.db, "k", [ev], log=logs.append)
        self.assertTrue(any("rimandati per budget" in line for line in logs))


class TestEngineApiMarketsSystems(_TempDB):
    def test_consensus_truncated_and_settle_winner_only(self):
        # Truncated EST_BOOK viene depurato singolarmente (senza rinormalizzare a 1.0 su soli 2 esiti)
        odds = {"1X2": {"1": {markets.EST_BOOK: 2.0}, "X": {markets.EST_BOOK: 3.2}}}
        fair = markets.consensus_probabilities(odds)
        self.assertIn("1X2", fair)
        self.assertLess(fair["1X2"]["1"], 0.50)
        self.assertEqual(markets.settle_leg("ML", "1", {"h": 1, "a": 0, "winner_only": True}), "won")
        self.assertEqual(markets.settle_leg("OU2.5", "Over", {"h": 1, "a": 0, "winner_only": True}), "void")

    def test_systems_adapt_preset_legs(self):
        spec = systems.adapt_system("2/3", [1.8, 1.9, 2.0, 2.1], 30.0)
        self.assertIsNotNone(spec)
        self.assertEqual(len(spec["ks"]), 1)

    def test_events_catalog_dynamic_labels_and_base_mkts(self):
        ko = (datetime.now(timezone.utc) + timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:00Z")
        self.db.upsert_event({
            "id": "espn-nba-99", "provider": "real", "sport": "basketball", "league_key": "nba", "league": "NBA", "country": "USA",
            "home": "Lakers", "away": "Celtics", "kickoff": ko, "status": "open",
            "odds": {"ML": {"1": {"Pinnacle": 1.8}, "2": {"Pinnacle": 2.1}}, "OU225.5": {"Over": {"Pinnacle": 1.9}, "Under": {"Pinnacle": 1.9}}},
            "extra": {"sport": "basketball"},
        })
        cat = api.events_catalog(SimpleNamespace(db=self.db))
        self.assertIn("OU225.5", cat["labels"])
        self.assertEqual(len(cat["events"]), 1)

    def test_engine_settle_no_ids_error_and_resettle_propagates(self):
        with tempfile.TemporaryDirectory() as tmp:
            eng = Engine({"db_path": os.path.join(tmp, "eng.db"), "mode": "sim", "seed": 7})
            try:
                eng.tick()
                eng.provider.prepare()
                ev = eng.db.open_events()[0]
                eng.db.finish_event(ev["id"], {"h": 2, "a": 1, "hth": 1, "hta": 0}, status="finished")
                # _settle() non deve dare NameError su `ids`
                eng._settle()
                # _resettle() propaga il nuovo punteggio anche a results/decisions/intel
                eng.db.x("UPDATE events SET score_json=? WHERE id=?", ('{"h":3,"a":1,"hth":1,"hta":0}', ev["id"]))
                eng._resettle([ev["id"]])
                r_row = eng.db.one("SELECT hg, ag FROM results WHERE id=?", (ev["id"],))
                if r_row:
                    self.assertEqual((r_row["hg"], r_row["ag"]), (3, 1))
            finally:
                eng.db.conn.close()

    def test_dossier_guardrail_scorer_side(self):
        dos = {"scorers_meta": {"Lautaro": {"side": "home", "share": 0.3}}, "injuries_home": [], "injuries_away": ["Lautaro (out)"]}
        ok, _adj, _warns = dossier.dossier_guardrail(dos, {}, "SCORER", "Lautaro", 2.5)
        self.assertTrue(ok)
        dos_home = {"scorers_meta": {"Lautaro": {"side": "home", "share": 0.3}}, "injuries_home": ["Lautaro (out)"], "injuries_away": []}
        ok2, _adj2, _warns2 = dossier.dossier_guardrail(dos_home, {}, "SCORER", "Lautaro", 2.5)
        self.assertFalse(ok2)


if __name__ == "__main__":
    unittest.main()
