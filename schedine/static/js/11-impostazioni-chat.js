/* ---------- PWA, App Modal e Deep Link ---------- */
let deferredInstallPrompt = null;
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true || IS_PACKAGED_APP;

function renderPwaInstallBox() {
  const box = $("pwaInstallBox");
  if (!box) return;
  if (isStandalone()) {
    box.innerHTML = `<div class="msg ok">CombiBet è già installata su questo dispositivo.</div>`;
    return;
  }
  if (deferredInstallPrompt) {
    box.innerHTML = `<div class="app-actions"><button type="button" class="btn primary" id="pwaInstallBtn">Installa CombiBet ora</button></div>`;
    $("pwaInstallBtn").onclick = async () => {
      try {
        await deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
      } catch (e) {}
      deferredInstallPrompt = null;
      renderPwaInstallBox();
    };
    return;
  }
  const isiOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (isiOS) {
    const shareSvg = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
    const addSvg = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
    box.innerHTML = `<div class="ios-guide">
      <div class="ios-step"><span class="ios-ic">${shareSvg}</span><div><b>1. Tocca Condividi in Safari</b><small>È l'icona in basso al centro nella barra di Safari.</small></div></div>
      <div class="ios-step"><span class="ios-ic">${addSvg}</span><div><b>2. Scegli "Aggiungi a schermata Home"</b><small>Poi apri CombiBet dalla Home: si sbloccano anche le notifiche push su iPhone!</small></div></div>
    </div>`;
    return;
  }
  box.innerHTML = `<ol class="app-steps">
    <li>Su <b>PC (Chrome o Edge)</b>: clicca l'icona <b>Installa</b> nella barra degli indirizzi in alto a destra oppure <b>Menu (⋮) → Installa CombiBet</b>.</li>
    <li>Su <b>Android (Chrome/Edge)</b>: tocca <b>Menu (⋮) → Aggiungi a schermata Home / Installa app</b>, oppure scarica l'<b>APK</b> qui sotto.</li>
  </ol>`;
}

/* ---------- Impostazioni ---------- */
function renderSettingsAccount() {
  const el = $("setAccountBody");
  if (!el) return;
  el.innerHTML = ME
    ? `<div style="display:grid;gap:8px">
        <button type="button" class="set-row" id="setProfileBtn"><span>✏️ Modifica profilo, foto e bio</span><span aria-hidden="true">›</span></button>
        <button type="button" class="set-row danger" id="setLogoutBtn"><span>Esci dall'account</span></button>
        <button type="button" class="set-row danger" id="setDeleteBtn"><span>🗑️ Elimina account definitivamente</span></button>
        <div class="del-confirm-box" id="setDeleteBox" hidden>
          <p>Questa azione cancella <b>subito e per sempre</b> profilo, schedine, post, commenti, chat con Leo e foto profilo. Non si può annullare. (Le copie di sicurezza cifrate si cancellano da sole entro 30 giorni.)</p>
          <label for="setDeleteInput">Scrivi <b>ELIMINA</b> per confermare:</label>
          <input class="inp" id="setDeleteInput" autocomplete="off" placeholder="ELIMINA">
          <div class="msg err" id="setDeleteErr" hidden></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button type="button" class="btn sm ghost" id="setDeleteCancel">Annulla</button>
            <button type="button" class="btn sm danger" id="setDeleteGo" disabled>Elimina per sempre</button>
          </div>
        </div>
      </div>`
    : `<button type="button" class="set-row" id="setLoginBtn"><span>Accedi o registrati</span><span aria-hidden="true">›</span></button>`;
  if ($("setProfileBtn")) $("setProfileBtn").onclick = () => swapOverlay(closeSettings, openProfileEditor);
  if ($("setLogoutBtn")) $("setLogoutBtn").onclick = () => { closeSettings(); doLogout(); };
  if ($("setLoginBtn")) $("setLoginBtn").onclick = () => swapOverlay(closeSettings, () => openAuthModal("login"));
  if ($("setDeleteBtn")) $("setDeleteBtn").onclick = () => {
    const box = $("setDeleteBox");
    if (!box) return;
    box.hidden = !box.hidden;
    if (!box.hidden) $("setDeleteInput")?.focus();
  };
  if ($("setDeleteCancel")) $("setDeleteCancel").onclick = () => {
    const box = $("setDeleteBox"), inp = $("setDeleteInput"), err = $("setDeleteErr");
    if (box) box.hidden = true;
    if (inp) inp.value = "";
    if ($("setDeleteGo")) $("setDeleteGo").disabled = true;
    if (err) err.hidden = true;
  };
  if ($("setDeleteInput")) $("setDeleteInput").oninput = e => {
    if ($("setDeleteGo")) $("setDeleteGo").disabled = e.target.value.trim().toUpperCase() !== "ELIMINA";
  };
  if ($("setDeleteGo")) $("setDeleteGo").onclick = async () => {
    const btn = $("setDeleteGo"), err = $("setDeleteErr");
    const uid = ME?.id || "";
    const tok = await ensureSession();
    if (!tok || !uid) { if (err) { err.textContent = "Sessione scaduta: accedi di nuovo e riprova."; err.hidden = false; } return; }
    btn.disabled = true; btn.textContent = "Eliminazione…";
    if (err) err.hidden = true;
    try {
      const r = await fetch(`${SB_URL}/functions/v1/delete-account`, {
        method: "POST",
        headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "ELIMINA" }),
      });
      const d = await safeJson(r);
      if (!r.ok) throw new Error(d.error || "Impossibile eliminare l'account, riprova.");
      try {
        localStorage.removeItem("cb_leo_chat_v1");
        localStorage.removeItem("combibet_native_push");
        if (typeof ONB_KEY === "function") localStorage.removeItem(ONB_KEY(uid));
      } catch (e) {}
      clearAuth();
      closeSettings();
      if (drawerBot === uid) closeDrawer();
      sofiaChatHydrated = false; leoUserMemory = null; leoChatRemoteSyncedUid = ""; renderLeoMemBar();
      renderSlipBox();
      await Promise.all([loadLeaderboard(), loadFeed()]);
      if (typeof showToast === "function") showToast("Account eliminato definitivamente.");
    } catch (e) {
      if (err) { err.textContent = e.message || "Errore imprevisto"; err.hidden = false; }
      btn.disabled = false; btn.textContent = "Elimina per sempre";
    }
  };
}
/* ---------- Impostazioni: avvisi per tipo e preferenze di gioco ---------- */
let NOTIF_PREFS = {};
const PREF_ROWS = [["goal", "⚽ Gol nelle mie schedine"], ["result", "🏆 Schedine vinte o perse"], ["comment", "💬 Commenti e risposte"],
  ["reaction", "🔥 Reazioni e condivisioni"], ["follow", "👋 Nuovi seguaci"], ["system", "📣 Annunci di CombiBet"]];
