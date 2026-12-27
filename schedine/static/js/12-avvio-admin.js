/* ---------- aggiornamento ---------- */
let LAST_FULL = 0, LAST_GEN = "", refreshBusy = false;
let DOSSIERS_GEN = null, dossiersPromise = null;
let RANK_EXTRAS_GEN = null, rankExtrasPromise = null;
let CAL_GEN = null, calPromise = null;

async function ensureCalibration() {
  if (STATIC === null) return false;
  if (CAL_GEN === LAST_GEN && CALIBRATION) return false;
  if (calPromise) return calPromise;
  const gen = LAST_GEN;
  calPromise = api("api/calibration").then(c => {
    if (c && typeof c === "object") {
      CALIBRATION = c;
      CAL_GEN = gen;
      if (typeof renderCalibration === "function") renderCalibration();
      return true;
    }
    return false;
  }).catch(() => false).finally(() => { calPromise = null; });
  return calPromise;
}

/* slips_compact.json: i dati di ogni partita stanno una volta sola in "events"; qui tornano su ogni giocata */
function unpackSlips(d) {
  if (Array.isArray(d)) return d;
  const events = d?.events || {};
  return (d?.slips || []).map(s => ({
    ...s,
    legs: (s.legs || []).map(({ _no, ...l }) => {
      const leg = { slip_id: s.id, ...(events[l.event_id] || {}), ...l };
      for (const k of _no || []) delete leg[k];
      return leg;
    }),
  }));
}
const loadSlips = () => (STATIC
  ? api("api/slips_compact").then(unpackSlips).catch(() => api("api/slips"))
  : api("api/slips?limit=150")).catch(() => []);

async function ensureDossiers() {
  if (STATIC === null) return false;
  if (DOSSIERS_GEN === LAST_GEN && Object.keys(DOSSIERS || {}).length) return false;
  if (dossiersPromise) return dossiersPromise;
  const gen = LAST_GEN;
  dossiersPromise = api("api/dossiers").then(dos => {
    if (dos && typeof dos === "object") {
      DOSSIERS = dos;
      DOSSIERS_GEN = gen;
      indexTeamLogos();
      if (activeView === "play") renderSlipBox();
      if (activeView === "intel") renderRadar();
      return true;
    }
    return false;
  }).catch(() => false).finally(() => { dossiersPromise = null; });
  return dossiersPromise;
}

async function ensureRankExtras() {
  if (STATIC === null) return false;
  if (RANK_EXTRAS_GEN === LAST_GEN) return false;
  if (rankExtrasPromise) return rankExtrasPromise;
  const gen = LAST_GEN;
  rankExtrasPromise = Promise.all([
    api("api/history").catch(() => ({})),
    api("api/markets").catch(() => []),
    api("api/leagues").catch(() => []),
  ]).then(([h, m, l]) => {
    H = h || {};
    RANK_EXTRAS_GEN = gen;
    renderChart(H);
    renderMarkets(Array.isArray(m) ? m : []);
    renderLeagues(Array.isArray(l) ? l : []);
    return true;
  }).catch(() => false).finally(() => { rankExtrasPromise = null; });
  return rankExtrasPromise;
}

