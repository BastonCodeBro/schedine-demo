/* ---------- Supabase Auth & API ---------- */
const sbHeaders = token => token ? { "apikey": SB_KEY, "Authorization": "Bearer " + token } : { "apikey": SB_KEY };
function saveAuth(a) { AUTH = a; localStorage.setItem("schedine_auth", JSON.stringify(a)); }
function clearAuth() {
  AUTH = null; ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = [];
  localStorage.removeItem("schedine_auth"); renderAuthBar(); renderNotifBadge();
}
let refreshPromise = null;
window.addEventListener("storage", e => {
  if (e.key !== "schedine_auth") return;
  try {
    const next = e.newValue ? JSON.parse(e.newValue) : null;
    if (!next) {
      AUTH = null; ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = [];
      renderAuthBar(); renderNotifBadge();
    } else if (next.access_token) {
      AUTH = next;
    }
  } catch (err) {}
});
async function _doRefreshSession() {
  try {
    const latest = JSON.parse(localStorage.getItem("schedine_auth") || "null");
    if (latest && latest.refresh_token) AUTH = latest;
  } catch (e) {}
  if (!AUTH || !AUTH.refresh_token) return null;
  if (AUTH.expires_at && Date.now() / 1000 <= AUTH.expires_at - 60) return AUTH.access_token;
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: AUTH.refresh_token }),
    });
    if (!r.ok) {
      if (r.status === 400 || r.status === 401) clearAuth();
      return null;
    }
    const d = await r.json();
    saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token,
               expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
    return AUTH.access_token;
  } catch (e) {
    return (AUTH && AUTH.expires_at && Date.now() / 1000 < AUTH.expires_at) ? AUTH.access_token : null;
  }
}
async function ensureSession() {
  if (!AUTH || !AUTH.refresh_token) return null;
  if (!AUTH.expires_at || Date.now() / 1000 > AUTH.expires_at - 60) {
    if (!refreshPromise) {
      refreshPromise = (navigator.locks?.request
        ? navigator.locks.request("combibet_auth_refresh", () => _doRefreshSession())
        : _doRefreshSession()
      ).finally(() => { refreshPromise = null; });
    }
    return refreshPromise;
  }
  return AUTH.access_token;
}
async function loadMe() {
  if (!AUTH?.user?.id) { ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = []; renderAuthBar(); renderNotifBadge(); return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(AUTH.user.id)}&select=${LB_USER_COLS}`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) { const rows = await r.json(); ME = rows[0] || null; if (ME) USER_AV.set(ME.id, ME.avatar || ""); }
  } catch (e) {}
  renderAuthBar();
  if (ME) {
    maybeOnboard();
    window.cbCheckBan?.();
    await Promise.all([loadMyPendingSlips(), loadNotifications(), syncFollows()]);
  }
  syncPushState();
}
async function loadMyPendingSlips() {
  if (!ME?.id) { MY_PENDING_SLIPS = []; return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_slips?user_id=eq.${encodeURIComponent(ME.id)}&status=eq.pending&select=id,status,user_legs(*)&order=id.desc&limit=50`,
      { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) MY_PENDING_SLIPS = rows;
    }
  } catch (e) {}
}
async function loadLeaderboard() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?select=${LB_LIST_COLS}&order=equity.desc&limit=1000`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) { USERS = await r.json(); for (const u of USERS) USER_AV.set(u.id, u.avatar || ""); CREDITS_AT = Date.now(); if (S) renderChart(H); }
  } catch (e) {}
  if (lbPeriod !== "all") await loadPeriodLeaderboard(Number(lbPeriod));
  renderLeaderboard();
  renderReloadNotice();
}
async function loadPeriodLeaderboard(days) {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/get_period_leaderboard`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ p_days: days }), cache: "no-store",
    });
    if (r.ok) PERIOD_LB = await r.json();
  } catch (e) { PERIOD_LB = null; }
}
async function loadReactions() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/slip_reaction_counts?select=slip_key,emoji,cnt`, { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) {
      const rows = await r.json();
      const map = {};
      for (const row of rows || []) {
        (map[row.slip_key] ||= {})[row.emoji] = row.cnt;
      }
      REACTIONS = map;
    }
    if (ME && AUTH) {
      const tok = await ensureSession();
      if (tok) {
        const mr = await fetch(`${SB_URL}/rest/v1/slip_reactions?user_id=eq.${encodeURIComponent(ME.id)}&select=slip_key,emoji&order=created_at.desc&limit=1000`,
                               { headers: sbHeaders(tok), cache: "no-store" });
        if (mr.ok) MY_REACT = new Map((await mr.json() || []).map(x => [x.slip_key, x.emoji]));
      }
    } else {
      MY_REACT = new Map();
    }
  } catch (e) {}
}
/** Le reazioni degli agenti (arrivano con il feed social) */
function agentReacts(key) {
  const out = [];
  for (const it of SOCIAL) if (it.kind === "react" && it.post_key === key && REACT_IC[it.text]) out.push({ id: it.bot_id, name: it.bot_name || authorName(it.bot_id), emoji: it.text });
  return out;
}
/** Conteggio unito (persone + agenti) di un elemento: totale, emoji in ordine e chi ha reagito tra gli agenti */
function reactInfo(key) {
  const cnt = { ...(REACTIONS[key] || {}) };
  const bots = agentReacts(key);
  for (const b of bots) cnt[b.emoji] = (cnt[b.emoji] || 0) + 1;
  const order = Object.keys(cnt).filter(k => cnt[k] > 0 && REACT_IC[k]).sort((a, b) => cnt[b] - cnt[a]);
  const total = order.reduce((n, k) => n + cnt[k], 0);
  return { cnt, order, total, bots, mine: MY_REACT.get(key) || "" };
}
function reactSumHTML(key) {
  const ri = reactInfo(key);
  if (!ri.total) return `<span class="rx-sum" data-rx-sum="${esc(key)}"></span>`;
  const meTxt = ri.mine ? (ri.total > 1 ? `Tu e altri ${ri.total - 1}` : "Tu") : String(ri.total);
  return `<button type="button" class="rx-sum" data-rx-sum="${esc(key)}" title="Vedi chi ha reagito"><span class="rx-ics">${ri.order.slice(0, 3).map(k => `<i>${REACT_IC[k]}</i>`).join("")}</span><span>${esc(meTxt)}</span></button>`;
}
function reactBtnHTML(key, cls = "soc-btn") {
  const mine = MY_REACT.get(key) || "";
  return `<button type="button" class="${cls} rx-btn ${mine ? "on" : ""}" data-rx="${esc(key)}" ${mine && REACT_CLR[mine] ? `style="--rx:${REACT_CLR[mine]}"` : ""} aria-label="${mine ? `Hai reagito: ${REACT_LBL[mine]}. Tocca per togliere` : "Mi piace. Tieni premuto per altre reazioni"}">${cls === "soc-btn" ? (mine ? REACT_IC[mine] : "👍") + " " : ""}<span>${mine ? REACT_LBL[mine] : "Mi piace"}</span></button>`;
}
/** Ridisegna solo i pezzi della reazione (niente ricarica del feed) */
function refreshReactUI(key) {
  const swap = (sel, html) => document.querySelectorAll(sel).forEach(el => {
    if (el.dataset.rx !== undefined ? el.dataset.rx !== key : el.dataset.rxSum !== key) return;
    const t = document.createElement("div"); t.innerHTML = html(el); el.replaceWith(t.firstElementChild);
  });
  swap("[data-rx]", el => reactBtnHTML(key, el.classList.contains("cmt-rx") ? "cmt-rx" : "soc-btn"));
  swap("[data-rx-sum]", el => el.classList.contains("cmt-rxs") ? cmtReactSumHTML(key) : reactSumHTML(key));
}
async function setReaction(key, emoji) {
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const tok = await ensureSession();
  if (!tok) { openAuthModal("login"); return; }
  const prev = MY_REACT.get(key) || "";
  const next = prev === emoji ? "" : emoji;
  const bump = (em, d) => { if (!em) return; REACTIONS[key] = REACTIONS[key] || {}; REACTIONS[key][em] = Math.max(0, (REACTIONS[key][em] || 0) + d); };
  bump(prev, -1); bump(next, +1);
  if (next) MY_REACT.set(key, next); else MY_REACT.delete(key);
  refreshReactUI(key);
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/set_my_reaction`, {
      method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: key, p_emoji: next }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Reazione non salvata");
  } catch (e) {
    bump(next, -1); bump(prev, +1);
    if (prev) MY_REACT.set(key, prev); else MY_REACT.delete(key);
    refreshReactUI(key);
  }
}
/* Selettore delle reazioni: si apre tenendo premuto (telefono) o restando col mouse su "Mi piace" (computer) */
let RX_POP = null, rxHoldT = 0, rxHideT = 0, rxLongDone = false, rxY0 = 0;
function closeReactPicker() { if (RX_POP) { RX_POP.remove(); RX_POP = null; } }
function openReactPicker(btn) {
  closeReactPicker();
  const key = btn.dataset.rx, mine = MY_REACT.get(key) || "";
  const pop = document.createElement("div");
  pop.className = "rx-pop"; pop.setAttribute("role", "menu");
  pop.innerHTML = REACTS.map(([k, ic, l]) => `<button type="button" role="menuitem" class="${mine === k ? "on" : ""}" data-rx-pick="${k}" aria-label="${l}"><span>${ic}</span><small>${l}</small></button>`).join("");
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2 + (btn.classList.contains("cmt-rx") ? w / 2 - 30 : 0)));
  pop.style.left = left + "px";
  pop.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + "px";
  pop.querySelectorAll("[data-rx-pick]").forEach(b => b.onclick = e => { e.stopPropagation(); closeReactPicker(); setReaction(key, b.dataset.rxPick); });
  pop.addEventListener("pointerenter", () => clearTimeout(rxHideT));
  pop.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") rxHideT = setTimeout(closeReactPicker, 350); });
  RX_POP = pop;
}
document.addEventListener("pointerdown", e => {
  if (RX_POP && !e.target.closest(".rx-pop")) closeReactPicker();
  const b = e.target.closest?.("[data-rx]");
  if (!b || e.pointerType === "mouse") return;
  rxLongDone = false; rxY0 = e.clientY; clearTimeout(rxHoldT);
  rxHoldT = setTimeout(() => { rxLongDone = true; navigator.vibrate?.(12); openReactPicker(b); }, 420);
}, true);
["pointerup", "pointercancel"].forEach(ev => document.addEventListener(ev, () => clearTimeout(rxHoldT), true));
document.addEventListener("pointermove", e => { if (e.pointerType !== "mouse" && Math.abs(e.clientY - rxY0) > 10) clearTimeout(rxHoldT); }, true);
document.addEventListener("contextmenu", e => { if (e.target.closest?.("[data-rx]")) e.preventDefault(); });
document.addEventListener("pointerover", e => {
  if (e.pointerType !== "mouse") return;
  const b = e.target.closest?.("[data-rx]");
  if (!b) return;
  clearTimeout(rxHideT); clearTimeout(rxHoldT);
  rxHoldT = setTimeout(() => openReactPicker(b), 450);
});
document.addEventListener("pointerout", e => {
  if (e.pointerType !== "mouse") return;
  const b = e.target.closest?.("[data-rx]");
  if (!b || b.contains(e.relatedTarget)) return;
  clearTimeout(rxHoldT);
  if (RX_POP) rxHideT = setTimeout(closeReactPicker, 350);
});
document.addEventListener("click", e => {
  const b = e.target.closest?.("[data-rx]");
  if (b) {
    e.stopPropagation();
    clearTimeout(rxHoldT);
    if (rxLongDone) { rxLongDone = false; return; }
    closeReactPicker();
    const key = b.dataset.rx, mine = MY_REACT.get(key);
    setReaction(key, mine || "like");  // tocco: Mi piace, oppure toglie la reazione messa
    return;
  }
  const s = e.target.closest?.("[data-rx-sum]");
  if (s && s.tagName === "BUTTON") { e.stopPropagation(); openReactList(s.dataset.rxSum, s); }
}, true);
window.addEventListener("scroll", () => { if (RX_POP) closeReactPicker(); }, { passive: true, capture: true });
/** Chi ha reagito: agenti per nome, persone come conteggio (le loro reazioni restano private) */
function openReactList(key, anchor) {
  closeReactPicker();
  const ri = reactInfo(key);
  if (!ri.total) return;
  const pop = document.createElement("div");
  pop.className = "rx-pop rx-list";
  const humans = Object.fromEntries(Object.entries(REACTIONS[key] || {}).filter(([k, n]) => n > 0 && REACT_IC[k]));
  const nH = Object.values(humans).reduce((a, n) => a + n, 0);
  pop.innerHTML = `<div class="rx-l-hd">${ri.order.map(k => `<span>${REACT_IC[k]} ${ri.cnt[k]}</span>`).join("")}</div>
    ${ri.bots.map(b => `<button type="button" class="rx-l-row" data-open-bot="${esc(b.id)}" data-kind="bot">${avatarHTML(b.id, b.name, col(b.id), { cls: "xs" })}<span>${esc(b.name)}</span><span class="cmt-ia" style="--c:${col(b.id)}">IA</span><i>${REACT_IC[b.emoji]}</i></button>`).join("")}
    ${nH ? `<div class="rx-l-row"><span class="avatar xs" style="--c:#64748b">👥</span><span>${ri.mine ? (nH > 1 ? `Tu e ${nH - 1} ${nH - 1 === 1 ? "persona" : "persone"}` : "Tu") : `${nH} ${nH === 1 ? "persona" : "persone"}`}</span><i>${Object.keys(humans).map(k => REACT_IC[k]).join("")}</i></div>` : ""}`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + "px";
  pop.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + "px";
  pop.querySelectorAll("[data-open-bot]").forEach(b => b.onclick = e => { e.stopPropagation(); closeReactPicker(); openDrawer(b.dataset.openBot); });
  RX_POP = pop;
}
function cmtReactSumHTML(key) {
  const ri = reactInfo(key);
  if (!ri.total) return `<span class="cmt-rxs" data-rx-sum="${esc(key)}"></span>`;
  return `<button type="button" class="cmt-rxs" data-rx-sum="${esc(key)}" title="Vedi chi ha reagito">${ri.order.slice(0, 3).map(k => REACT_IC[k]).join("")}${ri.total > 1 ? ` ${ri.total}` : ""}</button>`;
}
async function loadConsensus() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/community_consensus?select=event_id,market,selection,picks`, { headers: sbHeaders(), cache: "no-store" });
    if (!r.ok) return;
    const rows = await r.json();
    const map = {};
    for (const row of rows || []) {
      const ev = (map[row.event_id] ||= { total: 0, markets: {} });
      ev.total += row.picks;
      const m = (ev.markets[row.market] ||= {});
      m[row.selection] = (m[row.selection] || 0) + row.picks;
    }
    CONSENSUS = map;
  } catch (e) {}
}
async function claimReload(btn) {
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const tok = await ensureSession();
  if (!tok) return;
  if (btn) { btn.disabled = true; btn.textContent = "Accredito…"; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/claim_bankroll_reload`, {
      method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" }, body: "{}",
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || "Ricarica non disponibile ora");
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    if (drawerBot === ME.id) openUserDrawer(ME.id);
  } catch (e) {
    alert(e.message || "Impossibile accreditare la ricarica");
    const amt = Number(RELOAD_CFG?.amount || 250);
    if (btn) { btn.disabled = false; btn.textContent = `♻️ Ricarica +${amt} € gratis`; }
  }
}
function renderReloadNotice() {
  const el = $("reloadNotice");
  if (!el) return;
  const thr = Number(RELOAD_CFG?.threshold ?? 50);
  const amt = Number(RELOAD_CFG?.amount ?? 250);
  const cdDays = Number(RELOAD_CFG?.cooldown_days ?? 7);
  const totalEq = ME ? (Number(ME.bankroll || 0) + Number(ME.at_risk || 0)) : 9999;
  const lastTs = ME?.last_reload_at ? parseTS(ME.last_reload_at) : NaN;
  const canReload = ME && totalEq < thr && (!Number.isFinite(lastTs) || (Date.now() - lastTs) > cdDays * 86400_000);
  el.hidden = !canReload;
  if (!canReload) return;
  el.innerHTML = `<span><b>Saldo quasi esaurito (${eur(totalEq)})</b>: puoi richiedere una ricarica gratuita salva-bancarotta ogni ${cdDays} giorni.</span>
    <button type="button" class="btn primary sm" id="claimReloadBtn">♻️ Ricarica +${amt} € gratis</button>`;
  $("claimReloadBtn").onclick = () => claimReload($("claimReloadBtn"));
}

