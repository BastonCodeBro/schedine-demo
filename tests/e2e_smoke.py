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


AUTH_PASSWORD_CALLS = []
AUTH_PASSWORD_NETFAIL = {"drop": False}


def _auth_password(body):
    """Finta funzione auth-password: il link "scaduto..." non vale, gli altri fanno entrare."""
    AUTH_PASSWORD_CALLS.append(body)
    if body["action"] == "reset" and body["token_hash"].startswith("scaduto"):
        return {"status": 400, "json": {"error": "Il link è scaduto o è già stato usato: chiedine uno nuovo", "code": "link"}}
    if body["action"] == "reset" and body["token_hash"].startswith("incerto"):
        return {"status": 400, "json": {"error": "Il link è scaduto o è già stato usato: chiedine uno nuovo", "code": "link"}}
    session = {"access_token": "at", "refresh_token": "rt", "expires_in": 3600, "user": {"id": "u1", "email": "a@example.com"}}
    return {"status": 200, "json": {"ok": True, "session": session}}


def _setup_routes(page, base_url):
    def _intercept(route):
        url = route.request.url
        if url.startswith(base_url):
            route.continue_()
            return
        if "/functions/v1/auth-password" in url:
            if AUTH_PASSWORD_NETFAIL["drop"]:
                AUTH_PASSWORD_NETFAIL["drop"] = False
                route.abort("failed")
                return
            route.fulfill(**_auth_password(route.request.post_data_json))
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
                    # CTA ospite in Gioca apre la registrazione
                    bs_btn_txt = page.locator("#bsSubmit").inner_text()
                    assert "Registrati gratis e gioca" in bs_btn_txt, f"CTA ospite inattesa: {bs_btn_txt}"
                    page.click("#bsSubmit")
                    page.wait_for_selector("#authModal:not([hidden])", timeout=5000)
                    assert page.is_visible("#fUserWrap"), "La CTA ospite deve aprire signup"
                    page.click("#authClose")
                    # Presenza link regole.html, #setInviteBtn, #lbBench, #reportModal
                    assert page.locator('a[href="regole.html"]').count() >= 1
                    assert page.locator("#setInviteBtn").count() == 1
                    assert page.locator("#lbBench").count() == 1
                    assert page.locator("#reportModal").count() == 1
                    print("[e2e] OK Flusso 2: Gioca + 3 leg + Sistema 2/3 + Check IA + CTA ospite")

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

                    # Flusso 5: Password dimenticata (richiesta del link, campo nascosto corto, rete caduta, link scaduto, nuova password)
                    page.evaluate("() => openAuthModal('login')")
                    page.fill("#fEmail", "a@example.com")
                    page.fill("#fPass", "abc")  # <6 caratteri nel campo nascosto non deve bloccare «Mandami il link»
                    page.click("#authForgot")
                    page.wait_for_selector("#fPassWrap", state="hidden", timeout=5000)
                    assert page.input_value("#fEmail") == "a@example.com", "l'email già scritta va tenuta"
                    page.click("#authSubmit")
                    page.wait_for_selector("#authOk:not([hidden])", timeout=5000)
                    assert AUTH_PASSWORD_CALLS[-1] == {"action": "request", "email": "a@example.com"}
                    page.click("#authForgot")
                    page.wait_for_selector("#fPassWrap:not([hidden])", timeout=5000)

                    page.goto(f"{base_url}/?recupero=scaduto123", wait_until="domcontentloaded")
                    page.wait_for_selector("#authModal:not([hidden])", timeout=10000)
                    assert "recupero" not in page.url, "il codice non deve restare nell'indirizzo"
                    assert len(AUTH_PASSWORD_CALLS) == 1, "aprire il link non deve consumarlo"
                    page.fill("#fPass", "Cavallo-Blu-77")
                    page.click("#authSubmit")
                    page.wait_for_selector("#authErr:not([hidden])", timeout=5000)
                    assert "scaduto" in page.inner_text("#authErr") and page.is_visible("#fEmail")

                    # Rete caduta durante il salvataggio: messaggio italiano e, al retry con link gia' usato, suggerimento di accedere
                    page.goto(f"{base_url}/?recupero=incerto789", wait_until="domcontentloaded")
                    page.wait_for_selector("#authModal:not([hidden])", timeout=10000)
                    page.fill("#fPass", "Cavallo-Blu-77")
                    AUTH_PASSWORD_NETFAIL["drop"] = True
                    page.click("#authSubmit")
                    page.wait_for_selector("#authErr:not([hidden])", timeout=5000)
                    net_err = page.inner_text("#authErr")
                    assert "Connessione" in net_err and "Failed to fetch" not in net_err, f"Errore rete inatteso: {net_err}"
                    page.click("#authSubmit")
                    page.wait_for_selector("#fEmailWrap:not([hidden])", timeout=5000)
                    retry_err = page.inner_text("#authErr")
                    assert "Prova ad accedere" in retry_err and page.is_visible("#fPass"), f"Retry inatteso: {retry_err}"

                    page.goto(f"{base_url}/?recupero=buono456", wait_until="domcontentloaded")
                    page.wait_for_selector("#authModal:not([hidden])", timeout=10000)
                    page.fill("#fPass", "Cavallo-Blu-77")
                    page.click("#authSubmit")
                    page.wait_for_selector("#authOk:not([hidden])", timeout=5000)
                    assert AUTH_PASSWORD_CALLS[-1] == {"action": "reset", "token_hash": "buono456", "password": "Cavallo-Blu-77"}
                    assert page.evaluate("() => JSON.parse(localStorage.getItem('schedine_auth')).access_token") == "at"
                    assert page.get_attribute("#fEmail", "autocomplete") == "username"
                    assert page.input_value("#fEmail") == "a@example.com", "l'email va scritta nel campo username per il gestore password"
                    page.click("#authClose")
                    print("[e2e] OK Flusso 5: Password dimenticata")

                    assert not page_errors, f"Errori JS pageerror rilevati: {page_errors}"
                    # Ignora eventuali errori di rete su asset esterni abortiti intenzionalmente
                    real_console_errs = [e for e in console_errors if "ERR_FAILED" not in e and "net::" not in e and "status of 400" not in e]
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
