/* ---------- Supabase Auth & API ---------- */
const sbHeaders = token => token ? { "apikey": SB_KEY, "Authorization": "Bearer " + token } : { "apikey": SB_KEY };
function saveAuth(a) { AUTH = a; localStorage.setItem("schedine_auth", JSON.stringify(a)); }
function clearAuth() {
  AUTH = null; ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = [];
  localStorage.removeItem("schedine_auth"); renderAuthBar(); renderNotifBadge();
}
async function ensureSession() {
  if (!AUTH || !AUTH.refresh_token) return null;
  if (!AUTH.expires_at || Date.now() / 1000 > AUTH.expires_at - 60) {
    try {
      const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: AUTH.refresh_token }),
      });
      if (!r.ok) { clearAuth(); return null; }
      const d = await r.json();
      saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token,
                 expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
    } catch (e) { return AUTH.access_token; }
  }
  return AUTH.access_token;
}
async function loadMe() {
  if (!AUTH?.user?.id) { ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = []; renderAuthBar(); renderNotifBadge(); return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(AUTH.user.id)}&select=*`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) { const rows = await r.json(); ME = rows[0] || null; if (ME) USER_AV.set(ME.id, ME.avatar || ""); }
  } catch (e) {}
  renderAuthBar();
  if (ME) await Promise.all([loadMyPendingSlips(), loadNotifications(), syncFollows()]);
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
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?select=*&order=equity.desc&limit=1000`,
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
    const r = await fetch(`${SB_URL}/rest/v1/slip_reaction_counts?select=*`, { headers: sbHeaders(), cache: "no-store" });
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
        const mr = await fetch(`${SB_URL}/rest/v1/slip_reactions?user_id=eq.${encodeURIComponent(ME.id)}&select=slip_key,emoji`,
                               { headers: sbHeaders(tok), cache: "no-store" });
        if (mr.ok) {
          const mrows = await mr.json();
          MY_REACTIONS = new Set((mrows || []).map(x => `${x.slip_key}|${x.emoji}`));
        }
      }
    } else {
      MY_REACTIONS = new Set();
    }
  } catch (e) {}
}
async function toggleReaction(slipKey, emoji) {
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const tok = await ensureSession();
  if (!tok) { openAuthModal("login"); return; }
  const k = `${slipKey}|${emoji}`;
  const had = MY_REACTIONS.has(k);
  if (had) MY_REACTIONS.delete(k); else MY_REACTIONS.add(k);
  REACTIONS[slipKey] = REACTIONS[slipKey] || {};
  REACTIONS[slipKey][emoji] = Math.max(0, (REACTIONS[slipKey][emoji] || 0) + (had ? -1 : 1));
  loadFeed();
  try {
    if (had) {
      await fetch(`${SB_URL}/rest/v1/slip_reactions?slip_key=eq.${encodeURIComponent(slipKey)}&user_id=eq.${encodeURIComponent(ME.id)}&emoji=eq.${encodeURIComponent(emoji)}`,
                  { method: "DELETE", headers: sbHeaders(tok) });
    } else {
      await fetch(`${SB_URL}/rest/v1/slip_reactions`, {
        method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json", "Prefer": "resolution=ignore-duplicates" },
        body: JSON.stringify({ slip_key: slipKey, user_id: ME.id, emoji }),
      });
    }
  } catch (e) {}
}
async function loadConsensus() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/community_consensus?select=*`, { headers: sbHeaders(), cache: "no-store" });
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
    if (btn) { btn.disabled = false; btn.textContent = "♻️ Ricarica +250 € gratis"; }
  }
}
function renderReloadNotice() {
  const el = $("reloadNotice");
  if (!el) return;
  const totalEq = ME ? (Number(ME.bankroll || 0) + Number(ME.at_risk || 0)) : 9999;
  const canReload = ME && totalEq < 50 && (!ME.last_reload_at || (Date.now() - Date.parse(ME.last_reload_at)) > 7 * 86400_000);
  el.hidden = !canReload;
  if (!canReload) return;
  el.innerHTML = `<span><b>Saldo quasi esaurito (${eur(totalEq)})</b>: puoi richiedere una ricarica gratuita salva-bancarotta una volta a settimana.</span>
    <button type="button" class="btn primary sm" id="claimReloadBtn">♻️ Ricarica +250 € gratis</button>`;
  $("claimReloadBtn").onclick = () => claimReload($("claimReloadBtn"));
}
function reactBarHTML(key) {
  const rMap = REACTIONS[key] || {};
  return `<div class="reactions">${[["fire", "🔥"], ["clap", "👏"], ["clown", "🤡"]].map(([em, ic]) => {
    const cnt = rMap[em] || 0, on = MY_REACTIONS.has(`${key}|${em}`);
    return `<button type="button" class="react-btn ${on ? "on" : ""}" data-react-key="${esc(key)}" data-emoji="${em}">${ic}${cnt ? ` <span>${cnt}</span>` : ""}</button>`;
  }).join("")}</div>`;
}
function stopAllAudio(exceptEl = null) {
  if (activeVoiceAudio && activeVoiceAudio !== exceptEl && !activeVoiceAudio.paused) {
    activeVoiceAudio.pause();
    if (activeVoiceBtn) {
      activeVoiceBtn.classList.remove("on");
      activeVoiceBtn.textContent = activeVoiceBtn.dataset?.voiceLabel || "▶ Vocale";
    }
  }
  if (sofiaChatAudio && sofiaChatAudio !== exceptEl && !sofiaChatAudio.paused) {
    sofiaChatAudio.pause();
    if (sofiaChatBtn) sofiaChatBtn.textContent = "🔊 Ascolta";
    sofiaChatBtn = null;
  }
  document.querySelectorAll("audio.ap-aud").forEach(a => {
    if (a !== exceptEl && !a.paused) a.pause();
    if (a !== exceptEl && a._playBtn) a._playBtn.textContent = "▶";
  });
}
function stopSofiaChatAudio() {
  stopAllAudio();
}
function playVoiceUrl(url, btn) {
  const baseLabel = btn?.dataset?.voiceLabel || "▶ Vocale";
  if (activeVoiceAudio && activeVoiceBtn === btn && !activeVoiceAudio.paused) {
    activeVoiceAudio.pause();
    btn.classList.remove("on");
    btn.textContent = baseLabel;
    return;
  }
  stopAllAudio();
  const aud = new Audio(url);
  activeVoiceAudio = aud; activeVoiceBtn = btn;
  btn.classList.add("on"); btn.textContent = "❚❚ Pausa vocale";
  aud.play().catch(() => {});
  aud.onended = () => { btn.classList.remove("on"); btn.textContent = baseLabel; };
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
  if ($("miniLb") && S) renderMiniLb();
}
function doLogout() {
  if (AUTH?.access_token) {
    fetch(`${SB_URL}/auth/v1/logout`, { method: "POST", headers: sbHeaders(AUTH.access_token) }).catch(() => {});
  }
  if (drawerBot) closeDrawer();
  clearAuth(); renderLeaderboard(); renderSlipBox();
}
function openAuthModal(mode = "login", { edit = false } = {}) {
  authMode = mode; authEdit = edit && mode === "profile";
  const profile = mode === "profile", signup = mode === "signup";
  if ($("authModal").hidden) overlayOpened();
  $("authErr").hidden = true; if ($("authOk")) $("authOk").hidden = true;
  $("authModal").hidden = false; document.body.classList.add("lock");
  $("authTitle").textContent = authEdit ? "Il tuo profilo" : profile ? "Benvenuto in CombiBet!" : "Area Giocatori";
  $("authTabs").hidden = profile; $("googleWrap").hidden = profile;
  $("authHint").hidden = !profile;
  $("authHint").textContent = authEdit ? "Cambia nickname, foto o avatar: li vedranno tutti nel feed e in classifica."
    : profile ? "Hai 1.000 € virtuali per giocare. Scegli nickname, foto o avatar che appariranno in classifica." : "";
  $("fAvatarWrap").hidden = !(signup || profile);
  if ($("fBioWrap")) $("fBioWrap").hidden = !profile;
  $("authTabs").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.tab === mode));
  if ($("fUserHint")) $("fUserHint").hidden = true;
  $("fUserWrap").hidden = !(signup || profile); $("fColorWrap").hidden = !(signup || profile); $("fUser").required = signup || profile;
  $("fEmailWrap").hidden = profile; $("fPassWrap").hidden = profile;
  $("fEmail").required = !profile; $("fPass").required = !profile;
  $("fPass").minLength = signup ? 8 : 6;
  if ($("fPassLabel")) $("fPassLabel").textContent = signup ? "Password (min 8 caratteri)" : "Password";
  $("googleBtnTxt").textContent = signup ? "Registrati con Google" : "Continua con Google";
  $("authSubmit").textContent = authEdit ? "Salva profilo" : profile ? "Salva e inizia a giocare" : signup ? "Crea account e inizia con 1.000 €" : "Accedi";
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
      const r = await fetch(`${SB_URL}/rest/v1/rpc/username_status`, {
        method: "POST", headers: { ...sbHeaders(AUTH?.access_token), "Content-Type": "application/json" },
        body: JSON.stringify({ p_name: v }),
      });
      const st = r.ok ? await r.json() : null;
      if (seq !== nickSeq || !NICK_MSG[st]) return;
      hint.textContent = NICK_MSG[st][0]; hint.style.color = NICK_MSG[st][1]; hint.hidden = false;
    } catch (e) {}
  }, 350);
}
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
async function startGoogleLogin() {
  const btn = $("googleBtn"), txt = $("googleBtnTxt"), label = txt.textContent;
  $("authErr").hidden = true; btn.disabled = true; txt.textContent = "Apertura di Google…";
  const reset = () => { btn.disabled = false; txt.textContent = label; };
  try {
    if (!window.crypto?.subtle) throw new Error("Questo browser non supporta l'accesso con Google: usa email e password.");
    const st = await fetch(`${SB_URL}/auth/v1/settings`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (st && st.external && st.external.google === false) throw new Error("L'accesso con Google non è ancora attivo: riprova più tardi o usa email e password.");
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    localStorage.setItem(PKCE_KEY, JSON.stringify({ v: verifier, t: Date.now() }));
    const redirect = IS_NATIVE_APP ? NATIVE_OAUTH_REDIRECT : location.origin + location.pathname;
    const qs = new URLSearchParams({ provider: "google", redirect_to: redirect, code_challenge: challenge, code_challenge_method: "s256" });
    location.assign(`${SB_URL}/auth/v1/authorize?${qs}`);
    // Nelle app native il login si apre nel browser di sistema: la pagina resta qui.
    setTimeout(reset, 5000);
  } catch (err) {
    reset();
    $("authErr").textContent = err.message || "Accesso con Google non riuscito"; $("authErr").hidden = false;
  }
}
$("googleBtn").onclick = startGoogleLogin;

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
  if (oauthErr) { showAuthError("Accesso con Google annullato o non riuscito: " + oauthErr.replace(/\+/g, " ")); return; }
  if (!pk || !pk.v || Date.now() - (pk.t || 0) > 30 * 60 * 1000) {
    showAuthError("La richiesta di accesso è scaduta: premi di nuovo \"Continua con Google\".");
    return;
  }
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=pkce`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: pk.v }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error(d.error_description || d.msg || "Accesso con Google non riuscito");
    saveAuth(sessionFrom(d));
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    const created = Date.parse(d.user?.created_at || "");
    if (ME && !isNaN(created) && Date.now() - created < 15 * 60 * 1000) {
      $("fUser").value = ME.username || ""; authColor = safeColor(ME.color);
      authAvatar = ME.avatar || ""; authAvatarBlob = null;
      openAuthModal("profile");
    }
  } catch (err) {
    showAuthError(err.message || "Accesso con Google non riuscito");
  }
}
/* Link di conferma dell'email (?conferma=...): conferma l'account ed entra subito */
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
    setTimeout(() => { $("authForm").style.display = "grid"; closeAuthModal(); }, 2500);
  } catch (err) {
    showAuthError("Il link di conferma è scaduto o è già stato usato. Se non riesci ad accedere, registrati di nuovo con la stessa email per riceverne uno nuovo.");
  }
}
function closeAuthModal(fromPop = false) {
  if ($("authModal").hidden) return;
  $("authModal").hidden = true; if (!drawerBot && !mmState && $("appModal").hidden) document.body.classList.remove("lock");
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
  else if ($("settingsModal") && !$("settingsModal").hidden) closeSettings(true);
  else if ($("notifModal") && !$("notifModal").hidden) closeNotifModal(true);
  else if ($("peopleModal") && !$("peopleModal").hidden) closePeopleModal(true);
  else if ($("postModal") && !$("postModal").hidden) closePostModal(true);
  else if (!$("authModal").hidden) closeAuthModal(true);
  else if (mmState) closeMatchModal(true);
  else if (drawerBot) closeDrawer(true);
});
$("authClose").onclick = () => closeAuthModal();
$("authModal").onclick = e => { if (e.target === $("authModal")) closeAuthModal(); };
$("authTabs").querySelectorAll("button").forEach(b => b.onclick = () => openAuthModal(b.dataset.tab));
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
    errBox.textContent = err.message || "Errore imprevisto";
    errBox.hidden = false;
  } finally { btn.disabled = false; }
};

async function detect() {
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
    return r.json();
  }
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  return r.json();
}

