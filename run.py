"""Avvia CombiBet sul tuo PC.

    python run.py          partite reali (ESPN) + dashboard su http://127.0.0.1:8000
    python run.py --sim    mondo simulato (veloce, offline)

Per farlo girare anche a PC spento c'e' la versione cloud (cloud_run.py + GitHub Actions).
"""
import json
import os
import sys
import webbrowser

from schedine.engine import Engine
from schedine.server import serve

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT = {
    "mode": "real",
    "port": 8000,
    "tick_seconds": 3,
    "real_tick_seconds": 1800,
    "horizon_hours": 72,
    "bot_horizon_hours": 72,
    "bot_min_minutes": 20,
    "start_bankroll": 1000,
    "db_path": "schedine.db",
    "gemini_model": "",
    "decision_model": "gemini-decision-1",
    "odds_api": {"key": ""},
    "api_football": {"key": ""},
}


def load_config():
    path = os.path.join(ROOT, "config.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            user = json.load(f)
    else:
        user = {}
    cfg = {**DEFAULT, **user}
    if "--real" in sys.argv:
        cfg["mode"] = "real"
    if "--sim" in sys.argv:
        cfg["mode"] = "sim"
    if os.environ.get("ODDS_API_KEY"):
        cfg["odds_api"] = {**cfg.get("odds_api", {}), "key": os.environ["ODDS_API_KEY"]}
    if os.environ.get("API_FOOTBALL_KEY"):
        cfg["api_football"] = {**cfg.get("api_football", {}), "key": os.environ["API_FOOTBALL_KEY"]}
    if not os.path.isabs(cfg["db_path"]):
        name, ext = os.path.splitext(cfg["db_path"])
        cfg["db_path"] = os.path.join(ROOT, f"{name}_{cfg['mode']}{ext}")
    return cfg


def main():
    cfg = load_config()
    engine = Engine(cfg)
    engine.start()
    httpd = serve(engine, cfg["port"])
    url = f"http://127.0.0.1:{cfg['port']}"
    print(f"CombiBet ({engine.provider.label}) in esecuzione su {url}")
    print("Solo demo: nessun denaro reale. Premi Ctrl+C per fermare.")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nArrivederci!")


if __name__ == "__main__":
    main()
