"""Test per l'upgrade a Gemini Decision 2 e l'auto-aggiornamento dinamico dei modelli gratuiti."""
import io
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
import urllib.error
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import ai_agent, decision_agent, learning, model_rank  # noqa: E402
from schedine.db import DB  # noqa: E402


class TestDecisionAutoUpgradeAndCalibration(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "dec.db"))
        decision_agent._discovery_cache.update(t=0.0, models=None)
        ai_agent._models_cache.update(t=0.0, names=None, all=None)

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_default_is_decision_2_and_discovers_future_free_version(self):
        self.assertEqual(decision_agent.DEFAULT_MODEL, "gemini-decision-2")
        listed = [{"name": "gemini-decision-1", "methods": []}, {"name": "gemini-decision-2", "methods": []}]
        with mock.patch("schedine.ai_agent.list_all_models", return_value=listed), \
                mock.patch("schedine.decision_agent._probe_decision_model", return_value="ok") as pr:
            models = decision_agent.discover_models("k", db=self.db, probe_next=True)
        pr.assert_called_once_with("k", "gemini-decision-3")
        self.assertEqual(models, ["gemini-decision-3", "gemini-decision-2"])

    def test_paid_next_decision_version_is_skipped_and_cached(self):
        listed = [{"name": "gemini-decision-2", "methods": []}]
        with mock.patch("schedine.ai_agent.list_all_models", return_value=listed), \
                mock.patch("schedine.decision_agent._probe_decision_model", return_value="paid"):
            models = decision_agent.discover_models("k", db=self.db, probe_next=True)
        self.assertEqual(models, ["gemini-decision-2"])
        paid = self.db.get_meta("decision_paid_models") or {}
        self.assertIn("gemini-decision-3", paid)

    def _decide(self, *replies):
        """gemini_decide con risposte finte di Google: un testo = messaggio del 429, None = risposta buona."""
        calls, seq = [], list(replies)

        def fake_post(key, body, timeout=45):
            calls.append(body["model"])
            msg = seq.pop(0)
            if msg is None:
                return {"answers": {"q": {"noul": 0.6}}, "usage": {"total_input_tokens": 50}}
            raise urllib.error.HTTPError("u", 429, "Too Many Requests", {},
                                         io.BytesIO(json.dumps({"error": {"code": "too_many_requests", "message": msg}}).encode()))

        with mock.patch("schedine.decision_agent._post_decision", side_effect=fake_post), \
                mock.patch("schedine.decision_agent.time.sleep") as zz:
            resp, err = decision_agent.gemini_decide("txt", {"q": {"type": "noul"}}, self.db, cfg={"gemini_api_key": "k"})
        return resp, err, calls, [c.args[0] for c in zz.call_args_list]

    def _cached(self):
        # elenco salvato dalla versione precedente del programma, con ancora Decision 1
        self.db.set_meta("decision_models", {"t": time.time(), "models": ["gemini-decision-2", "gemini-decision-1"]})

    def test_mai_decision_1_neanche_a_quota_finita(self):
        self._cached()
        resp, err, calls, _ = self._decide("Rate limit exceeded (limit: 10000 requests per day on Free Tier).")
        self.assertIsNone(resp)
        self.assertEqual(calls, ["gemini-decision-2"])
        self.assertEqual(list(self.db.get_meta("decision_model_blocked")), ["gemini-decision-2"])
        self.assertFalse(self.db.get_meta("decision_paid_models"))
        with mock.patch.dict(os.environ, {"DECISION_MODEL": "gemini-decision-1"}):
            self.assertEqual(decision_agent.decision_candidates(db=self.db), ["gemini-decision-2"])
        self.db.set_meta("decision_active_model", "gemini-decision-1")
        self.assertEqual(decision_agent.active_model(self.db), "gemini-decision-2")

    def test_limite_al_minuto_non_e_un_modello_a_pagamento(self):
        # messaggio vero del 27/12/2026: fermava Davide per 7 giorni
        msg = ("Rate limit exceeded for model gemini-decision-2 (limit: 50000 input tokens per minute on Free Tier). "
               "Please retry in 33s or upgrade your tier at https://aistudio.google.com/rate-limit")
        self._cached()
        resp, err, calls, waits = self._decide(msg, None)
        self.assertIsNone(err)
        self.assertEqual((calls, waits), (["gemini-decision-2"] * 2, [34.0]))
        self.assertFalse(self.db.get_meta("decision_paid_models"))
        # anche se insiste, la pausa dura minuti e non giorni
        resp, err, _, _ = self._decide(msg, msg)
        self.assertIsNone(resp)
        self.assertLess(self.db.get_meta("decision_blocked_until") - time.time(), 200)
        self.assertTrue(decision_agent._is_paid_decision_error(429, "Quota exceeded, limit: 0, model: gemini-decision-2"))

    def test_decision_discovery_esclude_lite_e_decision_1(self):
        model_rank._mem["aa_dec"] = None
        self.db.set_meta("aa_decision_rank", {
            "t": time.time(),
            "source": "aa",
            "rows": [
                {"name": "Gemini Decision 2", "slug": "gemini-decision-2", "score": 79.0},
                {"name": "Gemini Decision 2 Lite", "slug": "gemini-decision-2-lite", "score": 68.0},
                {"name": "Gemini Decision 1", "slug": "gemini-decision-1", "score": 66.0},
            ],
        })
        listed = [
            {"name": "gemini-decision-1", "methods": []},
            {"name": "gemini-decision-2-lite", "methods": []},
            {"name": "gemini-decision-2", "methods": []},
        ]
        with mock.patch("schedine.ai_agent.list_all_models", return_value=listed):
            models = decision_agent.discover_models("k", db=self.db, probe_next=False)
        self.assertEqual(models, ["gemini-decision-2"])
        sc2, src2 = model_rank.decision_score("gemini-decision-2", db=self.db)
        self.assertEqual((sc2, src2), (79.0, "aa"))

    def test_view_hash_changes_across_model_versions(self):
        h1 = decision_agent._view_hash("same input", {"q": 1}, model="gemini-decision-1")
        h2 = decision_agent._view_hash("same input", {"q": 1}, model="gemini-decision-2")
        self.assertNotEqual(h1, h2)

    def test_calibration_isolated_between_decision_v1_and_v2(self):
        # Popola 35 partite refertate di gemini-decision-1 e 0 di gemini-decision-2 (attivo v2)
        self.db.set_meta("decision_active_model", "gemini-decision-2")
        for i in range(35):
            data = {
                "model": "gemini-decision-1",
                "probs": {"1X2": {"1": 0.65, "X": 0.20, "2": 0.15}, "OU2.5": {"Over": 0.6, "Under": 0.4}},
                "market_snap": {"1X2": {"1": 0.50, "X": 0.27, "2": 0.23}},
            }
            sc = {"h": 2, "a": 1} if i % 2 == 0 else {"h": 1, "a": 2}
            self.db.x(
                "INSERT INTO decisions(event_id, at, model, input_tokens, data, score_json, home, away, league, kickoff) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (f"ev-{i}", 1000.0 + i, "gemini-decision-1", 100, json.dumps(data), json.dumps(sc), "A", "B", "L", "2026-12-01T18:00:00Z"),
            )
        cal = learning.decision_calibration(self.db)
        self.assertEqual(cal["model"], "gemini-decision-2")
        self.assertEqual(cal["bench_model"], "gemini-decision-1")
        # I parametri v1 NON devono distorcere una valutazione prodotta da gemini-decision-2
        rec_v2 = {"model": "gemini-decision-2", "probs": {"1X2": {"1": 0.60, "X": 0.25, "2": 0.15}}}
        applied_v2 = decision_agent.apply_calibration(rec_v2, cal)
        self.assertEqual(applied_v2["probs"], rec_v2["probs"])
        self.assertNotIn("probs_raw", applied_v2)


