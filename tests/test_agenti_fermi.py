"""Guasti che fermavano gli agenti in silenzio (01/01/2027): errore di Sofia, 429 di Google letti male, avvisi mai inviati."""
import json
import os
import random
import shutil
import sys
import tempfile
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import cloud_run  # noqa: E402
from schedine import ai_agent, health  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.engine import Engine  # noqa: E402
from schedine.model import Ratings  # noqa: E402
from schedine.strategies import ALL_BOTS, base  # noqa: E402

# messaggi veri di Google
MINUTO = ("Rate limit exceeded for model gemini-helium (limit: 250000 input tokens per minute on Free Tier). "
          "Please retry in 33s or upgrade your tier at https://aistudio.google.com/rate-limit")
STANDARD = "You exceeded your current quota, please check your plan and billing details."


def _google(quota_id, limit=20):
    """Risposta intera di generateContent: il tipo di limite e' scritto solo nel quotaId."""
    return json.dumps({"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": (
        f"{STANDARD}\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, "
        f"limit: {limit}, model: gemini-3.6-flash\nPlease retry in 33s."),
        "details": [{"violations": [{"quotaId": quota_id, "quotaValue": str(limit)}]}]}})


class _WithDB(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "t.db"))

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def event(self, eid, hours=6, home=1, away=2):
        ko = datetime.now(timezone.utc) + timedelta(hours=hours)
        ev = {"id": eid, "provider": "real", "home": f"T{home}", "away": f"T{away}", "league": "Serie A", "league_key": "ita.1",
              "country": "Italia", "kickoff": ko.strftime("%Y-%m-%dT%H:%M:00Z"), "odds": {}, "status": "open",
              "extra": {"home_id": str(home), "away_id": str(away)}}
        self.db.upsert_event(ev)
        return ev


class TestQuote429(unittest.TestCase):
    def test_solo_il_limite_a_zero_e_a_pagamento(self):
        for msg in (MINUTO, STANDARD, _google("GenerateRequestsPerDayPerProjectPerModel-FreeTier"),
                    _google("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")):
            self.assertFalse(ai_agent._is_paid_tier_429(msg), msg)
        for msg in (_google("GenerateRequestsPerDayPerProjectPerModel-FreeTier", 0), '{"limit": 0}', "model not available on the free tier"):
            self.assertTrue(ai_agent._is_paid_tier_429(msg), msg)
            self.assertTrue(ai_agent._is_daily_or_unsupported_429(msg), msg)

    def test_limite_al_minuto_diverso_da_quello_del_giorno(self):
        self.assertFalse(ai_agent._is_daily_or_unsupported_429(MINUTO))
        self.assertFalse(ai_agent._is_daily_or_unsupported_429(_google("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")))
        self.assertTrue(ai_agent._is_daily_or_unsupported_429(_google("GenerateRequestsPerDayPerProjectPerModel-FreeTier")))
        self.assertTrue(ai_agent._is_daily_or_unsupported_429("limit: 20 requests per day on Free Tier"))


class TestInteractions(unittest.TestCase):
    def test_una_sola_richiesta_senza_parametri_rifiutati(self):
        calls, meta = [], {}

        def fake_post(url, headers, body, timeout=0):
            calls.append((url, body))
            return {"steps": [{"type": "model_output", "content": [{"type": "text", "text": '{"ok": 1}'}]}]}
        with mock.patch("schedine.ai_agent._post", side_effect=fake_post):
            out = ai_agent._call_gemini_model("k", "gemini-helium", "p", thinking_level="high", meta_out=meta)
        self.assertEqual((out, len(calls), meta["calls"]), ({"ok": 1}, 1, 1))
        self.assertTrue(calls[0][0].endswith("/interactions"))
        self.assertEqual(calls[0][1]["generation_config"], {"thinking_level": "high"})


