"""Test di regressione per i bug trovati nell'audit del 24/12/2026:
- refertazione NCAA Basket (groups=50 + fallback /summary) e Tennis (?dates=)
- commit/log sui cancelled in multisport
- no retry su HTTP 404 in espn._fetch
- upsert_event aggiorna home/away/league su eventi open (es. TBD Home -> squadra reale)
- health.compute_health soglia 9h (oltre la grazia 8h di _provisional_nil) e solo schedine pending
- ai_agent backoff progressivo per ruolo su timeout esterni e priorita' sotto Flash-Lite
- clubelo backoff progressivo su fallimenti consecutivi
"""
import io
import json
import os
import shutil
import tempfile
import time
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from unittest import mock

from schedine import ai_agent, health
from schedine.db import DB
from schedine.providers import clubelo, espn, multisport


class _TempDB(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "t.db"))

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)


class TestMultisportSettlement(_TempDB):
    def test_ncaaw_uses_groups50_and_summary_fallback(self):
        ev = {
            "id": "espn-ncaaw-401922862",
            "provider": "real",
            "sport": "basketball",
            "league_key": "ncaaw",
            "league": "NCAA Basket F",
            "country": "USA",
            "home": "Houston Cougars",
            "away": "Baylor Bears",
            "kickoff": "2026-12-22T01:00:00Z",
            "odds": {"ML": {"1": {"ESPN": 2.4}, "2": {"ESPN": 1.6}}},
            "extra": {
                "sport": "basketball",
                "espn_sport_path": "basketball/womens-college-basketball",
                "espn_id": "401922862",
            },
        }
        self.db.upsert_event(ev)
        seen_urls = []

        def fake_fetch(url, timeout=14):
            seen_urls.append(url)
            if "/scoreboard?" in url:
                return {"events": []}  # simula partita assente dallo scoreboard
            if "/summary?event=401922862" in url:
                return {
                    "header": {
                        "competitions": [{
                            "status": {"type": {"name": "STATUS_FINAL", "completed": True}},
                            "competitors": [
                                {"homeAway": "home", "score": "73"},
                                {"homeAway": "away", "score": "82"},
                            ],
                        }]
                    }
                }
            return None

        with mock.patch("schedine.providers.multisport._fetch", side_effect=fake_fetch):
            done = multisport.resolve_events(self.db, [ev])

        self.assertEqual(done, 1)
        self.assertTrue(any("groups=50" in u for u in seen_urls))
        self.assertTrue(any("/summary?event=401922862" in u for u in seen_urls))
        row = self.db.one("SELECT status, score_json FROM events WHERE id=?", (ev["id"],))
        self.assertEqual(row["status"], "finished")
        self.assertEqual(json.loads(row["score_json"])["h"], 73)
        self.assertEqual(json.loads(row["score_json"])["a"], 82)

    def test_tennis_queries_kickoff_dates(self):
        ev = {
            "id": "espn-atp-98765",
            "provider": "real",
            "sport": "tennis",
            "league_key": "atp",
            "league": "ATP Brisbane",
            "country": "ATP",
            "home": "Player A",
            "away": "Player B",
            "kickoff": "2026-12-23T09:00:00Z",
            "odds": {"ML": {"1": {"ESPN": 1.8}, "2": {"ESPN": 2.0}}},
            "extra": {"sport": "tennis", "espn_id": "98765"},
        }
        self.db.upsert_event(ev)
        seen_urls = []

        def fake_fetch(url, timeout=14):
            seen_urls.append(url)
            if "dates=20261223" in url:
                return {
                    "events": [{
                        "groupings": [{
                            "competitions": [{
                                "id": "98765",
                                "status": {"type": {"name": "STATUS_FINAL", "completed": True}},
                                "competitors": [
                                    {"order": 1, "winner": True, "linescores": [{"value": 6}, {"value": 6}]},
                                    {"order": 2, "winner": False, "linescores": [{"value": 4}, {"value": 3}]},
                                ],
                            }]
                        }]
                    }]
                }
            return {"events": []}

        with mock.patch("schedine.providers.multisport._fetch", side_effect=fake_fetch):
            done = multisport.resolve_events(self.db, [ev])

        self.assertEqual(done, 1)
        self.assertTrue(any("dates=20261223" in u for u in seen_urls))
        row = self.db.one("SELECT status, score_json FROM events WHERE id=?", (ev["id"],))
        self.assertEqual(row["status"], "finished")
        self.assertEqual(json.loads(row["score_json"])["h"], 2)
        self.assertEqual(json.loads(row["score_json"])["a"], 0)

    def test_dead_basket_commits_cancelled(self):
        ev = {
            "id": "espn-nba-555",
            "provider": "real",
            "sport": "basketball",
            "league_key": "nba",
            "league": "NBA",
            "country": "USA",
            "home": "Team A",
            "away": "Team B",
            "kickoff": "2026-12-23T02:00:00Z",
            "odds": {"ML": {"1": {"ESPN": 1.9}, "2": {"ESPN": 1.9}}},
            "extra": {"sport": "basketball", "espn_sport_path": "basketball/nba", "espn_id": "555"},
        }
        self.db.upsert_event(ev)

        def fake_fetch(url, timeout=14):
            if "/scoreboard?" in url:
                return {"events": [{"id": "555", "status": {"type": {"name": "STATUS_POSTPONED", "completed": False}}, "competitions": [{}]}]}
            return None

        with mock.patch("schedine.providers.multisport._fetch", side_effect=fake_fetch):
            done = multisport.resolve_events(self.db, [ev])

        self.assertEqual(done, 0)
        # Verifica su una seconda connessione che il commit sia stato eseguito davvero
        db2 = DB(os.path.join(self.tmp, "t.db"))
        try:
            row = db2.one("SELECT status FROM events WHERE id='espn-nba-555'")
            self.assertEqual(row["status"], "cancelled")
        finally:
            db2.conn.close()


