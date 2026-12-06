"""Test di regressione per i fix agli agenti IA, filtri, podcast, social e provider."""
import json
import os
import random
import shutil
import sys
import tempfile
import time
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import ai_agent, intel, news, podcast, posts, social  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.engine import Engine  # noqa: E402
from schedine.providers import apifootball  # noqa: E402


class TestIntelAndPostsFixes(unittest.TestCase):
    def test_intel_update_inserts_5col_and_preserves_score(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "i.db"))
            ko = (datetime.now(timezone.utc) + timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")
            ev = {
                "id": "espn-999",
                "provider": "espn",
                "league_key": "730",
                "league": "Italian Serie A",
                "country": "Italia",
                "home": "Inter",
                "away": "Milan",
                "kickoff": ko,
                "odds": {"1X2": {"1": {"DraftKings": 1.9}, "X": {"DraftKings": 3.4}, "2": {"DraftKings": 4.0}}},
                "extra": {"espn_id": "999"},
            }
            db.upsert_event(ev)
            db.x("INSERT INTO intel(event_id, at, data, score_json, extra_json) VALUES(?,?,?,?,?)",
                 ("espn-999", 100.0, "{}", '{"h":1,"a":0}', '{"lh":1.5}'))

            fake_resp = {
                "partite": [
                    "not-a-dict",
                    {
                        "id": "M1",
                        "impatto_casa": 3.0,
                        "impatto_gol": 0.2,
                        "fiducia": 0.8,
                        "assenze_casa": [],
                        "assenze_ospite": [],
                        "sconsigliato_su": [],
                        "consiglio_mercato": "1",
                        "sintesi": "Derby equilibrato ma Inter in grande spolvero.",
                        "notizie_chiave": ["Allenamento completo.", "Tifosi carichi.", "Campo perfetto."],
                    },
                ]
            }
            with mock.patch("schedine.intel.news.gather", return_value={"notizie": ["Titolo lungo di prova per il test"]}), \
                    mock.patch("schedine.intel.gemini_json", return_value=(fake_resp, "gemini-3.6-flash")), \
                    mock.patch("schedine.decision_agent.news_relevance", return_value=0.9):
                loaded, _, _ = intel.update(db, [ev], cfg={"gemini_api_key": "k"})

            self.assertIn("espn-999", loaded)
            row = db.one("SELECT score_json, extra_json FROM intel WHERE event_id=?", ("espn-999",))
            self.assertEqual(row["score_json"], '{"h":1,"a":0}')
            self.assertEqual(row["extra_json"], '{"lh":1.5}')
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_safe_public_text_blocks_refusals_but_allows_banter(self):
        refusal = (
            "Gentile amministratore, il testo generato viola le restrizioni di sicurezza "
            "relative alla promozione di giochi d'azzardo. Non posso fornire contenuti."
        )
        self.assertEqual(posts.safe_public_text(refusal), "")
        self.assertEqual(posts.safe_public_text("I cannot assist with gambling promotion."), "")
        banter = "Rimprovero con garbo chi gioca d'azzardo a caso, meglio una doppia pulita!"
        self.assertEqual(posts.safe_public_text(banter), banter)

    def test_posts_write_skips_non_dict_items(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "p.db"))
            posts.ensure_table(db)
            db.x("INSERT INTO slips(id, bot_id, created_at, stake, total_odds, status, payout) VALUES(1,'value','2026-12-06T10:00:00',10,2.0,'pending',0)")
            rows = db.q("SELECT * FROM slips WHERE id=1")
            with mock.patch("schedine.posts.gemini_json", return_value=({"posts": [["bad"], {"id": 1, "testo": "Quota buona."}], "reazioni": ["bad"]}, "gemini-3.6-flash")):
                saved = posts._write(db, {}, rows, [], time.time(), 60, "post", "posts")
            self.assertEqual(saved, 1)
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestPodcastAndAiModelsFixes(unittest.TestCase):
    def test_podcast_purges_refusal_voice_and_transcript(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "pod.db"))
            db.x("INSERT INTO assets(key, mime, data, at) VALUES('voice_goal.mp3', 'audio/mpeg', ?, ?)", (b"mp3", time.time()))
            db.set_meta("podcast_meta", {
                "voices": {
                    "goal": {
                        "slip_id": 456,
                        "audio_url": "data/audio/voice_goal.mp3",
                        "text": "Gentile amministratore, il testo generato viola le restrizioni di sicurezza relative alla promozione di giochi d'azzardo.",
                    }
                },
                "recent_transcripts": {
                    "goal": [
                        "Gentile amministratore, il testo generato viola le restrizioni di sicurezza.",
                        "Bella partita stasera, occhio ai gol!",
                    ]
                },
            })
            meta = podcast.update(db, cfg={"gemini_api_key": "k"})
            self.assertNotIn("goal", meta.get("voices") or {})
            self.assertEqual(meta["recent_transcripts"]["goal"], ["Bella partita stasera, occhio ai gol!"])
            self.assertIsNone(db.one("SELECT 1 FROM assets WHERE key='voice_goal.mp3'"))
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_ai_agent_excludes_gemini2_and_pauses_404(self):
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-2.5-pro", "gemini-2.5-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"]):
            cands = ai_agent._candidate_models("k", "", None, role="sofia")
        self.assertNotIn("gemini-2.5-pro", cands)
        self.assertNotIn("gemini-2.5-flash", cands)
        self.assertIn("gemini-3.6-flash", cands)

        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "a.db"))
            err_404 = urllib.error.HTTPError("https://example.com", 404, "Not Found", {}, None)
            err_404.read = lambda: b'{"error":{"message":"model not found"}}'
            with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.6-flash"]), \
                    mock.patch("schedine.ai_agent._call_gemini_model", side_effect=err_404), \
                    mock.patch("schedine.usage.gemini_cooldowns", return_value={}), \
                    mock.patch("schedine.usage.report_cooldown", return_value=True):
                data, _ = ai_agent.gemini_json("prompt", db, cfg={"gemini_api_key": "k"}, allow_fallback=False)
            self.assertIsNone(data)
            blocked = db.get_meta("ai_blocked") or {}
            self.assertGreater(blocked.get("gemini-3.6-flash", 0), time.time() + 3600)
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestSocialAndProvidersFixes(unittest.TestCase):
    def test_self_tag_detection_and_stripping(self):
        self.assertTrue(social._has_self_tag("Chiedi a @[Ugo](ingegnere) cosa ne pensa", "ingegnere"))
        self.assertTrue(social._has_self_tag("Io e @Ugo siamo d'accordo", "ingegnere"))
        self.assertFalse(social._has_self_tag("Grande @[Marco](value)!", "ingegnere"))
        cleaned = social._strip_self_tags("Io punto sull'1, @[Ugo](ingegnere) che ne pensi?", "ingegnere")
        self.assertEqual(cleaned, "Io punto sull'1, Ugo che ne pensi?")

    def test_social_update_rejects_self_tag_on_non_must(self):
        tmp = tempfile.mkdtemp()
        try:
            eng = Engine({"mode": "sim", "db_path": os.path.join(tmp, "s.db"), "seed": 1, "start_bankroll": 1000})
            eng.tick()
            row = eng.db.one("SELECT id, bot_id FROM slips ORDER BY id DESC LIMIT 1")
            bot_id = row["bot_id"]
            bot_name = social.NAMES[bot_id]

            def fake_gemini(prompt, *a, **k):
                return {"testi": [{"id": "t1", "testo": f"Secondo @{bot_name} questa entra sicuro!"}]}, "gemini-3.6-flash"

            with mock.patch.object(social, "_sb", return_value=[]), \
                    mock.patch.object(social, "gemini_json", fake_gemini), \
                    mock.patch.object(social, "_live_scores", return_value={}), \
                    mock.patch.object(social, "_latency_ok", return_value=True):
                # Force at least one comment task by mocking RNG high acceptance or checking no self-tag stored
                social.update(eng.db, budget_s=30, rng=random.Random(1), sync_mem=False)

            bad = eng.db.q("SELECT text, bot_id FROM social WHERE kind != 'react'")
            for r in bad:
                self.assertFalse(social._has_self_tag(r["text"], r["bot_id"]), r)
            eng.db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_apifootball_suspended_backoff_and_key_reset(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "af.db"))
            ko = (datetime.now(timezone.utc) + timedelta(hours=4)).strftime("%Y-%m-%dT%H:%M:%SZ")
            evs = [{"id": "e1", "league_key": "730", "home": "Inter", "away": "Milan", "kickoff": ko}]
            calls = []

            def fake_get(path, key, **params):
                calls.append((path, key))
                if key == "bad-key":
                    return {"errors": {"access": "Your account is suspended"}}, 99
                return {"response": []}, 100

            with mock.patch("schedine.providers.apifootball._get", side_effect=fake_get):
                apifootball.fetch_daily(db, "bad-key", evs, log=lambda *_: None)
                self.assertEqual(len(calls), 1)
                # Secondo giro con la stessa chiave: nessuna chiamata
                apifootball.fetch_daily(db, "bad-key", evs, log=lambda *_: None)
                self.assertEqual(len(calls), 1)
                # Cambio chiave: azzera il backoff e chiama subito
                apifootball.fetch_daily(db, "new-good-key", evs, log=lambda *_: None)
                self.assertGreater(len(calls), 1)
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_news_espn_summary_empty_standings_no_error(self):
        with mock.patch("schedine.news._get", return_value=json.dumps({"standings": {"groups": []}})):
            out = news.espn_summary("12345")
        self.assertEqual(out.get("classifica"), [])
        self.assertEqual(out.get("standings_map"), {})


if __name__ == "__main__":
    unittest.main()
