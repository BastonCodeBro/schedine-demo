"""Pesi misurati sui risultati, quote vecchie riportate al mercato di adesso, xG nei risultati, banco di prova."""
import json
import os
import random
import shutil
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import banco_prova  # noqa: E402
from schedine import learning, markets  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.model import Ratings  # noqa: E402
from schedine.providers import footballdata, oddsapi  # noqa: E402
from schedine.strategies import base  # noqa: E402
from schedine.strategies.decision import dec_weight  # noqa: E402


class _WithDB(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "t.db"))

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)


CSV = """Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,HxG,AxG,HST,AST
I1,20/12/2026,Inter,Milan,2,1,1.84,0.71,6,3
I1,21/12/2026,Roma,Lazio,0,0,0.55,0.62,2,2
I1,,Napoli,Torino,1,0,1.10,0.40,4,1
"""


class TestXgNeiRisultati(_WithDB):
    def _result(self, rid, day, home, away, hg, ag, xg=-1.0, league="730"):
        self.db.x("INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, xg_h, xg_a) "
                  "VALUES(?,?,?,?,?,?,?,?,?,?,?)", (rid, day, league, home, away, home, away, hg, ag, xg, xg))

    def test_abbina_solo_la_partita_giusta(self):
        self._result("ok", "2026-12-20", "Internazionale", "AC Milan", 2, 1)
        self._result("fuso", "2026-12-22", "AS Roma", "Lazio", 0, 0, None)   # giorno dopo per il fuso orario
        self._result("risultato", "2026-12-20", "Internazionale", "AC Milan", 2, 2)
        self._result("lega", "2026-12-20", "Internazionale", "AC Milan", 2, 1, league="700")
        matches = footballdata._parse_csv(CSV)["matches"]
        self.assertEqual(len(matches), 2)  # quella senza data non si puo' abbinare
        self.assertEqual(footballdata.link_xg(self.db, "I1", matches), 2)
        got = {r["id"]: (r["xg_h"], r["xg_a"], r["sot_h"]) for r in self.db.q("SELECT id, xg_h, xg_a, sot_h FROM results")}
        self.assertEqual(got["ok"], (1.84, 0.71, 6))
        self.assertEqual(got["fuso"], (0.55, 0.62, 2))
        self.assertEqual((got["risultato"][0], got["lega"][0]), (-1.0, -1.0))
        self.assertEqual(footballdata.link_xg(self.db, "I1", matches), 0)  # gia' scritti

    def test_la_cache_vecchia_si_riscarica(self):
        season = footballdata._season_code()
        self.db.set_meta("fd_cache", {"season": season, "leagues": {"I1": {"t": time.time(), "teams": {"inter": {}}, "refs": {}}}})
        ev = {"id": "e", "league_key": "730", "home": "Internazionale", "away": "AC Milan"}
        self._result("ok", "2026-12-20", "Internazionale", "AC Milan", 2, 1)
        with mock.patch.object(footballdata, "_fetch_league_csv", return_value=CSV) as get:
            footballdata.fetch_daily(self.db, [ev], log=lambda *_: None)
            footballdata.fetch_daily(self.db, [ev], log=lambda *_: None)
        self.assertEqual(get.call_count, 1)
        self.assertEqual(self.db.one("SELECT xg_h FROM results WHERE id='ok'")["xg_h"], 1.84)


OLD = {"1X2": {"1": {"Pinnacle": 2.10, "Bet365": 2.15}, "X": {"Pinnacle": 3.40, "Bet365": 3.40}, "2": {"Pinnacle": 3.60, "Bet365": 3.70}}}
REF = {"1X2": {"1": 0.46, "X": 0.28, "2": 0.26}}


