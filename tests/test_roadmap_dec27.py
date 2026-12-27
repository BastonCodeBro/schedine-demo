"""Test di regressione per benchmark casuale, qualita' quote, backoff ClubElo 7gg e salute modelli esterni."""
import json
import os
import tempfile
import time
import unittest
from unittest import mock

from schedine import ai_agent, api
from schedine.db import DB
from schedine.markets import EST_BOOK
from schedine.providers import clubelo


class _TempDB(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = DB(os.path.join(self.tmp.name, "t.db"))

    def tearDown(self):
        self.db.conn.close()
        self.tmp.cleanup()


class TestRoadmapDec27(_TempDB):
    def test_random_benchmark_deterministic_and_real_only(self):
        # Evento 1: 1X2 completo con quote reali -> incluso
        self.db.x(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json) "
            "VALUES('e1', 'real', '730', 'Serie A', 'ITA', 'A', 'B', '2026-12-20T18:00:00Z', 'finished', ?)",
            (json.dumps({"h": 2, "a": 1}),),
        )
        self.db.x(
            "INSERT INTO event_odds(event_id, odds_json) VALUES('e1', ?)",
            (json.dumps({"1X2": {"1": {"B1": 2.0, "B2": 2.2}, "X": {"B1": 3.2}, "2": {"B1": 3.5}}}),),
        )
        # Evento 2: solo quota stimata -> escluso
        self.db.x(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json) "
            "VALUES('e2', 'real', '730', 'Serie A', 'ITA', 'C', 'D', '2026-12-20T18:00:00Z', 'finished', ?)",
            (json.dumps({"h": 1, "a": 0}),),
        )
        self.db.x(
            "INSERT INTO event_odds(event_id, odds_json) VALUES('e2', ?)",
            (json.dumps({"1X2": {"1": {EST_BOOK: 2.0}, "X": {EST_BOOK: 3.2}, "2": {EST_BOOK: 3.5}}}),),
        )
        # Evento 3: ML completo basket/tennis con quote reali -> incluso
        self.db.x(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json) "
            "VALUES('e3', 'real', 'nba', 'NBA', 'USA', 'LAL', 'BOS', '2026-12-20T22:00:00Z', 'finished', ?)",
            (json.dumps({"h": 110, "a": 100}),),
        )
        self.db.x(
            "INSERT INTO event_odds(event_id, odds_json) VALUES('e3', ?)",
            (json.dumps({"ML": {"1": {"B1": 1.8}, "2": {"B1": 2.0}}}),),
        )

        b1 = api._random_benchmark(self.db)
        b2 = api._random_benchmark(self.db)
        self.assertEqual(b1, b2)
        self.assertEqual(b1["n"], 2)
        self.assertEqual(b1["won"] + b1["lost"], 2)

    def test_random_benchmark_uses_closing_odds_when_event_odds_pruned(self):
        # event_odds vuota (come dopo db.prune() su partite finite)
        self.db.x(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json, closing_odds_json) "
            "VALUES('c1', 'real', '730', 'Serie A', 'ITA', 'A', 'B', '2026-12-20T18:00:00Z', 'finished', ?, ?)",
            (
                json.dumps({"h": 1, "a": 1}),
                json.dumps({"1X2": {"1": {"o": 2.0, "p": 0.48}, "X": {"o": 3.3, "p": 0.29}, "2": {"o": 4.0, "p": 0.23}}}),
            ),
        )
        self.db.x(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json, closing_odds_json) "
            "VALUES('c2', 'real', 'nba', 'NBA', 'USA', 'LAL', 'BOS', '2026-12-20T22:00:00Z', 'finished', ?, ?)",
            (
                json.dumps({"h": 102, "a": 99}),
                json.dumps({"ML": {"1": {"o": 1.85, "p": 0.52}, "2": {"o": 2.05, "p": 0.48}}}),
            ),
        )
        # 1X2 incompleto (manca X) -> va ignorato
        self.db.x(
            "INSERT INTO events(id, provider, league_key, league, country, home, away, kickoff, status, score_json, closing_odds_json) "
            "VALUES('c3', 'real', '730', 'Serie A', 'ITA', 'E', 'F', '2026-12-20T20:00:00Z', 'finished', ?, ?)",
            (
                json.dumps({"h": 3, "a": 0}),
                json.dumps({"1X2": {"1": {"o": 1.5, "p": 0.65}, "2": {"o": 6.0, "p": 0.15}}}),
            ),
        )
        b = api._random_benchmark(self.db)
        self.assertIsNotNone(b)
        self.assertEqual(b["n"], 2)
        self.assertEqual(b["won"] + b["lost"], 2)

    def test_odds_quality_summary(self):
        # Schedina 1: solo quote reali, vinta
        s1 = self.db.x(
            "INSERT INTO slips(bot_id, created_at, stake, total_odds, status, payout) "
            "VALUES('b1', '2026-12-20T10:00:00Z', 10, 2.0, 'won', 20)"
        )
        self.db.x(
            "INSERT INTO legs(slip_id, event_id, market, selection, odds, bookmaker, prob, status) "
            "VALUES(?, 'e1', '1X2', '1', 2.0, 'Bet365', 0.5, 'won')",
            (s1,),
        )
        # Schedina 2: include una quota stimata, persa
        s2 = self.db.x(
            "INSERT INTO slips(bot_id, created_at, stake, total_odds, status, payout) "
            "VALUES('b1', '2026-12-20T11:00:00Z', 10, 2.5, 'lost', 0)"
        )
        self.db.x(
            "INSERT INTO legs(slip_id, event_id, market, selection, odds, bookmaker, prob, status) "
            "VALUES(?, 'e1', '1X2', '1', 1.5, 'Bet365', 0.6, 'won')",
            (s2,),
        )
        self.db.x(
            "INSERT INTO legs(slip_id, event_id, market, selection, odds, bookmaker, prob, status) "
            "VALUES(?, 'e2', 'OU2.5', 'Over', 1.67, ?, 0.55, 'lost')",
            (s2, EST_BOOK),
        )

        oq = api._odds_quality_summary(self.db)
        self.assertEqual(oq["real"], {"n": 1, "roi": 100.0, "win_rate": 100.0})
        self.assertEqual(oq["estimated"], {"n": 1, "roi": -100.0, "win_rate": 0.0})

    def test_clubelo_backoff_reaches_7_days(self):
        evs = [{"id": "e1", "home": "Arsenal", "away": "Chelsea"}]
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=TimeoutError("timed out")):
            # fails=4 -> al 5° fallimento il backoff sale a 96h (6 * 2^4)
            self.db.set_meta("clubelo_cache", {"fails": 4, "failed_at": time.time() - 50 * 3600})
            clubelo.fetch_daily(self.db, evs, log=lambda *_: None)
            c5 = self.db.get_meta("clubelo_cache")
            self.assertEqual(c5["fails"], 5)

        # Dopo 80h (< 96h) non deve riprovare
        c5["failed_at"] = time.time() - 80 * 3600
        self.db.set_meta("clubelo_cache", c5)
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=AssertionError("backoff 96h violato")):
            self.assertEqual(clubelo.fetch_daily(self.db, evs, log=lambda *_: None), {})

        # Dopo 97h (>= 96h) riprova e sale a fails=6 -> backoff 168h (7gg)
        c5["failed_at"] = time.time() - 97 * 3600
        self.db.set_meta("clubelo_cache", c5)
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=TimeoutError("timed out")):
            clubelo.fetch_daily(self.db, evs, log=lambda *_: None)
            c6 = self.db.get_meta("clubelo_cache")
            self.assertEqual(c6["fails"], 6)

        c6["failed_at"] = time.time() - 150 * 3600
        self.db.set_meta("clubelo_cache", c6)
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=AssertionError("backoff 168h violato")):
            self.assertEqual(clubelo.fetch_daily(self.db, evs, log=lambda *_: None), {})

    def test_ext_health_quarantine_and_no_midnight_decay(self):
        tag = "nvidia:dead-model"
        pauses = []
        pause_fn = lambda t, s, why: pauses.append((t, s, why))
        for _ in range(4):
            ai_agent._note_ext_health(self.db, tag, False, pause_fn)
        self.assertEqual(pauses, [])
        ai_agent._note_ext_health(self.db, tag, False, pause_fn)
        self.assertEqual(pauses[-1][0], tag)
        self.assertEqual(pauses[-1][1], 72 * 3600)
        for _ in range(3):
            ai_agent._note_ext_health(self.db, tag, False, pause_fn)
        self.assertEqual(pauses[-1][1], 7 * 86400)

        # Il decadimento di mezzanotte NON azzera strike/timeout di tag con streak >= 4
        self.db.set_meta("ai_strikes_day", "2026-12-26")
        self.db.set_meta("ai_err_strikes", {tag: 6, "nvidia:ok-model": 4})
        self.db.set_meta("llm_role_timeouts", {tag: {"posts": 5}, "nvidia:ok-model": {"posts": 4}})
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.5-flash-lite"]), \
                mock.patch("schedine.model_rank.external_models", return_value=[]), \
                mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": True}), \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="social", role="posts")
        strikes = self.db.get_meta("ai_err_strikes")
        rto = self.db.get_meta("llm_role_timeouts")
        self.assertEqual(strikes[tag], 6)
        self.assertEqual(strikes["nvidia:ok-model"], 2)
        self.assertEqual(rto[tag]["posts"], 5)
        self.assertEqual(rto["nvidia:ok-model"]["posts"], 2)

        # Un successo resetta la streak
        ai_agent._note_ext_health(self.db, tag, True, pause_fn)
        self.assertEqual(self.db.get_meta("llm_health")[tag]["streak"], 0)


if __name__ == "__main__":
    unittest.main()
