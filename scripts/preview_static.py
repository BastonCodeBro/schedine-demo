"""Anteprima locale della dashboard statica con i dati veri pubblicati su GitHub Pages.

    python scripts/preview_static.py [porta]

Serve i file di schedine/static e inoltra le richieste data/* (JSON e audio) al sito pubblicato,
cosi' si prova la grafica senza far girare il motore ne' toccare il database.
"""
import http.server
import os
import sys
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from schedine.webassets import app_js  # noqa: E402

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "schedine", "static")
REMOTE = "https://bastoncodebro.github.io/schedine-demo/"
CACHE = {}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_GET(self):
        path = self.path.split("?")[0].lstrip("/")
        if path.startswith("data/"):
            try:
                if path not in CACHE:
                    with urllib.request.urlopen(REMOTE + path, timeout=30) as r:
                        CACHE[path] = (r.headers.get("Content-Type", "application/json"), r.read())
                ctype, body = CACHE[path]
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:
                self.send_error(404, str(e))
            return
        if path.startswith("api/"):
            self.send_error(404)
            return
        if path == "app.js":  # unione dei file in schedine/static/js/
            body = app_js()
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"Anteprima su http://127.0.0.1:{port}")
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
