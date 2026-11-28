"""Server web locale (solo 127.0.0.1): dashboard + API JSON."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import api

STATIC = os.path.join(os.path.dirname(__file__), "static")


def make_handler(engine):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype="application/json; charset=utf-8"):
            data = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            u = urlparse(self.path)
            qs = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                if u.path in ("/", "/index.html"):
                    with open(os.path.join(STATIC, "index.html"), "rb") as f:
                        return self._send(200, f.read(), "text/html; charset=utf-8")
                if u.path in ("/logo.svg", "/logo-full.svg"):
                    with open(os.path.join(STATIC, u.path.lstrip("/")), "rb") as f:
                        return self._send(200, f.read(), "image/svg+xml; charset=utf-8")
                routes = {"/api/state": api.state, "/api/history": api.history,
                          "/api/markets": api.markets, "/api/leagues": api.leagues,
                          "/api/intel": api.intel_feed, "/api/events": api.events_catalog,
                          "/api/dossiers": api.dossiers_map}
                if u.path in routes:
                    return self._send(200, routes[u.path](engine))
                if u.path == "/api/bot":
                    return self._send(200, api.bot_detail(engine, qs.get("id", "")))
                if u.path == "/api/slips":
                    return self._send(200, api.slips(engine, qs.get("bot", ""), qs.get("status", ""),
                                                     min(int(qs.get("limit", 40)), 300)))
                self._send(404, {"error": "not found"})
            except Exception as e:
                self._send(500, {"error": str(e)})

        def do_POST(self):
            if urlparse(self.path).path != "/api/control":
                return self._send(404, {"error": "not found"})
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
            act = body.get("action")
            if act == "pause":
                engine.running = False
            elif act == "resume":
                engine.running = True
                engine.wake.set()
            elif act == "step":
                engine.tick()
            elif act == "speed" and engine.provider.name == "sim":
                engine.tick_seconds = max(0.3, min(60.0, float(body.get("value", 3))))
                engine.wake.set()
            elif act == "reset":
                engine.reset()
            else:
                return self._send(400, {"error": "azione sconosciuta"})
            self._send(200, {"ok": True})

    return H


def serve(engine, port):
    return ThreadingHTTPServer(("127.0.0.1", port), make_handler(engine))