class TestNotizieDopoUnTimeout(_WithDB):
    def _chiedi(self, role):
        calls = []

        def fake(key, model, prompt, **kw):
            calls.append(model)
            if "lite" in model:
                return {"ok": 1}
            raise TimeoutError("The read operation timed out")
        self.db.set_meta("llm_latency", {"gemini-3.8-flash": 45.0, "gemini-3.6-flash": 44.0, "gemini-3.5-flash-lite": 1.8})
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake), \
                mock.patch("schedine.model_rank.external_models", return_value=[]), \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            _, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, role=role, label=role, budget_s=90)
        return calls, used

    def test_si_passa_subito_al_modello_veloce(self):
        calls, used = self._chiedi("intel")
        self.assertEqual((len(calls), calls[-1], used), (2, "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"))


class TestAgentiColModelloVero(_WithDB):
    """Gli altri test passano ratings=None: l'errore di Sofia usciva solo col modello statistico vero."""

    def setUp(self):
        super().setUp()
        rnd, rows, today = random.Random(7), [], date.today()
        for i in range(200):
            h, a = rnd.sample(range(1, 11), 2)
            rows.append({"id": f"r{i}", "league_key": "ita.1", "day": (today - timedelta(days=1 + i)).isoformat(),
                         "home_id": str(h), "away_id": str(a), "hg": rnd.randint(1, 3), "ag": rnd.randint(0, 2)})
        cols = {r["name"] for r in self.db.q("PRAGMA table_info(results)")}
        for r in rows:
            r = {k: v for k, v in r.items() if k in cols}
            self.db.x(f"INSERT INTO results({','.join(r)}) VALUES({','.join('?' * len(r))})", tuple(r.values()))
        self.ratings = Ratings(self.db)
        self.cands = []
        for i in range(4):
            ev = self.event(f"e{i}", hours=5 + i, home=2 * i + 1, away=2 * i + 2)
            self.assertIsNotNone(self.ratings.predict(ev))
            self.cands.append(base.Candidate(ev, "1X2", "1", {"Bet365": 2.0}, 0.5))

    def ctx(self):
        from schedine import learning
        by_event = {c.event["id"]: [c] for c in self.cands}

        class Profili(dict):
            def get(_self, bot_id, default=None):
                return _self.setdefault(bot_id, learning.BotProfile(self.db, bot_id))
        return {"db": self.db, "cfg": {"gemini_api_key": "k"}, "ratings": self.ratings, "left": 3, "intel": {}, "dossiers": {},
                "decisions": {}, "has_gemini": False, "oa_age_h": 0.0, "news_cache": {}, "_real_odds": {}, "_view_cache": {},
                "deadline": None, "by_event": by_event, "intel_cal": learning.intel_calibration(self.db),
                "decision_cal": learning.decision_calibration(self.db), "profiles": Profili()}

    def test_nessun_agente_va_in_errore(self):
        picks = [{"partita": f"P{i}", "mercato": "1X2", "esito": "1"} for i in (1, 2)]
        answer = {"schedine": [{"tipo": "multipla", "puntata_pct": 2, "selezioni": picks, "motivazione": "ok"}]}
        with mock.patch("schedine.ai_agent.gemini_json", return_value=(answer, "gemini-helium")):
            for bot in ALL_BOTS:
                with self.subTest(bot.id):
                    slips = bot.make_slips(self.cands, 1000.0, random.Random(1), set(), self.ctx())
                    if bot.id == "ia":
                        self.assertEqual([len(s[1]) for s in slips], [2], self.db.get_meta("ai_status"))