class TestQuoteVecchie(_WithDB):
    def test_segue_la_variazione(self):
        now = {"1X2": {"1": 0.50, "X": 0.27, "2": 0.23}}
        out, checked = oddsapi.refresh(OLD, REF, now, 5)
        self.assertEqual(checked, ["1X2"])
        one, two = out["1X2"]["1"], out["1X2"]["2"]
        self.assertEqual((one["Bet365"], two["Bet365"]), (1.98, 3.70))     # favorita scesa: la vecchia 2.15 non c'e' piu'
        for s, books in out["1X2"].items():                                # nessuna quota piu' alta di quelle viste davvero
            for b, p in books.items():
                self.assertLessEqual(p, OLD["1X2"][s][b])
        # il prezzo giusto di Pinnacle segue la variazione del mercato
        was, is_ = (markets.power_novig({s: v["Pinnacle"] for s, v in o["1X2"].items()}) for o in (OLD, out))
        for s in ("1", "X", "2"):
            self.assertAlmostEqual(is_[s] - was[s], now["1X2"][s] - REF["1X2"][s], delta=0.008)
        self.assertEqual(OLD["1X2"]["1"]["Bet365"], 2.15)                  # la fotografia originale non cambia

    def test_scarta_le_vecchie_solo_se_ci_sono_le_nuove(self):
        self.assertEqual(oddsapi.refresh(OLD, REF, REF, 30)[0], {})
        self.assertEqual(oddsapi.refresh(OLD, REF, {}, 30)[0], OLD)        # nessuna quota nuova: meglio vecchia che niente
        self.assertEqual(oddsapi.refresh(OLD, REF, REF, 5)[0], OLD)        # mercato fermo: resta com'era
        jump = {"1X2": {"1": 0.56, "X": 0.25, "2": 0.19}}
        self.assertEqual(oddsapi.refresh(OLD, REF, jump, 5)[0], {})        # salto per una notizia: fotografia inutile
        # se il mercato salta o una linea cambia, non si tengono gli altri mercati che non si possono verificare
        ou = {"OU3.5": {"Over": {"Bet365": 2.0}, "Under": {"Bet365": 1.8}}}
        self.assertEqual(oddsapi.refresh({**OLD, **ou}, REF, REF, 5)[0], {**OLD, **ou})
        self.assertEqual(oddsapi.refresh({**OLD, **ou}, REF, jump, 5)[0], {})
        moved_line = {**REF, "OU3.5": {"Over": 0.47, "Under": 0.53}}
        self.assertEqual(oddsapi.refresh({**OLD, **ou}, moved_line, REF, 5)[0], OLD)
        other = {"OU2.5": {"Over": 0.5, "Under": 0.5}}
        self.assertEqual(oddsapi.refresh(OLD, {}, other, 5), (OLD, []))   # mercato non confrontabile ma recente
        self.assertEqual(oddsapi.refresh(OLD, {}, other, 30)[0], {})

    def _event(self, home_price):
        ko = (datetime.now(timezone.utc) + timedelta(hours=10)).strftime("%Y-%m-%dT%H:%M:00Z")
        return {"id": "e1", "league_key": "730", "league": "Serie A", "home": "Inter", "away": "Milan", "kickoff": ko, "extra": {},
                "odds": {"1X2": {"1": {"DraftKings": home_price}, "X": {"DraftKings": 3.3}, "2": {"DraftKings": 3.5}}}}

    def test_giro_completo_senza_accumulare_spostamenti(self):
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        ev = self._event(2.10)
        cache = {"v": 4, "odds": {"e1": OLD}, "ko": {"e1": ev["kickoff"][:16]}, "at": {"e1": time.time() - 3 * 3600},
                 "ref": {"e1": oddsapi._live_fair(ev["odds"])}, "date": today, "slot": "pm", "t": time.time()}
        self.db.set_meta("oa_cache", cache)
        got = []
        for _ in range(2):
            ev = self._event(1.95)
            got.append(oddsapi.fetch_daily(self.db, "", [ev], log=lambda *_: None)["e1"]["1X2"]["1"]["Bet365"])
        self.assertLess(got[0], 2.15)
        self.assertEqual(got[0], got[1])
        self.assertAlmostEqual(ev["extra"]["oa_age_h"], 3.0, places=1)
        self.assertEqual(ev["extra"]["oa_checked"], ["1X2"])
        # quote salvate senza data (versione di prima): vale l'ultimo scaricamento
        cache.pop("at")
        self.db.set_meta("oa_cache", cache)
        self.assertIn("e1", oddsapi.fetch_daily(self.db, "", [self._event(1.95)], log=lambda *_: None))
        cache["t"] = time.time() - 30 * 3600
        self.db.set_meta("oa_cache", cache)
        self.assertEqual(oddsapi.fetch_daily(self.db, "", [self._event(1.95)], log=lambda *_: None), {})

    def test_eta_per_partita(self):
        c = base.Candidate({"id": "x", "extra": {"oa_age_h": 30.0}}, "1X2", "1", {"Bet365": 2.0}, 0.5)
        self.assertEqual(base.odds_age(c, {"oa_age_h": 1.0}), 30.0)
        c.event["extra"] = {}
        self.assertEqual(base.odds_age(c, {"oa_age_h": 1.0}), 1.0)


