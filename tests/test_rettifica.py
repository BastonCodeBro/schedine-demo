"""Rettifica dei risultati: partite vecchie non annullate alla cieca, 0-0 provvisori e saldi ricalcolati."""
import json
import pathlib
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from schedine.db import DB
from schedine.engine import Engine
from schedine.providers import espn

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)


def sb_event(eid, kick, h, a, status="STATUS_FULL_TIME", details=None):
    return {
        "id": eid, "date": kick.strftime("%Y-%m-%dT%H:%MZ"),
        "status": {"type": {"name": status, "completed": True}},
        "competitions": [{
            "competitors": [
                {"homeAway": "home", "score": str(h), "team": {"id": "10"}},
                {"homeAway": "away", "score": str(a), "team": {"id": "20"}},
            ],
            "details": details or [],
        }],
    }


def goal(team, minute):
    return {"scoringPlay": True, "team": {"id": team}, "clock": {"displayValue": f"{minute}'"},
            "athletesInvolved": [{"displayName": f"P{team}{minute}"}]}


class _Clock:
    name = "real"

    def now(self):
        return NOW


class TestRettifica(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = DB(pathlib.Path(self.tmp.name) / "t.db")
        self.db.x("INSERT INTO bots(id, name, description, bankroll, start_bankroll) VALUES('b','B','',1000,1000)")
        self.src = espn.EspnProvider(self.db, {})
        self.src.now = lambda: NOW
        self.engine = Engine.__new__(Engine)
        self.engine.db = self.db
        self.engine.provider = _Clock()

    def tearDown(self):
        self.db.conn.close()
        self.tmp.cleanup()

    def add_event(self, eid, kick, status="open", score=None):
        self.db.x("INSERT INTO events(id, provider, league, home, away, kickoff, status, score_json, extra_json) "
                  "VALUES(?,?,?,?,?,?,?,?,?)",
                  (f"espn-{eid}", "real", "L", "H", "A", kick.strftime("%Y-%m-%dT%H:%M:%SZ"), status,
                   json.dumps(score) if score else None, json.dumps({"espn_id": eid})))

    def add_slip(self, legs, stake=10.0, status="pending", payout=0.0):
        cur = self.db.conn.execute(
            "INSERT INTO slips(bot_id, created_at, stake, total_odds, status, payout) VALUES('b','x',?,?,?,?)",
            (stake, 1.0, status, payout))
        sid = cur.lastrowid
        for eid, mkt, sel, odds, st in legs:
            self.db.conn.execute(
                "INSERT INTO legs(slip_id, event_id, market, selection, odds, status) VALUES(?,?,?,?,?,?)",
                (sid, f"espn-{eid}", mkt, sel, odds, st))
        self.db.conn.commit()
        return sid

    def bankroll(self):
        return self.db.one("SELECT bankroll FROM bots WHERE id='b'")["bankroll"]

    def test_stale_event_gets_result_instead_of_cancel(self):
        kick = NOW - timedelta(days=6)
        self.add_event("401", kick)
        self.add_event("402", kick)  # non piu' sul calendario ESPN: si annulla
        board = [sb_event("401", kick, 2, 1, details=[goal("10", 10), goal("20", 50), goal("10", 80)])]
        with patch.object(self.src, "_scoreboard", return_value=board), \
             patch.object(self.src, "collect_results"), patch.object(self.src, "recheck"):
            self.src.resolve()
        e1 = self.db.one("SELECT status, score_json FROM events WHERE id='espn-401'")
        self.assertEqual(e1["status"], "finished")
        self.assertEqual(json.loads(e1["score_json"])["h"], 2)
        self.assertEqual(self.db.one("SELECT status FROM events WHERE id='espn-402'")["status"], "cancelled")

    def test_provisional_nil_waits(self):
        kick = NOW - timedelta(hours=3)
        self.add_event("403", kick)
        with patch.object(self.src, "_scoreboard", return_value=[sb_event("403", kick, 0, 0)]), \
             patch.object(self.src, "collect_results"), patch.object(self.src, "recheck"):
            self.src.resolve()
        self.assertEqual(self.db.one("SELECT status FROM events WHERE id='espn-403'")["status"], "open")

    def test_recheck_fixes_score_and_bankroll(self):
        kick = NOW - timedelta(days=1)
        # salvata 0-0 (provvisorio), poi ESPN la corregge in 0-3
        self.add_event("404", kick, status="finished", score={"h": 0, "a": 0, "hth": 0, "hta": 0, "scorers": []})
        # annullata per errore, ESPN la da' finita 2-1
        self.add_event("405", kick, status="cancelled")
        self.add_event("406", kick, status="finished", score={"h": 1, "a": 0, "hth": None, "hta": None, "scorers": None})
        x_won = self.add_slip([("404", "1X2", "X", 3.0, "won")], status="won", payout=30.0)
        void_slip = self.add_slip([("405", "1X2", "1", 2.0, "void"), ("406", "1X2", "1", 1.5, "won")],
                                  status="won", payout=15.0)
        self.db.x("UPDATE bots SET bankroll=1000+30+15-20 WHERE id='b'")
        before = self.bankroll()
        board = [
            sb_event("404", kick, 0, 3),
            sb_event("405", kick, 2, 1, details=[goal("10", 10), goal("20", 50), goal("10", 80)]),
            sb_event("406", kick, 1, 0),
        ]
        self.db.set_meta("rettifica_risultati_v1", "fatta")
        with patch.object(self.src, "_scoreboard", return_value=board):
            self.src.corrected = set()
            changed = self.src.recheck(NOW)
        self.assertEqual(changed, {"espn-404", "espn-405"})
        self.assertTrue(self.engine._resettle(changed))
        s1 = self.db.one("SELECT status, payout FROM slips WHERE id=?", (x_won,))
        s2 = self.db.one("SELECT status, payout FROM slips WHERE id=?", (void_slip,))
        self.assertEqual((s1["status"], s1["payout"]), ("lost", 0.0))
        self.assertEqual((s2["status"], s2["payout"]), ("won", 30.0))
        self.assertAlmostEqual(self.bankroll(), before - 30.0 + 15.0, places=2)
        # un secondo giro non cambia piu' nulla
        with patch.object(self.src, "_scoreboard", return_value=board):
            self.assertEqual(self.src.recheck(NOW), set())

    def test_reopened_combo_goes_back_pending(self):
        kick = NOW - timedelta(days=1)
        self.add_event("407", kick, status="finished", score={"h": 0, "a": 1, "hth": 0, "hta": 0, "scorers": []})
        self.add_event("408", NOW + timedelta(hours=5))
        sid = self.add_slip([("407", "1X2", "1", 2.0, "lost"), ("408", "1X2", "1", 2.0, "pending")], status="lost")
        self.db.x("UPDATE events SET score_json=? WHERE id='espn-407'",
                  (json.dumps({"h": 2, "a": 1, "hth": 1, "hta": 0, "scorers": []}),))
        self.engine._resettle({"espn-407"})
        s = self.db.one("SELECT status, payout, settled_at FROM slips WHERE id=?", (sid,))
        self.assertEqual((s["status"], s["payout"], s["settled_at"]), ("pending", 0.0, None))
        self.assertEqual(self.bankroll(), 1000)


if __name__ == "__main__":
    unittest.main()


class TestEsitoNetto(unittest.TestCase):
    """Vinta solo se il netto e' positivo: un sistema vinto in parte conta come persa."""

    def test_esito_sql(self):
        from schedine.db import ESITO_SQL
        tmp = tempfile.TemporaryDirectory()
        db = DB(pathlib.Path(tmp.name) / "e.db")
        rows = [("won", 10, 25.0), ("won", 20, 7.86), ("won", 10, 10.0), ("lost", 10, 0.0),
                ("void", 10, 10.0), ("pending", 10, 0.0)]
        for st, stake, pay in rows:
            db.x("INSERT INTO slips(bot_id, stake, total_odds, status, payout) VALUES('b',?,1,?,?)", (stake, st, pay))
        got = [r["e"] for r in db.q(f"SELECT {ESITO_SQL} AS e FROM slips ORDER BY id")]
        self.assertEqual(got, ["won", "lost", "void", "lost", "void", "pending"])
        db.conn.close()
        tmp.cleanup()
