"""Test per cache notizie, budgeting IA, snellimento JSON, marcatori nei dossier, taratura Davide/Luca e health-check."""
import io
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

from schedine import ai_agent, api, dossier, health, news, social  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.engine import Engine  # noqa: E402
from schedine.strategies.base import Candidate  # noqa: E402
from schedine.strategies.decision import Davide  # noqa: E402
from schedine.strategies.seri import Luca  # noqa: E402


class TestNewsCacheAndModelBudgeting(unittest.TestCase):
    def test_news_gather_positive_and_negative_cache(self):
        ko = (datetime.now(timezone.utc) + timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ev = {
            "id": "espn-cache-test-1",
            "home": "Alpha FC",
            "away": "Beta United",
            "country": "Italia",
            "kickoff": ko,
            "extra": {"espn_id": "999999"},
        }
        cache = {}
        news._GATHER_MEM.clear()
        with mock.patch("schedine.news.google_news", return_value=["Alpha vs Beta news"]) as gn, \
                mock.patch("schedine.news.sports_rss_news", return_value=([], [])), \
                mock.patch("schedine.news.bluesky", return_value=[]), \
                mock.patch("schedine.news.espn_summary", return_value={}):
            res1 = news.gather(ev, cache=cache)
            calls_after_first = gn.call_count
            res2 = news.gather(ev, cache=cache)
            self.assertEqual(res1["notizie"], res2["notizie"])
            self.assertGreater(calls_after_first, 0)
            self.assertEqual(gn.call_count, calls_after_first)

        # Negative cache: risultato vuoto salvato e riusato al 2o giro
        ev_empty = {**ev, "id": "espn-cache-empty-2"}
        with mock.patch("schedine.news.google_news", return_value=[]) as gn2, \
                mock.patch("schedine.news.sports_rss_news", return_value=([], [])), \
                mock.patch("schedine.news.bluesky", return_value=[]), \
                mock.patch("schedine.news.espn_summary", return_value={}):
            news.gather(ev_empty, cache=cache)
            calls_first = gn2.call_count
            news.gather(ev_empty, cache=cache)
            self.assertTrue(cache["espn-cache-empty-2"]["empty"])
            self.assertEqual(gn2.call_count, calls_first)

        pruned = news.prune_news_cache({"old": {"t": 1.0, "data": {}}, **cache}, max_items=1)
        self.assertNotIn("old", pruned)
        self.assertEqual(len(pruned), 1)

    def test_hydrogen_reserved_for_sofia_and_progressive_503_cooldown(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "m.db"))
            all_names = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3-flash-preview"]
            with mock.patch("schedine.ai_agent._list_models", return_value=all_names):
                self.assertIn("gemini-4-hydrogen", ai_agent._candidate_models("k", "", None, role="sofia", db=db))
                for role in ("intel", "posts", "podcast"):
                    self.assertNotIn("gemini-4-hydrogen", ai_agent._candidate_models("k", "", None, role=role, db=db))

            # Simula 2 errori 503 su gemini-4-hydrogen in sofia: nessun retry nella stessa run, cooldown progressivo
            err503 = urllib.error.HTTPError("u", 503, "Service Unavailable", {}, io.BytesIO(b'{"error":{"message":"overloaded"}}'))
            with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-4-hydrogen"]), \
                    mock.patch("schedine.ai_agent._call_gemini_model", side_effect=err503) as call_m, \
                    mock.patch("schedine.model_rank.external_models", return_value=[]), \
                    mock.patch("schedine.usage.gemini_cooldowns", return_value={}), \
                    mock.patch("schedine.usage.report_cooldown"):
                data, _ = ai_agent.gemini_json("p", db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
                self.assertIsNone(data)
                self.assertEqual(call_m.call_count, 1)  # niente secondo tentativo immediato per gemini-4-*
                blocked1 = db.get_meta("ai_blocked") or {}
                self.assertGreater(blocked1["gemini-4-hydrogen"] - time.time(), 1100)
                self.assertEqual((db.get_meta("ai_err_strikes") or {}).get("gemini-4-hydrogen"), 1)

                # Secondo strike (dopo scadenza pausa) -> 3600s
                db.set_meta("ai_blocked", {})
                ai_agent.gemini_json("p", db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
                blocked2 = db.get_meta("ai_blocked") or {}
                self.assertGreater(blocked2["gemini-4-hydrogen"] - time.time(), 3400)
                self.assertEqual((db.get_meta("ai_err_strikes") or {}).get("gemini-4-hydrogen"), 2)

                # Successo -> azzera gli strike
                db.set_meta("ai_blocked", {})
                with mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": True}):
                    data_ok, _ = ai_agent.gemini_json("p", db, cfg={"gemini_api_key": "k"}, label="sofia", role="sofia")
                self.assertEqual(data_ok, {"ok": True})
                self.assertNotIn("gemini-4-hydrogen", db.get_meta("ai_err_strikes") or {})
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_posts_role_deprioritizes_top_gemini_models(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "p.db"))
            ext = [{"provider": "groq", "base": "https://api.groq.com/openai/v1", "env": "GROQ_API_KEY",
                    "model": "qwen/qwen3.8-27b", "score": 20.0, "tps": 100.0, "source": "aa"}]
            with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.8-flash", "gemini-3.5-flash-lite"]), \
                    mock.patch("schedine.model_rank.external_models", return_value=ext), \
                    mock.patch("schedine.ai_agent._try_external", return_value={"testi": []}) as ext_m, \
                    mock.patch("schedine.ai_agent._call_gemini_model") as gem_m, \
                    mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
                data, used = ai_agent.gemini_json("p", db, cfg={"gemini_api_key": "k"}, label="post", role="posts")
                self.assertIsNotNone(data)
                self.assertEqual(used, "groq:qwen/qwen3.8-27b")
                ext_m.assert_called_once()
                gem_m.assert_not_called()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestStaticExportAndScorersWeighting(unittest.TestCase):
    def test_dossiers_slim_chat_context_and_social_feed_caps(self):
        tmp = tempfile.mkdtemp()
        try:
            db_path = os.path.join(tmp, "s.db")
            out_dir = os.path.join(tmp, "site_data")
            eng = Engine({"mode": "sim", "db_path": db_path, "start_bankroll": 1000})
            now = datetime.now(timezone.utc)
            ko_open = (now + timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")
            ko_old = (now - timedelta(hours=36)).strftime("%Y-%m-%dT%H:%M:%SZ")
            ev_open = {
                "id": "espn-open-1", "provider": "espn", "league_key": "730",
                "league": "Italian Serie A", "country": "Italia",
                "home": "Roma", "away": "Lazio", "kickoff": ko_open,
                "odds": {"1X2": {"1": {"DraftKings": 2.1}, "X": {"DraftKings": 3.3}, "2": {"DraftKings": 3.5}}},
                "extra": {"espn_id": "1"},
            }
            ev_old = {
                "id": "espn-old-2", "provider": "espn", "league_key": "730",
                "league": "Italian Serie A", "country": "Italia",
                "home": "Torino", "away": "Genoa", "kickoff": ko_old,
                "odds": {"1X2": {"1": {"DraftKings": 2.0}, "X": {"DraftKings": 3.2}, "2": {"DraftKings": 3.8}}},
                "extra": {"espn_id": "2"},
            }
            eng.db.upsert_event(ev_open)
            eng.db.upsert_event(ev_old)
            eng.db.x("UPDATE events SET status='closed' WHERE id='espn-old-2'")
            eng.db.x("INSERT OR REPLACE INTO dossiers(event_id, at, data) VALUES(?,?,?)",
                     ("espn-open-1", time.time(), json.dumps({"home_stats": {"form5": "WWWDL"}, "injuries_home": ["Dybala"]})))
            eng.db.x("INSERT OR REPLACE INTO dossiers(event_id, at, data) VALUES(?,?,?)",
                     ("espn-old-2", time.time(), json.dumps({"home_stats": {"form5": "LLLLL"}})))
            dec_full = {
                "model": "gemini-decision-1", "top_1x2": "1",
                "probs": {"1X2": {"1": 0.5, "X": 0.25, "2": 0.25}},
                "probs_raw": {"1X2": {"1": 0.52, "X": 0.24, "2": 0.24}},
                "market_snap": {"1X2": {"1": 0.48}}, "model_snap": {"1X2": {"1": 0.49}},
                "conf": {"1X2": 0.7}, "checks": {"trap_prob": 0.2},
                "views": {"full": {"probs": {"1X2": {"1": 0.55, "X": 0.25, "2": 0.2}}, "extra_debug": 1}},
            }
            eng.db.x("INSERT OR REPLACE INTO decisions(event_id, at, data) VALUES(?,?,?)",
                     ("espn-open-1", time.time(), json.dumps(dec_full)))

            social.ensure_tables(eng.db)
            now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
            for idx in range(6):
                eng.db.x("INSERT INTO social(kind, bot_id, post_key, parent_ref, text, ref, created_at, model) VALUES(?,?,?,?,?,?,?,?)",
                         ("comment", "ia", "k1", "", f"c{idx}", "{}", now_iso, "m"))
                eng.db.x("INSERT INTO social(kind, bot_id, post_key, parent_ref, text, ref, created_at, model) VALUES(?,?,?,?,?,?,?,?)",
                         ("react", "value", "k1", "", "🔥", "{}", now_iso, "rule"))
            eng.db.x("INSERT INTO social(kind, bot_id, post_key, parent_ref, text, ref, created_at, model) VALUES(?,?,?,?,?,?,?,?)",
                     ("status", "ia", "st:ia:1", "", "Pronta!", "{}", now_iso, "m"))

            fed = social.feed(eng.db, days=5, max_comments=3, max_reacts=2)
            self.assertEqual(sum(1 for x in fed if x["kind"] == "comment"), 3)
            self.assertEqual(sum(1 for x in fed if x["kind"] == "react"), 2)
            self.assertEqual(sum(1 for x in fed if x["kind"] == "status"), 1)

            with mock.patch("schedine.usage.bots_hidden", return_value=set()):
                api.export_static(eng, out_dir)
            with open(os.path.join(out_dir, "dossiers.json"), encoding="utf-8") as fd:
                dmap = json.load(fd)
            self.assertIn("espn-open-1", dmap)
            self.assertNotIn("espn-old-2", dmap)
            pub_dec = dmap["espn-open-1"]["decision"]
            self.assertNotIn("probs_raw", pub_dec)
            self.assertNotIn("market_snap", pub_dec)
            self.assertIn("1X2", pub_dec["views"]["full"]["probs"])

            with open(os.path.join(out_dir, "chat_context.json"), encoding="utf-8") as fc:
                cc = json.load(fc)
            self.assertEqual(len(cc["events"]), 1)
            self.assertEqual(cc["events"][0]["id"], "espn-open-1")
            self.assertIn("espn-open-1", cc["dossiers"])
            self.assertIn("bots", cc["state"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_missing_scorers_weighted_in_dossier_and_guardrail(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "d.db"))
            ko = (datetime.now(timezone.utc) + timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%SZ")
            ev = {
                "id": "espn-sc-1", "provider": "espn", "league_key": "730",
                "league": "Italian Serie A", "country": "Italia",
                "home": "Napoli", "away": "Lecce", "kickoff": ko,
                "odds": {"1X2": {"1": {"DraftKings": 1.6}, "X": {"DraftKings": 4.0}, "2": {"DraftKings": 5.5}}},
                "extra": {
                    "espn_id": "sc1",
                    "scorers": {
                        "Romelu Lukaku": {"side": "home", "share": 0.28},
                        "Khvicha Kvaratskhelia": {"side": "home", "share": 0.22},
                        "Nikola Krstovic": {"side": "away", "share": 0.30},
                    },
                },
            }
            af_data = {"espn-sc-1": {"injuries_home": ["R. Lukaku (infortunio)", "Kvaratskhelia (out)"], "injuries_away": []}}
            dossiers = dossier.build_dossiers(db, [ev], af_data=af_data)
            dos = dossiers["espn-sc-1"]
            self.assertEqual(dos["missing_goal_share_home"], 0.5)
            self.assertIn("home_key_scorer_out", dos["flags"])
            self.assertEqual(len(dos["missing_scorers_home"]), 2)

            # >= 0.38 goal share out -> veto automatico su vittoria casa ("1")
            ok_veto, _, warns_veto = dossier.dossier_guardrail(dos, {}, "1X2", "1", 1.6)
            self.assertFalse(ok_veto)
            self.assertTrue(any("decimato" in w for w in warns_veto))

            # Penalita' moderata se tra 0.22 e 0.37
            dos_mid = {**dos, "missing_goal_share_home": 0.26}
            ok_mid, pen_mid, warns_mid = dossier.dossier_guardrail(dos_mid, {}, "1X2", "1", 1.6)
            self.assertTrue(ok_mid)
            self.assertGreaterEqual(pen_mid, 0.03)
            self.assertTrue(any("marcatore chiave casa" in w for w in warns_mid))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestStrategiesAndHealth(unittest.TestCase):
    def test_davide_and_luca_respect_odds_cap_and_max_4_legs(self):
        class FakeRatings:
            leagues = {"730": {"n": 150}}

            @staticmethod
            def predict(_ev):
                return (1.7, 0.95)

        cands, dossiers, decisions = [], {}, {}
        ko = (datetime.now(timezone.utc) + timedelta(hours=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
        for i in range(6):
            eid = f"ev-{i}"
            ev = {
                "id": eid, "provider": "espn", "league_key": "730", "league": "Italian Serie A",
                "country": "Italia", "home": f"Casa{i}", "away": f"Ospite{i}", "kickoff": ko,
                "odds": {"1X2": {"1": {"DraftKings": 2.12}, "X": {"DraftKings": 3.5}, "2": {"DraftKings": 4.2}},
                         "CS": {"2-0": {"DraftKings": 8.0}}},
                "extra": {"espn_id": eid},
            }
            # Un candidato dentro range (2.12) e uno fuori nuovo cap (3.10)
            cands.append(Candidate(ev, "1X2", "1", {"DraftKings": 2.12}, 0.48, sharp=0.47, sharp_src="Pinnacle"))
            cands.append(Candidate(ev, "OU2.5", "Over", {"DraftKings": 3.1}, 0.35, sharp=0.33, sharp_src="Pinnacle"))
            dossiers[eid] = {"is_core": True, "flags": []}
            decisions[eid] = {
                "probs": {"1X2": {"1": 0.60, "X": 0.22, "2": 0.18}, "OU2.5": {"Over": 0.42, "Under": 0.58}},
                "conf": {"1X2": 0.72, "OU2.5": 0.72},
                "checks": {"trap_prob": 0.20, "data_clarity": 2.2, "home_edge": 2.5, "goal_tempo": 1.6, "home_risk": 0.5, "away_risk": 0.5},
            }

        ctx = {
            "left": 2, "ratings": FakeRatings(), "dossiers": dossiers, "decisions": decisions,
            "intel": {f"ev-{i}": {"fiducia": 0.6, "impatto_casa": 1.0} for i in range(6)},
            "has_gemini": True, "profiles": {}, "decision_cal": {}, "intel_cal": {},
            "by_event": {f"ev-{i}": [c for c in cands if c.event["id"] == f"ev-{i}"] for i in range(6)},
        }
        rng = random.Random(1)
        with mock.patch("schedine.strategies.decision._learn", return_value=(True, 0.0, 1.0)), \
                mock.patch("schedine.strategies.seri._learn", return_value=(True, 0.0, 1.0)):
            slips_d = Davide().make_slips(cands, 1000.0, rng, set(), dict(ctx))
            slips_l = Luca().make_slips(cands, 1000.0, rng, set(), dict(ctx))

        self.assertTrue(slips_d)
        self.assertTrue(slips_l)
        for sl in slips_d:
            self.assertLessEqual(len(sl[1]), 4)
            for leg in sl[1]:
                self.assertLessEqual(leg.odds, 2.90)
                self.assertIn(leg.market, ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG", "HOU0.5", "AOU0.5"))
        for sl in slips_l:
            self.assertLessEqual(len(sl[1]), 4)
            for leg in sl[1]:
                self.assertLessEqual(leg.odds, 2.85)
                self.assertIn(leg.market, ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG"))

    def test_compute_health_levels(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "h.db"))
            now = time.time()
            db.x("INSERT OR REPLACE INTO intel(event_id, at, data) VALUES(?,?,?)", ("e1", now - 1800, "{}"))
            db.set_meta("af_remaining", {"remaining": 80, "date": "2026-12-06"})
            ok_res = health.compute_health(db, duration_s=120.0, filter_rejects=0, has_gemini=True, open_events=10)
            self.assertEqual(ok_res["status"], "ok")
            self.assertEqual(ok_res["alerts"], [])

            # Warning: intel > 6h, af_remaining <= 10, filter_rejects >= 3, strikes >= 3
            db.x("UPDATE intel SET at=? WHERE event_id='e1'", (now - 7 * 3600,))
            db.set_meta("af_remaining", {"remaining": 5})
            db.set_meta("ai_err_strikes", {"gemini-4-hydrogen": 3})
            warn_res = health.compute_health(db, duration_s=100.0, filter_rejects=3, has_gemini=True, open_events=10)
            self.assertEqual(warn_res["status"], "warn")
            codes_w = {a["code"] for a in warn_res["alerts"]}
            self.assertEqual(codes_w, {"intel_lag", "apifootball_low", "llm_err_strikes", "content_filter"})

            # Crit: apifootball suspended + intel > 12h + run errors
            db.x("UPDATE intel SET at=? WHERE event_id='e1'", (now - 14 * 3600,))
            db.set_meta("af_cache", {"suspended": True, "suspend_reason": "Account suspended"})
            crit_res = health.compute_health(db, errors=["gioco: RuntimeError"], has_gemini=True, open_events=10)
            self.assertEqual(crit_res["status"], "crit")
            codes_c = {a["code"] for a in crit_res["alerts"]}
            self.assertTrue({"intel_stale", "apifootball_suspended", "run_errors"}.issubset(codes_c))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
