"""Test automatici per le funzionalita' del Feature Pack v3."""
import json
import os
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone

from schedine import api, dossier, health, model, webassets
from schedine.db import DB
from schedine.engine import Engine
from schedine.markets import EST_BOOK
from schedine.providers import espn


class TestFeaturePackV3(unittest.TestCase):
    def test_model_xg_blend_and_sentinel(self):
        """Il blend 55% gol / 45% xG modifica le forze d'attacco; il sentinel -1.0 viene ignorato."""
        base_rows = []
        teams = [f"t{i}" for i in range(10)]
        d0 = date(2026, 9, 1)
        idx = 0
        for r in range(12):
            for i in range(0, 10, 2):
                h, a = teams[(i + r) % 10], teams[(i + 1 + r) % 10]
                if h == a:
                    a = teams[(i + 2 + r) % 10]
                base_rows.append({
                    "day": (d0 + timedelta(days=idx % 45)).isoformat(),
                    "league_key": "730",
                    "home_id": h,
                    "away_id": a,
                    "hg": 1,
                    "ag": 1,
                })
                idx += 1
        fit_goals = model.fit_league(base_rows, today=date(2026, 11, 15))
        self.assertIsNotNone(fit_goals)

        # Con xG molto alti per t0 in casa/trasferta, il suo attacco deve crescere
        xg_rows = []
        for row in base_rows:
            rc = dict(row)
            rc["xg_h"] = 4.0 if row["home_id"] == "t0" else 0.8
            rc["xg_a"] = 4.0 if row["away_id"] == "t0" else 0.8
            xg_rows.append(rc)
        fit_xg = model.fit_league(xg_rows, today=date(2026, 11, 15))
        self.assertIsNotNone(fit_xg)
        self.assertGreater(fit_xg["teams"]["t0"][0], fit_goals["teams"]["t0"][0] + 0.25)

        # Sentinel -1.0 deve dare risultato identico ai soli gol
        sent_rows = [dict(r, xg_h=-1.0, xg_a=-1.0) for r in base_rows]
        fit_sent = model.fit_league(sent_rows, today=date(2026, 11, 15))
        self.assertAlmostEqual(fit_sent["teams"]["t0"][0], fit_goals["teams"]["t0"][0], places=6)

    def test_espn_extract_boxscore_and_lineups(self):
        summary = {
            "boxscore": {
                "teams": [
                    {
                        "homeAway": "home",
                        "statistics": [
                            {"name": "expectedGoals", "displayValue": "1.84"},
                            {"name": "shotsOnTarget", "displayValue": "6"},
                        ],
                    },
                    {
                        "homeAway": "away",
                        "statistics": [
                            {"name": "expectedGoals", "displayValue": "0.92"},
                            {"name": "shotsOnTarget", "displayValue": "3"},
                        ],
                    },
                ]
            },
            "rosters": [
                {
                    "homeAway": "home",
                    "formation": "3-5-2",
                    "roster": [{"starter": True, "athlete": {"displayName": f"Home {i}"}} for i in range(11)]
                    + [{"starter": False, "athlete": {"displayName": "Sub H"}}],
                },
                {
                    "homeAway": "away",
                    "formation": "4-3-3",
                    "roster": [{"starter": True, "athlete": {"displayName": f"Away {i}"}} for i in range(11)],
                },
            ],
        }
        xg_h, xg_a, sot_h, sot_a = espn._extract_boxscore_stats(summary)
        self.assertAlmostEqual(xg_h, 1.84, places=2)
        self.assertAlmostEqual(xg_a, 0.92, places=2)
        self.assertEqual((sot_h, sot_a), (6, 3))

        lu = espn._extract_lineups(summary)
        self.assertIsNotNone(lu)
        self.assertEqual(lu["home"]["formation"], "3-5-2")
        self.assertEqual(len(lu["home"]["xi"]), 11)
        self.assertEqual(len(lu["away"]["xi"]), 11)

        # Meno di 9 titolari -> None
        short = {"rosters": [{"homeAway": "home", "roster": [{"starter": True, "athlete": {"displayName": "A"}}]}]}
        self.assertIsNone(espn._extract_lineups(short))

    def test_dossier_team_history_xg_stats(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = DB(os.path.join(tmp, "dos.sqlite"))
            try:
                rows = [
                    ("r1", "2026-10-01", "730", "h1", "a1", "Inter", "A1", 2, 1, 2.1, 0.9, 7, 3),
                    ("r2", "2026-10-08", "730", "h1", "a2", "Inter", "A2", 1, 0, 1.5, 0.5, 5, 2),
                    ("r3", "2026-10-15", "730", "h2", "a3", "Milan", "A3", 1, 1, 1.2, 1.1, 4, 4),
                    ("r4", "2026-10-22", "730", "h2", "a4", "Milan", "A4", 2, 0, -1.0, -1.0, None, None),
                ]
                with db.lock:
                    db.conn.executemany(
                        "INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, xg_h, xg_a, sot_h, sot_a) "
                        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        rows,
                    )
                    db.conn.commit()
                idx = dossier.TeamHistoryIndex(db)
                s_h1 = idx.team_stats("h1", "2026-11-01", "home")
                self.assertEqual(s_h1["xgf5"], 1.8)
                self.assertEqual(s_h1["xga5"], 0.7)
                self.assertEqual(s_h1["sot5"], 6.0)

                # Solo 1 partita con xG validi -> xgf5 omesso
                s_h2 = idx.team_stats("h2", "2026-11-01", "home")
                self.assertNotIn("xgf5", s_h2)
            finally:
                db.conn.close()

    def test_engine_update_closing_lines_saves_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            eng = Engine({"db_path": os.path.join(tmp, "clv.sqlite"), "mode": "sim", "seed": 7})
            try:
                eng.provider.name = "real"
                kick = (datetime.now(timezone.utc) + timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M:00Z")
                ev = {
                    "id": "espn-999001",
                    "provider": "real",
                    "league_key": "730",
                    "league": "Serie A",
                    "country": "Italia",
                    "home": "Inter",
                    "away": "Roma",
                    "kickoff": kick,
                    "odds": {
                        "1X2": {
                            "1": {"DraftKings": 1.85, "Pinnacle": 1.90},
                            "X": {"DraftKings": 3.40, "Pinnacle": 3.50},
                            "2": {"DraftKings": 4.20, "Pinnacle": 4.30},
                        },
                        "OU2.5": {
                            "Over": {EST_BOOK: 1.95},
                            "Under": {EST_BOOK: 1.85},
                        },
                    },
                    "extra": {},
                }
                eng.db.upsert_event(ev)
                sid = eng.db.x(
                    "INSERT INTO slips(bot_id, created_at, stake, total_odds, status, payout) VALUES('ia', ?, 10, 1.9, 'pending', 0)",
                    (datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"),),
                )
                eng.db.x(
                    "INSERT INTO legs(slip_id, event_id, market, selection, odds, bookmaker, prob, status) VALUES(?,?,?,?,?,?,?,'pending')",
                    (sid, "espn-999001", "1X2", "1", 2.05, "DraftKings", 0.48),
                )
                eng._update_closing_lines()

                row_ev = eng.db.one("SELECT closing_odds_json FROM events WHERE id='espn-999001'")
                self.assertIsNotNone(row_ev["closing_odds_json"])
                parsed = json.loads(row_ev["closing_odds_json"])
                self.assertIn("1X2", parsed)
                self.assertNotIn("OU2.5", parsed)  # EST_BOOK escluso
                self.assertEqual(parsed["1X2"]["1"]["o"], 1.9)

                row_leg = eng.db.one("SELECT close_odds, close_prob FROM legs WHERE slip_id=?", (sid,))
                self.assertEqual(row_leg["close_odds"], 1.9)
                self.assertIsNotNone(row_leg["close_prob"])
            finally:
                eng.db.conn.close()

    def test_api_calibration_export_static_and_minify(self):
        with tempfile.TemporaryDirectory() as tmp:
            eng = Engine({"db_path": os.path.join(tmp, "api.sqlite"), "mode": "sim", "seed": 11})
            try:
                eng.tick()
                eng.tick()
                cal = api.calibration(eng)
                for key in ("updated_at", "tournament", "decision_cal", "intel_cal", "bots_clv", "xg_stats"):
                    self.assertIn(key, cal)

                out_dir = os.path.join(tmp, "site_data")
                api.export_static(eng, out_dir, slips_limit=140)
                self.assertTrue(os.path.isfile(os.path.join(out_dir, "calibration.json")))
                self.assertTrue(os.path.isfile(os.path.join(out_dir, "slips.json")))

                # Test slim leg chiuse
                slimmed = api._slim_settled_slips([
                    {
                        "id": 1,
                        "status": "won",
                        "legs": [{"home": "A", "away": "B", "titoli": ["x"], "notizie": ["y"], "news": "z" * 250}],
                    }
                ])
                self.assertNotIn("titoli", slimmed[0]["legs"][0])
                self.assertNotIn("notizie", slimmed[0]["legs"][0])
                self.assertLessEqual(len(slimmed[0]["legs"][0]["news"]), 160)

                # Test write_app_js con minify=True
                out_js = os.path.join(tmp, "app.min.js")
                webassets.write_app_js(out_js, minify=True)
                with open(out_js, "rb") as f:
                    data = f.read()
                self.assertTrue(data.startswith(b"const SB_URL"))
            finally:
                eng.db.conn.close()

    def test_health_silent_failure_monitoring(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = DB(os.path.join(tmp, "health.sqlite"))
            try:
                # 1° giro con 0 eventi: streak=1, nessun crit espn_zero_events
                h1 = health.compute_health(db, has_gemini=False, open_events=0)
                codes1 = {a["code"] for a in h1["alerts"]}
                self.assertNotIn("espn_zero_events", codes1)

                # 2° giro consecutivo con 0 eventi: scatta crit espn_zero_events
                h2 = health.compute_health(db, has_gemini=False, open_events=0)
                codes2 = {a["code"] for a in h2["alerts"] if a["level"] == "crit"}
                self.assertIn("espn_zero_events", codes2)

                # Reset quando tornano eventi aperti + test unsettled_backlog (2 giri)
                h3 = health.compute_health(db, has_gemini=False, open_events=5, unsettled_6h=4)
                self.assertNotIn("espn_zero_events", {a["code"] for a in h3["alerts"]})
                self.assertNotIn("unsettled_backlog", {a["code"] for a in h3["alerts"]})

                h4 = health.compute_health(db, has_gemini=False, open_events=5, unsettled_6h=4)
                self.assertIn("unsettled_backlog", {a["code"] for a in h4["alerts"] if a["level"] == "crit"})

                # Tutti i modelli LLM in cooldown
                h5 = health.compute_health(db, has_gemini=False, open_events=5, llm_all_blocked=True)
                self.assertIn("all_llm_cooldown", {a["code"] for a in h5["alerts"] if a["level"] == "crit"})
            finally:
                db.conn.close()


if __name__ == "__main__":
    unittest.main()
