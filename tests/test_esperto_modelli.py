"""Modelli forti col ragionamento giusto, lettura dell'Esperto, prezzo minimo delle giocate, dati compatti del sito."""
import datetime as dt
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
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from schedine import ai_agent, api, decision_agent, esperto, learning, model_rank  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.strategies import base  # noqa: E402

ROWS = [("Gemini Helium (Xhigh)", 55), ("Gemini Helium (High)", 50), ("Gemini Helium (Medium)", 40), ("Gemini Helium (Low)", 25),
        ("Gemini 4 Hydrogen (Xhigh)", 50), ("Gemini 4 Hydrogen (High)", 47), ("Gemini 4 Hydrogen (Medium)", 36)]


def _event(eid, hours=6, league="ita.1", provider="real", home="Alfa", away="Beta"):
    ko = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=hours)
    return {"id": eid, "provider": provider, "home": home, "away": away, "league": "Serie A", "league_key": league,
            "country": "Italia", "kickoff": ko.strftime("%Y-%m-%dT%H:%M:00Z"), "odds": {}, "extra": {}, "status": "open"}


def _cand(ev, market="1X2", sel="1", odds=2.0, prob=0.5, sharp=None):
    return base.Candidate(ev, market, sel, {"Bet365": odds}, prob, sharp=sharp)


class _WithDB(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "t.db"))
        self._mem = dict(model_rank._mem)

    def tearDown(self):
        model_rank._mem.clear()
        model_rank._mem.update(self._mem)
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def rank(self, rows=ROWS):
        model_rank._mem["aa"] = {"t": time.time(), "source": "aa", "version": "5.1", "rows": [
            {"name": n, "slug": "", "score": float(s), "tps": 200.0, "lat": 20.0} for n, s in rows]}


