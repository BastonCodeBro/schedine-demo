"""Un giro completo nel cloud (GitHub Actions, ogni 15 minuti con la sveglia Cloudflare):
scarica partite e quote reali, i 30 agenti giocano, referta i risultati,
esporta i dati per la dashboard pubblicata su GitHub Pages.

    python cloud_run.py --db state/schedine.db --site site
Chiavi facoltative (variabili d'ambiente): GEMINI_API_KEY, ODDS_API_KEY, GROQ_API_KEY,
OPENROUTER_API_KEY, TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID; CLOUD_SECRET per dashboard admin e stato condiviso.
"""
import argparse
import hashlib
import os
import re
import shutil
import sys
import time
import traceback
from datetime import datetime, timezone

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(line_buffering=True)
    except (ValueError, OSError):
        pass

from schedine import usage

usage.install()  # conta le chiamate API del giro per la dashboard admin

from schedine import api, health, posts, silenzio, webassets
from schedine.engine import Engine

ROOT = os.path.dirname(os.path.abspath(__file__))


def _rimuovi_vocali(db):
    """I vocali degli agenti non si fanno piu' (19/12/2026): una volta sola si cancellano audio, dati e post audio
    rimasti nello stato, cosi' il sito non mostra condivisioni o commenti a vocali che non esistono piu'."""
    if db.get_meta("vocali_rimossi"):
        return
    with db.lock:
        n_audio = db.one("SELECT COUNT(*) AS n FROM assets")["n"]
        db.x("DELETE FROM assets")
        try:
            n_soc = db.one("SELECT COUNT(*) AS n FROM social WHERE post_key LIKE 'audio:%' OR post_key LIKE 'podcast:%'")["n"]
            db.x("DELETE FROM social WHERE post_key LIKE 'audio:%' OR post_key LIKE 'podcast:%'")
        except Exception:
            n_soc = 0  # tabella social non ancora creata
        db.x("DELETE FROM meta WHERE key IN ('podcast_meta', 'tts_rpd_exhausted')")
    db.set_meta("vocali_rimossi", time.time())
    print(f"[vocali] rimossi: {n_audio} audio e {n_soc} post/commenti collegati")


