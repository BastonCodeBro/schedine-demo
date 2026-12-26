"""Test E2E automatizzati con Playwright sui flussi critici di CombiBet.

Eseguibile direttamente:
    python tests/e2e_smoke.py
"""
import os
import sys
import tempfile
import threading
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from playwright.sync_api import sync_playwright  # noqa: E402
from schedine.engine import Engine  # noqa: E402
from schedine.server import serve  # noqa: E402


def _launch_browser(p):
    """Usa Chromium (CI) con fallback automatico su Edge/Chrome locali (Windows)."""
    last_err = None
    for kwargs in ({"headless": True}, {"headless": True, "channel": "msedge"}, {"headless": True, "channel": "chrome"}):
        try:
            return p.chromium.launch(**kwargs)
        except Exception as e:
            last_err = e
    raise RuntimeError(f"Nessun browser Chromium/Edge/Chrome avviabile: {last_err}")


def _setup_routes(page, base_url):
    def _intercept(route):
        url = route.request.url
        if url.startswith(base_url):
            route.continue_()
            return
        if "supabase.co" in url or "workers.dev" in url or "espn.com" in url:
            route.fulfill(status=200, content_type="application/json", body="[]")
            return
        route.abort()

    page.route("**/*", _intercept)


def run_e2e():
    with tempfile.TemporaryDirectory() as tmp:
        eng = Engine({"db_path": os.path.join(tmp, "e2e.sqlite"), "mode": "sim", "seed": 42})
        srv = None
        try:
            eng.tick()
            eng.tick()
            eng.provider.prepare()
            # Sposta i kickoff degli eventi aperti nel futuro reale rispetto a Date.now() del browser
            now_utc = datetime.now(timezone.utc)
            open_rows = eng.db.q("SELECT id FROM events WHERE status='open' ORDER BY id")
            with eng.db.lock:
                for idx, row in enumerate(open_rows):
                    k = (now_utc + timedelta(hours=2 + idx)).strftime("%Y-%m-%dT%H:%M:00Z")
                    eng.db.conn.execute("UPDATE events SET kickoff=? WHERE id=?", (k, row["id"]))
                eng.db.conn.commit()

            srv = serve(eng, 0)
            port = srv.server_port
            base_url = f"http://127.0.0.1:{port}"
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()

            with sync_playwright() as p:
                browser = _launch_browser(p)
                try:
                    ctx = browser.new_context(viewport={"width": 1280, "height": 860})
                    page = ctx.new_page()
                    _setup_routes(page, base_url)
                    page_errors = []
                    console_errors = []
                    page.on("pageerror", lambda err: page_errors.append(str(err)))
                    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

                    # Flusso 1: Feed + apertura/chiusura modale partita
                    page.goto(base_url, wait_until="domcontentloaded")
                    page.wait_for_selector("#feed .post", timeout=15000)
                    match_btn = page.locator("#feed [data-open-match], #feed [data-leg-ev]").first
                    if match_btn.count() > 0:
                        match_btn.click()
                        page.wait_for_selector("#matchModal:not([hidden])", timeout=8000)
                        page.click("#mmClose")
                        page.wait_for_selector("#matchModal", state="hidden", timeout=5000)
                    print("[e2e] OK Flusso 1: Feed + Match Modal")

                    # Flusso 2: Gioca + 3 leg + Sistema 2/3 + Check IA + stake
                    page.click('#mainNav [data-view="play"]')
                    page.wait_for_selector("#eventsList .match-card", timeout=10000)
                    cards = page.locator("#eventsList .match-card")
                    picked = 0
                    for i in range(min(cards.count(), 6)):
                        qbtn = cards.nth(i).locator(".qbtn[data-ev]").first
                        if qbtn.count() > 0:
                            qbtn.click()
                            picked += 1
                            if picked >= 3:
                                break
                    assert picked >= 3, f"Selezionate solo {picked} partite"
                    page.wait_for_selector("#aiCheckBox", timeout=5000)
                    page.select_option("#bsSys", "2/3")
                    page.wait_for_selector("#bsSysHelp", timeout=5000)
                    sys_help = page.locator("#bsSysHelp").inner_text()
                    assert "3 colonne" in sys_help, f"Atteso '3 colonne' in #bsSysHelp, trovato: {sys_help}"
                    stake_inp = page.locator("#bsStake")
                    if stake_inp.count() > 0:
                        stake_inp.fill("15")
                    print("[e2e] OK Flusso 2: Gioca + 3 leg + Sistema 2/3 + Check IA")

                    # Flusso 3: Live + Classifica + Modelli & Calibrazione + Tema
                    page.click('#mainNav [data-view="live"]')
                    page.wait_for_selector("#view-live:not([hidden])", timeout=5000)
                    page.click('#mainNav [data-view="rank"]')
                    page.wait_for_selector("#view-rank:not([hidden])", timeout=5000)
                    page.click('#rankModeTabs [data-rm="models"]')
                    page.wait_for_selector("#modelsView:not([hidden])", timeout=8000)
                    # i dati di calibrazione arrivano dopo la scheda: si aspetta il contenuto, non solo la scheda
                    page.wait_for_function(
                        "() => /Torneo dei Modelli|Calibrazione/.test(document.getElementById('modelsView')?.innerText || '')",
                        timeout=10000)
                    models_txt = page.locator("#modelsView").inner_text()
                    assert "Torneo dei Modelli" in models_txt or "Calibrazione" in models_txt, "modelsView non renderizzata"
                    # Toggle tema chiaro/scuro
                    page.evaluate("() => { if (typeof applyTheme === 'function') { applyTheme('dark'); applyTheme('light'); } }")
                    print("[e2e] OK Flusso 3: Live + Classifica + Modelli & Calibrazione + Tema")

                    # Flusso 4: Deep Linking (?view=models, ?bot=ia) + Bookmark & filtro Salvati
                    page.goto(f"{base_url}/?view=models", wait_until="domcontentloaded")
                    page.wait_for_selector("#modelsView:not([hidden])", timeout=10000)
                    page.goto(f"{base_url}/?bot=ia", wait_until="domcontentloaded")
                    page.wait_for_selector("#drawer.on", timeout=10000)
                    page.click("#close")

                    page.goto(base_url, wait_until="domcontentloaded")
                    page.wait_for_selector("#feed [data-bmk]", timeout=10000)
                    page.locator("#feed [data-bmk]").first.click()
                    page.click('#feedTabs [data-ft="saved"]')
                    page.wait_for_selector("#feed .post", timeout=8000)
                    print("[e2e] OK Flusso 4: Deep Links + Bookmark + Salvati")

                    assert not page_errors, f"Errori JS pageerror rilevati: {page_errors}"
                    # Ignora eventuali errori di rete su asset esterni abortiti intenzionalmente
                    real_console_errs = [e for e in console_errors if "ERR_FAILED" not in e and "net::" not in e]
                    assert not real_console_errs, f"Errori console JS rilevati: {real_console_errs}"
                    print("[e2e] TUTTI I FLUSSI SUPERATI (0 errori JS)")
                finally:
                    browser.close()
        finally:
            if srv is not None:
                srv.shutdown()
                srv.server_close()
            eng.db.conn.close()


if __name__ == "__main__":
    run_e2e()