class TestEspnDbHealthClubelo(_TempDB):
    def test_espn_fetch_does_not_retry_404(self):
        err404 = urllib.error.HTTPError("https://site.api.espn.com/x", 404, "Not Found", {}, io.BytesIO(b""))
        with mock.patch("urllib.request.urlopen", side_effect=err404) as m_open, \
                mock.patch("time.sleep") as m_sleep:
            res = espn._fetch("https://site.api.espn.com/x")
        self.assertIsNone(res)
        self.assertEqual(m_open.call_count, 1)
        m_sleep.assert_not_called()

    def test_upsert_event_updates_placeholder_team_names(self):
        ev = {
            "id": "espn-401946427",
            "provider": "real",
            "league_key": "99",
            "league": "Club Friendly",
            "country": "BRA",
            "home": "TBD Home",
            "away": "Anapolina",
            "kickoff": "2026-12-23T20:00:00Z",
            "odds": {"1X2": {"1": {"B": 2.0}, "X": {"B": 3.2}, "2": {"B": 3.5}}},
            "extra": {"espn_id": "401946427"},
        }
        self.db.upsert_event(ev)
        ev_upd = dict(ev, home="Goiatuba EC")
        self.db.upsert_event(ev_upd)
        row = self.db.one("SELECT home, away FROM events WHERE id='espn-401946427'")
        self.assertEqual(row["home"], "Goiatuba EC")
        self.assertEqual(row["away"], "Anapolina")

    def test_health_ignores_under_9h_and_closed_slips(self):
        now = datetime.now(timezone.utc)
        for i, (hours_ago, slip_status) in enumerate([
            (7, "pending"),    # sotto 9h (dentro finestra grazia 8h) -> ignorato
            (12, "lost"),      # schedina gia' chiusa -> ignorato
            (12, "pending"),   # davvero bloccata -> conta (1)
        ], 1):
            eid = f"espn-900{i}"
            ko = (now - timedelta(hours=hours_ago)).strftime("%Y-%m-%dT%H:%M:00Z")
            self.db.upsert_event({
                "id": eid, "provider": "real", "league": "L", "home": "H", "away": "A",
                "kickoff": ko, "odds": {}, "extra": {},
            })
            sid = self.db.x(
                "INSERT INTO slips(bot_id, created_at, stake, total_odds, status, payout) VALUES('b', ?, 10, 2.0, ?, 0)",
                (ko, slip_status),
            )
            self.db.x(
                "INSERT INTO legs(slip_id, event_id, market, selection, odds, bookmaker, prob, status) "
                "VALUES(?, ?, '1X2', '1', 2.0, 'B', 0.5, 'pending')",
                (sid, eid),
            )
        h = health.compute_health(self.db, has_gemini=False, open_events=5)
        self.assertEqual(h["metrics"]["unsettled_6h"], 1)

    def test_clubelo_progressive_backoff(self):
        evs = [{"id": "e1", "home": "Arsenal", "away": "Chelsea"}]
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=TimeoutError("timed out")):
            clubelo.fetch_daily(self.db, evs, log=lambda *_: None)
            c1 = self.db.get_meta("clubelo_cache")
            self.assertEqual(c1["fails"], 1)
            # Simula 7 ore dopo: 2° fallimento porta fails=2 (backoff 12h)
            c1["failed_at"] = time.time() - 7 * 3600
            self.db.set_meta("clubelo_cache", c1)
            clubelo.fetch_daily(self.db, evs, log=lambda *_: None)
            c2 = self.db.get_meta("clubelo_cache")
            self.assertEqual(c2["fails"], 2)
            # 7 ore dopo il 2° fallimento NON deve ancora riprovare (serve 12h)
            c2["failed_at"] = time.time() - 7 * 3600
            self.db.set_meta("clubelo_cache", c2)
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=AssertionError("non doveva chiamare")):
            self.assertEqual(clubelo.fetch_daily(self.db, evs, log=lambda *_: None), {})


