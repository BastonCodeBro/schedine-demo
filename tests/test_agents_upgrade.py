"""Test di regressione e qualità per l'upgrade degli agenti (memoria, social, decisioni, apprendimento, embeddings)."""
import json
import os
import random
import shutil
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import agent_memory, ai_agent, decision_agent, embeddings, learning, posts, social  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.engine import Engine  # noqa: E402
from schedine.markets import EST_BOOK  # noqa: E402
from schedine.strategies import ALL_BOTS, build_candidates  # noqa: E402
from schedine.strategies.base import _express, record_market_use  # noqa: E402


class _TmpDB:
    def __enter__(self):
        self.dir = tempfile.mkdtemp()
        self.db = DB(os.path.join(self.dir, "agents.db"))
        return self.db

    def __exit__(self, *a):
        self.db.conn.close()
        shutil.rmtree(self.dir, ignore_errors=True)


class TestAgentMemoryAndSocial(unittest.TestCase):
    def test_people_json_uuid_username_merge_and_visibility(self):
        uid = "11111111-2222-3333-4444-555555555555"
        with _TmpDB() as db:
            # 1) Interazione registrata sotto UUID
            agent_memory.record_user_interaction(db, "ia", uid, "MarioRossi", user_text="Che giochi oggi?", bot_reply="Inter 1")
            # 2) Nota LLM aggiunta passando SOLO username (come accadeva dal JSON ricordi)
            agent_memory.add_memory_note(db, "ia", "Tifa Milan ma gioca spesso Over 2.5", username="MarioRossi")
            mem = agent_memory.get_memory(db, "ia")
            # Deve essere salvata sullo stesso record UUID senza creare chiave duplicata!
            self.assertEqual(list(mem["people"].keys()), [uid])
            self.assertIn("Tifa Milan ma gioca spesso Over 2.5", mem["people"][uid]["notes"])
            # E deve apparire in format_memory_for_prompt (anche con only_focus=True!)
            txt = agent_memory.format_memory_for_prompt(db, "ia", focus_user_id=uid, focus_username="MarioRossi", only_focus=True)
            self.assertIn("MEMORIA PERSONA:", txt)
            self.assertIn("Tifa Milan", txt)
            self.assertNotIn("Umore/momento:", txt)

    def test_legacy_duplicate_people_records_merged(self):
        uid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
        with _TmpDB() as db:
            mem = agent_memory.get_memory(db, "loco")
            mem["people"] = {
                uid: {"name": "Luca99", "interactions": 3, "notes": [], "last_user_msg": "ciao", "last_at": 100.0},
                "Luca99": {"name": "Luca99", "interactions": 1, "notes": ["Ama le multiple pazze"], "last_at": 120.0},
            }
            agent_memory._save_memory(db, mem)
            txt = agent_memory.format_memory_for_prompt(db, "loco", focus_user_id=uid, focus_username="Luca99", only_focus=True)
            self.assertIn("Ama le multiple pazze", txt)

    def test_episodic_memory_wrapped_against_second_order_injection(self):
        with _TmpDB() as db:
            # Una nota con parentesi graffe e virgolette che passa safe_public_text deve essere sanitizzata da _q()
            agent_memory.add_memory_note(db, "ia", 'Promessa fatta: {gioca sempre "Over 2.5"} sul derby')
            txt = agent_memory.format_memory_for_prompt(db, "ia")
            self.assertIn("«", txt)
            self.assertNotIn("{", txt)
            self.assertNotIn('"', txt)

    def test_sofia_betting_track_record_excludes_social_memory(self):
        with _TmpDB() as db:
            agent_memory.add_memory_note(db, "ia", "Ho litigato con El Loco e la Juve porta sfortuna")
            mem = agent_memory.get_memory(db, "ia")
            mem["mood"] = "gasatissimo: 4 schedine vinte di fila"
            agent_memory._save_memory(db, mem)
            tr = ai_agent._track_record(db, "ia")
            self.assertNotIn("El Loco", tr)
            self.assertNotIn("gasatissimo", tr)
            self.assertNotIn("Memoria personale recente", tr)

    def test_social_anti_repetition_and_complete_maps(self):
        recent = [
            "Mi è arrivata una soffiata sul derby, non posso dire di più.",
            "Stasera non posso dire di più ma l'Inter la porta a casa.",
            "Grande colpo su Brighton-Newcastle!",
        ]
        # Duplicato esatto
        self.assertTrue(social._is_repetitive(recent[2], recent))
        # Stesso incipit di 4 parole
        self.assertTrue(social._is_repetitive("Mi è arrivata una dritta clamorosa sulla Liga", recent))
        # 4-gram riciclato >= 2 volte ("non posso dire di")
        self.assertTrue(social._is_repetitive("Sul Lens oggi non posso dire di più ragazzi", recent))
        # Testo davvero nuovo passa
        self.assertFalse(social._is_repetitive("Sull'Atletico fuori casa stavolta vado cauto, il pareggio è dietro l'angolo.", recent))

        # Tutti i 27 agenti presenti in WIN_REACT, REACT_TASTE e RIVALS
        all_ids = {b.id for b in ALL_BOTS}
        self.assertEqual(len(all_ids), 27)
        for bid in all_ids:
            self.assertIn(bid, social.WIN_REACT, f"Manca {bid} in WIN_REACT")
            self.assertIn(bid, social.REACT_TASTE, f"Manca {bid} in REACT_TASTE")
            self.assertTrue(posts.RIVALS.get(bid), f"Manca {bid} in RIVALS")
        self.assertIn("zen", social.CONSOLERS)
        # Nessuna contraddizione "Kelly" nella persona di Vera
        self.assertNotIn("kelly", posts.PERSONAS["ottimizza"][2].lower())

    def test_short_team_names(self):
        self.assertEqual(posts.short_team("Brighton & Hove Albion"), "Brighton")
        self.assertEqual(posts.short_team("Newcastle United"), "Newcastle")
        self.assertEqual(posts.short_team("Le Havre AC"), "Le Havre")
        self.assertEqual(posts.short_team("Atlético Madrid"), "Atletico")
        self.assertEqual(posts.short_team("Paris Saint-Germain"), "PSG")