class TestClassificaModelli(_WithDB):
    def test_helium_riconosciuto_coi_due_nomi_e_per_livello(self):
        self.rank()
        for name in ("gemini-helium", "gemini-4-helium"):
            self.assertEqual([model_rank.gemini_score(name, effort=e)[0] for e in ("low", "medium", "high", "xhigh", None)],
                             [25.0, 40.0, 50.0, 55.0, 55.0])
        # livello che la classifica non ha misurato: vale il piu' vicino sotto
        self.assertEqual(model_rank.gemini_score("gemini-4-hydrogen", effort="low")[0], 36.0)
        # una generazione diversa non prende il voto della vecchia
        self.assertNotEqual(model_rank.gemini_score("gemini-5-hydrogen")[2], "aa")

    def test_modelli_gratuiti_usciti_dalla_classifica_usano_il_voto_salvato(self):
        self.rank()
        s, _, src = model_rank.score("z-ai/glm-5.3:free")
        self.assertEqual((s, src), (float(model_rank.STATIC["GLM-5.3 Max"]), "aa-statico"))
        self.assertIsNone(model_rank.score("acme/sconosciuto-9b")[0])

    def test_nome_ufficiale_senza_numero_accettato_alias_e_doppioni_no(self):
        names = ["gemini-flash-latest", "gemini-pro-latest", "gemini-helium", "gemini-4-helium", "gemini-3.1-pro-preview", "gemini-3.8-flash"]
        self.assertEqual(ai_agent._filter_text_gemini(names), ["gemini-helium", "gemini-3.8-flash"])
        self.assertEqual(ai_agent._filter_text_gemini(["gemini-4-helium"]), ["gemini-4-helium"])
        self.assertGreaterEqual(ai_agent._version("gemini-helium"), (3, 8))  # usa la Interactions API
        self.assertEqual(ai_agent._version("gemini-flash-latest"), (0, 0))

    def test_ultimo_modello_col_nome_vecchio_non_si_prova_due_volte(self):
        self.rank()
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-helium", "gemini-4-helium", "gemini-3.8-flash"]):
            cands = ai_agent._candidate_models("k", "", "gemini-4-helium", role="sofia", db=self.db)
        self.assertEqual(cands, ["gemini-helium", "gemini-3.8-flash"])

    def test_livello_di_ragionamento_per_compito_e_ordine(self):
        self.rank()
        seen = {}

        def fake(key, model, prompt, **kw):
            seen[model] = kw["thinking_level"]
            return {"ok": 1}

        names = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash"]
        for role, level in (("sofia", "high"), ("esperto", "high"), ("intel", "medium")):
            with mock.patch("schedine.ai_agent._list_models", return_value=names), \
                    mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake), \
                    mock.patch("schedine.model_rank.external_models", return_value=[]), \
                    mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
                _, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, role=role)
            self.assertEqual((used, seen[used]), ("gemini-helium", level), role)
        q = self.db.get_meta("llm_quota")
        self.assertEqual((q["used"], q["sofia"], q["esperto"]),
                         ({"gemini-helium": 3}, {"gemini-helium": 1}, {"gemini-helium": 1}))

    def test_scorte_di_sofia_ed_esperto(self):
        noon = dt.datetime.now(ZoneInfo("America/Los_Angeles")).replace(hour=12, minute=0).timestamp()
        q = {"used": {"gemini-helium": 8}, "sofia": {}, "esperto": {}, "limits": {}}
        # 20 al giorno: 8 a Sofia, 4 all'Esperto, 8 alle notizie
        self.assertFalse(ai_agent._quota_allows(q, "gemini-helium", "intel", 50.0, True, now=noon))
        self.assertTrue(ai_agent._quota_allows(q, "gemini-helium", "esperto", 50.0, True, now=noon))
        q["used"]["gemini-helium"] = 12
        self.assertFalse(ai_agent._quota_allows(q, "gemini-helium", "esperto", 50.0, True, now=noon))
        self.assertTrue(ai_agent._quota_allows(q, "gemini-helium", "sofia", 50.0, True, now=noon))
        # 3.8 Flash: tre richieste restano a Sofia per quando i modelli forti non rispondono
        q = {"used": {"gemini-3.8-flash": 17}, "sofia": {}, "limits": {}}
        self.assertFalse(ai_agent._quota_allows(q, "gemini-3.8-flash", "intel", 28.0, False, now=noon))
        self.assertTrue(ai_agent._quota_allows(q, "gemini-3.8-flash", "sofia", 28.0, False, now=noon))

    def _overload(self, outcomes, role="sofia", names=("gemini-helium", "gemini-4-hydrogen")):
        """Chiama gemini_json con esiti finti: True = risponde, False = 503. Restituisce (modello, [(modello, livello)])."""
        calls = []

        def fake(key, model, prompt, **kw):
            calls.append((model, kw["thinking_level"]))
            if outcomes.get(model, [False]).pop(0) if outcomes.get(model) else False:
                return {"ok": 1}
            raise urllib.error.HTTPError("u", 503, "x", {}, io.BytesIO(b'{"error":{"message":"high demand"}}'))

        with mock.patch("schedine.ai_agent._list_models", return_value=list(names)), \
                mock.patch("schedine.ai_agent._call_gemini_model", side_effect=fake), \
                mock.patch("schedine.model_rank.external_models", return_value=[]), \
                mock.patch("schedine.ai_agent.time.sleep"), \
                mock.patch("schedine.usage.report_cooldown"), \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            data, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, role=role)
        return (used if data else None), calls

    def test_sovraccarico_secondo_tentativo_piu_leggero_e_quota_scalata(self):
        self.rank()
        used, calls = self._overload({"gemini-helium": [False, True]})
        self.assertEqual((used, calls), ("gemini-helium", [("gemini-helium", "high"), ("gemini-helium", "medium")]))
        q = self.db.get_meta("llm_quota")
        self.assertEqual((q["used"], q["sofia"]), ({"gemini-helium": 2}, {"gemini-helium": 1}))  # il rifiuto scala la quota

    def test_modello_che_non_risponde_mai_si_prova_di_rado(self):
        self.rank()
        day = time.strftime("%Y-%m-%d", time.gmtime())
        self.db.set_meta("ai_strikes_day", day)
        self.db.set_meta("ai_err_strikes", {"gemini-4-hydrogen": 5})
        used, calls = self._overload({})
        self.assertIsNone(used)
        # Helium si riprova subito, Hydrogen (nessuna risposta da giorni) una volta sola
        self.assertEqual([m for m, _ in calls], ["gemini-helium"] * 2 + ["gemini-4-hydrogen"])
        # al giro dopo la pausa vale per Hydrogen anche con Sofia, per Helium no
        _, calls = self._overload({"gemini-helium": [False, False]})
        self.assertEqual({m for m, _ in calls}, {"gemini-helium"})

    def test_attese_di_sofia_sempre_piu_lunghe(self):
        cands = [_cand(_event(f"e{i}"), odds=2.0, prob=0.5) for i in range(3)]
        waits = []
        for _ in range(4):
            self.db.set_meta("ai_next_call", 0)
            with mock.patch("schedine.ai_agent.gemini_json", return_value=(None, "503")):
                ai_agent.ask_gemini(cands, 1000.0, set(), {"db": self.db, "left": 3, "cfg": {"gemini_api_key": "k"}, "profiles": {}})
            waits.append(round((self.db.get_meta("ai_next_call") - time.time()) / 60))
        self.assertEqual(waits, [10, 25, 55, 55])

    def test_modello_esterno_che_non_risponde_va_in_fondo(self):
        self.rank()
        self.db.set_meta("ai_err_strikes", {"nvidia:moonshotai/kimi-k3.1-pro": 2})
        self.db.set_meta("ai_strikes_day", time.strftime("%Y-%m-%d", time.gmtime()))
        ext = [{"provider": "nvidia", "base": "https://x", "env": "NVIDIA_API_KEY", "model": "moonshotai/kimi-k3.1-pro",
                "score": 60.0, "tps": 10.0, "source": "aa"}]
        with mock.patch("schedine.ai_agent._list_models", return_value=["gemini-helium"]), \
                mock.patch("schedine.ai_agent._call_gemini_model", return_value={"ok": 1}), \
                mock.patch("schedine.model_rank.external_models", return_value=ext), \
                mock.patch("schedine.ai_agent._try_external") as ext_m, \
                mock.patch("schedine.usage.gemini_cooldowns", return_value={}):
            _, used = ai_agent.gemini_json("p", self.db, cfg={"gemini_api_key": "k"}, role="sofia")
        self.assertEqual(used, "gemini-helium")
        ext_m.assert_not_called()


