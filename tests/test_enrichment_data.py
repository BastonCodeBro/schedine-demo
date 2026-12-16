"""Test per l'arricchimento dati gratuito: Football-Data (xG/xPTS/tiri/arbitri), ClubElo,
ESPN summary (infortuni/arbitro), Strength of Schedule, posta in palio e bomber fuori dall'11 titolare."""
import json
import os
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import ai_agent, decision_agent, dossier, news  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.providers import clubelo, footballdata  # noqa: E402


SAMPLE_FD_CSV = """\ufeffDiv,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HTHG,HTAG,HTR,Referee,HxG,AxG,HS,AS,HST,AST,HF,AF,HC,AC,HY,AY,HR,AR
E0,21/08/2026,20:00,Arsenal,Man United,3,0,H,2,0,H,M Oliver,2.20,0.40,18,6,7,2,9,13,8,3,1,2,0,0
E0,28/08/2026,15:00,Man United,Arsenal,0,2,A,0,1,A,M Oliver,0.60,1.90,8,15,2,6,11,10,4,7,3,1,0,0
E0,04/09/2026,15:00,Arsenal,Chelsea,2,1,H,1,0,H,M Oliver,1.70,0.90,14,9,5,3,10,12,6,4,2,2,0,0
E0,11/09/2026,15:00,Liverpool,Man United,2,2,D,1,1,D,A Taylor,2.40,0.50,19,5,8,2,8,14,9,2,1,3,0,0
"""

SAMPLE_CLUBELO_NOW = """Rank,Club,Country,Level,Elo,From,To
1,Arsenal,ENG,1,1960.5,2026-12-01,2026-12-31
2,Inter,ITA,1,1920.0,2026-12-01,2026-12-31
15,Man United,ENG,1,1780.0,2026-12-01,2026-12-31
"""

SAMPLE_CLUBELO_PREV = """Rank,Club,Country,Level,Elo,From,To
1,Arsenal,ENG,1,1935.0,2026-11-01,2026-11-30
15,Man United,ENG,1,1800.0,2026-11-01,2026-11-30
"""


class TestFreeDataProviders(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "enr.db"))

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_footballdata_parses_xg_xpts_shots_and_referee(self):
        parsed = footballdata._parse_csv(SAMPLE_FD_CSV)
        ars = footballdata._match_team("Arsenal FC", parsed["teams"])
        utd = footballdata._match_team("Manchester United", parsed["teams"])
        self.assertIsNotNone(ars)
        self.assertIsNotNone(utd)
        self.assertAlmostEqual(ars["xgf5"], 1.93, places=2)
        self.assertAlmostEqual(ars["xga5"], 0.63, places=2)
        self.assertIsNotNone(ars["xpts"])
        self.assertIsNotNone(ars["xpts_diff"])
        self.assertGreater(ars["shots5"], 14.0)
        self.assertGreater(ars["corners5"], 5.0)
        ref = footballdata.match_referee("Michael Oliver", parsed["refs"])
        self.assertIsNotNone(ref)
        self.assertEqual(ref["n"], 3)
        self.assertAlmostEqual(ref["avg_goals"], round((3 + 2 + 3) / 3, 2), places=2)

    def test_clubelo_fetch_and_probs(self):
        evs = [{"id": "e1", "home": "Arsenal", "away": "Manchester United", "league_key": "700"}]
        with mock.patch("schedine.providers.clubelo._fetch_csv", side_effect=[SAMPLE_CLUBELO_NOW, SAMPLE_CLUBELO_PREV]):
            res = clubelo.fetch_daily(self.db, evs, log=lambda *_: None)
        self.assertIn("e1", res)
        ce = res["e1"]
        self.assertEqual(ce["elo_home"], 1960.5)
        self.assertEqual(ce["elo_away"], 1780.0)
        self.assertEqual(ce["elo_diff"], 180.5)
        self.assertEqual(ce["elo_trend_home"], 25.5)
        self.assertEqual(ce["elo_trend_away"], -20.0)
        self.assertGreater(ce["elo_1x2"]["1"], ce["elo_1x2"]["2"])

    def test_espn_summary_extracts_referee_and_injuries(self):
        fake_summary = {
            "header": {
                "competitions": [{
                    "competitors": [
                        {"homeAway": "home", "team": {"id": "10"}},
                        {"homeAway": "away", "team": {"id": "20"}},
                    ]
                }]
            },
            "gameInfo": {"officials": [{"fullName": "Michael Oliver", "position": {"name": "Referee"}}]},
            "injuries": [
                {"team": {"id": "10"}, "injuries": [{"athlete": {"displayName": "Bukayo Saka"}, "status": "Out"}]},
                {"team": {"id": "20"}, "injuries": [{"athlete": {"displayName": "Bruno Fernandes"}, "status": "Questionable"}]},
            ],
        }
        with mock.patch("schedine.news._get", return_value=json.dumps(fake_summary)):
            out = news.espn_summary("999")
        self.assertEqual(out["referee"], "Michael Oliver")
        self.assertEqual(out["injuries"]["home"], ["Bukayo Saka (Out)"])
        self.assertEqual(out["injuries"]["away"], ["Bruno Fernandes (Questionable)"])


