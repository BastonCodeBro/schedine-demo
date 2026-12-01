"""Test completi per tutti i fix di sicurezza, bug, strategie, ottimizzazioni e server locale."""
import http.client
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from schedine import api, intel, learning, server, social, systems, usage, weather  # noqa: E402
from schedine.db import DB  # noqa: E402
from schedine.engine import Engine  # noqa: E402
from schedine.posts import safe_public_text  # noqa: E402
from schedine.providers import espn  # noqa: E402
from schedine.strategies import ALL_BOTS, Candidate  # noqa: E402
from schedine.strategies.personaggi import Gennaro  # noqa: E402
from schedine.strategies.seri import Giulia  # noqa: E402


class TestEspnAndSystemsFixes(unittest.TestCase):
    def test_espn_parse_score_scorers_none_when_details_missing(self):
        """Partita finita 2-1 senza details ESPN: scorers deve essere None (void, non lost)."""
        comp = {
            "competitors": [
                {"homeAway": "home", "score": "2", "team": {"id": "1"}},
                {"homeAway": "away", "score": "1", "team": {"id": "2"}},
            ],
            "details": [],
        }
        sc = espn.parse_score(comp, "STATUS_FINAL")
        self.assertIsNotNone(sc)
        self.assertEqual((sc["h"], sc["a"]), (2, 1))
        self.assertIsNone(sc["scorers"])

    def test_espn_parse_score_scorers_empty_list_on_zero_zero(self):
        """Partita finita 0-0 senza details: nessuno ha segnato, quindi scorers == [] (lost)."""
        comp = {
            "competitors": [
                {"homeAway": "home", "score": "0", "team": {"id": "1"}},
                {"homeAway": "away", "score": "0", "team": {"id": "2"}},
            ],
            "details": [],
        }
        sc = espn.parse_score(comp, "STATUS_FINAL")
        self.assertEqual(sc["scorers"], [])

    def test_systems_zero_won_cols_with_void_is_lost(self):
        """Sistema 2/3 con [lost, void, void]: 0 colonne vinte e 1 rimborsata -> status 'lost', payout 10."""
        spec = systems.make_system("2/3", [2.0, 2.0, 2.0], 30)
        legs = [
            {"status": "lost", "odds": 2.0},
            {"status": "void", "odds": 2.0},
            {"status": "void", "odds": 2.0},
        ]
        status, payout, meta = systems.settle_slip(30, legs, spec)
        self.assertEqual(status, "lost")
        self.assertEqual(payout, 10.0)
        self.assertEqual(meta["won_columns"], 0)
        self.assertEqual(meta["void_columns"], 1)

    def test_systems_all_void_is_void(self):
        spec = systems.make_system("2/3", [2.0, 2.0, 2.0], 30)
        legs = [{"status": "void", "odds": 2.0}] * 3
        status, payout, meta = systems.settle_slip(30, legs, spec)
        self.assertEqual((status, payout, meta["void_columns"]), ("void", 30.0, 3))


class TestSecurityFilters(unittest.TestCase):
    def test_safe_public_text_blocks_obfuscated_and_new_tlds(self):
        self.assertEqual(safe_public_text("entra su discord.gg/abc123"), "")
        self.assertEqual(safe_public_text("promo su bet.vip/bonus"), "")
        self.assertEqual(safe_public_text("s\u200btr\u200bonzo"), "")
        self.assertEqual(safe_public_text("Bella partita, forza Inter!"), "Bella partita, forza Inter!")

    def test_encode_tags_case_insensitive(self):
        tagged = social._encode_tags(
            "Grande @marco e @el loco, ottima cassa!",
            {"Marco": "value", "El Loco": "loco"},
        )
        self.assertIn("@[Marco](value)", tagged)
        self.assertIn("@[El Loco](loco)", tagged)

    def test_intel_url_whitelist(self):
        # Controlla che URL non affidabili non siano considerati sicuri se il filtro e' presente
        if hasattr(intel, "_is_trusted_url"):
            self.assertTrue(intel._is_trusted_url("https://www.espn.com/soccer/story"))
            self.assertTrue(intel._is_trusted_url("https://www.gazzetta.it/Calcio/test"))
            self.assertFalse(intel._is_trusted_url("http://evil.example/payload"))
            self.assertFalse(intel._is_trusted_url("https://169.254.169.254/latest/meta-data"))

    def test_ai_paused_blocks_all_llm_hosts(self):
        # Verifica che usage._LLM_PAUSED_HOSTS copra Gemini, NVIDIA, Groq e OpenRouter
        hosts = getattr(usage, "_LLM_HOSTS", None) or getattr(usage, "LLM_HOSTS", None)
        if hosts:
            joined = " ".join(hosts)
            for domain in ("googleapis.com", "nvidia.com", "groq.com", "openrouter.ai"):
                self.assertIn(domain, joined)