ITEM = {"id": "M1", "p1": 0.5, "px": 0.27, "p2": 0.23, "over15": 0.75, "over25": 0.52, "over35": 0.3, "goal": 0.55,
        "casa_segna": 0.8, "ospite_segna": 0.65, "evita": ["1X2:2", "OU2.5:Over", "SCORER:Pippo"], "motivo": "Casa in forma"}


class TestEsperto(_WithDB):
    def _decision(self, eid):
        one = {"1": 0.4, "X": 0.3, "2": 0.3}
        view = {"probs": {"1X2": one, "OU2.5": {"Over": 0.5, "Under": 0.5}}, "conf": {"1X2": 0.4}, "checks": None, "h": "x"}
        rec = {"model": "gemini-decision-2", "probs": view["probs"], "views": {"full": view}}
        self.db.x("INSERT INTO decisions(event_id, at, model, input_tokens, data, score_json, home, away, league, kickoff) "
                  "VALUES(?,?,?,?,?,?,?,?,?,?)", (eid, 1.0, "gemini-decision-2", 0, json.dumps(rec), None, "", "", "", ""))
        return dict(rec, at=1.0)

    def test_parse_controlla_i_numeri(self):
        v = esperto.parse(ITEM)
        self.assertAlmostEqual(sum(v["probs"]["1X2"].values()), 1.0, places=3)
        self.assertEqual(v["evita"], ["1X2:2", "OU2.5:Over"])
        self.assertIsNotNone(esperto.parse({**ITEM, "p1": 50, "px": 27, "p2": 23}))       # percentuali
        self.assertIsNone(esperto.parse({**ITEM, "p1": 0.9}))                              # non fanno 1
        self.assertIsNone(esperto.parse({**ITEM, "over25": 0.8}))                          # Over 2.5 > Over 1.5
        self.assertIsNone(esperto.parse({**ITEM, "px": None}))

    def test_update_salva_la_lettura_e_non_richiama_subito(self):
        evs = [_event(f"e{i}") for i in range(3)]
        decs = {e["id"]: self._decision(e["id"]) for e in evs}
        answer = {"partite": [{**ITEM, "id": f"M{i}"} for i in (1, 2, 3, 9)] + ["rotto"]}
        with mock.patch("schedine.ai_agent.gemini_json", return_value=(answer, "gemini-helium")) as g:
            out = esperto.update(self.db, evs, {"gemini_api_key": "k"}, decs)
            esperto.update(self.db, evs, {"gemini_api_key": "k"}, out)
        g.assert_called_once()
        self.assertEqual(g.call_args.kwargs["role"], "esperto")
        self.assertNotIn("odds", g.call_args.args[0].split("=== MATCH")[1].lower())  # le quote non si mostrano
        rec = json.loads(self.db.one("SELECT data FROM decisions WHERE event_id='e1'")["data"])
        self.assertEqual(rec["views"]["esperto"]["model"], "gemini-helium")
        self.assertNotIn("at", rec)
        self.assertGreater(rec["probs"]["1X2"]["1"], 0.4)  # la media si sposta verso l'Esperto
        self.assertLess(rec["probs"]["1X2"]["1"], 0.5)
        self.assertEqual(out["e1"]["probs"], rec["probs"])

    def test_senza_modello_forte_non_cambia_niente(self):
        evs = [_event(f"e{i}") for i in range(3)]
        decs = {e["id"]: self._decision(e["id"]) for e in evs}
        with mock.patch("schedine.ai_agent.gemini_json", return_value=(None, "503")):
            self.assertIs(esperto.update(self.db, evs, {"gemini_api_key": "k"}, decs), decs)
        self.assertGreater(self.db.get_meta("esperto_next"), time.time() + 3000)
        # poco tempo rimasto nel giro: non si parte nemmeno
        self.db.set_meta("esperto_next", 0)
        with mock.patch("schedine.ai_agent.gemini_json") as g:
            esperto.update(self.db, evs, {"gemini_api_key": "k"}, decs, deadline=time.time() + 300)
        g.assert_not_called()

    def test_veto_e_autospegnimento(self):
        ev = _event("e1")
        ctx = {"decisions": {"e1": {"views": {"esperto": {**esperto.parse(ITEM), "at": time.time()}}}}, "decision_cal": {}}
        self.assertEqual(esperto.veto(_cand(ev, sel="2", prob=0.2, odds=5.0), ctx), "esito da evitare")
        self.assertIsNotNone(esperto.veto(_cand(ev, sel="1", prob=0.66, odds=1.5), ctx))   # 50% contro 66%
        self.assertIsNone(esperto.veto(_cand(ev, sel="1", prob=0.55, odds=1.8), ctx))
        self.assertIsNone(esperto.veto(_cand(_event("altro"), sel="1", prob=0.9, odds=1.1), ctx))
        ctx["decision_cal"] = {"brier_market": 0.60, "views": {"esperto": {"n": 200, "brier_calibrated": 0.66}}}
        self.assertIsNone(esperto.veto(_cand(ev, sel="2", prob=0.2, odds=5.0), ctx))
        # il veto vale per tutti gli agenti, prima del Gatekeeper
        ctx.update(db=self.db, has_gemini=True, decision_cal={})
        items = [_cand(ev, sel="2", prob=0.2, odds=5.0), _cand(ev, sel="1", prob=0.5)]
        with mock.patch("schedine.decision_agent.verify_slip_legs", side_effect=lambda db, legs, **k: (legs, [])):
            self.assertEqual([c.sel for c in base._gatekeep(items, lambda c: c, ctx)], ["1"])

    def test_la_rivalutazione_conserva_la_lettura(self):
        view = {**esperto.parse(ITEM), "at": time.time(), "model": "gemini-helium"}
        rec = decision_agent._record(_event("e1"), {}, {"full": view, "esperto": {**view, "reused": True}}, "gemini-decision-2")
        self.assertEqual(rec["views"]["esperto"]["evita"], view["evita"])
        self.assertTrue(esperto.fresh_view(rec["views"]["esperto"]))
        self.assertFalse(esperto.fresh_view({**view, "at": time.time() - esperto.KEEP - 5}))
        self.assertIn("SCONSIGLIATO", esperto.menu_line(rec))
        self.assertEqual(esperto.menu_line({}), "")