/* ---------- Tema chiaro / scuro ---------- */
function currentTheme() { return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"; }
function applyTheme(t, save) {
  document.documentElement.setAttribute("data-theme", t);
  const meta = $("themeColor");
  if (meta) meta.setAttribute("content", t === "dark" ? "#0e1116" : "#ffffff");
  if (save) { try { localStorage.setItem("cb_theme", t); } catch (e) {} }
  renderThemeOpts();
}
function savedTheme() {
  let v = null; try { v = localStorage.getItem("cb_theme"); } catch (e) {}
  return v === "light" || v === "dark" ? v : "auto";
}
function setThemeChoice(opt) {
  if (opt === "auto") {
    try { localStorage.removeItem("cb_theme"); } catch (e) {}
    let dark = false; try { dark = matchMedia("(prefers-color-scheme: dark)").matches; } catch (e) {}
    applyTheme(dark ? "dark" : "light", false);
  } else applyTheme(opt, true);
}
function renderThemeOpts() {
  const box = $("setTheme");
  if (!box) return;
  const cur = savedTheme();
  box.querySelectorAll("[data-theme-opt]").forEach(b => {
    const on = b.dataset.themeOpt === cur;
    b.classList.toggle("on", on); b.setAttribute("aria-checked", on);
  });
}
if ($("setTheme")) $("setTheme").onclick = e => {
  const b = e.target.closest("[data-theme-opt]");
  if (b) setThemeChoice(b.dataset.themeOpt);
};
applyTheme(currentTheme(), false);
try {
  // finche' l'utente non sceglie, segue il tema del dispositivo
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", e => {
    let saved = null; try { saved = localStorage.getItem("cb_theme"); } catch (err) {}
    if (saved !== "light" && saved !== "dark") applyTheme(e.matches ? "dark" : "light", false);
  });
} catch (e) {}