async function refresh(full) {
  if (refreshBusy) return;
  refreshBusy = true;
  try {
    if (STATIC === null) await detect();
    const st = await api("api/state");
    // sul sito pubblico i file del motore cambiano solo a ogni giro (ogni 15 minuti): si riscarica tutto
    // quando arriva un giro nuovo (o ogni 5 minuti), altrimenti basta aggiornare saldi e classifica
    if (full === "auto") full = !LAST_FULL || (st.updated_at || "") !== LAST_GEN || Date.now() - LAST_FULL > 5 * 60000;
    if (full) {
      LAST_FULL = Date.now(); LAST_GEN = st.updated_at || "";
      const [intel, cat, slips] = await Promise.all([
        api("api/intel").catch(() => []),
        api("api/events").catch(() => ({ labels: {}, events: [] })),
        loadSlips(),
      ]);
      INTEL = Array.isArray(intel) ? intel : [];
      if (cat && Array.isArray(cat.events)) CATALOG = cat;
      ALLSLIPS = Array.isArray(slips) ? slips : [];
      SLIPS_GEN = st.updated_at || "";
      indexTeamLogos();
      renderState(st); renderRadar(); renderEvents(); renderSlipBox(); renderHot();
      await Promise.all([loadMe(), loadLeaderboard(), loadReactions(), loadConsensus(), loadSocial()]);
      indexTeamLogos();
      if (S && !storyState) renderAgents(S);
      await loadFeed();
      fetchLiveScoreboard(false);
      // dossier, andamento, mercati e campionati (centinaia di KB) si scaricano solo quando servono: scheda Gioca,
      // Classifica, partita aperta, copia smart. Il feed non ne ha bisogno.
      if (activeView === "rank") { ensureRankExtras(); if (rankMode === "models") ensureCalibration(); }
      if (activeView === "intel" || activeView === "play" || mmState) ensureDossiers();
    } else {
      renderState(st);
      renderLeaderboard();
    }
  } catch (e) { $("error").hidden = false; $("error").textContent = "Dati non raggiungibili, riprovo tra poco."; }
  finally { refreshBusy = false; }
}
renderAuthBar(); renderSlipBox();
handleOAuthReturn();
handleEmailConfirm();
handlePasswordRecovery();
$("toggle").onclick = async () => { await api("api/control", { action: S && S.running ? "pause" : "resume" }); refresh(true); };
$("step").onclick = async () => {
  $("step").disabled = true; $("step").textContent = "Aggiorno…";
  await api("api/control", { action: "step" }); $("step").disabled = false; refresh(true);
};
$("speed").onchange = async e => { await api("api/control", { action: "speed", value: +e.target.value }); };
$("reset").onclick = async () => {
  if (!confirm("Ricominciare da zero? Saldi, schedine e storico verranno cancellati.")) return;
  await api("api/control", { action: "reset" }); refresh(true);
};
let n = 0;
refresh(true).then(() => {
  handleDeepLink();
  // indirizzo con la sezione (#live, #rank...): si apre li', e "indietro" torna al feed
  const startView = location.hash.slice(1);
  if (VIEW_NAMES.has(startView) && startView !== "dash" && activeView === "dash") {
    try { history.replaceState({ cbv: "dash" }, "", location.pathname + location.search); history.pushState({ cbv: startView }, "", "#" + startView); } catch (e) {}
    switchView(startView, { fromPop: true });
  }
  // con l'app in secondo piano non si scarica nulla (batteria e dati); al ritorno si aggiorna subito
  setInterval(() => { if (document.visibilityState === "visible") refresh(STATIC ? "auto" : ++n % 15 === 0); }, STATIC ? 60000 : 8000);
  setInterval(refreshCredits, 20000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { refreshCredits(); if (STATIC) refresh("auto"); }
  });
  setInterval(() => { if (document.visibilityState === "visible") { fetchLiveScoreboard(false); if (ME) loadNotifications(); } }, 30000);
});

/* ------------------------------------------------------------------ statistiche per la dashboard admin
   Una sessione per apertura dell'app (nuova dopo 30 minuti di pausa): dispositivo, sistema, browser,
   provenienza (referrer/utm al primo arrivo), paese e citta' (dal Worker Cloudflare), schermate viste.
   Si salva con la funzione Supabase track_session.
   SOLO CON IL CONSENSO (cb_consent = "yes"): senza, non si salva nessun identificativo del visitatore e non si chiede
   la posizione; per chi ha fatto l'accesso parte solo il controllo minimo (sessione e account sospeso), senza dispositivo,
   provenienza o citta'. La scelta si cambia da "Statistiche d'uso" (piede della pagina e Impostazioni). */