class TestGiocate(_WithDB):
    def test_prezzo_minimo(self):
        ev = _event("e1")
        self.assertTrue(base.price_ok("decision", _cand(ev, odds=2.0, prob=0.5)))
        self.assertFalse(base.price_ok("decision", _cand(ev, odds=1.9, prob=0.5)))
        self.assertFalse(base.price_ok("decision", _cand(ev, odds=2.0, prob=0.52, sharp=0.48)))  # conta il prezzo sharp
        self.assertTrue(base.price_ok("nonna", _cand(ev, odds=1.5, prob=0.5)))                    # i personaggi non hanno limite qui
        self.assertTrue(base.price_ok("decision", _cand(_event("s", provider="sim"), odds=1.5, prob=0.5)))

    def test_niente_triple_secche(self):
        def slip(odds):
            legs = [_cand(_event(f"e{i}"), odds=o, prob=1 / o) for i, o in enumerate(odds)]
            return base._short_combo(1000, 0.02, legs, lambda c: c, lambda c: 1.0, "motivo", "Prova")
        s3 = slip([1.8, 1.9, 2.0])
        self.assertEqual((len(s3[1]), s3[3]["code"] if "code" in s3[3] else "2/3"), (3, "2/3"))
        s2 = slip([1.4, 1.5, 1.5])
        self.assertEqual((len(s2[1]), s2[3]), (2, None))
        self.assertIn("Doppia Prova", s2[2])

    def _ask(self, answer, cands):
        ctx = {"db": self.db, "left": 3, "cfg": {"gemini_api_key": "k"}, "profiles": {}}
        with mock.patch("schedine.ai_agent.gemini_json", return_value=(answer, "gemini-helium")) as g:
            out = ai_agent.ask_gemini(cands, 1000.0, set(), ctx)
        return out, g, self.db.get_meta("ai_status")

    def test_sofia_spiega_cosa_scarta_e_tollera_le_maiuscole(self):
        cands = [_cand(_event(f"e{i}", hours=5 + i), odds=2.0, prob=0.5) for i in range(3)]
        cands += [_cand(_event("caro", hours=9), odds=1.7, prob=0.5)]  # prezzo del 15% sotto il giusto: fuori dal menu
        picks = [{"partita": "p1", "mercato": "1x2", "esito": "1"}, {"partita": "P2", "mercato": "1X2:1", "esito": ""},
                 {"partita": "P9", "mercato": "1X2", "esito": "1"}]
        out, g, status = self._ask({"schedine": [{"tipo": "multipla", "puntata_pct": 2, "selezioni": picks, "motivazione": "ok"}]}, cands)
        self.assertNotIn("@1.70", g.call_args.args[0])
        self.assertEqual([len(s[1]) for s in out], [2], status)
        self.assertIn("1 fuori dal menu", status)

    def test_sofia_zero_schedine_spiegato(self):
        cands = [_cand(_event(f"e{i}"), odds=2.0, prob=0.5) for i in range(3)]
        out, _, status = self._ask({"schedine": []}, cands)
        self.assertEqual(out, [])
        self.assertIn("non ha trovato giocate convincenti", status)

    def test_quadrupla_secca_diventa_sistema(self):
        cands = [_cand(_event(f"e{i}"), odds=2.0, prob=0.5) for i in range(4)]
        picks = [{"partita": f"P{i}", "mercato": "1X2", "esito": "1"} for i in range(1, 5)]
        out, _, status = self._ask({"schedine": [{"tipo": "multipla", "sistema": "multipla", "selezioni": picks}]}, cands)
        self.assertEqual(len(out), 1, status)
        self.assertIsNotNone(out[0][3])


