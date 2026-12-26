"""Sofia solo con i modelli forti, quote giornaliere dosate (Hydrogen/Helium), timeout per compito e vocali rimossi."""
import datetime as dt
import io
import os
import shutil
import sys
import tempfile
import time
import unittest
import urllib.error
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from schedine import ai_agent  # noqa: E402
from schedine.db import DB  # noqa: E402

PT = ZoneInfo("America/Los_Angeles")


def _pt_ts(hour, minute=0):
    """Timestamp di oggi all'ora indicata del Pacifico (per simulare il punto della giornata delle quote)."""
    d = dt.datetime.now(PT).replace(hour=hour, minute=minute, second=0, microsecond=0)
    return d.timestamp()


def _http(code, msg):
    return urllib.error.HTTPError("u", code, "err", {}, io.BytesIO(('{"error":{"message":"%s"}}' % msg).encode()))


class _Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "q.db"))
        self.patches = [
            mock.patch("schedine.usage.gemini_cooldowns", return_value={}),
            mock.patch("schedine.usage.report_cooldown"),
            mock.patch("schedine.ai_agent.time.sleep"),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)


class TestSofiaBestModel(_Base):
    def test_sofia_never_falls_back_to_flash_lite(self):
        calls = []

        def fake(key, model, prompt, **kw):
            calls.append(model)
            raise _http(503, "gemini-4-hydrogen is currently experiencing high demand")

        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-4-hydrogen", "gemini-3.5-flash-lite"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake), \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            data, info = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
        self.assertIsNone(data)
        self.assertNotIn("gemini-3.5-flash-lite", calls)
        # Hydrogen sovraccarico: riprovato (1 + 2 tentativi) invece di scendere di modello
        self.assertEqual(calls, ["gemini-4-hydrogen"] * (1 + ai_agent.SOFIA_503_RETRIES))

    def test_sofia_uses_helium_when_hydrogen_overloaded(self):
        def fake(key, model, prompt, **kw):
            if model == "gemini-4-hydrogen":
                raise _http(503, "overloaded")
            return {"schedine": []}

        with mock.patch("schedine.ai_agent._list_models",
                        return_value=["gemini-4-hydrogen", "gemini-4-helium", "gemini-3.5-flash-lite"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake), \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            data, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
        self.assertEqual(data, {"schedine": []})
        self.assertEqual(used, "gemini-4-helium")
        self.assertGreater(float(self.db.get_meta("sofia_last_ok") or 0), time.time() - 5)

    def test_sofia_ignores_short_pause_but_not_daily_quota(self):
        now = time.time()
        self.db.set_meta("ai_blocked", {"gemini-4-hydrogen": now + 1000})
        self.db.set_meta("ai_blocked_why", {"gemini-4-hydrogen": "sovraccarico (1x)"})
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-4-hydrogen", "gemini-3.8-flash"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": 1}) as call_m, \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            _, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
            self.assertEqual(used, "gemini-4-hydrogen")
            # per le notizie la pausa vale: Hydrogen saltato
            _, used_intel = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="intel", role="intel")
            self.assertEqual(used_intel, "gemini-3.8-flash")
            # quota del giorno finita: nemmeno Sofia lo prova
            self.db.set_meta("ai_blocked", {"gemini-4-hydrogen": time.time() + 1000})
            self.db.set_meta("ai_blocked_why", {"gemini-4-hydrogen": "quota del giorno"})
            call_m.reset_mock()
            data, _ = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
        self.assertIsNone(data)
        call_m.assert_not_called()

    def test_sofia_relaxes_to_full_flash_after_12_hours_never_lite(self):
        self.db.set_meta("sofia_last_ok", time.time() - 13 * 3600)
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.8-flash", "gemini-3.5-flash-lite"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": 1}), \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            _, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
        self.assertEqual(used, "gemini-3.8-flash")
        self.db.set_meta("sofia_last_ok", time.time() - 13 * 3600)
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.5-flash-lite"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": 1}) as call_m, \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            data, _ = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
        self.assertIsNone(data)
        call_m.assert_not_called()

    def test_sofia_skips_weak_external_models(self):
        ext = [{"provider": "nvidia", "base": "https://x", "env": "NVIDIA_API_KEY", "model": "moonshotai/kimi-k3.1-pro",
                "score": 43.0, "tps": 10.0, "source": "aa"},
               {"provider": "nvidia", "base": "https://x", "env": "NVIDIA_API_KEY", "model": "minimaxai/minimax-m3.1-flash",
                "score": 29.0, "tps": 90.0, "source": "aa"}]
        tried = []

        def fake_ext(ent, *a, **kw):
            tried.append(ent["model"])
            return None

        with mock.patch("schedine.ai_agent._list_models", return_value=[]), \
                mock.patch("schedine.model_rank.external_models", return_value=ext), \
                mock.patch("schedine.ai_agent._try_external", side_effect=fake_ext):
            ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
        self.assertEqual(tried, ["moonshotai/kimi-k3.1-pro"])