(function adminStats() {
  const GEO_URL = "https://combibet-sveglia.andreaviola1111.workers.dev/geo";
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } };
  const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const allowed = () => ls("cb_consent") === "yes";
  const now = Date.now();
  let sid = ss("cb_sid");
  if (!sid || now - Number(ss("cb_sid_t") || 0) > 30 * 60000) { sid = rid(); ss("cb_sid", sid); }
  ss("cb_sid_t", String(now));
  let vid = allowed() ? (ls("cb_vid") || (() => { const v = rid(); ls("cb_vid", v); return v; })()) : sid;

  const qs = new URLSearchParams(location.search);
  const refHost = (() => { try { const h = new URL(document.referrer).hostname; return h && h !== location.hostname ? h : ""; } catch (e) { return ""; } })();
  const initFirstTouch = {
    referrer: refHost ? document.referrer.slice(0, 300) : "", ref_host: refHost,
    utm_source: qs.get("utm_source") || qs.get("ref") || "", utm_medium: qs.get("utm_medium") || "",
    utm_campaign: qs.get("utm_campaign") || "", landing: location.pathname + location.search.slice(0, 120),
    first_at: new Date().toISOString(),
  };
  let firstTouch = {};
  function ensureFirstTouch() {
    if (!allowed()) { firstTouch = {}; return; }
    if (!ls("cb_ft")) ls("cb_ft", JSON.stringify(initFirstTouch));
    try { firstTouch = JSON.parse(ls("cb_ft") || "{}") || {}; } catch (e) { firstTouch = {}; }
  }
  ensureFirstTouch();

  function consentBox() {
    if (document.getElementById("consentBox")) return;
    const box = document.createElement("div");
    box.id = "consentBox";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Statistiche d'uso");
    box.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:10000;max-width:560px;margin:0 auto;padding:14px 16px;"
      + "border-radius:16px;background:var(--card,#fff);color:var(--ink,#111);border:1px solid var(--line,rgba(0,0,0,.12));"
      + "box-shadow:0 12px 32px rgba(0,0,0,.22);font-size:14px;line-height:1.45";
    box.innerHTML = `<div><b>Statistiche d'uso</b><br>Possiamo contare le visite (tipo di dispositivo, città approssimativa,
      provenienza e schermate viste) per migliorare CombiBet? Niente pubblicità, niente cessione a terzi.
      <a href="privacy.html" style="font-weight:700">Privacy</a></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
        <button type="button" class="btn" data-consent="no">No, grazie</button>
        <button type="button" class="btn primary" data-consent="yes">Va bene</button></div>`;
    box.addEventListener("click", e => {
      const v = e.target?.closest?.("[data-consent]")?.dataset.consent;
      if (!v) return;
      ls("cb_consent", v);
      box.remove();
      if (v === "yes") {
        if (!ls("cb_vid")) ls("cb_vid", rid());
        vid = ls("cb_vid") || sid; base.vid = vid;
        ensureFirstTouch();
        startHi(); startGeo(); send(typeof activeView !== "undefined" ? activeView : "");
      } else {
        try { ["cb_vid", "cb_ft"].forEach(k => localStorage.removeItem(k)); sessionStorage.removeItem("cb_geo"); } catch (e) {}
        vid = sid; base.vid = sid; geo = null; firstTouch = {};
      }
    });
    document.body.appendChild(box);
  }
  window.cbConsent = consentBox;
  ["footerConsentBtn", "setConsentBtn"].forEach(id => document.getElementById(id)?.addEventListener("click", consentBox));
  if (!ls("cb_consent")) setTimeout(consentBox, 2500);

  const ua = navigator.userAgent || "";
  const m = (re, i = 1) => { const r = re.exec(ua); return r ? r[i] : ""; };
  const isIpad = /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPod/.test(ua) || isIpad ? "iOS" : /CrOS/.test(ua) ? "ChromeOS"
    : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Altro";
  const osVer = os === "Android" ? m(/Android ([\d.]+)/) : os === "iOS" ? m(/OS (\d+[_\d]*)/).replace(/_/g, ".")
    : os === "Windows" ? m(/Windows NT ([\d.]+)/) : os === "macOS" ? m(/Mac OS X ([\d_]+)/).replace(/_/g, ".") : "";
  const browser = /CombiBet(?:App|Desktop)\//.test(ua) ? "App CombiBet" : /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /OPR\/|Opera/.test(ua) ? "Opera" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? (/; wv\)/.test(ua) ? "WebView" : "Chrome")
    : /Safari\//.test(ua) ? "Safari" : "Altro";
  const browserVer = m(/(?:EdgA?|SamsungBrowser|OPR|Firefox|FxiOS|CriOS|Chrome|Version)\/(\d+)/);
  const device = isIpad || /Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? "tablet"
    : /Mobi|iPhone|Android/.test(ua) ? "mobile" : "desktop";
  let model = os === "Android" ? m(/Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]+?)(?: Build|\))/i) : os === "iOS" ? (isIpad ? "iPad" : "iPhone") : "";
  if (model === "K") model = "";  // Chrome recente nasconde il modello nello user agent
  const standalone = IS_PACKAGED_APP || navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
  const platform = IS_DESKTOP_APP ? "app-windows" : IS_NATIVE_APP ? (os === "Android" ? "app-android" : "app")
    : standalone ? "pwa" : "web";
  const base = {
    sid, vid, platform, os, os_ver: osVer, browser, browser_ver: browserVer, device, model,
    screen: `${screen.width || 0}x${screen.height || 0}`, lang: navigator.language || "",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "", standalone,
    app_ver: m(/CombiBetApp\/([\d.]+)/) || m(/CombiBetDesktop\/([\d.]+)/) || "web",
    referrer: refHost ? document.referrer.slice(0, 300) : "", ref_host: refHost,
    utm_source: qs.get("utm_source") || qs.get("ref") || "", utm_medium: qs.get("utm_medium") || "",
    utm_campaign: qs.get("utm_campaign") || "", landing: location.pathname + location.search.slice(0, 120),
  };

  let hiDone = false, hiP = Promise.resolve();
  function startHi() {
    if (hiDone || !allowed()) return hiP;
    hiDone = true;
    hiP = navigator.userAgentData?.getHighEntropyValues
      ? navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"]).then(v => {
          if (v.model) base.model = v.model;
          if (os === "Windows" && v.platformVersion) base.os_ver = parseInt(v.platformVersion, 10) >= 13 ? "11" : "10";
        }).catch(() => {})
      : Promise.resolve();
    return hiP;
  }
  startHi();
  let geo = null; try { geo = allowed() ? JSON.parse(ss("cb_geo") || "null") : null; } catch (e) {}
  let geoP = Promise.resolve();
  function startGeo() {
    if (geo || !allowed()) return geoP;
    geoP = fetch(GEO_URL, { cache: "no-store" }).then(r => r.ok ? r.json() : null)
      .then(g => { if (g) { geo = g; ss("cb_geo", JSON.stringify(g)); } }).catch(() => {});
    return geoP;
  }
  startGeo();

  let banCheckedFor = "";
  async function checkMyBan() {
    if (allowed() || !AUTH?.user?.id || banCheckedFor === AUTH.user.id) return;
    const tok = typeof ensureSession === "function" ? await ensureSession() : AUTH?.access_token;
    if (!tok) return;
    banCheckedFor = AUTH.user.id;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/check_my_ban`, {
        method: "POST",
        headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: "{}",
      });
      if (!r.ok) return;
      const d = await r.json().catch(() => null);
      if ((d === true || (d && d.banned)) && !window.__cbBannedShown) {
        window.__cbBannedShown = true;
        showSiteBanner("⛔ Il tuo account è sospeso: non puoi giocare né commentare. Scrivici se pensi sia un errore.", "danger", null);
      }
    } catch (e) {}
  }
  window.cbCheckBan = checkMyBan;

  let last = 0;
  async function send(tab) {
    if (!allowed()) {
      if (AUTH?.user?.id) checkMyBan();
      return;
    }
    await Promise.all([hiP, geoP]);
    const body = { ...base, tab: tab || "", first_touch: firstTouch,
      country: geo?.country || "", region: geo?.region || "", city: geo?.city || "", isp: geo?.isp || "" };
    const post = token => fetch(`${SB_URL}/rest/v1/rpc/track_session`, {
      method: "POST", keepalive: true,
      headers: { ...sbHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({ p: body }),
    });
    try {
      let r = await post(AUTH?.access_token);
      if (r.status === 401 && AUTH?.access_token) r = await post(null);
      last = Date.now(); ss("cb_sid_t", String(last));
      if (r.ok) {
        const d = await r.json().catch(() => null);
        if (d && d.banned && !window.__cbBannedShown) {
          window.__cbBannedShown = true;
          showSiteBanner("⛔ Il tuo account è sospeso: non puoi giocare né commentare. Scrivici se pensi sia un errore.", "danger", null);
        }
      }
    } catch (e) {}
  }
  window.cbTrack = send;
  if (typeof switchView === "function") {
    const orig = switchView;
    switchView = function (v, opts) { const r = orig.call(this, v, opts); if (allowed()) send(v); return r; };
  }
  setTimeout(() => {
    if (allowed()) send(typeof activeView !== "undefined" ? activeView : "dash");
    else if (AUTH?.user?.id) checkMyBan();
  }, 1500);
  // battito ogni 2 minuti con l'app aperta (solo se l'utente ha acconsentito alle statistiche)
  setInterval(() => { if (allowed() && document.visibilityState === "visible" && Date.now() - last > 110000) send(""); }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (allowed() && document.visibilityState === "visible" && last && Date.now() - last > 30 * 60000) { sid = rid(); ss("cb_sid", sid); base.sid = sid; send(""); }
  });
})();

/* ------------------------------------------------------------------ annuncio e manutenzione (dalla dashboard admin) */
function showSiteBanner(text, level, dismissKey) {
  let el = document.getElementById("siteBanner");
  if (!el) {
    el = document.createElement("div");
    el.id = "siteBanner";
    el.setAttribute("role", "status");
    const top = document.querySelector("header.top");
    (top && top.parentNode ? top.parentNode : document.body).insertBefore(el, top || document.body.firstChild);
  }
  const bg = { info: "var(--pend-bg)", warn: "#FEF3C7", danger: "#FEE2E2", ok: "#DCFCE7" }[level] || "var(--pend-bg)";
  const fg = { warn: "#78350F", danger: "#7F1D1D", ok: "#14532D" }[level] || "var(--ink)";
  el.style.cssText = `display:flex;gap:10px;align-items:center;padding:9px 14px;background:${bg};color:${fg};border-bottom:1px solid var(--line);font-size:13.5px;line-height:1.4`;
  el.innerHTML = `<span style="flex:1;min-width:0">${esc(text)}</span>` + (dismissKey ? `<button type="button" aria-label="Chiudi" style="border:0;background:transparent;color:inherit;font-size:18px;cursor:pointer;width:30px;height:30px">×</button>` : "");
  const x = el.querySelector("button");
  if (x) x.onclick = () => { try { localStorage.setItem("cb_banner_x", dismissKey); } catch (e) {} el.remove(); };
}
(async function loadSiteSettings() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/app_settings?select=key,value&key=in.(announcement,maintenance,reload)`, { headers: sbHeaders(), cache: "no-store" });
    if (!r.ok) return;
    const rows = await r.json();
    const cfg = Object.fromEntries((Array.isArray(rows) ? rows : []).map(x => [x.key, x.value]));
    if (cfg.reload && typeof cfg.reload === "object") {
      RELOAD_CFG = {
        threshold: Number(cfg.reload.threshold ?? 50),
        amount: Number(cfg.reload.amount ?? 250),
        cooldown_days: Number(cfg.reload.cooldown_days ?? 7),
      };
      if (typeof renderReloadNotice === "function") renderReloadNotice();
    }
    if (cfg.maintenance === true) {
      showSiteBanner("🛠️ CombiBet è in manutenzione: per qualche minuto non si possono giocare schedine né commentare.", "warn", null);
      return;
    }
    const a = cfg.announcement || {};
    const text = String(a.text || "").trim();
    if (!text) return;
    const key = String(text.length) + ":" + text.slice(0, 40);
    let closed = null; try { closed = localStorage.getItem("cb_banner_x"); } catch (e) {}
    if (closed !== key) showSiteBanner(text, a.level || "info", key);
  } catch (e) {}
})();