class TestCalibrazione(_WithDB):
    def test_peso_imparato_dai_risultati(self):
        rng = random.Random(5)
        for bravo in (True, False):
            samples, oos = [], []
            for _ in range(1500):
                p = rng.uniform(0.3, 0.7)
                over = rng.random() < p
                mk = min(0.95, max(0.05, p + rng.uniform(-0.15, 0.15)))
                q = p if bravo else rng.uniform(0.2, 0.8)
                samples.append(({"market_snap": {"OU2.5": {"Over": mk, "Under": 1 - mk}}}, {"1X2": "1", "OU2.5": over}))
                oos.append({"OU2.5": {"Over": q, "Under": 1 - q}})
            w = learning._blend_weights(samples, oos)
            self.assertEqual(w["1X2"], learning.BLEND_PRIOR)  # nessun dato: resta il peso prudente
            if bravo:
                self.assertEqual(w["OU2.5"], learning.BLEND_MAX)
            else:
                self.assertLess(w["OU2.5"], 0.15)

    def test_calcolo_salvato_riusato_finche_i_dati_cambiano_poco(self):
        learning._save_calc(self.db, "k", 1000, 5.0, {"n": 1}, "m")
        self.assertEqual(learning._saved_calc(self.db, "k", 1000, 5.0, "m"), {"n": 1})
        self.assertEqual(learning._saved_calc(self.db, "k", 1005, 6.0, "m"), {"n": 1})
        self.assertIsNone(learning._saved_calc(self.db, "k", 1020, 6.0, "m"))
        self.assertIsNone(learning._saved_calc(self.db, "k", 1000, 5.0, "altro"))