async function loadNotifPrefs() {
  if (!ME) { NOTIF_PREFS = {}; return; }
  try { const tok = await ensureSession(); NOTIF_PREFS = (await sbRpc("get_my_notif_prefs", {}, tok)) || {}; } catch (e) {}
}
const togHTML = (id, label, on, note = "", extra = "") =>
  `<label class="set-tog ${extra}"><span>${label}${note ? `<small>${note}</small>` : ""}</span><input type="checkbox" id="${id}" ${on ? "checked" : ""}></label>`;
function renderSettingsPush() {
  const el = $("setPushBody");
  if (!el) return;
  if (!ME) {
    el.innerHTML = `<button type="button" class="set-row" id="setPushLogin"><span>🔔 Accedi per ricevere gli avvisi</span><span aria-hidden="true">›</span></button>`;
    $("setPushLogin").onclick = () => swapOverlay(closeSettings, () => openAuthModal("login"));
    return;
  }
  const canPush = IS_NATIVE_APP || pushSupported();
  const devNote = !canPush ? (iosNotifyHint() || "Questo browser non può ricevere avvisi: prova con Chrome, Edge, Firefox o Safari aggiornati.")
    : IS_NATIVE_APP && !NATIVE_PUSH && !PUSH_ON ? "Si attivano con un tocco tramite Chrome, anche ad app chiusa"
    : NATIVE_PUSH && !PUSH_ON && nativePushPerm() === "denied" ? "Bloccate nelle impostazioni del telefono: tocca per consentirle"
    : PUSH_ON ? "Arrivano anche ad app chiusa" : "Gol, vincite, commenti e reazioni anche ad app chiusa";
  el.innerHTML = togHTML("setPushDev", `🔔 Avvisi su questo ${/Android|iPhone|iPad/i.test(navigator.userAgent || "") ? "telefono" : "dispositivo"}`, PUSH_ON, devNote)
    + `<p class="set-note">Quali avvisi ricevere (restano comunque tutti nell'elenco delle notifiche):</p>`
    + PREF_ROWS.map(([k, l]) => togHTML(`setPref_${k}`, l, NOTIF_PREFS[k] !== false, "", "sub")).join("")
    + togHTML("setToasts", "💬 Avvisi a comparsa dentro l'app", prefOn("combibet_toasts"), "Il riquadro che compare in basso mentre usi CombiBet");
  const dev = $("setPushDev");
  dev.disabled = !canPush;
  dev.onchange = async () => { dev.disabled = true; await toggleDeviceNotify(); renderSettingsPush(); };
  for (const [k] of PREF_ROWS) {
    $(`setPref_${k}`).onchange = async e => {
      const prev = { ...NOTIF_PREFS };
      NOTIF_PREFS[k] = e.target.checked;
      try { const tok = await ensureSession(); NOTIF_PREFS = (await sbRpc("set_my_notif_prefs", { p_prefs: NOTIF_PREFS }, tok)) || NOTIF_PREFS; }
      catch (err) { NOTIF_PREFS = prev; e.target.checked = prev[k] !== false; alert(err.message || "Non salvato, riprova."); }
    };
  }
  $("setToasts").onchange = e => prefSet("combibet_toasts", e.target.checked);
}
function renderSettingsPlay() {
  const el = $("setPlayBody");
  if (!el) return;
  const cur = String(stakeVal || "10");
  el.innerHTML = `<div class="set-stake"><span>💶 Importo proposto per ogni schedina</span>
      ${["5", "10", "20", "50", "100"].map(v => `<button type="button" class="seg ${cur === v ? "on" : ""}" data-def-stake="${v}">${v} €</button>`).join("")}</div>`
    + togHTML("setConfirm", "✋ Chiedi conferma prima di giocare", prefOn("combibet_confirm_play", false), "Evita di giocare una schedina per sbaglio")
    + togHTML("setStoriesAuto", "▶️ Storie: passa da sola alla successiva", prefOn("combibet_story_auto"), "Se la spegni, le storie avanzano solo toccando");
  el.querySelectorAll("[data-def-stake]").forEach(b => b.onclick = () => {
    stakeVal = b.dataset.defStake;
    try { localStorage.setItem("combibet_default_stake", stakeVal); } catch (e) {}
    renderSettingsPlay(); renderSlipBox();
  });
  $("setConfirm").onchange = e => prefSet("combibet_confirm_play", e.target.checked);
  $("setStoriesAuto").onchange = e => prefSet("combibet_story_auto", e.target.checked);
}
function openSettings() {
  const m = $("settingsModal");
  if (!m) return;
  if (m.hidden) overlayOpened();
  m.hidden = false;
  syncBodyLock();
  renderThemeOpts(); renderSettingsAccount(); renderSettingsPush(); renderSettingsPlay();
  if (ME) loadNotifPrefs().then(() => { if (!$("settingsModal").hidden) renderSettingsPush(); });
  if ($("setAppBtn")) $("setAppBtn").hidden = IS_PACKAGED_APP;
}
function closeSettings(fromPop = false) {
  const m = $("settingsModal");
  if (!m || m.hidden) return;
  m.hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
}
if ($("settingsClose")) $("settingsClose").onclick = () => closeSettings();
if ($("settingsModal")) $("settingsModal").onclick = e => { if (e.target === $("settingsModal")) closeSettings(); };
if ($("footerSettingsBtn")) $("footerSettingsBtn").onclick = () => openSettings();
if ($("setInviteBtn")) $("setInviteBtn").onclick = () => swapOverlay(closeSettings, openInviteModal);
if ($("setAppBtn")) $("setAppBtn").onclick = () => swapOverlay(closeSettings, openAppModal);
if ($("setNotifBtn")) $("setNotifBtn").onclick = () => swapOverlay(closeSettings, openNotifModal);