class TestDynamicModelRankingAndDiscovery(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "m.db"))
        ai_agent._models_cache.update(t=0.0, names=None, all=None)

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_newer_unlisted_gemini_outranks_older_and_updates_sofia_reserved(self):
        # Esce gemini-5-hydrogen (non ancora su Artificial Analysis): diventa #1 riservato a Sofia,
        # mentre gemini-4-hydrogen scende disponibile anche per intel/posts!
        names = ["gemini-5-hydrogen", "gemini-4-hydrogen", "gemini-4.5-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite"]
        with mock.patch("schedine.ai_agent._list_models", return_value=names):
            sofia_cands = ai_agent._candidate_models("k", "", None, role="sofia", db=self.db)
            intel_cands = ai_agent._candidate_models("k", "", None, role="intel", db=self.db)
        self.assertEqual(sofia_cands[0], "gemini-5-hydrogen")
        self.assertNotIn("gemini-5-hydrogen", intel_cands)
        self.assertIn("gemini-4-hydrogen", intel_cands)
        # Tra i Flash non in classifica: gemini-4.5-flash batte gemini-3.8-flash e gemini-3.5-flash-lite
        self.assertLess(intel_cands.index("gemini-4.5-flash"), intel_cands.index("gemini-3.8-flash"))
        self.assertLess(intel_cands.index("gemini-3.8-flash"), intel_cands.index("gemini-3.5-flash-lite"))

    def test_auto_learns_paid_gemini_model_on_limit_zero(self):
        err_paid = urllib.error.HTTPError(
            "u", 429, "Too Many Requests", {},
            io.BytesIO(b'{"error":{"message":"Quota exceeded for metric free_tier, limit: 0"}}'),
        )
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-5-ultra", "gemini-3.8-flash"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=[err_paid, {"ok": True}]), \
                mock.patch("schedine.model_rank.external_models", return_value=[]), \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}), \
                mock.patch("schedine.usage.report_cooldown"):
            data, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, role="intel")
        self.assertEqual(data, {"ok": True})
        self.assertEqual(used, "gemini-3.8-flash")
        self.assertIn("gemini-5-ultra", self.db.get_meta("ai_paid_models") or {})
        # Al giro successivo gemini-5-ultra non viene nemmeno messo in coda
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-5-ultra", "gemini-3.8-flash"]):
            cands = ai_agent._candidate_models("k", "", None, role="sofia", db=self.db)
        self.assertNotIn("gemini-5-ultra", cands)

    def test_openrouter_filters_strictly_free_and_ranks_best_first(self):
        rows = [
            {"id": "paid/super-model", "architecture": {"output_modalities": ["text"]}},
            {"id": "baidu/ernie-5.5-flash-preview:free", "architecture": {"output_modalities": ["text"]}},
            {"id": "qwen/qwen3.8-27b:free", "architecture": {"output_modalities": ["text"]}},
            {"id": "some/image-gen:free", "architecture": {"output_modalities": ["image"]}},
        ]
        free_ids = [r["id"] for r in rows if model_rank._is_free_openrouter_row(r)]
        self.assertEqual(free_ids, ["baidu/ernie-5.5-flash-preview:free", "qwen/qwen3.8-27b:free"])
        self.db.set_meta("llm_models_openrouter", {"t": time.time(), "ids": free_ids})
        self.db.set_meta("gemini_models", {"t": time.time(), "names": ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"]})
        cfg = model_rank.chat_models_config(self.db)
        self.assertEqual(cfg["openrouter"][0], "baidu/ernie-5.5-flash-preview:free")
        self.assertEqual(cfg["gemini"][0], "gemini-3.5-flash-lite")
        self.assertIn("gemini-3.8-flash", cfg["gemini"])
        self.assertNotIn("gemini-4-hydrogen", cfg["gemini"])

    def test_weak_models_never_outrank_strong_models_and_aliases_dropped(self):
        # Alias non versionati (gemini-flash-lite-latest) esclusi; modelli forti > modelli scarsi (score < 12)
        names = ["gemini-flash-lite-latest", "gemini-3.8-flash", "gemini-3.1-flash-lite", "gemma-4-26b-a4b-it"]
        with mock.patch("schedine.ai_agent._list_models", return_value=names):
            cands = ai_agent._candidate_models("k", "", None, role="posts", db=self.db)
        self.assertNotIn("gemini-flash-lite-latest", cands)
        ext = [{"provider": "nvidia", "base": "https://integrate.api.nvidia.com/v1", "env": "NVIDIA_API_KEY",
                "model": "moonshotai/kimi-k3.1-pro", "score": 47.0, "tps": 30.0, "source": "aa"}]
        tried = []

        def fake_ext(ent, *a, **k):
            tried.append(ent["tag"])
            return {"ok": True}

        with mock.patch("schedine.ai_agent._list_models", return_value=names), \
                mock.patch("schedine.model_rank.external_models", return_value=ext), \
                mock.patch("schedine.ai_agent._try_external", side_effect=fake_ext), \
                mock.patch("schedine.ai_agent._call_gemini_model") as gem_m, \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            data, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, role="posts")
        self.assertEqual(data, {"ok": True})
        # Kimi (score 47, anche se lento) batte gemini-3.1-flash-lite (score 6) e gemma-4 (score 4)!
        self.assertEqual(used, "nvidia:moonshotai/kimi-k3.1-pro")
        gem_m.assert_not_called()

    def test_groq_429_request_too_large_sets_prompt_cap_without_pausing(self):
        err_large = urllib.error.HTTPError(
            "u", 429, "Too Many Requests", {},
            io.BytesIO(b'{"error":{"message":"Request too large for model `qwen/qwen3.8-27b`"}}'),
        )
        paused = []
        ent = {"provider": "groq", "base": "https://api.groq.com/openai/v1", "env": "GROQ_API_KEY",
               "model": "qwen/qwen3.8-27b", "tag": "groq:qwen/qwen3.8-27b", "score": 20.0}
        with mock.patch.dict(os.environ, {"GROQ_API_KEY": "gsk_test"}), \
                mock.patch("schedine.ai_agent._post_stream", side_effect=err_large):
            res = ai_agent._try_external(ent, "x" * 10000, "posts", "post", 60, [], lambda *a: paused.append(a), self.db)
        self.assertIsNone(res)
        self.assertEqual(paused, [])
        self.assertEqual((self.db.get_meta("llm_max_prompt") or {}).get("groq:qwen/qwen3.8-27b"), 8000)


if __name__ == "__main__":
    unittest.main()