class TestQuotaDosing(_Base):
    def test_helium_spread_over_the_day_with_reserve_for_sofia(self):
        q = {"day": "x", "used": {}, "sofia": {}, "limits": {"gemini-4-helium": 20}}
        morning = _pt_ts(0, 30)
        # inizio giornata: solo le 2 richieste concesse subito alle notizie, poi si aspetta
        self.assertTrue(ai_agent._quota_allows(q, "gemini-4-helium", "intel", 40.0, False, now=morning))
        q["used"]["gemini-4-helium"] = 2
        self.assertFalse(ai_agent._quota_allows(q, "gemini-4-helium", "intel", 40.0, False, now=morning))
        self.assertTrue(ai_agent._quota_allows(q, "gemini-4-helium", "sofia", 40.0, False, now=morning))
        # post e commenti non toccano le quote scarse di giorno
        self.assertFalse(ai_agent._quota_allows({**q, "used": {}}, "gemini-4-helium", "posts", 40.0, False, now=morning))
        # a meta' giornata le notizie ne hanno di piu'
        self.assertTrue(ai_agent._quota_allows(q, "gemini-4-helium", "intel", 40.0, False, now=_pt_ts(12)))
        # mai sotto la scorta di Sofia (4 per Helium): con 16 usate dalle notizie si ferma
        q["used"]["gemini-4-helium"] = 16
        self.assertFalse(ai_agent._quota_allows(q, "gemini-4-helium", "intel", 40.0, False, now=_pt_ts(20)))
        self.assertTrue(ai_agent._quota_allows(q, "gemini-4-helium", "sofia", 40.0, False, now=_pt_ts(20)))
        # ultime ore: la scorta scende a 1 e quello che avanza va anche ai post
        self.assertTrue(ai_agent._quota_allows(q, "gemini-4-helium", "posts", 40.0, False, now=_pt_ts(22, 30)))
        q["used"]["gemini-4-helium"] = 20
        self.assertFalse(ai_agent._quota_allows(q, "gemini-4-helium", "sofia", 40.0, False, now=_pt_ts(22, 30)))

    def test_hydrogen_shared_but_keeps_8_for_sofia(self):
        q = {"day": "x", "used": {"gemini-4-hydrogen": 12}, "sofia": {}, "limits": {}}
        # limite non ancora imparato: si presume 20, scorta Sofia 8
        self.assertFalse(ai_agent._quota_allows(q, "gemini-4-hydrogen", "intel", 54.0, True, now=_pt_ts(20)))
        q["used"]["gemini-4-hydrogen"] = 3
        self.assertTrue(ai_agent._quota_allows(q, "gemini-4-hydrogen", "intel", 54.0, True, now=_pt_ts(20)))
        # modelli con quote ampie: nessun dosaggio
        self.assertTrue(ai_agent._quota_allows(q, "gemini-3.5-flash-lite", "posts", 12.0, False, now=_pt_ts(1)))

    def test_hydrogen_now_available_to_intel_within_quota(self):
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-4-hydrogen", "gemini-3.8-flash"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": 1}), \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            _, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="intel", role="intel")
        self.assertEqual(used, "gemini-4-hydrogen")
        q = self.db.get_meta("llm_quota")
        self.assertEqual(q["used"]["gemini-4-hydrogen"], 1)
        self.assertNotIn("gemini-4-hydrogen", q["sofia"])

    def test_daily_429_teaches_limit(self):
        err = _http(429, "Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). "
                         "Please retry in 13h10m15s")
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-4-helium"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=err), \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="intel", role="intel")
        q = self.db.get_meta("llm_quota")
        self.assertEqual(q["limits"]["gemini-4-helium"], 20)
        self.assertEqual(q["used"]["gemini-4-helium"], 20)
        self.assertEqual(ai_agent._daily_limit_from("limit: 3 requests per minute"), None)


