"""Un giro completo nel cloud (GitHub Actions, ogni 15 minuti con la sveglia Cloudflare):
scarica partite e quote reali, i 6 portafogli giocano, referta i risultati,
esporta i dati per la dashboard pubblicata su GitHub Pages.

    python cloud_run.py --db state/schedine.db --site site
Chiavi facoltative (variabili d'ambiente): GEMINI_API_KEY, ODDS_API_KEY.
"""
import argparse
import os
import shutil
import traceback

from schedine import api
from schedine.engine import Engine

ROOT = os.path.dirname(os.path.abspath(__file__))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--db", default=os.path.join(ROOT, "state", "schedine.db"))
    p.add_argument("--site", default=os.path.join(ROOT, "site"))
    p.add_argument("--reset-bets", action="store_true")
    args = p.parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(args.db)), exist_ok=True)
    cfg = {
        "mode": "real", "db_path": args.db, "start_bankroll": 1000,
        "bot_horizon_hours": 72, "bot_min_minutes": 20, "horizon_hours": 72, "catalog_hours": 168,
        "gemini_model": os.environ.get("GEMINI_MODEL", ""),
        "decision_model": os.environ.get("DECISION_MODEL", "gemini-decision-1"),
        "odds_api": {"key": os.environ.get("ODDS_API_KEY", "")},
        "api_football": {"key": os.environ.get("API_FOOTBALL_KEY", "")},
    }
    engine = Engine(cfg)
    if args.reset_bets or os.environ.get("RESET_BETS", "").lower() == "true":
        engine.reset_bets()
        print("[reset] schedine azzerate (risultati storici, notizie e cache quote conservati)")
    try:
        engine.tick()
    except Exception as e:
        engine.last_error = f"{type(e).__name__}: {e}"
        traceback.print_exc()
    try:
        from schedine import posts
        posts.update(engine.db, engine.cfg)
    except Exception as e:
        print(f"[post] errore: {type(e).__name__}: {e}")
    try:
        from schedine import social
        social.update(engine.db, engine.cfg)
    except Exception as e:
        print(f"[social] errore: {type(e).__name__}: {e}")
    try:
        from schedine import podcast
        podcast.update(engine.db, engine.cfg)
    except Exception as e:
        print(f"[podcast] errore: {type(e).__name__}: {e}")
    with engine.db.lock:
        engine.db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        engine.db.conn.execute("VACUUM")
    api.export_static(engine, os.path.join(args.site, "data"))
    static_dir = os.path.join(ROOT, "schedine", "static")
    for asset in ("index.html", "privacy.html", "app.js", "theme.js", "sw.js", "manifest.webmanifest", "logo.svg", "logo-full.svg", "og-card.png"):
        src = os.path.join(static_dir, asset)
        if os.path.exists(src):
            shutil.copy(src, os.path.join(args.site, asset))
    for sub in ("icons", "avatars"):
        sub_src = os.path.join(static_dir, sub)
        if os.path.isdir(sub_src):
            shutil.copytree(sub_src, os.path.join(args.site, sub), dirs_exist_ok=True)
    try:
        from schedine import telegram_notify
        telegram_notify.notify(engine.db)
    except Exception as e:
        print(f"[telegram] errore: {type(e).__name__}: {e}")
    s = api.state(engine)
    print("Portafogli:", ", ".join(f"{b['name']} {b['equity']:.2f}" for b in s["bots"]))
    print("Partite aperte:", s["open_events"], "- schedine totali:", s["slips"])
    engine.db.conn.close()


if __name__ == "__main__":
    main()