class TestDecisionLearningAndEmbeddings(unittest.TestCase):
    def test_decision_parse_answers_preserves_zero(self):
        resp = {
            "answers": {
                "result_1x2": {"probabilities": {"home_win": 0.2, "draw": 0.3, "away_win": 0.5}, "confidence": 0.7},
                "over_25": {"noul": 0.25, "confidence": 0.75},
                "home_edge": {"score": 0},
                "goal_tempo": {"score": 0.0},
                "home_risk": {"score": 0},
                "away_risk": {"score": 0},
                "trap_match": {"noul": 0.0},
                "data_clarity": {"score": 0},
            },
            "usage": {"total_input_tokens": 100},
        }
        parsed = decision_agent._parse_answers(resp)
        self.assertIsNotNone(parsed)
        ch = parsed["checks"]
        self.assertEqual(ch["home_edge"], 0.0)
        self.assertEqual(ch["goal_tempo"], 0.0)
        self.assertEqual(ch["home_risk"], 0.0)
        self.assertEqual(ch["away_risk"], 0.0)
        self.assertEqual(ch["trap_prob"], 0.0)
        self.assertEqual(ch["data_clarity"], 0.0)

    def test_decision_blind_input_excludes_market_leakage(self):
        ev = {"id": "e1", "home": "Inter", "away": "Milan", "league": "Serie A", "country": "IT", "kickoff": "2026-12-03T20:00"}
        dos = {"af_advice": "Combo Double chance : Inter or draw", "flags": []}
        it = {"sintesi": "Derby equilibrato", "sconsigliato_su": ["2"], "notizie_chiave": ["Barella out"], "fiducia": 0.8}
        txt = decision_agent._build_blind_input(ev, dos, it)
        self.assertNotIn("STAT_NOTE", txt)
        self.assertNotIn("Red flags", txt)
        self.assertIn("Barella out", txt)

    def test_bot_profile_ignores_est_book_clv_and_unblocks_after_cooldown(self):
        with _TmpDB() as db:
            old_dt = (datetime.now(timezone.utc) - timedelta(days=20)).strftime("%Y-%m-%dT%H:%M:%S")
            with db.lock:
                db.conn.execute("INSERT INTO bots VALUES('value','Marco','','',1000,1000)")
                for i in range(30):
                    eid = f"ev{i}"
                    db.conn.execute(
                        "INSERT INTO events(id,provider,league_key,league,country,home,away,kickoff,status) "
                        "VALUES(?,'sim','L','L','IT','A','B','2026-11-01T15:00','finished')",
                        (eid,),
                    )
                    cur = db.conn.execute(
                        "INSERT INTO slips(bot_id,created_at,stake,total_odds,status,payout,settled_at) VALUES('value',?,10,2.0,'lost',0,?)",
                        (old_dt, old_dt),
                    )
                    sid = cur.lastrowid
                    # close_prob su EST_BOOK non deve entrare nel CLV!
                    db.conn.execute(
                        "INSERT INTO legs(slip_id,event_id,market,selection,odds,bookmaker,prob,status,close_odds,close_prob) "
                        "VALUES(?,?, 'COMBO', '1+Over', 2.0, ?, 0.45, 'lost', 2.0, 0.45)",
                        (sid, eid, EST_BOOK),
                    )
                db.conn.commit()
            prof = learning.BotProfile(db, "value")
            self.assertEqual(prof.global_stats["clv_n"], 0)
            # Essendo ferme da 20gg (> 14gg cooldown), non devono restare bloccate permanentemente!
            ev = {"id": "new1", "league_key": "L", "home": "X", "away": "Y", "odds": {"COMBO": {"1+Over": {"BookA": 2.0}}}}
            cand = type("C", (), {"odds": 2.0, "market": "COMBO", "event": ev})()
            ok, pen, mult, reason = prof.evaluate(cand)
            self.assertTrue(ok, reason)
            self.assertLess(mult, 1.0)

    def test_intel_calibration_does_not_amplify_noise(self):
        with _TmpDB() as db:
            # 24 gare dove intel sbaglia sempre (impatto_casa=+10, vince ospite 0-2)
            with db.lock:
                for i in range(24):
                    db.conn.execute(
                        "INSERT INTO intel(event_id, at, data, score_json, extra_json) VALUES(?,?,?,?,?)",
                        (
                            f"e{i}", float(i),
                            json.dumps({"impatto_casa": 10, "impatto_gol": 0.0, "fiducia": 0.8}),
                            json.dumps({"h": 0, "a": 2}),
                            json.dumps({"lh": 1.3, "la": 1.3}),
                        ),
                    )
                db.conn.commit()
            cal = learning.intel_calibration(db)
            self.assertEqual(cal["samples"], 24)
            self.assertLessEqual(cal["scale"], 0.2)
            self.assertIn("CALIBRAZIONE STORICA", cal["prompt_note"])

    def test_model_tournament_fair_when_model_snap_missing(self):
        with _TmpDB() as db:
            rng = random.Random(11)
            rows = []
            for i in range(100):
                mk = {"1": 0.45, "X": 0.28, "2": 0.27}
                # Solo 50% hanno model_snap (identico a mk); prima Dixon-Coles prendeva +4.605 sulle altre 50!
                data = {"probs": {"1X2": mk}, "market_snap": {"1X2": mk}}
                if i % 2 == 0:
                    data["model_snap"] = {"1X2": mk}
                r = rng.random()
                sc = {"h": 2, "a": 0} if r < 0.45 else ({"h": 1, "a": 1} if r < 0.73 else {"h": 0, "a": 1})
                rows.append((f"e{i}", float(i), "test", 0, json.dumps(data), json.dumps(sc), "", "", "", ""))
            db.conn.executemany("INSERT INTO decisions VALUES(?,?,?,?,?,?,?,?,?,?)", rows)
            db.conn.commit()
            t = learning.model_tournament(db)
            dix = next((x for x in t["ranking"] if x["name"] == "Dixon-Coles"), None)
            self.assertIsNotNone(dix)
            self.assertLess(dix["logloss"], 1.5)  # niente penalita' artificiale 4.605!

    def test_express_does_not_mutate_mkt_run_until_commit(self):
        ev = {
            "id": "e1", "home": "A", "away": "B", "provider": "sim", "league_key": "sim",
            "kickoff": "2026-12-03T20:00", "extra": {},
            "odds": {"1X2": {"1": {"BookA": 2.1, "Pinnacle": 2.0}, "X": {"BookA": 3.4, "Pinnacle": 3.4}, "2": {"BookA": 3.6, "Pinnacle": 3.6}}},
        }
        cands = build_candidates([ev])
        c0 = next(c for c in cands if c.market == "1X2" and c.sel == "1")
        ctx = {"by_event": {"e1": cands}}
        for _ in range(10):
            _express("value", c0, 0.52, 0.09, 1.0, ctx, {}, odds_rng=(1.3, 4.0), p_rng=(0.25, 0.85), min_ev=0.01)
        self.assertEqual(ctx.get("_mkt_run", {}).get("value", {}), {})
        record_market_use(ctx, "value", [c0])
        self.assertEqual(ctx["_mkt_run"]["value"].get("1X2"), 1)

    def test_local_knn_embeddings_and_reset_clears_memory(self):
        tmp = tempfile.mkdtemp()
        try:
            eng = Engine({"mode": "sim", "db_path": os.path.join(tmp, "s.db"), "seed": 3, "start_bankroll": 1000})
            eng.tick()
            agent_memory.add_memory_note(eng.db, "ia", "Ricordo test")
            self.assertTrue(agent_memory.get_memory(eng.db, "ia")["episodic"])
            eng.reset_bets()
            self.assertEqual(agent_memory.get_memory(eng.db, "ia")["episodic"], [])

            # Verifica k-NN numerico locale (0 chiamate API!)
            dos = {
                "e1": {"home_stats": {"ppg5": 2.4, "gf5": 2.0, "ga5": 0.6, "over25_10": 0.6},
                       "away_stats": {"ppg5": 0.8, "gf5": 0.7, "ga5": 1.8, "over25_10": 0.5},
                       "rank_home": {"rank": 2, "total": 20}, "rank_away": {"rank": 18, "total": 20},
                       "model_lh": 2.1, "model_la": 0.7},
            }
            kickoff_iso = (datetime.now(timezone.utc) + timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M")
            open_evs = [{"id": "e1", "home": "Inter", "away": "Lecce", "league_key": "730", "kickoff": kickoff_iso}]
            # Inserisce 6 precedenti storici v2 nello DB per verificare il match locale
            vec = embeddings.build_feature_vec(open_evs[0], dos["e1"])
            self.assertIsNotNone(vec)
            for i in range(6):
                eng.db.x(
                    "INSERT OR REPLACE INTO match_embeddings(event_id, day, league_key, home, away, score_json, vec, at) "
                    "VALUES(?,?,?,?,?,?,?,?)",
                    (f"hist{i}", "2026-11-25", "730", f"Casa{i}", f"Osp{i}", json.dumps({"h": 2, "a": 0}),
                     embeddings.pack_vec(vec), time.time() - 86400),
                )
            sim = embeddings.update_and_match(eng.db, open_evs, dos)
            self.assertIn("e1", sim)
            self.assertEqual(sim["e1"]["n"], 6)
            self.assertEqual(sim["e1"]["home_w"], 6)
            eng.db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_salvage_json_recovers_both_testi_and_ricordi(self):
        raw = (
            '{"testi": [{"id": "t1", "testo": "Bella partita!"}], '
            '"ricordi": [{"agente": "ia", "persona": "Mario", "nota": "Tifa Roma"}, {"agente": "loco", "nota": "troncato'
        )
        res = ai_agent._salvage_json(raw)
        self.assertIsNotNone(res)
        self.assertEqual(len(res.get("testi") or []), 1)
        self.assertEqual(len(res.get("ricordi") or []), 1)


if __name__ == "__main__":
    unittest.main()