class TestExternalTimeoutBackoff(_TempDB):
    def test_progressive_role_timeout_backoff_and_priority(self):
        ent = {
            "provider": "nvidia", "base": "https://x", "env": "NVIDIA_API_KEY",
            "model": "thinkingmachines/inkling-2-small",
            "tag": "nvidia:thinkingmachines/inkling-2-small", "score": 28.0,
        }
        with mock.patch.dict(os.environ, {"NVIDIA_API_KEY": "x"}), \
                mock.patch("schedine.ai_agent._post_stream", side_effect=TimeoutError("timed out")):
            ai_agent._try_external(dict(ent), "p", "posts", "social", 60, [], lambda *a: None, self.db)
            t1 = self.db.get_meta("llm_role_skip")[ent["tag"]]["posts"] - time.time()
            ai_agent._try_external(dict(ent), "p", "posts", "social", 60, [], lambda *a: None, self.db)
            t2 = self.db.get_meta("llm_role_skip")[ent["tag"]]["posts"] - time.time()
        self.assertGreater(t2, t1 + 3600)  # da 1h sale a 3h

        # Scaduto lo skip, il modello con >=2 timeout resta sotto gemini-3.5-flash-lite (prio -3 vs -2)
        self.db.set_meta("llm_role_skip", {})
        tried = []

        def fake_gem(key, model, prompt, **kw):
            tried.append(model)
            return {"testi": []}

        def fake_ext(e, *a, **kw):
            tried.append(e["tag"])
            return {"testi": []}

        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.5-flash-lite"]), \
                mock.patch("schedine.model_rank.external_models", return_value=[dict(ent)]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake_gem), \
                mock.patch("schedine.ai_agent._try_external", side_effect=fake_ext), \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            data, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="social", role="posts")
        self.assertEqual(used, "gemini-3.5-flash-lite")
        self.assertEqual(tried, ["gemini-3.5-flash-lite"])


if __name__ == "__main__":
    unittest.main()