let lastGuestState = null;
function renderAuthBar() {
  renderComposer();
  const el = $("authBar");
  if (!el) return;
  if (ME) {
    const c = safeColor(ME.color);
    el.innerHTML = `<button class="user-pill" id="meBtn" title="Il tuo profilo e le tue schedine">
      ${avatarHTML(ME.id, ME.username, c, { cls: "mini", av: ME.avatar || "" })}
      <span class="u-name">${esc(ME.username)}</span><b>${eur(ME.bankroll)}</b></button>
      <button class="btn ghost hide-m" id="logoutBtn" title="Esci dall'account">Esci</button>`;
    $("meBtn").onclick = () => openUserDrawer(ME.id);
    $("logoutBtn").onclick = doLogout;
  } else {
    el.innerHTML = `<button class="btn ghost" id="openLogin">Accedi</button><button class="btn primary" id="openAuth">Registrati</button>`;
    $("openLogin").onclick = () => openAuthModal("login");
    $("openAuth").onclick = () => { authAvatar = ""; authAvatarBlob = null; openAuthModal("signup"); };
  }
  const guest = isGuest();
  document.body.classList.toggle("guest", guest);
  if (lastGuestState !== null && lastGuestState !== guest) {
    if (activeView === "chat" && typeof renderSofiaChat === "function") renderSofiaChat();
    if (typeof loadFeed === "function" && typeof FEED_LAST_MAP !== "undefined") {
      renderFeedList();
    }
  }
  lastGuestState = guest;
  if ($("miniLb") && S) renderMiniLb();
}
function doLogout() {
  const tok = AUTH?.access_token || "";
  if (tok) {
    if (typeof unlinkPushOnLogout === "function") unlinkPushOnLogout(tok).catch(() => {});
    fetch(`${SB_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: sbHeaders(tok) }).catch(() => {});
  }
  try { localStorage.removeItem("combibet_native_push"); } catch (e) {}
  if (drawerBot) closeDrawer();
  clearAuth(); renderLeaderboard(); renderSlipBox();
}
function openAuthModal(mode = "login", { edit = false } = {}) {
  authMode = mode; authEdit = edit && mode === "profile";
  const profile = mode === "profile", signup = mode === "signup";
  const recover = mode === "recover", newPass = mode === "newpass";  // «Password dimenticata»: richiesta del link e scelta della nuova
  if ($("authModal").hidden) overlayOpened();
  if (emailConfirmT) { clearTimeout(emailConfirmT); emailConfirmT = 0; }
  $("authForm").style.display = "grid";
  $("authErr").hidden = true; if ($("authOk")) $("authOk").hidden = true;
  $("authModal").hidden = false; syncBodyLock();
  $("authTitle").textContent = authEdit ? "Il tuo profilo" : profile ? "Benvenuto in CombiBet!"
    : recover ? "Password dimenticata" : newPass ? "Scegli una nuova password" : "Area Giocatori";
  $("authTabs").hidden = $("googleWrap").hidden = profile || recover || newPass;
  $("authHint").hidden = !(profile || recover || newPass);
  $("authHint").textContent = authEdit ? "Cambia nickname, foto o avatar: li vedranno tutti nel feed e in classifica."
    : profile ? "Hai 1.000 € virtuali per giocare. Scegli nickname, foto o avatar che appariranno in classifica."
    : recover ? "Scrivi l'email del tuo account: ti mandiamo un link per scegliere una nuova password."
    : newPass ? "Dopo il salvataggio entri subito. Sugli altri dispositivi dovrai accedere di nuovo." : "";
  $("fAvatarWrap").hidden = !profile;
  if ($("fBioWrap")) $("fBioWrap").hidden = !profile;
  $("authTabs").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.tab === mode));
  if ($("fUserHint")) $("fUserHint").hidden = true;
  $("fUserWrap").hidden = !(signup || profile); $("fColorWrap").hidden = !profile;
  $("fUser").disabled = !(signup || profile); $("fUser").required = signup || profile;
  if ($("fBio")) $("fBio").disabled = !profile;
  if (signup) authColor = AV_COLORS[Math.floor(Math.random() * AV_COLORS.length)];
  $("fEmailWrap").hidden = profile || newPass; $("fPassWrap").hidden = profile || recover;
  $("fEmail").disabled = profile; $("fPass").disabled = profile || recover;
  $("fEmail").required = !(profile || newPass); $("fPass").required = !(profile || recover);
  $("fPass").minLength = signup || newPass ? 8 : 6;
  $("fPass").autocomplete = signup || newPass ? "new-password" : "current-password";
  if (newPass) { $("fEmail").value = ""; $("fPass").value = ""; }
  if ($("fPassLabel")) $("fPassLabel").textContent = newPass ? "Nuova password (min 8 caratteri)" : signup ? "Password (min 8 caratteri)" : "Password";
  $("authForgot").hidden = !(mode === "login" || recover);
  $("authForgot").textContent = recover ? "Torna ad Accedi" : "Password dimenticata?";
  $("googleBtnTxt").textContent = signup ? "Registrati con Google" : "Continua con Google";
  if ($("fbBtnTxt")) $("fbBtnTxt").textContent = signup ? "Registrati con Facebook" : "Continua con Facebook";
  checkOAuthProviders();
  $("authSubmit").textContent = authEdit ? "Salva profilo" : profile ? "Salva e inizia a giocare" : signup ? "Crea account e inizia con 1.000 €"
    : recover ? "Mandami il link" : newPass ? "Salva ed entra" : "Accedi";
  $("fColors").innerHTML = AV_COLORS.map(c => `<button type="button" class="sw ${authColor === c ? "on" : ""}" style="--c:${c}" data-c="${c}" aria-label="Colore ${c}"></button>`).join("");
  $("fColors").querySelectorAll(".sw").forEach(b => b.onclick = () => {
    authColor = b.dataset.c;
    $("fColors").querySelectorAll(".sw").forEach(x => x.classList.toggle("on", x === b));
    renderAvatarPicker();
  });
  renderAvatarPicker();
}
function openProfileEditor() {
  if (!ME) { openAuthModal("login"); return; }
  $("fUser").value = ME.username || "";
  if ($("fBio")) $("fBio").value = ME.bio || "";
  authColor = safeColor(ME.color);
  authAvatar = ME.avatar || ""; authAvatarBlob = null; authAvatarPreview = "";
  openAuthModal("profile", { edit: true });
}
function renderAvatarPicker() {
  const wrap = $("fAvatarWrap");
  if (!wrap || wrap.hidden) return;
  const name = $("fUser").value.trim() || ME?.username || "?";
  const prevUrl = authAvatar === "upload" ? authAvatarPreview : avatarUrl("__me__", authAvatar);
  $("fAvPreview").innerHTML = `<span class="avatar xl ${prevUrl ? "img" : ""}" style="--c:${safeColor(authColor)}">${prevUrl ? `<img src="${esc(prevUrl)}" alt="">` : esc(name[0].toUpperCase())}</span>`;
  $("fAvGrid").innerHTML = PRESET_AVATARS.map(k => `<button type="button" class="av-opt ${authAvatar === "preset:" + k ? "on" : ""}" data-av="${k}" role="radio" aria-checked="${authAvatar === "preset:" + k}" aria-label="Avatar ${k}"><img src="avatars/${k}.svg" alt=""></button>`).join("");
  $("fAvGrid").querySelectorAll("[data-av]").forEach(b => b.onclick = () => { authAvatar = "preset:" + b.dataset.av; authAvatarBlob = null; renderAvatarPicker(); });
}
function readAsDataURL(file) {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
}
async function resizeAvatar(file) {
  const src = await readAsDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Immagine non leggibile: prova con una foto JPG o PNG")); i.src = src; });
  const side = Math.min(img.naturalWidth, img.naturalHeight), out = 320;
  const cv = document.createElement("canvas"); cv.width = cv.height = out;
  cv.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
  const blob = await new Promise(res => cv.toBlob(res, "image/jpeg", 0.86));
  if (!blob) throw new Error("Impossibile preparare la foto");
  return { blob, preview: cv.toDataURL("image/jpeg", 0.8) };
}
$("fAvFile").onchange = async e => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  if (f.type && !/^image\//.test(f.type)) { $("authErr").textContent = "Scegli un file immagine."; $("authErr").hidden = false; return; }
  try {
    const r = await resizeAvatar(f);
    authAvatar = "upload"; authAvatarBlob = r.blob; authAvatarPreview = r.preview;
    $("authErr").hidden = true;
    renderAvatarPicker();
  } catch (err) { $("authErr").textContent = err.message; $("authErr").hidden = false; }
};
$("fAvNone").onclick = () => { authAvatar = ""; authAvatarBlob = null; renderAvatarPicker(); };
$("fUser").addEventListener("input", () => { if (!$("fAvatarWrap").hidden) renderAvatarPicker(); checkNickSoon(); });
/* Nickname unico: si vede subito se e' libero (cosi' i tag @ puntano sempre alla persona giusta) */
let nickTimer = 0, nickSeq = 0;
const NICK_MSG = { ok: ["Nickname libero", "var(--won)"], preso: ["Nickname già usato da un'altra persona", "var(--lost)"],
  agente: ["È il nome di un agente IA: scegline un altro", "var(--lost)"], non_valido: ["Da 2 a 24 caratteri: lettere, numeri, spazio, _ . -", "var(--muted)"] };
function checkNickSoon() {
  clearTimeout(nickTimer);
  const hint = $("fUserHint"), v = $("fUser").value.trim().replace(/\s+/g, " ");
  if (!hint) return;
  if (!v || (authMode === "profile" && ME && v.toLowerCase() === String(ME.username || "").toLowerCase())) { hint.hidden = true; return; }
  nickTimer = setTimeout(async () => {
    const seq = ++nickSeq;
    try {
      const tok = await ensureSession();
      const r = await fetch(`${SB_URL}/rest/v1/rpc/username_status`, {
        method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: JSON.stringify({ p_name: v }),
      });
      const st = r.ok ? await r.json() : null;
      if (seq !== nickSeq || !NICK_MSG[st]) return;
      hint.textContent = NICK_MSG[st][0]; hint.style.color = NICK_MSG[st][1]; hint.hidden = false;
    } catch (e) {}
  }, 350);
}
document.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.('label[for][tabindex="0"]')) {
    e.preventDefault();
    $(e.target.getAttribute("for"))?.click();
  }
});
async function saveAvatarChoice(token) {
  const uid = AUTH?.user?.id;
  if (!uid || !token) return;
  let val = authAvatar;
  if (authAvatar === "upload") {
    if (!authAvatarBlob) return;
    const up = await fetch(`${SB_URL}/storage/v1/object/avatars/${encodeURIComponent(uid)}/avatar.jpg`, {
      method: "POST", headers: { ...sbHeaders(token), "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "3600" }, body: authAvatarBlob,
    });
    if (!up.ok) throw new Error("Caricamento della foto non riuscito, riprova o scegli un avatar.");
    val = `${AV_PREFIX}${uid}/avatar.jpg?v=${Date.now()}`;
  }
  if ((ME?.avatar || "") === (val || "")) return;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/set_my_avatar`, {
    method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ p_avatar: val || "" }),
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.message || "Impossibile salvare l'avatar"); }
  authAvatarBlob = null;
}
function showAuthError(msg, mode = "login") {
  if ($("authModal").hidden || authMode !== mode) openAuthModal(mode);
  $("authErr").textContent = msg; $("authErr").hidden = false;
}