class TestPesiMisurati(_WithDB):
    def _samples(self, n, sport, good, real=True):
        """Decision Model che sa piu' del mercato (good) oppure che tira a caso."""
        rnd = random.Random(3)
        for i in range(n):
            p = rnd.uniform(0.25, 0.75)
            win = rnd.random() < p
            q = p if good else rnd.uniform(0.25, 0.75)
            data = {"model": "gemini-decision-2", "sport": sport, "probs": {"ML": {"1": q, "2": 1 - q}},
                    "market_snap": {"ML": {"1": 0.5, "2": 0.5}}, "market_real": real}
            self._add(f"{sport}{i}", data, {"h": 100 if win else 90, "a": 95})

    def _add(self, eid, data, score):
        self.db.x("INSERT INTO decisions(event_id, at, model, data, score_json) VALUES(?,?,?,?,?)",
                  (eid, time.time(), "gemini-decision-2", json.dumps(data), json.dumps(score)))

    def test_basket_e_tennis_hanno_il_loro_peso(self):
        rnd = random.Random(5)
        for i in range(60):  # calcio: il mercato ha ragione, il modello statistico aggiunge solo rumore
            m = {"1": 0.45, "X": 0.28, "2": 0.27}
            x = {"1": 0.45 + rnd.uniform(-.1, .1), "X": 0.28, "2": 0.27}
            s = {"1": {"h": 1, "a": 0}, "X": {"h": 1, "a": 1}, "2": {"h": 0, "a": 1}}[rnd.choices(["1", "X", "2"], [45, 28, 27])[0]]
            self._add(f"s{i}", {"model": "gemini-decision-2", "sport": "soccer", "probs": {"1X2": m}, "market_snap": {"1X2": m},
                                "model_snap": {"1X2": x}}, s)
        self._samples(600, "basketball", True)
        self._samples(3000, "tennis", False)
        self.db.set_meta("decision_active_model", "gemini-decision-2")
        cal = learning.decision_calibration(self.db)
        ctx = {"decision_cal": cal}
        self.assertEqual(cal["weights_n"]["basketball"], 600)
        self.assertGreater(dec_weight(ctx, "ML", "basketball"), 0.35)
        self.assertLess(dec_weight(ctx, "ML", "tennis"), 0.10)
        self.assertLess(cal["dixon_weight"], 0.10)
        # battere una stima fatta in casa non conta: servono quote di bookmaker veri
        self.db.x("DELETE FROM decisions WHERE event_id LIKE 'basketball%'")
        self._samples(600, "basketball", True, real=False)
        learning._dec_cache.clear()
        self.db.set_meta("dec_calibration", {})
        self.assertEqual(dec_weight({"decision_cal": learning.decision_calibration(self.db)}, "ML", "basketball"), learning.BLEND_PRIOR)
        # senza dati nessuno sport parte col peso gonfiato di prima (0,35)
        self.assertEqual(dec_weight({}, "ML", "basketball"), learning.BLEND_PRIOR)

    def test_le_notizie_pesano_quanto_hanno_dimostrato(self):
        def scale(good):
            self.db.x("DELETE FROM intel")
            learning._intel_cal_cache.clear()
            rnd = random.Random(1)
            for i in range(300):
                side = rnd.choice((10, -10))
                win = (side > 0) if (good or rnd.random() < 0.5) else (side < 0)
                self.db.x("INSERT INTO intel(event_id, at, data, score_json, extra_json) VALUES(?,?,?,?,?)",
                          (f"{good}{i}", float(i), json.dumps({"impatto_casa": side, "impatto_gol": 0, "fiducia": 0.8}),
                           json.dumps({"h": 2, "a": 0} if win else {"h": 0, "a": 2}), json.dumps({"lh": 1.3, "la": 1.3})))
            return learning.intel_calibration(self.db)["scale"]
        self.assertGreater(scale(True), 0.7)
        self.assertNotIn("non stanno battendo", learning.intel_calibration(self.db)["prompt_note"])
        self.assertLess(scale(False), 0.3)

    def test_bruno_e_marco_giocano_con_un_vantaggio_vero_sul_prezzo(self):
        from schedine.strategies.ottimali import Bruno
        from schedine.strategies.seri import Marco
        ko = (datetime.now(timezone.utc) + timedelta(hours=9)).strftime("%Y-%m-%dT%H:%M:00Z")

        def slips(bot, price):
            cands = []
            for i in range(2):
                ev = {"id": f"e{i}", "provider": "sim", "sport": "soccer", "league_key": "730", "league": "Serie A", "country": "Italia",
                      "home": f"C{i}", "away": f"O{i}", "kickoff": ko, "odds": {}, "extra": {"oa_age_h": 3.0}}
                cands.append(base.Candidate(ev, "1X2", "1", {"Pinnacle": 1.95, "Bet365": price}, 0.5, sharp=0.5, sharp_src="Pinnacle"))
            return bot.make_slips(cands, 1000.0, random.Random(1), set(), {"left": 3, "dossiers": {}, "profiles": {}, "by_event": {}})
        for bot in (Bruno(), Marco()):
            self.assertTrue(slips(bot, 2.02), bot.name)       # +1% sul prezzo giusto
            self.assertEqual(slips(bot, 2.00), [], bot.name)  # prezzo giusto ma nessun vantaggio

    def test_andrea_gioca_anche_se_le_notizie_pesano_poco(self):
        from schedine.strategies.seri import Andrea
        ko = (datetime.now(timezone.utc) + timedelta(hours=9)).strftime("%Y-%m-%dT%H:%M:00Z")
        cands, intel = [], {}
        for i in range(3):
            ev = {"id": f"e{i}", "provider": "sim", "sport": "soccer", "league_key": "730", "league": "Serie A", "country": "Italia",
                  "home": f"C{i}", "away": f"O{i}", "kickoff": ko, "odds": {}, "extra": {"lh": 1.5, "la": 1.1}}
            cands.append(base.Candidate(ev, "1X2", "1", {"Bet365": 2.15}, 0.47))
            intel[ev["id"]] = {"fiducia": 0.9, "impatto_casa": 9, "impatto_gol": 0, "assenze_ospite": ["Rossi"]}
        ctx = {"left": 2, "intel": intel, "dossiers": {}, "profiles": {}, "intel_cal": {"scale": 0.05}, "by_event": {}}
        slips = Andrea().make_slips(cands, 1000.0, random.Random(1), set(), ctx)
        self.assertTrue(slips)