class TestAvvisi(_WithDB):
    def health(self, **kw):
        kw = {"has_gemini": True, "open_events": 10, "unsettled_6h": 0, **kw}
        return {a["code"]: a for a in health.compute_health(self.db, **kw)["alerts"]}

    def test_errori_ripetuti_di_un_agente(self):
        for _ in range(2):  # due errori nello stesso momento: un singhiozzo, niente notifica
            health.note_agent_error(self.db, "Sofia", TypeError("tuple"))
        self.assertEqual(self.health()["agent_errors"]["level"], "warn")
        # secondo errore dopo 3 ore (Sofia non gioca a ogni giro): l'avviso resta acceso anche nei giri senza errori
        errs = self.db.get_meta("agent_errors")
        errs["Sofia"]["at"][0] -= 3 * 3600
        self.db.set_meta("agent_errors", errs)
        health.note_agent_error(self.db, "Sofia", TypeError("tuple"))
        a = self.health()["agent_errors"]
        self.assertEqual((a["level"], a["detail"]), ("crit", "Sofia (3x): TypeError: tuple"))
        # riparato: dopo 8 ore senza errori l'avviso si spegne
        errs = self.db.get_meta("agent_errors")
        errs["Sofia"]["at"] = [t - 9 * 3600 for t in errs["Sofia"]["at"]]
        self.db.set_meta("agent_errors", errs)
        self.assertNotIn("agent_errors", self.health())

    def test_errore_di_un_agente_nel_giro(self):
        eng = Engine({"mode": "sim", "db_path": os.path.join(self.tmp, "sim.db"), "start_bankroll": 1000, "seed": 1})
        try:
            bot = ALL_BOTS[0]
            with mock.patch.object(type(bot), "make_slips", side_effect=TypeError("rotto")), \
                    mock.patch("schedine.usage.bots_paused", return_value=set()):
                eng.tick()
            self.assertIn("TypeError: rotto", eng.db.get_meta("agent_errors")[bot.name]["err"])
        finally:
            eng.db.conn.close()

    def test_davide_fermo(self):
        now = time.time()
        self.db.set_meta("decision_blocked_until", now + 600)
        self.assertEqual(self.health()["decision_paused"]["level"], "warn")
        self.db.set_meta("decision_blocked_until", now + 2 * 86400)
        self.assertEqual(self.health()["decision_paused"]["level"], "crit")
        self.db.set_meta("decision_blocked_until", 0)
        self.db.x("INSERT INTO decisions(event_id, at, data) VALUES('old', ?, '{}')", (now - 30 * 3600,))
        self.assertNotIn("decision_stale", self.health())  # nessuna partita da valutare: e' normale
        self.event("e1")
        self.db.x("INSERT INTO dossiers(event_id, at, data) VALUES('e1', ?, '{}')", (now,))
        self.assertEqual(self.health()["decision_stale"]["level"], "crit")
        self.assertNotIn("decision_stale", self.health(ai_paused=True))

    def test_sofia_ferma(self):
        self.db.set_meta("sofia_last_ok", time.time() - 20 * 3600)
        self.assertNotIn("sofia_stale", self.health())
        self.db.set_meta("sofia_last_ok", time.time() - 31 * 3600)
        self.assertNotIn("sofia_stale", self.health())  # non ha avuto partite da giocare
        self.db.set_meta("sofia_miss", 3)
        self.assertEqual(self.health()["sofia_stale"]["level"], "crit")
        self.assertNotIn("sofia_stale", self.health(bots_paused={"ia"}))


class TestSbloccoModelli(_WithDB):
    def test_toglie_i_blocchi_sbagliati_una_volta_sola(self):
        until = time.time() + 2 * 86400
        for k in ("decision_paid_models", "decision_model_blocked"):
            self.db.set_meta(k, {"gemini-decision-1": until, "gemini-decision-2": until})
        self.db.set_meta("ai_paid_models", {"gemini-3.6-flash": until})
        self.db.set_meta("ai_blocked", {"gemini-3.6-flash": until, "gemini-helium": until})
        self.db.set_meta("ai_blocked_why", {"gemini-3.6-flash": "non incluso nel piano gratuito", "gemini-helium": "troppo lento"})
        self.db.set_meta("decision_blocked_until", until)
        cloud_run._sblocca_modelli(self.db)
        self.assertFalse(self.db.get_meta("decision_paid_models") or self.db.get_meta("decision_model_blocked"))
        self.assertFalse(self.db.get_meta("ai_paid_models") or self.db.get_meta("decision_blocked_until"))
        self.assertEqual(list(self.db.get_meta("ai_blocked")), ["gemini-helium"])
        self.db.set_meta("ai_paid_models", {"x": until})
        cloud_run._sblocca_modelli(self.db)
        self.assertEqual(self.db.get_meta("ai_paid_models"), {"x": until})


if __name__ == "__main__":
    unittest.main()
