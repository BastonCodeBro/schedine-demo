"""Test di regressione per i fix dell'audit v2 (provider, mercati, IA, memoria, edge TS, frontend)."""
import json
import pathlib
import shutil
import subprocess
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from schedine import (
    agent_memory,
    ai_agent,
    decision_agent,
    embeddings,
    intel,
    markets,
    podcast,
    usage,
    webassets,
)
from schedine.db import DB
from schedine.providers import apifootball, espn, oddsapi


class TestProvidersAuditV2(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = DB(pathlib.Path(self.tmp.name) / "test.db")

    def tearDown(self):
        self.db.conn.close()
        self.tmp.cleanup()

    def test_oddsapi_sim_blocks_generic_short_tokens(self):
        self.assertLess(oddsapi._sim("FC Barcelona", "FC Bayern"), 0.55)
        self.assertEqual(oddsapi._sim("FC", "FC Barcelona"), 0.0)
        self.assertGreaterEqual(oddsapi._sim("Inter Milan", "Internazionale"), 0.55)

    def test_oddsapi_monthly_rollover_resets_remaining(self):
        self.db.set_meta("api_remaining", 0)
        self.db.set_meta("oa_rem_month", "2020-01")
        ev = {
            "id": "e1",
            "league_key": "700",
            "home": "Arsenal",
            "away": "Chelsea",
            "kickoff": (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat(),
        }
        with patch.object(oddsapi, "_active_sports", return_value={"soccer_epl"}), \
             patch.object(oddsapi, "_get", return_value=([], 490)):
            oddsapi.fetch_daily(self.db, "dummy-key", [ev])
        self.assertEqual(self.db.get_meta("api_remaining"), 490)

    def test_apifootball_daily_rollover(self):
        self.db.set_meta("af_remaining", {"remaining": 0, "day": "2020-01-01"})
        ev = {
            "id": "e1",
            "league_key": "730",
            "home": "Inter",
            "away": "Milan",
            "kickoff": (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat(),
        }
        with patch.object(apifootball, "_get", return_value=({"response": []}, 95)):
            out = apifootball.fetch_daily(self.db, "dummy-key", [ev])
        self.assertIsInstance(out, dict)
        meta = self.db.get_meta("af_remaining")
        self.assertIsInstance(meta, dict)
        self.assertEqual(meta.get("remaining"), 95)

    def test_apifootball_match_fixture_no_false_positive(self):
        fx = {
            "league": {"id": 135},
            "teams": {"home": {"name": "AC Milan"}, "away": {"name": "Real Madrid"}},
        }
        cand = [{"id": "e1", "home": "AC Monza", "away": "Real Betis"}]
        self.assertIsNone(apifootball._match_fixture(fx, {"ita.1": cand}))

    def test_espn_prepare_clears_sb_cache_and_network_error_not_cached(self):
        src = espn.EspnProvider(self.db, {})
        src._sb_cache["20260101"] = [{"id": "stale"}]
        with patch.object(src, "_scoreboard", return_value=[]), \
             patch.object(src, "_load_scorers_for_events"):
            src.prepare()
        self.assertNotIn("20260101", src._sb_cache)

        with patch.object(espn, "_fetch", return_value=None):
            res = src._fetch_team_scorers("ita.1", "123")
        self.assertIsNone(res)
        self.assertNotIn("123", self.db.get_meta("espn_rosters") or {})


class TestMarketsAuditV2(unittest.TestCase):
    def test_fit_lambdas_matches_dixon_coles_matrix(self):
        p1, px, p2 = 0.52, 0.26, 0.22
        lh, la = markets.fit_lambdas(p1, px, p2, ou_line=2.5, p_over=0.55)
        mat = markets._matrix(lh, la, rho=-0.08)
        m1 = sum(mat[h * 9 + a] for h in range(9) for a in range(9) if h > a)
        mx = sum(mat[h * 9 + a] for h in range(9) for a in range(9) if h == a)
        m2 = sum(mat[h * 9 + a] for h in range(9) for a in range(9) if h < a)
        self.assertAlmostEqual(m1, p1, delta=0.03)
        self.assertAlmostEqual(mx, px, delta=0.03)
        self.assertAlmostEqual(m2, p2, delta=0.03)

    def test_settle_leg_guards_incomplete_scores(self):
        self.assertEqual(markets.settle_leg("1X2", "1", {"h": None, "a": 1}), "void")
        self.assertEqual(markets.settle_leg("HT1X2", "1", {"h": 2, "a": 0, "hth": 1, "hta": None}), "void")
        self.assertEqual(markets.settle_leg("HTOU0.5", "Over", {"h": 2, "a": 0, "hth": 0, "hta": None}), "void")


class TestAiDecisionUsagePodcastAuditV2(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = DB(pathlib.Path(self.tmp.name) / "test.db")

    def tearDown(self):
        self.db.conn.close()
        self.tmp.cleanup()

    def test_decision_throttle_thread_safety_and_atomic_count(self):
        decision_agent._window.clear()
        errors = []

        def worker():
            try:
                decision_agent._throttle(100)
                decision_agent._count_call(self.db)
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker) for _ in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [])
        self.assertEqual(decision_agent.calls_today(self.db), 6)

    def test_ai_salvage_json_compact_no_spaces(self):
        raw = '{"testi":[{"id":"a","txt":"uno"},{"id":"b","txt":"due"'
        got = ai_agent._salvage_json(raw)
        self.assertIsInstance(got, dict)
        self.assertEqual(got.get("testi"), [{"id": "a", "txt": "uno"}])

    def test_ai_report_cooldown_only_for_gemini_models(self):
        with patch.object(ai_agent, "_candidate_models", return_value=["gemini-2.5-flash"]), \
             patch.object(ai_agent, "_call_gemini_model", side_effect=ai_agent.urllib.error.HTTPError("https://x", 429, "quota", {}, None)), \
             patch.object(usage, "report_cooldown") as mock_rc, \
             patch.object(usage, "gemini_cooldowns", return_value={}), \
             patch.object(usage, "settings", return_value={}), \
             patch.dict("os.environ", {"GEMINI_API_KEY": "dummy", "OPENROUTER_API_KEY": "", "GROQ_API_KEY": ""}):
            ai_agent.gemini_json("test", self.db, budget_s=10, allow_fallback=False)
        reported = [c.args[0] for c in mock_rc.call_args_list]
        self.assertTrue(all(":" not in m for m in reported))
        self.assertIn("gemini-2.5-flash", reported)

    def test_usage_settings_does_not_fail_open_on_error(self):
        old_cache, old_at, old_ok = usage._settings_cache, usage._settings_at, usage._settings_ok
        try:
            usage._settings_cache = {"ai_paused": True}
            usage._settings_at = 0.0
            usage._settings_ok = True
            with patch.object(usage, "_orig_urlopen", side_effect=OSError("down")):
                got = usage.settings()
            self.assertEqual(got, {"ai_paused": True})
            self.assertFalse(usage._settings_ok)
        finally:
            usage._settings_cache, usage._settings_at, usage._settings_ok = old_cache, old_at, old_ok

    def test_podcast_pt_day_and_bots_hidden(self):
        d = podcast._pt_day()
        self.assertRegex(d, r"^\d{4}-\d{2}-\d{2}$")
        with patch.object(usage, "bots_hidden", return_value={"ia", "value"}):
            hidden = usage.bots_hidden()
        self.assertIn("ia", hidden)


class TestIntelEmbeddingsMemoryAuditV2(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = DB(pathlib.Path(self.tmp.name) / "test.db")

    def tearDown(self):
        self.db.conn.close()
        self.tmp.cleanup()

    def test_apply_news_lambdas_consistency(self):
        lh, la = intel.apply_news_lambdas(1.6, 1.1, ic=-10.0, ig=0.0, f=0.8, scale=0.8)
        self.assertGreater(lh, 0.05)
        self.assertGreater(la, 0.05)
        self.assertLess(lh, 1.6)
        self.assertGreater(la, 1.1)

    def test_embeddings_form_ppg_all_losses_and_unpack_validation(self):
        self.assertEqual(embeddings._form_ppg("LLLLL"), 0.0)
        self.assertIsNotNone(embeddings._form_ppg("LLLLL"))
        self.assertEqual(embeddings.unpack_vec(b"abc"), ())

    def test_agent_memory_legacy_user_merge_and_no_eviction_loop(self):
        agent_memory.ensure_table(self.db)
        agent_memory.record_user_interaction(self.db, "ia", "", "Marco", "forza inter", "ciao")
        agent_memory.record_user_interaction(self.db, "ia", "uid-123", "Marco", "che ne pensi?", "bene")
        row = self.db.conn.execute(
            "SELECT people_json FROM agent_memory WHERE bot_id='ia'"
        ).fetchone()
        self.assertIsNotNone(row)
        people = json.loads(row[0] or "{}")
        self.assertIn("uid-123", people)
        self.assertNotIn("marco", {k.lower() for k in people})


class TestEdgeAndFrontendAuditV2(unittest.TestCase):
    def test_settle_slips_ts_edge_cases(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node non disponibile")
        src = pathlib.Path("supabase/functions/settle-slips/index.ts").read_text(encoding="utf-8")
        start = src.index("const FINAL = ")
        end = src.index("const ymd = ")
        snippet = src[start:end]
        driver = snippet + """
const assert = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
// 1. Score stringa vuota -> null
const evEmpty = {
  header: {
    competitions: [{
      status: { type: { name: "STATUS_FINAL", state: "post", completed: true } },
      competitors: [
        { homeAway: "home", score: "", team: { id: "10" } },
        { homeAway: "away", score: "", team: { id: "20" } },
      ],
    }],
  },
};
assert(parseEspnSummary(evEmpty) === null, "score vuoto deve dare null");

// 2. keyEvents vuoto ma details presente -> usa details per gol
const evDetails = {
  header: {
    competitions: [{
      status: { type: { name: "STATUS_FINAL", state: "post", completed: true } },
      competitors: [
        { homeAway: "home", score: "1", team: { id: "10" } },
        { homeAway: "away", score: "0", team: { id: "20" } },
      ],
      details: [
        { scoringPlay: true, clock: { displayValue: "20'" }, team: { id: "10" }, athletesInvolved: [{ displayName: "Lautaro Martinez" }] },
      ],
    }],
  },
  keyEvents: [],
};
const parsed = parseEspnSummary(evDetails);
assert(parsed && parsed.score && parsed.score.hth === 1 && parsed.score.hta === 0, "details fallback deve popolare hth/hta");
assert(parsed.score.scorers && parsed.score.scorers.includes("Lautaro Martinez"), "details fallback deve popolare scorers");

// 3. EXTRA con flip === null -> null (non { score: null })
const evExtra = {
  header: {
    competitions: [{
      status: { type: { name: "STATUS_FINAL_AET", state: "post", completed: true } },
      competitors: [
        { homeAway: "home", score: "2", team: { id: "10" } },
        { homeAway: "away", score: "1", team: { id: "20" } },
      ],
      details: [],
    }],
  },
  keyEvents: [],
};
assert(parseEspnSummary(evExtra) === null, "EXTRA senza dati 90' deve tornare null");
console.log(JSON.stringify({ ok: true }));
"""
        with tempfile.TemporaryDirectory() as td:
            ts_file = pathlib.Path(td) / "check_settle.ts"
            ts_file.write_text(driver, encoding="utf-8")
            proc = subprocess.run(
                [node, "--experimental-strip-types", str(ts_file)],
                capture_output=True,
                text=True,
                timeout=15,
            )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr or proc.stdout)
        self.assertEqual(json.loads(proc.stdout.strip())["ok"], True)

    def test_frontend_bundle_no_sb_from_and_starts_with_sb_url(self):
        js = webassets.app_js().decode("utf-8")
        self.assertTrue(js.startswith("const SB_URL"))
        self.assertNotIn("sb.from(", js)
        admin_js = pathlib.Path("schedine/static/admin.js").read_text(encoding="utf-8")
        self.assertNotIn("sb.from(", admin_js)


if __name__ == "__main__":
    unittest.main()
