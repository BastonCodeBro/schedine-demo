"""Server web locale (solo 127.0.0.1): dashboard + API JSON."""
import json
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import api, webassets
from .supabase_cfg import SB_URL

STATIC = os.path.join(os.path.dirname(__file__), "static")
ICONS_DIR = os.path.realpath(os.path.join(STATIC, "icons"))
AVATARS_DIR = os.path.realpath(os.path.join(STATIC, "avatars"))
WORKER_ORIGIN = "https://combibet-sveglia.andreaviola1111.workers.dev"
CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "font-src 'self'; "
    f"img-src 'self' data: {SB_URL} https://a.espncdn.com https://flagcdn.com; "
    "media-src 'self' blob: data:; "
    f"connect-src 'self' {SB_URL} {WORKER_ORIGIN} https://site.api.espn.com; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/theme.js": ("theme.js", "application/javascript; charset=utf-8"),
    "/privacy.html": ("privacy.html", "text/html; charset=utf-8"),
    "/admin.html": ("admin.html", "text/html; charset=utf-8"),
    "/admin.js": ("admin.js", "application/javascript; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
    "/logo.svg": ("logo.svg", "image/svg+xml; charset=utf-8"),
    "/og-card.png": ("og-card.png", "image/png"),
}


def make_handler(engine):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _security_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.send_header("Content-Security-Policy", CSP)

        def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
            data = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self._security_headers()
            if extra:
                for k, v in extra.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            u = urlparse(self.path)
            qs = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                if u.path in STATIC_FILES:
                    fname, ctype = STATIC_FILES[u.path]
                    fpath = os.path.join(STATIC, fname)
                    if not os.path.isfile(fpath):
                        return self._send(404, {"error": "not found"})
                    with open(fpath, "rb") as f:
                        return self._send(200, f.read(), ctype)
                if u.path == "/app.js":
                    # app.js si scrive in piu' file (static/js/): qui si uniscono a ogni richiesta
                    return self._send(200, webassets.app_js(), "application/javascript; charset=utf-8")
                if u.path == "/sw.js":
                    with open(os.path.join(STATIC, "sw.js"), "rb") as f:
                        return self._send(200, f.read(), "application/javascript; charset=utf-8",
                                          {"Service-Worker-Allowed": "/"})
                if u.path.startswith("/data/audio/"):
                    fname = u.path[len("/data/audio/"):]
                    if not re.fullmatch(r"[a-z0-9._-]+\.(mp3|wav)", fname):
                        return self._send(404, {"error": "not found"})
                    row = engine.db.one("SELECT mime, data FROM assets WHERE key=?", (fname,)) if api._has(engine.db, "assets") else None
                    if not row or not row.get("data"):
                        return self._send(404, {"error": "not found"})
                    return self._send(200, bytes(row["data"]), row["mime"] or "audio/mpeg")
                if u.path.startswith("/icons/"):
                    name = u.path[len("/icons/"):]
                    if not re.fullmatch(r"[a-z0-9._-]+\.(png|svg|ico)", name):
                        return self._send(404, {"error": "not found"})
                    target = os.path.realpath(os.path.join(ICONS_DIR, name))
                    if not target.startswith(ICONS_DIR + os.sep) or not os.path.isfile(target):
                        return self._send(404, {"error": "not found"})
                    ctype = "image/png" if name.endswith(".png") else (
                        "image/x-icon" if name.endswith(".ico") else "image/svg+xml; charset=utf-8"
                    )
                    with open(target, "rb") as f:
                        return self._send(200, f.read(), ctype)
                if u.path.startswith("/avatars/"):
                    name = u.path[len("/avatars/"):]
                    if not re.fullmatch(r"[a-z0-9._-]+\.svg", name):
                        return self._send(404, {"error": "not found"})
                    target = os.path.realpath(os.path.join(AVATARS_DIR, name))
                    if not target.startswith(AVATARS_DIR + os.sep) or not os.path.isfile(target):
                        return self._send(404, {"error": "not found"})
                    with open(target, "rb") as f:
                        return self._send(200, f.read(), "image/svg+xml; charset=utf-8")
                routes = {"/api/social": api.social_feed, "/api/state": api.state, "/api/history": api.history,
                          "/api/markets": api.markets, "/api/leagues": api.leagues,
                          "/api/intel": api.intel_feed, "/api/events": api.events_catalog,
                          "/api/dossiers": api.dossiers_map, "/api/podcast": api.podcast,
                          "/api/follows": api.agent_follows, "/api/calibration": api.calibration}
                if u.path in routes:
                    return self._send(200, routes[u.path](engine))
                if u.path == "/api/bot":
                    return self._send(200, api.bot_detail(engine, qs.get("id", "")))
                if u.path == "/api/slips":
                    try:
                        lim = max(1, min(int(qs.get("limit", 40)), 300))
                    except ValueError:
                        return self._send(400, {"error": "limit non valido"})
                    return self._send(200, api.slips(engine, qs.get("bot", ""), qs.get("status", ""), lim))
                self._send(404, {"error": "not found"})
            except Exception as e:
                print(f"[server] GET {u.path} error: {type(e).__name__}: {e}", file=sys.stderr)
                self._send(500, {"error": "errore interno"})

        def do_POST(self):
            if urlparse(self.path).path != "/api/control":
                return self._send(404, {"error": "not found"})
            port = self.server.server_port
            origin = self.headers.get("Origin")
            if origin and origin not in (f"http://127.0.0.1:{port}", f"http://localhost:{port}"):
                return self._send(403, {"error": "origine non consentita"})
            sfs = self.headers.get("Sec-Fetch-Site")
            if sfs and sfs not in ("same-origin", "none"):
                return self._send(403, {"error": "richiesta cross-site non consentita"})
            ctype = (self.headers.get("Content-Type") or "").lower()
            if "application/json" not in ctype:
                return self._send(415, {"error": "Content-Type application/json richiesto"})
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                return self._send(400, {"error": "Content-Length non valido"})
            if n < 0 or n > 16384:
                return self._send(413, {"error": "payload troppo grande"})
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
            except (ValueError, UnicodeDecodeError):
                return self._send(400, {"error": "JSON non valido"})
            if not isinstance(body, dict):
                return self._send(400, {"error": "JSON non valido"})
            act = body.get("action")
            if act == "pause":
                engine.running = False
            elif act == "resume":
                engine.running = True
                engine.wake.set()
            elif act == "step":
                engine.tick()
            elif act == "speed" and engine.provider.name == "sim":
                try:
                    val = float(body.get("value", 3))
                except (TypeError, ValueError):
                    return self._send(400, {"error": "valore velocita non valido"})
                engine.tick_seconds = max(0.3, min(60.0, val))
                engine.wake.set()
            elif act == "reset":
                if not origin and not sfs and self.headers.get("X-Requested-With") != "CombiBet":
                    return self._send(403, {"error": "intestazione same-origin richiesta per reset"})
                engine.reset()
            else:
                return self._send(400, {"error": "azione sconosciuta"})
            self._send(200, {"ok": True})

    return H


def serve(engine, port):
    return ThreadingHTTPServer(("127.0.0.1", port), make_handler(engine))