class TestDossierAndPromptsEnrichment(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.tmp, "dos.db"))

    def tearDown(self):
        self.db.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_benched_scorer_sos_stakes_and_prompts_include_new_signals(self):
        # Popola storico sufficiente per Strength of Schedule
        for i in range(6):
            d = f"2026-11-{10 + i:02d}"
            self.db.x(
                "INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, xg_h, xg_a, sot_h, sot_a) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (f"r-h-{i}", d, "700", "10", f"opp{i}", "Arsenal", f"Opp{i}", 3, 1, 1.5, 0.8, 7, 3),
            )
            self.db.x(
                "INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, xg_h, xg_a, sot_h, sot_a) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (f"r-o-{i}", d, "700", f"opp{i}", "99", f"Opp{i}", "Weak", 2, 0, 1.8, 0.5, 6, 2),
            )
            self.db.x(
                "INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, xg_h, xg_a, sot_h, sot_a) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (f"r-a-{i}", d, "700", "20", f"w{i}", "Man United", f"W{i}", 1, 2, 2.1, 1.0, 6, 4),
            )
        ko = (datetime.now(timezone.utc) + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ev = {
            "id": "espn-700-1", "provider": "espn", "league_key": "700", "league": "English Premier League",
            "country": "Inghilterra", "home": "Arsenal", "away": "Man United", "kickoff": ko,
            "odds": {"1X2": {"1": {"DraftKings": 1.75}, "X": {"DraftKings": 3.6}, "2": {"DraftKings": 4.8}}},
            "extra": {
                "espn_id": "1", "home_id": "10", "away_id": "20",
                "scorers": {
                    "Bukayo Saka": {"side": "home", "share": 0.28},
                    "Martin Odegaard": {"side": "home", "share": 0.16},
                },
            },
        }
        summaries = {
            "espn-700-1": {
                "referee": "Michael Oliver",
                "standings_map": {
                    "arsenal": {"rank": 1, "total": 20, "pts": 52, "gp": 22, "gd": 30},
                    "man united": {"rank": 17, "total": 20, "pts": 20, "gp": 22, "gd": -12},
                },
                # Bukayo Saka NON e' tra gli 11 titolari ufficiali!
                "formazioni": {
                    "home": {"formation": "4-3-3", "xi": ["Raya", "White", "Saliba", "Gabriel", "Timber", "Rice", "Odegaard", "Havertz", "Trossard", "Jesus", "Martinelli"]},
                    "away": {"formation": "4-2-3-1", "xi": ["Onana", "Dalot", "De Ligt", "Martinez", "Mazraoui", "Ugarte", "Mainoo", "Amad", "Fernandes", "Garnacho", "Hojlund"]},
                },
            }
        }
        fd_parsed = footballdata._parse_csv(SAMPLE_FD_CSV)
        fd_data = {"espn-700-1": {
            "home": footballdata._match_team("Arsenal", fd_parsed["teams"]),
            "away": footballdata._match_team("Man United", fd_parsed["teams"]),
            "refs": fd_parsed["refs"],
        }}
        clubelo_data = {"espn-700-1": {
            "elo_home": 1960.5, "elo_away": 1780.0, "elo_diff": 180.5,
            "elo_trend_home": 25.5, "elo_trend_away": -20.0, "elo_1x2": {"1": 0.72, "X": 0.18, "2": 0.10},
        }}
        similar_map = {"espn-700-1": {"n": 12, "home_w": 8, "draws": 2, "away_w": 2, "over25_pct": 67, "btts_pct": 58}}

        dossiers = dossier.build_dossiers(
            self.db, [ev], summaries=summaries, fd_data=fd_data, clubelo_data=clubelo_data, similar_map=similar_map,
        )
        dos = dossiers["espn-700-1"]
        # Bomber fuori dall'11 titolare rilevato automaticamente!
        self.assertEqual([b["name"] for b in dos["benched_scorers_home"]], ["Bukayo Saka"])
        self.assertIn("home_key_scorer_out", dos["flags"])
        # Overperformance xG casa (3 gol/g vs 1.5 xG) e underperformance ospite (1 gol/g vs 2.1 xG) + Elo edge
        self.assertIn("home_overperforming_xg", dos["flags"])
        self.assertIn("away_underperforming_xg", dos["flags"])
        self.assertIn("elo_edge_home", dos["flags"])
        self.assertEqual(dos["stakes_home"], "title_race_high")
        self.assertEqual(dos["stakes_away"], "relegation_fight_high")
        self.assertEqual(dos["referee_stats"]["name"], "M Oliver")

        # Verifica che Decision 2 riceva TUTTI i segnali nuovi ma ZERO quote
        blind_txt = decision_agent._build_blind_input(ev, dos, None)
        for token in ("xG5", "CLUBELO_RATING", "HISTORICAL_SIMILAR_MATCHES", "REFEREE: Michael Oliver",
                      "Bukayo Saka", "benched/not in XI", "title_race_high", "relegation_fight_high"):
            self.assertIn(token, blind_txt)
        self.assertNotIn("DraftKings", blind_txt)
        self.assertNotIn("1.75", blind_txt)

        # Verifica che anche Sofia riceva xG, ClubElo, bomber out e motivazione
        side_txt = ai_agent._fmt_side_dossier(
            "CASA Arsenal", dos["home_stats"], dos["rank_home"], dos["injuries_home"],
            missing_scorers=dos["missing_scorers_home"], missing_share=dos["missing_goal_share_home"],
            stakes=dos["stakes_home"],
        )
        self.assertIn("xG5", side_txt)
        self.assertIn("Bukayo Saka(panchina)", side_txt)
        self.assertIn("title_race_high", side_txt)


if __name__ == "__main__":
    unittest.main()