function openAppModal() {
  renderPwaInstallBox();
  if ($("appModal").hidden) overlayOpened();
  $("appModal").hidden = false;
  syncBodyLock();
}
function closeAppModal(fromPop = false) {
  if ($("appModal").hidden) return;
  $("appModal").hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
}
if ($("openAppModal")) {
  if (IS_PACKAGED_APP) $("openAppModal").hidden = true;
  $("openAppModal").onclick = openAppModal;
}
if ($("footerAppBtn")) $("footerAppBtn").onclick = openAppModal;
if ($("railAppBtn")) $("railAppBtn").onclick = openAppModal;
if ($("railInviteBtn")) $("railInviteBtn").onclick = openInviteModal;
if (IS_PACKAGED_APP) {
  if ($("railApp")) $("railApp").hidden = true;
  if ($("footerAppBtn")) $("footerAppBtn").hidden = true;
}
if ($("appClose")) $("appClose").onclick = () => closeAppModal();
if ($("appModal")) $("appModal").onclick = e => { if (e.target === $("appModal")) closeAppModal(); };

window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!$("appModal").hidden) renderPwaInstallBox();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  markAppGot();
  if ($("notifModal") && !$("notifModal").hidden) renderNotifModal();
  if (!$("appModal").hidden) renderPwaInstallBox();
});
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

