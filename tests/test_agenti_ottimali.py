"""Test di Bruno (solo singole), Vera (schedina ottimale) e del torneo dei modelli che Vera usa.

    python -m unittest discover -s tests -v
"""
import json
import math
import os
import random
import shutil
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import learning  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.strategies import build_candidates  # noqa: E402
from schedine.strategies.ottimali import Bruno, Vera  # noqa: E402


def _event(eid, pin, soft):
    """Partita simulata: quote Pinnacle (prezzo giusto) e di un bookmaker 'morbido' sull'1X2."""
    return {"id": eid, "home": f"Casa {eid}", "away": f"Ospite {eid}", "provider": "sim", "league_key": "sim",
            "kickoff": "2026-12-02T20:00", "extra": {},
            "odds": {"1X2": {s: {"Pinnacle": pin[i], "BookSoft": soft[i], "BookTre": pin[i] * 0.97}
                             for i, s in enumerate(("1", "X", "2"))}}}


class _TmpDB:
    def __enter__(self):
        self.dir = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.dir, "t.db"))
        return self.db

    def __exit__(self, *a):
        self.db.conn.close()
        shutil.rmtree(self.dir, ignore_errors=True)


def _fill_decisions(db, n, rng):
    """Partite refertate: il Decision Model conosce la probabilita' vera, il mercato la vede con rumore."""
    rows = []
    for i in range(n):
        p1 = rng.uniform(0.2, 0.65)
        px = rng.uniform(0.2, 0.3)
        p2 = max(0.05, 1 - p1 - px)
        tot = p1 + px + p2
        true = {"1": p1 / tot, "X": px / tot, "2": p2 / tot}
        noisy = {k: max(0.03, v + rng.uniform(-0.12, 0.12)) for k, v in true.items()}
        nt = sum(noisy.values())
        noisy = {k: v / nt for k, v in noisy.items()}
        r = rng.random()
        h, a = (2, 0) if r < true["1"] else ((1, 1) if r < true["1"] + true["X"] else (0, 1))
        data = {"probs": {"1X2": true}, "market_snap": {"1X2": noisy}, "model_snap": {"1X2": noisy}}
        rows.append((f"e{i}", float(i), "test", 0, json.dumps(data), json.dumps({"h": h, "a": a}), "", "", "", ""))
    db.conn.executemany("INSERT INTO decisions VALUES(?,?,?,?,?,?,?,?,?,?)", rows)
    db.conn.commit()


class TestTorneoModelli(unittest.TestCase):
    def test_pochi_dati_usa_il_mercato(self):
        with _TmpDB() as db:
            _fill_decisions(db, 10, random.Random(1))
            t = learning.model_tournament(db)
            self.assertEqual(tuple(t["weights"]), (1.0, 0.0, 0.0))

    def test_vince_il_modello_che_sbaglia_meno(self):
        with _TmpDB() as db:
            _fill_decisions(db, 400, random.Random(7))
            t = learning.model_tournament(db)
            self.assertEqual(t["samples"], 400)
            self.assertGreater(t["weights"][1], 0.0, t)  # il Decision Model (che conosce il vero) entra nel modello
            self.assertLess(t["logloss_best"], t["logloss_market"])
            lls = [x["logloss"] for x in t["ranking"]]
            self.assertEqual(lls, sorted(lls))

    def test_miscela_rinormalizza_le_fonti_mancanti(self):
        self.assertAlmostEqual(learning.mix_probs((0.7, 0.3, 0.0), 0.5, None, None), 0.5)
        self.assertAlmostEqual(learning.mix_probs((0.5, 0.5, 0.0), 0.4, 0.6, None), 0.5)
        self.assertIsNone(learning.mix_probs((0.0, 1.0, 0.0), 0.4, None, None))


class TestBrunoEVera(unittest.TestCase):
    def setUp(self):
        # partite con una quota "morbida" piu' alta del prezzo giusto sulla vittoria di casa
        self.events = [_event(f"p{i}", (2.0, 3.5, 4.0), (2.25 + 0.03 * i, 3.3, 3.8)) for i in range(4)]
        self.events.append(_event("eq", (2.6, 3.2, 2.8), (2.55, 3.1, 2.75)))  # nessun valore: non va giocata
        self.cands = build_candidates(self.events)

    def test_bruno_gioca_solo_singole_con_valore(self):
        slips = Bruno().make_slips(self.cands, 1000.0, random.Random(0), set(), {"left": 5, "oa_age_h": 1})
        self.assertTrue(slips)
        eids = set()
        for stake, legs, note, sys_spec in slips:
            self.assertEqual(len(legs), 1)
            self.assertIsNone(sys_spec)
            self.assertLessEqual(stake, 20.0)
            c = legs[0]
            self.assertNotEqual(c.event["id"], "eq")
            self.assertGreater(c.sharp * c.odds, 1.0)  # quota sopra il prezzo giusto
            self.assertNotIn(c.event["id"], eids)
            eids.add(c.event["id"])
            self.assertTrue(note.startswith("Singola"))

    def test_bruno_rispetta_le_partite_gia_giocate(self):
        used = {e["id"] for e in self.events}
        self.assertEqual(Bruno().make_slips(self.cands, 1000.0, random.Random(0), used, {"left": 5}), [])

    def test_vera_schedine_corte_e_probabili(self):
        with _TmpDB() as db:
            slips = Vera().make_slips(self.cands, 1000.0, random.Random(0), set(), {"left": 3, "db": db})
        self.assertTrue(slips)
        seen = set()
        for stake, legs, note, _sys in slips:
            self.assertTrue(1 <= len(legs) <= 3)
            p_win = math.prod(c.sharp for c in legs)
            self.assertGreaterEqual(p_win, Vera.MIN_WIN)
            self.assertGreater(p_win * math.prod(c.odds for c in legs), 1.0)
            self.assertLessEqual(stake, 30.0)
            ids = {c.event["id"] for c in legs}
            self.assertFalse(ids & seen)
            seen |= ids
            self.assertIn("ottimale", note)


if __name__ == "__main__":
    unittest.main()