class TestDatiCompatti(unittest.TestCase):
    def test_grafico_uguale_con_meno_punti(self):
        rows = [{"ts": i, "equity": v} for i, v in enumerate([10, 10, 10, 10, 12, 12, 12, 9, 9, 9, 9])]
        pts = [(r["ts"], r["equity"]) for r in api._history_points(rows)]
        self.assertEqual(pts, [(0, 10), (3, 10), (4, 12), (6, 12), (7, 9), (10, 9)])
        self.assertEqual(api._history_points([]), [])
        many = [{"ts": i, "equity": i} for i in range(5000)]
        out = api._history_points(many)
        self.assertLessEqual(len(out), 401)
        self.assertEqual(out[-1]["ts"], 4999)

    def test_schedine_ricomposte_identiche(self):
        base_leg = {"event_id": "e1", "market": "1X2", "odds": 2.0, **{k: f"v-{k}" for k in api._LEG_MATCH_KEYS}}
        other = {k: v for k, v in base_leg.items() if k != api._LEG_MATCH_KEYS[-1]}
        other[api._LEG_MATCH_KEYS[0]] = "diverso"
        sl = [{"id": 1, "legs": [dict(base_leg)]}, {"id": 2, "legs": [other]}]
        c = api.compact_slips(sl)
        back = []
        for s in c["slips"]:
            legs = []
            for lg in s["legs"]:
                full = {**c["events"][lg["event_id"]], **{k: v for k, v in lg.items() if k != "_no"}}
                for k in lg.get("_no") or ():
                    full.pop(k)
                legs.append(full)
            back.append({**s, "legs": legs})
        self.assertEqual(back, sl)
        self.assertLess(len(json.dumps(c["slips"][0])), len(json.dumps(sl[0])))


if __name__ == "__main__":
    unittest.main()