let deepLinkHandled = false;
function handleDeepLink() {
  if (deepLinkHandled) return;
  deepLinkHandled = true;
  const params = new URLSearchParams(location.search);
  const consume = (...keys) => {
    try {
      const u = new URL(location.href);
      let changed = false;
      for (const k of keys) if (u.searchParams.has(k)) { u.searchParams.delete(k); changed = true; }
      if (changed) history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    } catch (e) {}
  };
  if (params.get("notif")) {
    const nid = params.get("notif");
    consume("notif");
    if (/^\d+$/.test(nid) && nid !== "1") { openNotifById(nid); return; }
    if (ME) loadNotifications();
    openNotifModal();
    return;
  }
  const view = (params.get("view") || "").toLowerCase();
  if (view === "models") {
    consume("view");
    switchView("rank");
    if (typeof setRankMode === "function") setRankMode("models");
    return;
  }
  if (view && VIEW_NAMES.has(view)) {
    consume("view");
    switchView(view);
  }
  const slipKey = params.get("slip");
  if (slipKey) {
    consume("slip");
    openPostModal(slipKey);
    return;
  }
  const postKey = params.get("post");
  if (postKey) {
    consume("post");
    openPostModal(postKey);
    return;
  }
  const matchId = params.get("match");
  if (matchId) {
    consume("match");
    openMatchModal(matchId);
    return;
  }
  const botId = params.get("bot");
  const userId = params.get("user");
  if (botId && S?.bots?.some(b => b.id === botId)) {
    consume("bot");
    openDrawer(botId);
  } else if (userId && /^[0-9a-f-]{36}$/i.test(userId)) {
    consume("user");
    openUserDrawer(userId);
  }
}

let leoPendingEventId = "";
function askLeoAboutMatch(eventId, home, away) {
  leoPendingEventId = String(eventId || "");
  if (mmState) { closeMatchModal(true); if (navDepth > 0) navDepth--; }
  switchView("chat");
  const prompt = `Analizzami ${home} – ${away}: punti di forza, rischi e se c'è una giocata sensata.`;
  if (isGuest()) { askSignup("chattare con Leo"); return; }
  sendSofiaMsg(prompt);
}

/* ---------- Chat con Leo (agente personale con memoria e cronologia persistente su Supabase) ---------- */
const SOFIA_CHAT_KEY = "cb_leo_chat_v1";
const SOFIA_CHAT_MAX = 80;
let sofiaChatHydrated = false;
let sofiaChatUid = "";
let leoChatRemoteSyncedUid = "";
let leoChatSyncInFlight = false;
let leoUserMemory = null;

function renderLeoMemBar() {
  const bar = $("leoMemBar");
  if (!bar) return;
  const m = leoUserMemory;
  if (!m) { bar.hidden = true; return; }
  const bits = [];
  if (m.preferred_name) bits.push(`ti chiami <b>${esc(m.preferred_name)}</b>`);
  if (m.play_style) bits.push(esc(m.play_style));
  if (Array.isArray(m.preferences) && m.preferences.length) {
    bits.push(m.preferences.slice(0, 3).map(p => esc(p)).join(" · "));
  }
  if (!bits.length) { bar.hidden = true; return; }
  bar.innerHTML = `🧠 <b>Leo ricorda:</b> ${bits.join(" — ")}`;
  bar.hidden = false;
}

function loadSofiaChat() {
  const uid = ME?.id || "";
  if (sofiaChatHydrated && sofiaChatUid === uid) return;
  const uidChanged = sofiaChatUid && sofiaChatUid !== uid;
  sofiaChatHydrated = true;
  sofiaChatUid = uid;
  if (uidChanged) {
    SOFIA_CHAT.length = 0;
    leoUserMemory = null;
    leoChatRemoteSyncedUid = "";
  }
  try {
    const raw = localStorage.getItem(SOFIA_CHAT_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || !Array.isArray(saved.msgs)) return;
    if (saved.uid && uid && saved.uid !== uid) {
      SOFIA_CHAT.length = 0;
      return;
    }
    if (saved.memory && typeof saved.memory === "object") leoUserMemory = saved.memory;
    const clean = saved.msgs
      .filter(m => m && (m.role === "user" || m.role === "bot") && typeof m.text === "string" && m.text.trim() && !m.pending)
      .slice(-SOFIA_CHAT_MAX)
      .map(m => ({
        role: m.role,
        text: m.text.slice(0, 4000),
        picks: Array.isArray(m.picks) ? m.picks.slice(0, 12) : [],
      }));
    if (clean.length) {
      SOFIA_CHAT.length = 0;
      SOFIA_CHAT.push(...clean);
    }
  } catch (e) {}
}

