"""Gli agenti rispondono a TUTTI i tag: nei commenti, nei post e nelle condivisioni, anche '@Nome' scritto a mano."""
import os
import random
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import social  # noqa: E402
from schedine.engine import Engine  # noqa: E402

UID = "11111111-2222-3333-4444-555555555555"


def _ago(minutes):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()


class TestCalledBots(unittest.TestCase):
    def test_tag_veri_e_scritti_a_mano(self):
        bots = list(social.PERSONAS)
        a, b, c = bots[0], bots[1], bots[2]
        txt = f"ciao @[{social.NAMES[a]}]({a}) e @{social.NAMES[b].lower()}, che ne dite?"
        self.assertEqual(social._called_bots(txt, bots), [a, b])
        self.assertNotIn(c, social._called_bots(txt, bots))
        # il nome senza @ non e' un tag
        self.assertEqual(social._called_bots(f"secondo {social.NAMES[c]} vince", bots), [])

    def test_nessun_tetto_al_numero_di_tag(self):
        bots = list(social.PERSONAS)[:6]
        txt = " ".join(f"@[{social.NAMES[b]}]({b})" for b in bots)
        self.assertEqual(social._called_bots(txt, bots), bots)


class TestUpdateRispondeATuttiITag(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        path = os.path.join(self.dir, "t.db")
        eng = Engine({"mode": "sim", "db_path": path, "seed": 1, "start_bankroll": 1000})  # crea gli agenti
        self.db = eng.db
        self.bots = [r["id"] for r in self.db.q("SELECT id FROM bots") if r["id"] in social.PERSONAS]

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.dir, ignore_errors=True)

    def _run(self, tables):
        prompts = []

        def fake_sb(path, on_err=None):
            for name, rows in tables.items():
                if path.startswith(name + "?"):
                    return rows
            return [] if on_err is None else on_err

        def fake_gemini(prompt, *a, **k):
            prompts.append(prompt)
            return {"testi": []}, None

        with mock.patch.object(social, "_sb", fake_sb), mock.patch.object(social, "gemini_json", fake_gemini), \
                mock.patch.object(social, "_live_scores", lambda: {}), \
                mock.patch.object(social, "_latency_ok", lambda *a, **k: True):
            social.update(self.db, budget_s=60, rng=random.Random(1), sync_mem=False)
        return "\n".join(prompts)

    def test_condivisione_con_tag(self):
        tagged = self.bots[:4]
        body = "guardate qui " + " ".join(f"@[{social.NAMES[b]}]({b})" for b in tagged)
        txt = self._run({"social_shares": [{"id": 7, "post_key": "upd:1", "user_id": UID, "body": body,
                                            "created_at": _ago(30), "username": "Mario"}]})
        for b in tagged:
            self.assertIn(f"COMMENTO di {social.NAMES[b]} sotto il post che la persona iscritta", txt)

    def test_post_con_cinque_tag_e_uno_scritto_a_mano(self):
        tagged = self.bots[:5]
        body = " ".join(f"@[{social.NAMES[b]}]({b})" for b in tagged[:4]) + f" e @{social.NAMES[tagged[4]]}"
        txt = self._run({"user_posts": [{"id": 3, "user_id": UID, "body": body, "created_at": _ago(30),
                                         "profiles": {"username": "Mario"}}]})
        for b in tagged:
            self.assertIn(f"COMMENTO di {social.NAMES[b]} al post della persona iscritta", txt)

    def test_commento_con_quattro_tag(self):
        tagged = self.bots[:4]
        body = "chi ha ragione? " + " ".join(f"@[{social.NAMES[b]}]({b})" for b in tagged)
        txt = self._run({"social_comments": [{"id": 9, "user_id": UID, "post_key": "upd:1", "parent_ref": None,
                                              "body": body, "created_at": _ago(30), "username": "Mario"}]})
        for b in tagged:
            self.assertIn(f"RISPOSTA di {social.NAMES[b]} alla persona iscritta", txt)


if __name__ == "__main__":
    unittest.main()