class TestTimeoutsPerRole(_Base):
    def test_first_model_leaves_time_to_the_next_one(self):
        timeouts = []

        def fake(key, model, prompt, **kw):
            timeouts.append((model, kw["timeout"]))
            if model == "gemini-4-helium":
                raise TimeoutError("The read operation timed out")
            return {"partite": []}

        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-4-helium", "gemini-3.8-flash"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake), \
                mock.patch("schedine.model_rank.external_models", return_value=[]):
            data, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, label="intel", role="intel",
                                              budget_s=90)
        self.assertEqual(used, "gemini-3.8-flash")
        self.assertLessEqual(timeouts[0][1], 90 * 0.6 + 0.5)

    def test_external_timeout_in_posts_does_not_pause_it_for_sofia(self):
        ent = {"provider": "nvidia", "base": "https://x", "env": "NVIDIA_API_KEY", "model": "moonshotai/kimi-k3.1-pro",
               "tag": "nvidia:moonshotai/kimi-k3.1-pro", "score": 43.0}
        paused = []
        with mock.patch.dict(os.environ, {"NVIDIA_API_KEY": "x"}), \
                mock.patch("schedine.ai_agent._post_stream", side_effect=TimeoutError("The read operation timed out")):
            res = ai_agent._try_external(ent, "p", "posts", "post", 60, [], lambda *a: paused.append(a), self.db)
        self.assertIsNone(res)
        self.assertEqual(paused, [])
        self.assertTrue(ent.get("timed_out"))
        skip = self.db.get_meta("llm_role_skip")
        self.assertGreater(skip["nvidia:moonshotai/kimi-k3.1-pro"]["posts"], time.time())
        self.assertNotIn("sofia", skip["nvidia:moonshotai/kimi-k3.1-pro"])
        # con Sofia il timeout invece mette in pausa per tutti
        with mock.patch.dict(os.environ, {"NVIDIA_API_KEY": "x"}), \
                mock.patch("schedine.ai_agent._post_stream", side_effect=TimeoutError("timed out")):
            ai_agent._try_external(dict(ent), "p", "sofia", "sofia", 300, [], lambda *a: paused.append(a), self.db)
        self.assertEqual(paused[0][0], "nvidia:moonshotai/kimi-k3.1-pro")


class TestVoiceNotesRemoved(unittest.TestCase):
    def test_cleanup_removes_audio_and_linked_posts_once(self):
        import cloud_run
        from schedine import social
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "v.db"))
            social.ensure_tables(db)
            db.x("INSERT INTO assets(key, mime, data, at) VALUES('voice_ia.mp3', 'audio/mpeg', ?, ?)", (b"mp3", time.time()))
            db.x("INSERT INTO social(kind, bot_id, post_key, text, created_at) VALUES('share', 'luca', 'audio:daily_ia_1', 'x', '2026-12-19')")
            db.x("INSERT INTO social(kind, bot_id, post_key, text, created_at) VALUES('comment', 'luca', 'ia:12', 'y', '2026-12-19')")
            db.set_meta("podcast_meta", {"voices": {}})
            cloud_run._rimuovi_vocali(db)
            self.assertIsNone(db.one("SELECT 1 FROM assets"))
            self.assertEqual([r["post_key"] for r in db.q("SELECT post_key FROM social")], ["ia:12"])
            self.assertIsNone(db.get_meta("podcast_meta"))
            self.assertTrue(db.get_meta("vocali_rimossi"))
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_no_podcast_module_or_export(self):
        import importlib.util
        self.assertIsNone(importlib.util.find_spec("schedine.podcast"))
        from schedine import api
        self.assertFalse(hasattr(api, "podcast"))


if __name__ == "__main__":
    unittest.main()