async function syncLeoChatFromServer() {
  if (isGuest() || !ME?.id) return;
  const uid = ME.id;
  if (leoChatRemoteSyncedUid === uid || leoChatSyncInFlight) return;
  leoChatSyncInFlight = true;
  try {
    const tok = await ensureSession();
    if (!tok || ME?.id !== uid) return;
    const hdr = sbHeaders(tok);
    const encUid = encodeURIComponent(uid);
    const [mRes, memRes] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/chat_messages?select=id,role,text,picks,created_at&user_id=eq.${encUid}&order=id.desc&limit=${SOFIA_CHAT_MAX}`, { headers: hdr, cache: "no-store" }),
      fetch(`${SB_URL}/rest/v1/chat_agent_memory?select=preferred_name,play_style,preferences,notes&user_id=eq.${encUid}&limit=1`, { headers: hdr, cache: "no-store" }),
    ]);
    const msgs = mRes.ok ? await mRes.json().catch(() => null) : null;
    const memRows = memRes.ok ? await memRes.json().catch(() => null) : null;
    const mem = Array.isArray(memRows) ? memRows[0] : null;
    const mErr = !mRes.ok;
    if (ME?.id !== uid) return;
    if (mRes.ok) leoChatRemoteSyncedUid = uid;
    if (mem) {
      leoUserMemory = {
        preferred_name: mem.preferred_name || "",
        play_style: mem.play_style || "",
        preferences: Array.isArray(mem.preferences) ? mem.preferences : [],
        notes: Array.isArray(mem.notes) ? mem.notes : [],
      };
    }
    if (!mErr && Array.isArray(msgs) && msgs.length) {
      const ordered = [...msgs].reverse().map(m => ({
        role: m.role === "user" ? "user" : "bot",
        text: String(m.text || "").slice(0, 4000),
        picks: Array.isArray(m.picks) ? m.picks.slice(0, 12) : [],
      })).filter(m => m.text.trim());
      if (ordered.length) {
        const pending = SOFIA_CHAT.filter(m => m.pending);
        SOFIA_CHAT.length = 0;
        SOFIA_CHAT.push(...ordered, ...pending);
      }
    }
    saveSofiaChat();
    if (activeView === "chat") renderSofiaChat();
  } catch (e) {
    // offline o tabella non ancora pronta: resta la cache locale
  } finally {
    leoChatSyncInFlight = false;
  }
}

function saveSofiaChat() {
  try {
    const clean = SOFIA_CHAT
      .filter(m => m && !m.pending && typeof m.text === "string" && m.text.trim())
      .slice(-SOFIA_CHAT_MAX)
      .map(m => ({
        role: m.role,
        text: m.text.slice(0, 4000),
        picks: Array.isArray(m.picks) ? m.picks.slice(0, 12) : [],
      }));
    if (!clean.length && !leoUserMemory) {
      localStorage.removeItem(SOFIA_CHAT_KEY);
      return;
    }
    localStorage.setItem(SOFIA_CHAT_KEY, JSON.stringify({
      ts: Date.now(),
      uid: ME?.id || "",
      memory: leoUserMemory,
      msgs: clean,
    }));
  } catch (e) {}
}

function clearSofiaChatStorage() {
  try {
    if (leoUserMemory) {
      localStorage.setItem(SOFIA_CHAT_KEY, JSON.stringify({
        ts: Date.now(),
        uid: ME?.id || "",
        memory: leoUserMemory,
        msgs: [],
      }));
    } else {
      localStorage.removeItem(SOFIA_CHAT_KEY);
    }
  } catch (e) {}
}

function formatSofiaText(txt) {
  return esc(txt).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}
function localSofiaReply(msg) {
  const q = msg.toLowerCase();
  if (CART.length && (q.includes("bozza") || q.includes("pensi") || q.includes("analiz") || q.includes("mia schedina") || q.includes("controlla") || q.includes("miglior"))) {
    const chk = analyzeCartAI();
    if (chk) {
      const probTxt = chk.anyCashPct != null ? `a premio ~${chk.anyCashPct}%, pieno ~${chk.probPct}%` : `~${chk.probPct}%`;
      const rows = chk.legs.map(l => {
        const note = l.cons[0]?.text || l.pros[0] || (l.hasData ? "in linea con i modelli" : "senza dossier IA");
        return `• ${l.icon} **${l.home} – ${l.away}** (${l.pick} @${odd(l.odds)}): ${note}`;
      });
      const tip = chk.actions[0] ? `\n💡 Consiglio rapido: **${chk.actions[0].label}**` : "";
      const revPicks = chk.actions[0]?.type === "replace"
        ? CART.map((x, idx) => idx === chk.actions[0].idx
          ? { event_id: x.event_id, home: x.home, away: x.away, league: x.league, kickoff: x.kickoff, market: chk.actions[0].market, selection: chk.actions[0].selection, odds: chk.actions[0].odds, bookmaker: chk.actions[0].bookmaker, estimated: chk.actions[0].estimated, pick_label: pickText({ market: chk.actions[0].market, selection: chk.actions[0].selection }) }
          : { ...x, pick_label: pickText(x) })
        : [];
      return {
        text: `Ho controllato la tua bozza (${CART.length} selezioni): **${chk.badge}** (${probTxt}).\n${rows.join("\n")}${tip}`,
        picks: revPicks,
      };
    }
  }
  const wantsSlip = /schedin|multipl|bollett|consigli|propon|cosa gioc|da giocare|pronostic|singol|tripla|\bdoppia\b(?! chance)|combinat|marcator|quota/.test(q);
  if (!wantsSlip) {
    if (/classifica|prim[oa]|saldo|collegh|chi vince/.test(q) && Array.isArray(S?.bots) && S.bots.length) {
      const top = [...S.bots].sort((a, b) => (b.equity || 0) - (a.equity || 0)).slice(0, 5);
      const rows = top.map((b, i) => `${i + 1}. **${b.name}** (${Math.round(b.equity || 0)} €, ROI ${b.roi >= 0 ? "+" : ""}${b.roi}%)`).join("\n");
      return { text: `Ecco la top 5 del gruppo in questo momento:\n${rows}`, picks: [] };
    }
    return { text: "In questo momento fatico a collegarmi al server, ma sono qui! Chiedimi una schedina su misura o riprova tra qualche secondo per un'analisi completa.", picks: [] };
  }
  const evMap = playableEvents();
  const wantScorer = /marcat|segn|bomber|attaccant/.test(q);
  const countM = q.match(/\b([1-8])\b/);
  const wantedN = countM ? Math.min(6, Math.max(1, Number(countM[1]))) : (q.includes("singola") ? 1 : 2);
  const words = q.split(/\s+/).filter(w => w.length >= 4);
  const scored = [...evMap.values()].map(ev => {
    const hay = `${ev.home} ${ev.away} ${ev.league} ${ev.country} ${Object.keys(ev.odds?.SCORER || {}).join(" ")}`.toLowerCase();
    const hit = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
    const hasSc = wantScorer && ev.odds?.SCORER ? 1 : 0;
    return { ev, hit, hasSc };
  }).sort((a, b) => (b.hit - a.hit) || (b.hasSc - a.hasSc) || (parseTS(a.ev.kickoff) - parseTS(b.ev.kickoff)));
  if (!scored.length) return { text: "Non ci sono ancora abbastanza quote aperte in questo momento.", picks: [] };
  const picks = [];
  const lines = [];
  let tot = 1;
  for (const { ev } of scored) {
    if (picks.length >= wantedN) break;
    let chosen = null;
    if (wantScorer && ev.odds?.SCORER) {
      const sc = Object.entries(ev.odds.SCORER).filter(([, pk]) => pk && pk.o >= 1.4 && pk.o <= 5.0).sort((a, b) => a[1].o - b[1].o)[0];
      if (sc) chosen = { m: "SCORER", s: sc[0], pk: sc[1] };
    }
    if (!chosen) {
      for (const [m, sels] of [["1X2", ["1", "2", "X"]], ["ML", ["1", "2"]], ["DC", ["1X", "X2"]], ["OU2.5", ["Over", "Under"]], ["GGNG", ["GG", "NG"]]]) {
        for (const s of sels) {
          const pk = ev.odds?.[m]?.[s];
          if (pk && pk.o >= 1.15 && pk.o <= 4.5) { chosen = { m, s, pk }; break; }
        }
        if (chosen) break;
      }
    }
    if (!chosen) continue;
    const it = INTEL.find(r => r.event_id === ev.id);
    const lbl = pickText({ market: chosen.m, selection: chosen.s });
    tot *= chosen.pk.o;
    picks.push({
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, kickoff: ev.kickoff,
      market: chosen.m, market_label: (CATALOG.labels || {})[chosen.m] || (chosen.m === "SCORER" ? "Marcatore (Segna sì)" : chosen.m), selection: chosen.s,
      pick_label: lbl, odds: Math.round(chosen.pk.o * 100) / 100, bookmaker: chosen.pk.b, estimated: !!chosen.pk.e,
      reason: plainText(it?.sintesi) || "gara interessante",
    });
    lines.push(`• **${ev.home} – ${ev.away}** → **${lbl}** (@${odd(chosen.pk.o)}): ${plainText(it?.sintesi) || "buona quota nel palinsesto"}`);
  }
  if (!picks.length) return { text: "Al momento non ho quote aperte pronte per questa richiesta.", picks: [] };
  return {
    text: `Ecco una proposta al volo dal palinsesto:\n${lines.join("\n")}\nQuota totale stimata: **${odd(tot)}** (solo euro virtuali).`,
    picks,
  };
}
function addPicksToCart(picks, fromWho = "da Sofia") {
  if (!Array.isArray(picks) || !picks.length) return;
  const evMap = playableEvents();
  let added = 0;
  for (const p of picks) {
    const ev = evMap.get(p.event_id);
    const pk = ev?.odds?.[p.market]?.[p.selection];
    if (!ev || !pk) continue;
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market: p.market, market_label: (CATALOG.labels || {})[p.market] || p.market_label || p.market, selection: p.selection,
      odds: pk.o, bookmaker: pk.b, estimated: !!pk.e,
    };
    const idx = CART.findIndex(x => x.event_id === ev.id);
    if (idx >= 0) CART[idx] = item;
    else if (CART.length < 12) CART.push(item);
    else continue;
    added += 1;
  }
  if (!added) return;
  saveCart();
  slipMsg = { err: false, text: `Caricate ${added === 1 ? "1 selezione" : `${added} selezioni`} consigliate ${fromWho} alle quote attuali. Scegli l'importo e gioca!` };
  renderEvents();
  renderSlipBox();
  goToSlip();
}
function loadSofiaPicks(picks) {
  addPicksToCart(picks, "da Leo");
}
function renderSofiaChat() {
  const log = $("sofiaLog"), form = $("sofiaForm"), chipsBox = $("sofiaChips");
  if (!log) return;
  if (isGuest()) {
    if (chipsBox) chipsBox.innerHTML = "";
    if (form) form.hidden = true;
    const bar = $("leoMemBar");
    if (bar) bar.hidden = true;
    log.innerHTML = guestWallHTML("La chat con Leo è per gli iscritti",
      "Registrati gratis per parlare con Leo, il tuo compagno personale: ricorda come ti chiami, impara il tuo modo di giocare, segue le tue regole e tiene salvata tutta la chat.");
    wireGuestWall(log, "chattare con Leo");
    return;
  }
  if (form) form.hidden = false;
  loadSofiaChat();
  syncLeoChatFromServer();
  renderLeoMemBar();
  const chips = [
    "Schedina sul mio stile",
    "Schedina da 3 partite per oggi",
    "Consigliami 2 marcatori per oggi",
    "Chi ha assenze pesanti oggi?",
    "Cosa ti ricordi di me?",
    ...(CART.length ? ["Cosa ne pensi della mia schedina?"] : []),
  ];
  chipsBox.innerHTML = chips.map(c => `<button type="button" class="seg" data-sc="${esc(c)}">${esc(c)}</button>`).join("");
  chipsBox.querySelectorAll("[data-sc]").forEach(b => b.onclick = () => sendSofiaMsg(b.dataset.sc));
  if (!SOFIA_CHAT.length) {
    const who = leoUserMemory?.preferred_name || ME?.username || "";
    const hi = who ? `Ciao ${who}!` : "Ciao!";
    const hasPrefs = Boolean(leoUserMemory?.play_style || (leoUserMemory?.preferences || []).length);
    const intro = hasPrefs
      ? `${hi} Sono Leo 👋 Mi ricordo ancora le tue preferenze: dimmi pure cosa vuoi giocare oggi o se vuoi cambiare qualche regola!`
      : `${hi} Sono Leo 👋 Sono il tuo compagno personale qui su CombiBet: dimmi come vuoi che ti chiami, come ti piace giocare (quote, mercati, squadre da evitare) e io ti seguo e me lo ricordo per sempre!`;
    SOFIA_CHAT.push({
      role: "bot",
      text: intro,
      picks: [],
    });
  }
  const evMap = playableEvents();
  log.innerHTML = SOFIA_CHAT.map((m, idx) => {
    if (m.role !== "bot") return `<div class="smsg user">${esc(m.text)}</div>`;
    const validPicks = (m.picks || []).filter(p => evMap.get(p.event_id)?.odds?.[p.market]?.[p.selection]);
    let picksBox = "";
    if (validPicks.length) {
      let tot = 1;
      const rows = validPicks.map(p => {
        const curO = evMap.get(p.event_id).odds[p.market][p.selection].o;
        tot *= curO;
        return `<div class="smsg-pick"><div><b>${esc(p.home)} – ${esc(p.away)}</b><div class="smsg-pick-meta">${esc(p.pick_label || pickText(p))}</div></div><span class="smsg-pick-odd">${odd(curO)}</span></div>`;
      }).join("");
      picksBox = `<div class="smsg-picks">${rows}<div class="smsg-picks-ft"><span>Quota tot: <b>${odd(tot)}</b></span><button type="button" class="btn primary sm" data-load-picks="${idx}">➕ Carica nella mia schedina</button></div></div>`;
    }
    return `<div class="smsg bot${m.pending ? " pending" : ""}"><div>${formatSofiaText(m.text)}</div>${picksBox}</div>`;
  }).join("");
  log.querySelectorAll("[data-load-picks]").forEach(b => b.onclick = () => loadSofiaPicks(SOFIA_CHAT[+b.dataset.loadPicks]?.picks));
  log.scrollTop = log.scrollHeight;
}
let leoBusy = false;
let leoSessionEpoch = 0;
async function sendSofiaMsg(text) {
  if (isGuest()) { askSignup("chattare con Leo"); return; }
  if (leoBusy) return;
  const q = String(text || "").trim();
  if (!q) return;
  leoBusy = true;
  const myEpoch = leoSessionEpoch;
  loadSofiaChat();
  while (SOFIA_CHAT.length >= SOFIA_CHAT_MAX - 1) SOFIA_CHAT.shift();
  SOFIA_CHAT.push({ role: "user", text: q });
  const waitMsg = { role: "bot", text: "Leo sta controllando quote, dossier e le tue preferenze…", picks: [], pending: true };
  SOFIA_CHAT.push(waitMsg);
  $("sofiaInput").value = "";
  $("sofiaSend").disabled = true;
  renderSofiaChat();
  let reply = "", picks = [];
  const activeId = leoPendingEventId || mmState?.eventId || "";
  leoPendingEventId = "";
  try {
    const tok = await ensureSession();
    const r = await fetch(`${SB_URL}/functions/v1/chat-sofia`, {
      method: "POST",
      headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
      body: JSON.stringify({ message: q, cart: CART, active_event_id: activeId }),
    });
    if (r.ok) {
      const d = await safeJson(r);
      reply = d.reply || "";
      picks = Array.isArray(d.picks) ? d.picks : [];
      if (myEpoch === leoSessionEpoch && d.memory && typeof d.memory === "object") {
        leoUserMemory = d.memory;
      }
    } else if (r.status === 429) {
      const d = await safeJson(r);
      reply = d.error || "Hai inviato troppi messaggi in poco tempo: aspetta qualche secondo e riprova.";
    } else if (r.status === 401 || r.status === 403) {
      const d = await safeJson(r);
      reply = d.error || "Sessione scaduta: accedi di nuovo per parlare con Leo.";
    }
  } catch (e) {}
  if (myEpoch !== leoSessionEpoch) {
    leoBusy = false;
    if ($("sofiaSend")) $("sofiaSend").disabled = false;
    return;
  }
  if (!reply) {
    const fb = localSofiaReply(q);
    reply = fb.text;
    picks = fb.picks || [];
  }
  const wi = SOFIA_CHAT.indexOf(waitMsg);
  if (wi >= 0) SOFIA_CHAT[wi] = { role: "bot", text: reply, picks };
  else SOFIA_CHAT.push({ role: "bot", text: reply, picks });
  if (SOFIA_CHAT.length > SOFIA_CHAT_MAX) SOFIA_CHAT.splice(0, SOFIA_CHAT.length - SOFIA_CHAT_MAX);
  saveSofiaChat();
  leoBusy = false;
  if ($("sofiaSend")) $("sofiaSend").disabled = false;
  renderSofiaChat();
}
if ($("sofiaReset")) $("sofiaReset").onclick = async () => {
  leoSessionEpoch++;
  leoBusy = false;
  if ($("sofiaSend")) $("sofiaSend").disabled = false;
  SOFIA_CHAT.length = 0;
  clearSofiaChatStorage();
  renderSofiaChat();
  $("sofiaInput")?.focus();
  if (!isGuest() && ME?.id) {
    try {
      const tok = await ensureSession();
      if (tok) {
        await fetch(`${SB_URL}/rest/v1/chat_messages?user_id=eq.${encodeURIComponent(ME.id)}`, {
          method: "DELETE", headers: sbHeaders(tok),
        });
      }
    } catch (e) {}
  }
};
if ($("sofiaForm")) $("sofiaForm").onsubmit = e => { e.preventDefault(); sendSofiaMsg($("sofiaInput").value); };
if ($("sofiaMic")) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR || IS_NATIVE_APP) {
    $("sofiaMic").hidden = true;
  } else {
    let activeRec = null;
    $("sofiaMic").onclick = () => {
      if (activeRec) {
        try { activeRec.stop(); } catch (e) {}
        activeRec = null;
        $("sofiaMic").textContent = "🎤";
        return;
      }
      const rec = new SR();
      activeRec = rec;
      rec.lang = "it-IT";
      rec.interimResults = false;
      $("sofiaMic").textContent = "🔴";
      rec.onresult = ev => {
        const tr = ev.results?.[0]?.[0]?.transcript || "";
        $("sofiaInput").value = tr;
        if (tr) sendSofiaMsg(tr);
      };
      rec.onend = () => { activeRec = null; $("sofiaMic").textContent = "🎤"; };
      rec.onerror = ev => {
        activeRec = null;
        $("sofiaMic").textContent = "🎤";
        if (ev?.error && ev.error !== "aborted" && typeof showToast === "function") {
          showToast({ kind: "system", title: ev.error === "not-allowed" ? "Microfono non consentito" : "Dettatura non riuscita, riprova", body: "" });
        }
      };
      try { rec.start(); } catch (e) { activeRec = null; $("sofiaMic").textContent = "🎤"; }
    };
  }
}