def _sblocca_modelli(db):
    """Una volta sola (01/01/2027): toglie i blocchi messi dalla vecchia lettura dei 429, che scambiava un limite al
    minuto del piano gratuito per "modello solo a pagamento" e fermava Decision 2 e i Gemini Flash per 7 giorni."""
    if db.get_meta("blocchi_429_rimossi"):
        return
    tolti = sorted({*(db.get_meta("decision_paid_models") or {}), *(db.get_meta("ai_paid_models") or {})})
    for k in ("decision_paid_models", "decision_model_blocked", "decision_models", "ai_paid_models"):
        db.set_meta(k, {})
    db.set_meta("decision_blocked_until", 0)
    db.set_meta("decision_active_model", "gemini-decision-2")
    why = db.get_meta("ai_blocked_why") or {}
    db.set_meta("ai_blocked", {m: t for m, t in (db.get_meta("ai_blocked") or {}).items()
                               if "piano gratuito" not in str(why.get(m) or "")})
    db.set_meta("blocchi_429_rimossi", time.time())
    print(f"[modelli] tolti i blocchi sbagliati: {', '.join(tolti) or 'nessuno'}")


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
        "decision_model": os.environ.get("DECISION_MODEL", ""),
        "odds_api": {"key": os.environ.get("ODDS_API_KEY", "")},
    }
    t_start = time.time()
    deadline = t_start + 960  # lascia margine sicuro entro i 20 min di GitHub Actions per export e salvataggio stato
    posts.reset_filter_rejects()
    phases, errors = {}, []

    def phase(name, fn):
        t0 = time.time()
        try:
            fn()
        except Exception as e:
            errors.append(f"{name}: {type(e).__name__}: {e}")
            print(f"[{name}] errore: {type(e).__name__}: {e}")
            if name == "gioco":
                traceback.print_exc()
        phases[name] = round(time.time() - t0, 2)

    engine = Engine(cfg)
    _rimuovi_vocali(engine.db)
    _sblocca_modelli(engine.db)
    if args.reset_bets or os.environ.get("RESET_BETS", "").lower() == "true":
        engine.reset_bets()
        print("[reset] schedine azzerate (risultati storici, notizie e cache quote conservati)")
    def gioco():
        try:
            engine.tick(deadline=deadline - 180)
        except Exception as e:
            engine.last_error = f"{type(e).__name__}: {e}"
            raise
    phase("gioco", gioco)
    if usage.flag("social_paused"):
        print("[social] in pausa dalla dashboard admin: niente post e commenti")
    else:
        ran_posts = {"ok": False}

        def run_module(name):
            import importlib
            if time.time() >= deadline:
                print(f"[{name}] saltato per budget temporale globale esaurito")
                return
            mod = importlib.import_module(f"schedine.{name}")
            if name == "posts":
                mod.update(engine.db, engine.cfg, deadline=deadline)
                ran_posts["ok"] = True
            else:
                mod.update(engine.db, engine.cfg, deadline=deadline, sync_mem=not ran_posts["ok"])
        for name in ("posts", "social"):
            phase(name, lambda n=name: run_module(n))

    def _vacuum():
        # VACUUM una volta al giorno basta: salva vacuum_day SOLO dopo successo
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        if engine.db.get_meta("vacuum_day") != today:
            with engine.db.lock:
                engine.db.conn.execute("VACUUM")
            engine.db.set_meta("vacuum_day", today)
    phase("vacuum", _vacuum)
    s = api.export_static(engine, os.path.join(args.site, "data"))
    static_dir = os.path.join(ROOT, "schedine", "static")
    webassets.write_app_js(os.path.join(args.site, "app.js"), minify=True)  # unione dei file in schedine/static/js/
    for asset in ("index.html", "styles.css", "privacy.html", "regole.html", "invito.html", "theme.js", "sw.js", "manifest.webmanifest",
                  "logo.svg", "og-card.png", "admin.html", "admin.js"):
        src = os.path.join(static_dir, asset)
        if os.path.exists(src):
            shutil.copy(src, os.path.join(args.site, asset))
    # Cache busting automatico su index.html e admin.html pubblicati in site/
    def _vhash(fname):
        fp = os.path.join(args.site, fname)
        if not os.path.isfile(fp):
            return ""
        with open(fp, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()[:8]

    for html_name, refs in (
        ("index.html", ("styles.css", "app.js", "theme.js")),
        ("admin.html", ("admin.js", "theme.js")),
    ):
        hp = os.path.join(args.site, html_name)
        if os.path.isfile(hp):
            with open(hp, encoding="utf-8") as f:
                txt = f.read()
            for rname in refs:
                vh = _vhash(rname)
                if vh:
                    txt = re.sub(
                        rf'(href|src)="{re.escape(rname)}(?:\?v=[a-f0-9]+)?"',
                        rf'\1="{rname}?v={vh}"',
                        txt,
                    )
            with open(hp, "w", encoding="utf-8") as f:
                f.write(txt)
    # Inietta lo short-hash di app.js+styles.css nel Service Worker cosi' il browser aggiorna subito cache/avatar/bio
    sw_path = os.path.join(args.site, "sw.js")
    if os.path.isfile(sw_path):
        vh_app = _vhash("app.js")
        vh_css = _vhash("styles.css")
        vh_idx = _vhash("index.html")
        if vh_app:
            with open(sw_path, encoding="utf-8") as f:
                sw_txt = f.read()
            sw_txt = re.sub(
                r'const CACHE_NAME = "([^"]+)";',
                rf'const CACHE_NAME = "\1-{vh_app[:6]}{vh_css[:4]}{vh_idx[:4]}";',
                sw_txt,
                count=1,
            )
            # i file da tenere offline sono quelli che la pagina chiede davvero (app.js?v=...), non una seconda copia
            for rname in ("app.js", "styles.css", "theme.js"):
                sw_txt = sw_txt.replace(f'"./{rname}"', f'"./{rname}?v={_vhash(rname)}"')
            with open(sw_path, "w", encoding="utf-8") as f:
                f.write(sw_txt)
    for sub in ("icons", "avatars"):
        sub_src = os.path.join(static_dir, sub)
        if os.path.isdir(sub_src):
            shutil.copytree(sub_src, os.path.join(args.site, sub), dirs_exist_ok=True)
    print("Portafogli:", ", ".join(f"{b['name']} {b['equity']:.2f}" for b in s["bots"]))
    print("Partite aperte:", s["open_events"], "- schedine totali:", s["slips"])
    tot_s = round(time.time() - t_start, 1)
    ph_txt = " ".join(f"{k}={v}s" for k, v in phases.items())
    print(f"[fasi] {ph_txt} totale={tot_s}s")
    if silenzio.summary():
        print(f"[fasi] {silenzio.summary()}")
    prov_err = getattr(engine.provider, "last_error", None)
    all_errors = list(errors)
    if engine.last_error and engine.last_error not in all_errors:
        all_errors.append(engine.last_error)
    if prov_err and prov_err not in all_errors:
        all_errors.append(f"provider: {prov_err}")
    health_data = health.compute_health(
        engine.db,
        errors=all_errors,
        duration_s=round(time.time() - t_start, 1),
        filter_rejects=posts.get_filter_rejects(),
        has_gemini=bool(os.environ.get("GEMINI_API_KEY")),
        open_events=s.get("open_events") or 0,
        ai_paused=bool(usage.flag("ai_paused")),
        bots_paused=usage.bots_paused(),
    )
    engine.db.set_meta("health_status", health_data)
    try:
        from schedine import telegram_notify
        telegram_notify.notify(engine.db)
        telegram_notify.notify_health(engine.db, health_data)
    except Exception as e:
        safe_e = re.sub(r"bot[^/\s]+", "bot***", str(e))
        print(f"[telegram] errore: {type(e).__name__}: {safe_e}")
    try:
        meta = engine.db.get_meta
        now = time.time()
        quotas = {
            "ai_blocked": {m: t for m, t in (meta("ai_blocked") or {}).items() if t > now},
            "ai_search_blocked": {m: t for m, t in (meta("ai_search_blocked") or {}).items() if isinstance(t, (int, float)) and t > now}
            if isinstance(meta("ai_search_blocked") or {}, dict) else {},
            "decision_blocked_until": meta("decision_blocked_until"),
        }
        usage.share_llm_keys()
        try:
            from schedine import model_rank
            rank = model_rank.summary(engine.db)
            rank["latency"] = engine.db.get_meta("llm_latency") or {}
        except Exception as e:
            rank = {"error": f"{type(e).__name__}: {e}"}
        usage.send_run({
            "model_rank": rank,
            "health": health_data,
            "started_at": datetime.fromtimestamp(t_start, timezone.utc).isoformat(),
            "duration_s": round(time.time() - t_start, 1),
            "trigger": os.environ.get("GITHUB_EVENT_NAME", "locale"),
            "run_id": os.environ.get("GITHUB_RUN_ID", ""),
            "ok": not all_errors,
            "error": "; ".join(all_errors)[:2000] or None,
            "phases": phases,
            "state_quotas": quotas,
            "provider": s.get("provider"),
            "stats": {"open_events": s.get("open_events"), "slips": s.get("slips")},
            "bots": [{"id": b.get("id"), "name": b.get("name"), "equity": b.get("equity"), "bankroll": b.get("bankroll"),
                      "pending": b.get("pending"), "roi": b.get("roi")} for b in s.get("bots", [])],
            "paused": {"bots": sorted(usage.bots_paused()), "ai": usage.flag("ai_paused"), "social": usage.flag("social_paused")},
        })
    except Exception as e:
        print(f"[uso API] riepilogo non inviato: {type(e).__name__}: {e}")
    with engine.db.lock:
        engine.db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    engine.db.conn.close()


if __name__ == "__main__":
    main()