class TestBancoDiProva(unittest.TestCase):
    def test_peso_ottimale(self):
        rnd = random.Random(2)
        m, items = {"1": 0.4, "X": 0.3, "2": 0.3}, []
        for _ in range(4000):
            q = rnd.choice(({"1": 0.6, "X": 0.2, "2": 0.2}, {"1": 0.2, "X": 0.4, "2": 0.4}))
            items.append((m, q, rnd.choices(["1", "X", "2"], [q["1"], q["X"], q["2"]])[0]))
        w, se = banco_prova.best_weight(items)
        self.assertAlmostEqual(w, 1.0, delta=4 * se)
        self.assertLess(se, 0.1)

    def test_legge_il_modello_vero_senza_database(self):
        rnd, rows = random.Random(4), []
        day = datetime.now(timezone.utc).date() - timedelta(days=200)
        for i in range(190):
            h, a = rnd.sample("ABCDEFGHIJ", 2)
            rows.append({"day": (day + timedelta(days=i)).isoformat(), "league_key": "I1", "home_id": h, "away_id": a,
                         "hg": rnd.randint(0, 3), "ag": rnd.randint(0, 2), "xg_h": 1.2, "xg_a": 0.9})
        rt = Ratings(banco_prova._Rows(rows))
        lam = rt.predict({"league_key": "I1", "extra": {"home_id": "A", "away_id": "B"}})
        self.assertAlmostEqual(sum(markets.market_probabilities(*lam)["1X2"].values()), 1.0, places=6)


if __name__ == "__main__":
    unittest.main()