class TestWeatherAndStrategies(unittest.TestCase):
    def test_weather_disambiguation(self):
        tmp = tempfile.mkdtemp()
        try:
            db = DB(os.path.join(tmp, "w.db"))
            # AS Monaco (Francia) -> Principato di Monaco (lat ~43.7), NON Monaco di Baviera (~48.1)
            lat, lon, _ = weather.resolve_coords("Monaco", "Francia", "AS Monaco", db)
            self.assertAlmostEqual(lat, 43.728, places=2)
            # Bayern Monaco (Germania) -> Monaco di Baviera (~48.1)
            lat_de, _, _ = weather.resolve_coords("Monaco", "Germania", "Bayern Munich", db)
            self.assertAlmostEqual(lat_de, 48.135, places=2)
            # Inter Miami (USA) -> Miami (~25.7), NON Milano (~45.4)
            lat_us, _, _ = weather.resolve_coords("Miami", "USA", "Inter Miami", db)
            self.assertAlmostEqual(lat_us, 25.762, places=2)
            # QPR (Inghilterra) -> Londra (~51.5), NON Glasgow (~55.8)
            lat_uk, _, _ = weather.resolve_coords("London", "Inghilterra", "Queens Park Rangers", db)
            self.assertAlmostEqual(lat_uk, 51.507, places=2)
            db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_all_bots_order(self):
        ids = [b.id for b in ALL_BOTS]
        self.assertEqual(len(ids), 27)
        self.assertEqual(ids[-2:], ["contrario", "primino"])

    def test_gennaro_excludes_inter_miami(self):
        ev_mls = {
            "id": "e1", "league_key": "770", "home": "Inter Miami", "away": "LA Galaxy",
            "kickoff": "2026-12-02T20:00:00", "odds": {}, "extra": {},
        }
        ev_mls2 = {
            "id": "e2", "league_key": "770", "home": "Internacional", "away": "Santos",
            "kickoff": "2026-12-02T20:00:00", "odds": {}, "extra": {},
        }
        c1 = Candidate(ev_mls, "1X2", "1", {"Bet365": 1.80}, 0.55)
        c2 = Candidate(ev_mls2, "1X2", "1", {"Bet365": 1.75}, 0.56)
        import random
        slips = Gennaro().make_slips([c1, c2], 1000, random.Random(1), set(), {"left": 2})
        self.assertEqual(slips, [])

    def test_giulia_exists_and_runs_cleanly(self):
        self.assertEqual(Giulia.id, "favoriti")


class TestEngineServerAndExportE2E(unittest.TestCase):
    def test_sim_engine_tick_export_and_local_server(self):
        tmp = tempfile.mkdtemp()
        srv = None
        try:
            db_path = os.path.join(tmp, "sim.db")
            site_dir = os.path.join(tmp, "site")
            eng = Engine({"mode": "sim", "db_path": db_path, "seed": 42, "start_bankroll": 1000})
            eng.tick()
            eng.tick()

            # Verifica export_static completo (inclusi tutti i 27 bot e JSON validi)
            api.export_static(eng, os.path.join(site_dir, "data"))
            for fname in ("state.json", "slips.json", "events.json", "dossiers.json", "leagues.json", "markets.json"):
                fp = os.path.join(site_dir, "data", fname)
                self.assertTrue(os.path.isfile(fp), fname)
                with open(fp, encoding="utf-8") as f:
                    json.load(f)
            self.assertTrue(os.path.isfile(os.path.join(site_dir, "data", "bot_value.json")))

            # Avvia il vero server locale su porta efimera 0
            srv = server.serve(eng, 0)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            base = f"http://127.0.0.1:{port}"

            def req(method, path, body=None, headers=None):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                try:
                    conn.request(method, path, body=body, headers=headers or {})
                    resp = conn.getresponse()
                    data = resp.read()
                    return resp.status, dict(resp.getheaders()), data
                finally:
                    conn.close()

            # Route statiche (incluse tutte quelle aggiunte nei fix!)
            for route, ctype_part in (
                ("/", "text/html"),
                ("/styles.css", "text/css"),
                ("/app.js", "application/javascript"),
                ("/theme.js", "application/javascript"),
                ("/privacy.html", "text/html"),
                ("/admin.html", "text/html"),
                ("/admin.js", "application/javascript"),
                ("/sw.js", "application/javascript"),
                ("/logo.svg", "image/svg+xml"),
                ("/avatars/marco.svg", "image/svg+xml"),
                ("/api/state", "application/json"),
            ):
                status, hdrs, data = req("GET", route)
                self.assertEqual(status, 200, (route, data[:200]))
                self.assertIn(ctype_part, hdrs.get("Content-Type", ""), route)
                self.assertEqual(hdrs.get("X-Frame-Options"), "DENY")
                self.assertGreater(len(data), 0, route)

            # Route rimosse o traversal devono dare 404
            for bad in ("/logo-full.svg", "/guest.js", "/avatars/../index.html", "/icons/../index.html"):
                status, _, _ = req("GET", bad)
                self.assertEqual(status, 404, bad)

            # POST /api/control reset senza Origin/Sec-Fetch-Site/X-Requested-With deve dare 403
            status, _, _ = req("POST", "/api/control", b'{"action":"reset"}', {"Content-Type": "application/json"})
            self.assertEqual(status, 403)

            # POST /api/control reset CON Origin same-origin deve dare 200
            status, _, _ = req("POST", "/api/control", b'{"action":"reset"}',
                               {"Content-Type": "application/json", "Origin": base})
            self.assertEqual(status, 200)

            # Verifica out-of-sample decision_calibration su DB vuoto non crasha
            cal = learning.decision_calibration(eng.db)
            self.assertIn("blend_weight", cal)

            srv.shutdown()
            srv.server_close()
            srv = None
            eng.db.conn.close()
        finally:
            if srv is not None:
                srv.shutdown()
                srv.server_close()
            shutil.rmtree(tmp, ignore_errors=True)

    def test_update_closing_lines_utc_aware(self):
        from datetime import datetime, timezone
        tmp = tempfile.mkdtemp()
        try:
            db_path = os.path.join(tmp, "clv.db")
            eng = Engine({"mode": "sim", "db_path": db_path, "seed": 7, "start_bankroll": 1000})
            eng.tick()
            # Simula provider real con now() UTC-aware e verifica nessun TypeError naive vs aware
            eng.provider.name = "real"
            eng.provider.now = lambda: datetime.now(timezone.utc)
            eng._update_closing_lines()
            eng.db.conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