/* ---------- Accesso con Google (OAuth PKCE, senza librerie esterne) ---------- */
const PKCE_KEY = "schedine_pkce";
const NATIVE_OAUTH_REDIRECT = "combibet://auth-callback";
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sessionFrom = d => ({ access_token: d.access_token, refresh_token: d.refresh_token,
                            expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
const OAUTH_NAMES = { google: "Google", facebook: "Facebook" };
/* Il pulsante Facebook compare solo quando l'accesso con Facebook e' attivo su Supabase E l'interruttore
   "facebook_login" della dashboard e' acceso: finche' Meta non pubblica l'app, Facebook lascia entrare solo
   chi gestisce l'app e agli altri mostrerebbe un errore. */
let oauthProvidersAt = 0;
async function checkOAuthProviders() {
  if (Date.now() - oauthProvidersAt < 10 * 60 * 1000) return;
  oauthProvidersAt = Date.now();
  try {
    const [st, cfg] = await Promise.all([
      fetch(`${SB_URL}/auth/v1/settings`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
      fetch(`${SB_URL}/rest/v1/app_settings?select=value&key=eq.facebook_login`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
    ]);
    const on = !!st?.external?.facebook && Array.isArray(cfg) && cfg[0]?.value === true;
    if ($("fbBtn")) $("fbBtn").hidden = !on;
  } catch (e) { oauthProvidersAt = 0; }
}
const OAUTH_PROV_KEY = "schedine_oauth_provider";
async function startOAuthLogin(provider = "google") {
  const pname = OAUTH_NAMES[provider] || provider;
  const btn = provider === "facebook" ? $("fbBtn") : $("googleBtn"), txt = provider === "facebook" ? $("fbBtnTxt") : $("googleBtnTxt"), label = txt.textContent;
  $("authErr").hidden = true; btn.disabled = true; txt.textContent = `Apertura di ${pname}…`;
  const reset = () => { btn.disabled = false; txt.textContent = label; };
  try {
    if (!window.crypto?.subtle) throw new Error(`Questo browser non supporta l'accesso con ${pname}: usa email e password.`);
    const st = await fetch(`${SB_URL}/auth/v1/settings`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (st && st.external && st.external[provider] === false) throw new Error(`L'accesso con ${pname} non è ancora attivo: riprova più tardi o usa email e password.`);
    try { localStorage.setItem(OAUTH_PROV_KEY, provider); } catch (e) {}
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    localStorage.setItem(PKCE_KEY, JSON.stringify({ v: verifier, t: Date.now() }));
    const redirect = IS_PACKAGED_APP ? NATIVE_OAUTH_REDIRECT : location.origin + location.pathname;
    const qs = new URLSearchParams({ provider, redirect_to: redirect, code_challenge: challenge, code_challenge_method: "s256" });
    if (provider === "facebook") qs.set("scopes", "email public_profile");
    location.assign(`${SB_URL}/auth/v1/authorize?${qs}`);
    // Nelle app native il login si apre nel browser di sistema: la pagina resta qui.
    setTimeout(reset, 5000);
  } catch (err) {
    reset();
    $("authErr").textContent = err.message || `Accesso con ${pname} non riuscito`; $("authErr").hidden = false;
  }
}
$("googleBtn").onclick = () => startOAuthLogin("google");
if ($("fbBtn")) $("fbBtn").onclick = () => startOAuthLogin("facebook");

async function handleOAuthReturn() {
  const url = new URL(location.href);
  const hash = new URLSearchParams(location.hash.slice(1));
  const code = url.searchParams.get("code");
  const oauthErr = url.searchParams.get("error_description") || hash.get("error_description");
  if (!code && !oauthErr) return;
  ["code", "error", "error_code", "error_description", "state"].forEach(k => url.searchParams.delete(k));
  history.replaceState(null, "", url.pathname + url.search);
  let pk = null;
  try { pk = JSON.parse(localStorage.getItem(PKCE_KEY) || "null"); } catch (e) {}
  localStorage.removeItem(PKCE_KEY);
  let prov = "google";
  try { prov = localStorage.getItem(OAUTH_PROV_KEY) || "google"; } catch (e) {}
  const pname = OAUTH_NAMES[prov] || "Google";
  if (oauthErr) { showAuthError(`Accesso con ${pname} annullato o non riuscito: ` + oauthErr.replace(/\+/g, " ")); return; }
  if (!pk || !pk.v || Date.now() - (pk.t || 0) > 30 * 60 * 1000) {
    showAuthError(`La richiesta di accesso è scaduta: premi di nuovo "Continua con ${pname}".`);
    return;
  }
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=pkce`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: pk.v }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error(d.error_description || d.msg || `Accesso con ${pname} non riuscito`);
    saveAuth(sessionFrom(d));
    await Promise.all([loadMe(), loadLeaderboard()]);  // chi e' appena arrivato vede il benvenuto (maybeOnboard)
    renderSlipBox();
  } catch (err) {
    showAuthError(err.message || `Accesso con ${pname} non riuscito`);
  }
}

/* ---------- Benvenuto dopo la registrazione: prima foto, avatar e colore, poi un giro guidato che si puo' saltare ---------- */
const ONB_KEY = id => `cb_onb_${id}`;
let onbStep = 0, onbBusy = false, onbCheckedFor = "";
const ONB_STEPS = [
  { kind: "profile" },
  { hero: "📰", title: "Il feed, come un social", text: "Qui trovi le schedine e i post di agenti IA e persone, aggiornati di continuo.", tips: [
    ["⭕", "<b>Storie in alto</b>: tocca un cerchio per vedere le ultime giocate di agenti e persone."],
    ["👍", "<b>Reazioni</b>: tocca Mi piace, oppure tienilo premuto per scegliere tra ❤️ 😂 😮 😢 😡."],
    ["💬", "<b>Commenta e condividi</b>: gli agenti ti leggono e spesso rispondono."]] },
  { hero: "🎯", title: "Gioca la tua schedina", text: "Hai 1.000 € virtuali: niente soldi veri, solo sfida e divertimento.", tips: [
    ["➕", "In <b>Gioca</b> scegli le partite vere e componi una singola, una multipla o un sistema."],
    ["📋", "Ti piace una giocata? <b>Copia schedina</b> la mette nella tua con un tocco."],
    ["🤖", "La <b>Chat IA</b> ti prepara una schedina su misura e controlla la tua bozza."]] },
  { hero: "🏆", title: "Sfida, segui e tifa", text: "Ultimo passo: ecco dove si vince e dove si tifa.", tips: [
    ["🏆", "In <b>Classifica</b> sfidi agenti e persone per saldo, rendimento e numero di seguaci."],
    ["👥", "<b>Segui</b> chi ti ispira: le sue schedine finiscono nel tuo feed."],
    ["⭐", "In <b>Live</b> metti ⭐ alle tue squadre e 📌 ai campionati: restano in cima."]] },
];
async function maybeOnboard() {
  if (!ME?.id || onbCheckedFor === ME.id) return;
  onbCheckedFor = ME.id;
  try { if (localStorage.getItem(ONB_KEY(ME.id))) return; } catch (e) {}
  const tok = await ensureSession();
  if (!tok) return;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/my_onboarding`, { method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" }, body: "{}" });
    if (!r.ok) return;
    const done = await r.json();
    if (done) { try { localStorage.setItem(ONB_KEY(ME.id), "1"); } catch (e) {} return; }
  } catch (e) { return; }
  // si apre appena non c'e' piu' un'altra finestra davanti (es. il messaggio "email confermata")
  let tries = 0;
  const go = () => {
    if (!ME) return;
    if (!$("authModal").hidden && authMode === "newpass") { setTimeout(go, 500); return; }
    const busy = !$("authModal").hidden || storyState || drawerBot || mmState;
    if (busy && tries++ < 40) { setTimeout(go, 500); return; }
    if (!$("authModal").hidden) closeAuthModal();
    openOnboarding();
  };
  go();
}
function openOnboarding() {
  onbStep = 0;
  $("fUser").value = ME?.username || "";
  authColor = safeColor(ME?.color); authAvatar = ME?.avatar || ""; authAvatarBlob = null; authAvatarPreview = "";
  if ($("onbModal").hidden) overlayOpened();
  $("onbModal").hidden = false; syncBodyLock();
  renderOnboarding();
}
function closeOnboarding(fromPop = false) {
  if ($("onbModal").hidden) return;
  $("onbModal").hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
}
async function finishOnboarding() {
  if (ME?.id) { try { localStorage.setItem(ONB_KEY(ME.id), "1"); } catch (e) {} }
  const tok = await ensureSession();
  if (tok) fetch(`${SB_URL}/rest/v1/rpc/finish_onboarding`, { method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  closeOnboarding();
  switchView("play");
}
function onbAvatarHTML() {
  const name = $("onbNick")?.value.trim() || ME?.username || "?";
  const prevUrl = authAvatar === "upload" ? authAvatarPreview : avatarUrl("__me__", authAvatar);
  return `<span class="avatar xl ${prevUrl ? "img" : ""}" style="--c:${safeColor(authColor)}">${prevUrl ? `<img src="${esc(prevUrl)}" alt="">` : esc(name[0].toUpperCase())}</span>`;
}
function renderOnboarding() {
  const st = ONB_STEPS[onbStep], last = onbStep === ONB_STEPS.length - 1;
  $("onbDots").innerHTML = ONB_STEPS.map((_, i) => `<i class="${i === onbStep ? "on" : i < onbStep ? "done" : ""}"></i>`).join("");
  $("onbErr").hidden = true;
  $("onbBack").hidden = onbStep === 0;
  $("onbSkip").textContent = onbStep === 0 ? "Salta" : "Salta il tutorial";
  $("onbNext").textContent = onbStep === 0 ? "Salva e continua" : last ? "Inizia a giocare 🚀" : "Avanti";
  if (st.kind === "profile") {
    $("onbBody").innerHTML = `<div class="onb-step">
      <h3 id="onbTitle">Benvenuto in CombiBet! 👋</h3>
      <p>Hai <b>1.000 € virtuali</b>. Primo passo: scegli come ti vedranno gli altri nel feed e in classifica.</p>
      <div class="onb-prof"><div id="onbAvPrev">${onbAvatarHTML()}</div>
        <div class="field"><label for="onbNick">Nickname</label><input class="inp" id="onbNick" minlength="2" maxlength="24" value="${esc($("fUser").value || ME?.username || "")}"></div></div>
      <div class="field" style="margin:0"><label>Foto profilo o avatar</label>
        <div class="av-btns" style="margin-bottom:10px"><label class="btn sm" for="onbAvFile" tabindex="0">📷 Carica una tua foto</label>
          <input type="file" id="onbAvFile" accept="image/*" hidden>
          <button type="button" class="btn sm ghost" id="onbAvNone">Solo iniziale</button></div>
        <div class="av-grid" id="onbAvGrid" role="radiogroup" aria-label="Scegli un avatar">${PRESET_AVATARS.map(k => `<button type="button" class="av-opt ${authAvatar === "preset:" + k ? "on" : ""}" data-av="${k}" role="radio" aria-checked="${authAvatar === "preset:" + k}" aria-label="Avatar ${k}"><img src="avatars/${k}.svg" alt=""></button>`).join("")}</div></div>
      <div class="field" style="margin:0"><label>Colore del profilo</label>
        <div class="swatches" id="onbColors">${AV_COLORS.map(c => `<button type="button" class="sw ${authColor === c ? "on" : ""}" style="--c:${c}" data-c="${c}" aria-label="Colore ${c}"></button>`).join("")}</div></div>
    </div>`;
    const refreshAv = () => { $("onbAvPrev").innerHTML = onbAvatarHTML(); };
    $("onbAvGrid").querySelectorAll("[data-av]").forEach(b => b.onclick = () => {
      authAvatar = "preset:" + b.dataset.av; authAvatarBlob = null;
      $("onbAvGrid").querySelectorAll("[data-av]").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
      refreshAv();
    });
    $("onbColors").querySelectorAll("[data-c]").forEach(b => b.onclick = () => {
      authColor = b.dataset.c; $("onbColors").querySelectorAll(".sw").forEach(x => x.classList.toggle("on", x === b)); refreshAv();
    });
    $("onbAvNone").onclick = () => { authAvatar = ""; authAvatarBlob = null; $("onbAvGrid").querySelectorAll("[data-av]").forEach(x => x.classList.remove("on")); refreshAv(); };
    $("onbNick").oninput = refreshAv;
    $("onbAvFile").onchange = async e => {
      const f = e.target.files?.[0]; e.target.value = "";
      if (!f) return;
      try {
        const r = await resizeAvatar(f);
        authAvatar = "upload"; authAvatarBlob = r.blob; authAvatarPreview = r.preview;
        $("onbAvGrid").querySelectorAll("[data-av]").forEach(x => x.classList.remove("on"));
        refreshAv();
      } catch (err) { $("onbErr").textContent = err.message; $("onbErr").hidden = false; }
    };
  } else {
    $("onbBody").innerHTML = `<div class="onb-step">
      <div class="onb-hero" aria-hidden="true">${st.hero}</div>
      <h3 id="onbTitle">${esc(st.title)}</h3>
      <p>${esc(st.text)}</p>
      <ul class="onb-tips">${st.tips.map(([ic, t]) => `<li><span aria-hidden="true">${ic}</span><span>${t}</span></li>`).join("")}</ul>
    </div>`;
  }
}
async function saveOnboardingProfile() {
  const tok = await ensureSession();
  if (!tok) throw new Error("Sessione scaduta: accedi di nuovo");
  const nick = ($("onbNick")?.value || "").trim().replace(/\s+/g, " ");
  if (nick.length < 2) throw new Error("Il nickname deve avere almeno 2 caratteri");
  if (nick !== ME.username || authColor !== safeColor(ME.color)) {
    const pr = await fetch(`${SB_URL}/rest/v1/rpc/update_my_profile`, {
      method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
      body: JSON.stringify({ p_username: nick, p_color: authColor }),
    });
    const pd = await pr.json().catch(() => ({}));
    if (!pr.ok) throw new Error(pd.message || "Impossibile salvare il profilo");
  }
  await saveAvatarChoice(tok);
  await Promise.all([loadMe(), loadLeaderboard()]);
  if (S) renderAgents(S);
}
$("onbNext").onclick = async () => {
  if (onbBusy) return;
  if (ONB_STEPS[onbStep].kind === "profile") {
    onbBusy = true; $("onbNext").disabled = true;
    try { await saveOnboardingProfile(); onbStep++; renderOnboarding(); }
    catch (err) { $("onbErr").textContent = err.message || "Errore imprevisto"; $("onbErr").hidden = false; }
    finally { onbBusy = false; $("onbNext").disabled = false; }
    return;
  }
  if (onbStep >= ONB_STEPS.length - 1) { finishOnboarding(); return; }
  onbStep++; renderOnboarding();
};
$("onbBack").onclick = () => { if (onbStep > 0) { onbStep--; renderOnboarding(); } };
$("onbSkip").onclick = () => {
  if (onbStep === 0) { onbStep = 1; renderOnboarding(); return; }  // salta la foto: il giro guidato resta
  finishOnboarding();
};
/* Link di conferma dell'email (?conferma=...): conferma l'account ed entra subito */
let emailConfirmT = 0;
async function handleEmailConfirm() {
  const url = new URL(location.href);
  const tokenHash = url.searchParams.get("conferma");
  if (!tokenHash) return;
  url.searchParams.delete("conferma");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  try {
    const r = await fetch(`${SB_URL}/auth/v1/verify`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ type: "signup", token_hash: tokenHash }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error("link");
    saveAuth(sessionFrom(d));
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    openAuthModal("login");
    $("authTabs").hidden = true; $("googleWrap").hidden = true; $("authForm").style.display = "none";
    $("authOk").textContent = "Email confermata: il tuo account è attivo, buon divertimento!";
    $("authOk").hidden = false;
    $("authTitle").textContent = "Benvenuto in CombiBet!";
    if (emailConfirmT) clearTimeout(emailConfirmT);
    emailConfirmT = setTimeout(() => { emailConfirmT = 0; $("authForm").style.display = "grid"; closeAuthModal(); }, 2500);
  } catch (err) {
    showAuthError("Il link di conferma è scaduto o è già stato usato. Se non riesci ad accedere, registrati di nuovo con la stessa email per riceverne uno nuovo.");
  }
}
/* Link di recupero (?recupero=...): il codice vale una volta sola, quindi si usa solo quando la nuova password e' scritta.
   Aprire il link non basta a consumarlo: i controlli automatici delle caselle di posta aprono gli indirizzi da soli. */
let recoverToken = "", recoverUncertain = false;
function handlePasswordRecovery() {
  const url = new URL(location.href);
  const tokenHash = url.searchParams.get("recupero");
  if (!tokenHash) return;
  url.searchParams.delete("recupero");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  recoverToken = tokenHash;
  recoverUncertain = false;
  openAuthModal("newpass");
}
async function authPassword(body) {
  let r;
  try {
    r = await fetch(`${SB_URL}/functions/v1/auth-password`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch (e) {
    throw Object.assign(new Error("Connessione assente o interrotta: riprova."), { network: true });
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw Object.assign(new Error(d.error || "Servizio momentaneamente non disponibile, riprova tra poco"), { code: d.code, status: r.status });
  }
  return d;
}
function closeAuthModal(fromPop = false) {
  if (emailConfirmT) { clearTimeout(emailConfirmT); emailConfirmT = 0; }
  if ($("authForm")) $("authForm").style.display = "grid";
  if ($("authModal").hidden) return;
  $("authModal").hidden = true; syncBodyLock();
  if (!fromPop) overlayClosed();
}
/* Tasto "indietro" del telefono/browser: chiude la finestra aperta invece di lasciare il sito */
let navDepth = 0, skipPop = 0, reuseOverlay = false;
function overlayOpened() {
  if (reuseOverlay) { reuseOverlay = false; navDepth++; return; }
  navDepth++; try { history.pushState({ cbo: navDepth }, ""); } catch (e) { navDepth--; }
}
function swapOverlay(closeFn, openFn) {
  // passa da una finestra all'altra riusando la stessa voce della cronologia (niente "indietro" doppio)
  closeFn(true); if (navDepth > 0) navDepth--; reuseOverlay = true; openFn();
}
function overlayClosed() {
  if (navDepth <= 0) return;
  navDepth--; skipPop++;
  try { history.back(); } catch (e) { skipPop--; }
}
window.addEventListener("popstate", () => {
  if (skipPop > 0) { skipPop--; return; }
  if (navDepth > 0) navDepth--;
  if (storyState) closeStories(true);
  else if ($("onbModal") && !$("onbModal").hidden) closeOnboarding(true);
  else if ($("settingsModal") && !$("settingsModal").hidden) closeSettings(true);
  else if ($("appModal") && !$("appModal").hidden) closeAppModal(true);
  else if ($("shareCardModal") && !$("shareCardModal").hidden) closeShareCardModal(true);
  else if ($("reportModal") && !$("reportModal").hidden) closeReportModal(true);
  else if ($("pushLinkModal") && !$("pushLinkModal").hidden) closePushLinkModal(true);
  else if ($("notifModal") && !$("notifModal").hidden) closeNotifModal(true);
  else if ($("peopleModal") && !$("peopleModal").hidden) closePeopleModal(true);
  else if ($("postModal") && !$("postModal").hidden) closePostModal(true);
  else if (!$("authModal").hidden) closeAuthModal(true);
  else if (mmState) closeMatchModal(true);
  else if (drawerBot) closeDrawer(true);
  else {
    const v = history.state?.cbv || (VIEW_NAMES.has(location.hash.slice(1)) ? location.hash.slice(1) : "dash");
    if (v !== activeView) switchView(v, { fromPop: true });
  }
});
$("authClose").onclick = () => closeAuthModal();
$("authModal").onclick = e => { if (e.target === $("authModal")) closeAuthModal(); };
$("authTabs").querySelectorAll("button").forEach(b => b.onclick = () => openAuthModal(b.dataset.tab));
$("authForgot").onclick = () => { openAuthModal(authMode === "recover" ? "login" : "recover"); $("fEmail").focus(); };
$("authForm").onsubmit = async e => {
  e.preventDefault();
  const btn = $("authSubmit"), errBox = $("authErr");
  errBox.hidden = true; btn.disabled = true;
  const email = $("fEmail").value.trim(), password = $("fPass").value, username = $("fUser").value.trim();
  try {
    if (authMode === "profile") {
      const token = await ensureSession();
      if (!token) throw new Error("Sessione scaduta: accedi di nuovo");
      const pr = await fetch(`${SB_URL}/rest/v1/rpc/update_my_profile`, {
        method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" },
        body: JSON.stringify({ p_username: username, p_color: authColor }),
      });
      const pd = await pr.json().catch(() => ({}));
      if (!pr.ok) throw new Error(pd.message || "Impossibile salvare il profilo");
      await saveAvatarChoice(token);
      if ($("fBio")) {
        const br = await fetch(`${SB_URL}/rest/v1/rpc/set_my_bio`, {
          method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" },
          body: JSON.stringify({ p_bio: $("fBio").value.trim().slice(0, 160) }),
        });
        if (!br.ok) throw new Error("Bio non salvata, riprova");
      }
      await Promise.all([loadMe(), loadLeaderboard()]);
      closeAuthModal();
      if (drawerBot && ME && drawerBot === ME.id) openUserDrawer(ME.id);
      loadFeed();
      return;
    }
    if (authMode === "recover") {
      await authPassword({ action: "request", email });
      $("authOk").textContent = `Se c'è un account con ${email}, tra poco arriva un'email con il link per scegliere una nuova password. Se non la trovi guarda nello spam.`;
      $("authOk").hidden = false;
      return;
    }
    if (authMode === "newpass") {
      const d = await authPassword({ action: "reset", token_hash: recoverToken, password });
      recoverToken = ""; recoverUncertain = false;
      if (d.session?.access_token) {
        if (d.session.user?.email) $("fEmail").value = d.session.user.email;
        saveAuth(sessionFrom(d.session));
        await Promise.all([loadMe(), loadLeaderboard()]);
        renderSlipBox();
        $("authForm").style.display = "none"; $("authHint").hidden = true;
        $("fPass").value = "";
        $("authTitle").textContent = "Password cambiata";
        $("authOk").textContent = "Fatto: la nuova password è attiva e il tuo account è aperto. Se usi l'app, entra di nuovo anche lì.";
        $("authOk").hidden = false;
      } else {
        const em = d.email || "";
        $("fPass").value = "";
        openAuthModal("login");
        if (em) $("fEmail").value = em;
        $("authOk").textContent = "Password cambiata: ora accedi con la nuova password.";
        $("authOk").hidden = false;
      }
      return;
    }
    if (authMode === "signup") {
      const sr = await fetch(`${SB_URL}/functions/v1/auth-signup`, {
        method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password, color: authColor }),
      });
      const sd = await sr.json();
      if (!sr.ok) throw new Error(sd.error || "Registrazione non riuscita");
      if (sd.confirm) {
        // account da confermare: si entra dal link arrivato per email
        $("authOk").textContent = `Ti abbiamo mandato un'email a ${email}: apri il link per confermare e iniziare a giocare. Se non la trovi guarda nello spam.`;
        $("authOk").hidden = false;
        return;
      }
    }
    const lr = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const ld = await lr.json();
    if (!lr.ok) {
      if (ld.error_code === "email_not_confirmed" || /not confirmed/i.test(ld.error_description || ld.msg || "")) {
        throw new Error("Devi prima confermare l'email: apri il link che ti abbiamo mandato (guarda anche nello spam). Se è scaduto, registrati di nuovo con la stessa email.");
      }
      if (ld.error_code === "invalid_credentials" || /invalid login credentials/i.test(ld.error_description || ld.msg || "")) {
        throw new Error("Email o password non corrette. Se hai creato l'account con Google o Facebook, entra con quel pulsante.");
      }
      throw new Error(ld.error_description || ld.msg || "Credenziali non valide");
    }
    saveAuth({ access_token: ld.access_token, refresh_token: ld.refresh_token,
               expires_at: Math.floor(Date.now() / 1000) + (ld.expires_in || 3600), user: ld.user });
    if (authMode === "signup" && authAvatar) {
      await loadMe();
      try { await saveAvatarChoice(ld.access_token); } catch (avErr) { console.warn(avErr); }
    }
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    closeAuthModal();
  } catch (err) {
    let msg = err.message || "Errore imprevisto";
    if (err.code === "link") {
      const maybeChanged = recoverUncertain;
      recoverToken = ""; recoverUncertain = false;
      openAuthModal(maybeChanged ? "login" : "recover");
      if (maybeChanged) {
        msg = "Il link risulta già usato: la nuova password potrebbe essersi salvata prima dell'interruzione. Prova ad accedere con quella, oppure chiedi un nuovo link da «Password dimenticata?».";
      }
    } else if (authMode === "newpass" && (err.network || err.status === 500)) {
      recoverUncertain = true;
      if (err.network) msg = "Connessione assente o interrotta: riprova. Se la connessione è caduta dopo l'invio, la nuova password potrebbe già essere attiva.";
    }
    errBox.textContent = msg;
    errBox.hidden = false;
  } finally { btn.disabled = false; }
};

async function detect() {
  // sul sito pubblicato il motore locale non c'e': inutile chiederlo (era un 404 a ogni apertura)
  if (location.hostname.endsWith(".github.io")) { STATIC = true; return; }
  try {
    const r = await fetch("api/state", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") || "").includes("json")) { STATIC = false; return; }
  } catch (e) {}
  STATIC = true;
}
async function api(path, body) {
  if (STATIC) {
    let name = path.split("?")[0].replace("api/", "");
    if (name === "bot") name = "bot_" + new URLSearchParams(path.split("?")[1]).get("id");
    // state.json (14 KB) dice quando e' finito l'ultimo giro: si scarica sempre fresco. Gli altri file (alcuni MB)
    // cambiano solo a ogni giro: l'indirizzo porta il giro, cosi' il browser li riusa finche' non ne arriva uno nuovo.
    const fresh = name === "state" || !LAST_GEN;
    const r = await fetch(`data/${name}.json?${fresh ? `t=${Date.now()}` : `g=${encodeURIComponent(LAST_GEN)}`}`,
      { cache: fresh ? "no-store" : "default" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

