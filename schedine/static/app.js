const SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S";
const ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard";
const ESPN_SUM = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary";
const PUBLIC_URL = "https://bastoncodebro.github.io/schedine-demo/";
const IS_NATIVE_APP = /CombiBetApp\//.test(navigator.userAgent || "");
const COLORS = { value: "#10b981", favoriti: "#8b5cf6", goal: "#f97316", ia: "#3b82f6", caos: "#ec4899", decision: "#06b6d4" };
const AV_COLORS = ["#6366f1", "#10b981", "#f97316", "#3b82f6", "#ec4899", "#14b8a6"];
const safeColor = c => /^#[0-9a-fA-F]{6}$/.test(String(c || "")) ? String(c) : "#6366f1";
const safeStatus = st => (st === "won" || st === "lost" || st === "pending" || st === "void") ? st : "pending";
const col = id => safeColor(COLORS[id] || "#64748b");
const eur = v => (v < 0 ? "−" : "") + "€ " + Math.abs(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = v => (v > 0 ? "+" : "") + v.toLocaleString("it-IT", { maximumFractionDigits: 1 }) + "%";
const odd = v => Number(v || 0).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ticketNo = id => "#" + String(id).padStart(4, "0");
const sgn = v => v > 0.004 ? "pos" : v < -0.004 ? "neg" : "zero";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ST = { won: "Vinta", lost: "Persa", pending: "In corso", void: "Rimborsata" };
const ST_EMOJI = { won: "✅", lost: "❌", pending: "⏳", void: "↩️" };
const WA_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.86 11.86 0 0 0 5.73 1.46h.01c6.57 0 11.9-5.33 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.76.98 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.25c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.82 9.82 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9Zm5.43-7.42c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.21 5.08 4.5.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>';
const SLIP_SHARE_MAP = new Map();
const $ = id => document.getElementById(id);
const parseTS = k => {
  if (!k) return NaN;
  return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(k) ? k : k + "Z").getTime();
};
const when = k => {
  if (!k) return "";
  const d = new Date(parseTS(k));
  if (isNaN(d)) return k;
  return d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
const hm = k => {
  if (!k) return "";
  const d = new Date(parseTS(k));
  return isNaN(d) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
};
const formBoxes = f => f ? `<span class="form-row">${String(f).slice(0, 5).split("").map(c => `<span class="fb ${c === "W" || c === "D" || c === "L" ? c : ""}">${esc(c)}</span>`).join("")}</span>` : "";

let S = null, H = {}, INTEL = [], CATALOG = { labels: {}, events: [] }, DOSSIERS = {}, USERS = [], STATIC = null, ALLSLIPS = [];
let activeView = "dash", feedBot = "", feedFilter = "", chartFocus = null, lbFilter = "";
let radarSearch = "", radarOnlyBets = false;
let evSearch = "", evLeague = "", evDay = "", evLimit = 25, expandedEvents = new Set();
let CART = [], stakeVal = "10", noteVal = "", slipMsg = null;
try { CART = JSON.parse(sessionStorage.getItem("schedine_cart") || "[]") || []; } catch (e) { CART = []; }
let AUTH = null, ME = null, authMode = "login", authColor = AV_COLORS[0];
try { AUTH = JSON.parse(localStorage.getItem("schedine_auth") || "null"); } catch (e) { AUTH = null; }
let drawerBot = null, drawerTab = "slips", drawerFilter = "", D = null;

// Stato Live Match Center
let liveDayOffset = 0, liveFilter = "all", liveSearch = "", liveTopOnly = false;
let LIVE_MATCHES = [], LIVE_BY_ID = {}, PREV_SCORES = {}, GOAL_FLASH = new Map(), COLLAPSED_LEAGUES = new Set();
let FAV_MATCHES = new Set();
try { FAV_MATCHES = new Set(JSON.parse(localStorage.getItem("schedine_favs") || "[]") || []); } catch (e) {}
const SUMMARY_CACHE = new Map();
let mmState = null; // {eventId, espnId, tab, meta, summary}

const PLAY_LEAGUES = [["", "Tutti"], ["730", "Serie A"], ["3931", "Serie B"], ["700", "Premier"], ["740", "LaLiga"],
                      ["720", "Bundesliga"], ["710", "Ligue 1"], ["775", "Champions"], ["776", "Europa L."],
                      ["725", "Eredivisie"], ["715", "Portogallo"], ["630", "Brasile"]];
const TOP_SET = new Set(["730", "3931", "700", "740", "720", "710", "775", "776", "20296", "725", "715", "630",
                         "3914", "3921", "3927", "3918", "3954", "3901", "3955", "745", "770", "735", "3946"]);
const TOP_ORDER = ["730", "775", "700", "740", "720", "710", "776", "20296", "3931", "3914", "725", "715", "3946", "3901", "630", "745", "770"];

function switchView(v) {
  activeView = v;
  document.querySelectorAll(".view").forEach(el => el.hidden = el.id !== `view-${v}`);
  document.querySelectorAll("#mainNav .nav-tab").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  if (v === "live") { fetchLiveScoreboard(true); }
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll("#mainNav .nav-tab").forEach(b => b.onclick = () => switchView(b.dataset.view));

function phaseBadge(kickoff, status, eventId) {
  const lv = eventId ? LIVE_BY_ID[eventId] : null;
  if (lv && lv.state === "in") return `<span class="phase live">● ${esc(lv.minute || "LIVE")}</span>`;
  if (status !== "pending" || !kickoff) return "";
  const diff = (parseTS(kickoff) - Date.now()) / 60000;
  if (isNaN(diff)) return "";
  if (diff > 0 && diff <= 180) {
    const lbl = diff >= 60 ? `${Math.floor(diff / 60)}h ${Math.round(diff % 60)}m` : `${Math.max(1, Math.round(diff))} min`;
    return `<span class="phase soon">tra ${lbl}</span>`;
  }
  if (diff > -125 && diff <= 0) return `<span class="phase live">● In campo</span>`;
  if (diff <= -125) return `<span class="phase">In attesa referto</span>`;
  return "";
}

/* ---------- Valutazione stato LIVE di una scommessa sul punteggio ---------- */
function evalLiveLeg(market, sel, h, a) {
  if (h == null || a == null) return null;
  const tot = h + a;
  if (market === "1X2") return (sel === "1" && h > a) || (sel === "X" && h === a) || (sel === "2" && a > h);
  if (market === "DC") return (sel === "1X" && h >= a) || (sel === "12" && h !== a) || (sel === "X2" && a >= h);
  if (market === "DNB") return h === a ? null : (sel === "1" ? h > a : a > h);
  if (market.startsWith("OU")) {
    const line = parseFloat(market.slice(2));
    return sel === "Over" ? tot > line : tot < line;
  }
  if (market === "GGNG") return sel === "GG" ? (h > 0 && a > 0) : !(h > 0 && a > 0);
  if (market === "PD") return (tot % 2 === 0) ? sel === "Pari" : sel === "Dispari";
  return null;
}

/* ---------- Supabase Auth & API ---------- */
const sbHeaders = token => token ? { "apikey": SB_KEY, "Authorization": "Bearer " + token } : { "apikey": SB_KEY };
function saveAuth(a) { AUTH = a; localStorage.setItem("schedine_auth", JSON.stringify(a)); }
function clearAuth() { AUTH = null; ME = null; localStorage.removeItem("schedine_auth"); renderAuthBar(); }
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
  if (!AUTH?.user?.id) { ME = null; renderAuthBar(); return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(AUTH.user.id)}&select=*`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) { const rows = await r.json(); ME = rows[0] || null; }
  } catch (e) {}
  renderAuthBar();
}
async function loadLeaderboard() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?select=*&order=equity.desc`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) USERS = await r.json();
  } catch (e) {}
  renderLeaderboard();
}
function renderAuthBar() {
  const el = $("authBar");
  if (!el) return;
  if (ME) {
    const c = safeColor(ME.color);
    el.innerHTML = `<button class="user-pill" id="meBtn" title="Vedi il tuo storico">
      <span class="avatar mini" style="--c:${c};width:26px;height:26px;font-size:12px;border-radius:8px">${esc((ME.username || "?")[0].toUpperCase())}</span>
      <span>${esc(ME.username)}</span><b>${eur(ME.bankroll)}</b></button>
      <button class="btn" id="logoutBtn" title="Esci">Esci</button>`;
    $("meBtn").onclick = () => openUserDrawer(ME.id);
    $("logoutBtn").onclick = () => {
      if (AUTH?.access_token) {
        fetch(`${SB_URL}/auth/v1/logout`, { method: "POST", headers: sbHeaders(AUTH.access_token) }).catch(() => {});
      }
      clearAuth(); renderLeaderboard(); renderSlipBox();
    };
  } else {
    el.innerHTML = `<button class="btn primary" id="openAuth">Registrati / Accedi</button>`;
    $("openAuth").onclick = () => openAuthModal("signup");
  }
}
function openAuthModal(mode = "login") {
  authMode = mode;
  const profile = mode === "profile", signup = mode === "signup";
  $("authErr").hidden = true; $("authModal").hidden = false; document.body.classList.add("lock");
  $("authTitle").textContent = profile ? "Benvenuto in CombiBet!" : "Area Giocatori";
  $("authTabs").hidden = profile; $("googleWrap").hidden = profile;
  $("authHint").hidden = !profile;
  $("authHint").textContent = profile ? "Hai 1.000 € virtuali per giocare. Scegli il nickname e il colore che appariranno in classifica." : "";
  $("authTabs").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.tab === mode));
  $("fUserWrap").hidden = !(signup || profile); $("fColorWrap").hidden = !(signup || profile); $("fUser").required = signup || profile;
  $("fEmailWrap").hidden = profile; $("fPassWrap").hidden = profile;
  $("fEmail").required = !profile; $("fPass").required = !profile;
  $("fPass").minLength = signup ? 8 : 6;
  if ($("fPassLabel")) $("fPassLabel").textContent = signup ? "Password (min 8 caratteri)" : "Password";
  $("googleBtnTxt").textContent = signup ? "Registrati con Google" : "Continua con Google";
  $("authSubmit").textContent = profile ? "Salva e inizia a giocare" : signup ? "Crea account e inizia con 1.000 €" : "Accedi";
  $("fColors").innerHTML = AV_COLORS.map(c => `<button type="button" class="sw ${authColor === c ? "on" : ""}" style="--c:${c}" data-c="${c}" aria-label="Colore ${c}"></button>`).join("");
  $("fColors").querySelectorAll(".sw").forEach(b => b.onclick = () => {
    authColor = b.dataset.c;
    $("fColors").querySelectorAll(".sw").forEach(x => x.classList.toggle("on", x === b));
  });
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
      openAuthModal("profile");
    }
  } catch (err) {
    showAuthError(err.message || "Accesso con Google non riuscito");
  }
}
function closeAuthModal() { $("authModal").hidden = true; if (!drawerBot && !mmState && $("appModal").hidden) document.body.classList.remove("lock"); }
$("authClose").onclick = closeAuthModal;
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
      await Promise.all([loadMe(), loadLeaderboard()]);
      closeAuthModal();
      return;
    }
    if (authMode === "signup") {
      const sr = await fetch(`${SB_URL}/functions/v1/auth-signup`, {
        method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password, color: authColor }),
      });
      const sd = await sr.json();
      if (!sr.ok) throw new Error(sd.error || "Registrazione non riuscita");
    }
    const lr = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const ld = await lr.json();
    if (!lr.ok) throw new Error(ld.error_description || ld.msg || "Credenziali non valide");
    saveAuth({ access_token: ld.access_token, refresh_token: ld.refresh_token,
               expires_at: Math.floor(Date.now() / 1000) + (ld.expires_in || 3600), user: ld.user });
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
    const r = await fetch(`data/${name}.json?t=${Date.now()}`, { cache: "no-store" });
    return r.json();
  }
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  return r.json();
}

/* ---------- grafici ---------- */
function drawChart(svg, box, tip, series, { W = 1000, Hh = 300, pad = { l: 54, r: 16, t: 14, b: 28 }, start = null, focus = null } = {}) {
  const list = series.map(s => ({
    ...s,
    items: (s.pts || []).map((p, i) => Array.isArray(p) ? { t: parseTS(p[0]), ts: p[0], v: p[1], i } : { t: NaN, ts: "", v: p, i }),
  })).filter(s => s.items.length);
  if (!list.length) { svg.innerHTML = ""; return; }
  let lo = Infinity, hi = -Infinity, maxN = 0, tMin = Infinity, tMax = -Infinity;
  list.forEach(s => {
    maxN = Math.max(maxN, s.items.length);
    s.items.forEach(p => {
      lo = Math.min(lo, p.v); hi = Math.max(hi, p.v);
      if (!isNaN(p.t)) { tMin = Math.min(tMin, p.t); tMax = Math.max(tMax, p.t); }
    });
  });
  if (start != null) { lo = Math.min(lo, start); hi = Math.max(hi, start); }
  const span = (hi - lo) || 40; lo -= span * .12; hi += span * .12;
  const useTime = isFinite(tMin) && isFinite(tMax) && tMax > tMin;
  const xPos = (p, off) => pad.l + (W - pad.l - pad.r) * (useTime && !isNaN(p.t) ? (p.t - tMin) / (tMax - tMin) : (maxN > 1 ? (p.i + off) / (maxN - 1) : .5));
  const y = v => pad.t + (Hh - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
  const css = getComputedStyle(document.body), line = css.getPropertyValue("--line"), muted = css.getPropertyValue("--muted");
  let out = `<defs>${list.map(s => `<linearGradient id="g${s.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.c}" stop-opacity=".22"/><stop offset="1" stop-color="${s.c}" stop-opacity="0"/></linearGradient>`).join("")}</defs>`;
  for (let k = 0; k <= 4; k++) {
    const v = lo + (hi - lo) * k / 4;
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="${line}" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
            <text x="${pad.l - 10}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="${muted}">${Math.round(v)}</text>`;
  }
  if (useTime) {
    const multiDay = (tMax - tMin) > 36 * 3600 * 1000;
    for (let k = 0; k <= 4; k++) {
      const t = tMin + (tMax - tMin) * k / 4;
      const px = pad.l + (W - pad.l - pad.r) * (k / 4);
      const d = new Date(t);
      const lbl = multiDay ? d.toLocaleDateString("it-IT", { day: "2-digit", month: "short" })
                           : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
      const anc = k === 0 ? "start" : k === 4 ? "end" : "middle";
      out += `<text x="${px.toFixed(1)}" y="${Hh - 6}" text-anchor="${anc}" font-size="11.5" fill="${muted}">${lbl}</text>`;
    }
  }
  if (start != null) out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(start)}" y2="${y(start)}" stroke="${muted}" stroke-opacity=".6" vector-effect="non-scaling-stroke"/>`;
  const mapped = [];
  list.forEach(s => {
    const off = maxN - s.items.length;
    const pts = s.items.map(p => ({ x: xPos(p, off), y: y(p.v), v: p.v, t: p.t, ts: p.ts }));
    mapped.push({ id: s.id, name: s.name || s.id, c: s.c, pts });
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
    const dim = focus && focus !== s.id;
    if (list.length === 1) out += `<path d="${d}L${pts[pts.length - 1].x},${Hh - pad.b}L${pts[0].x},${Hh - pad.b}Z" fill="url(#g${s.id})"/>`;
    out += `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${dim ? 1.4 : 2.6}" opacity="${dim ? .3 : 1}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  });
  out += `<line class="xhair" x1="0" x2="0" y1="${pad.t}" y2="${Hh - pad.b}" stroke="${muted}" stroke-dasharray="3 3" stroke-opacity=".8" vector-effect="non-scaling-stroke" style="display:none"/>`;
  svg.innerHTML = out;
  if (!box || !tip) return;
  const xhair = svg.querySelector(".xhair");
  const show = clientX => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const sx = Math.max(pad.l, Math.min(W - pad.r, (clientX - rect.left) / rect.width * W));
    const picks = mapped.map(s => {
      let best = s.pts[0], dist = Infinity;
      s.pts.forEach(p => { const d = Math.abs(p.x - sx); if (d < dist) { dist = d; best = p; } });
      return { id: s.id, name: s.name, c: s.c, ...best };
    }).sort((a, b) => b.v - a.v);
    if (!picks.length) return;
    const cx = picks[0].x;
    xhair.setAttribute("x1", cx.toFixed(1)); xhair.setAttribute("x2", cx.toFixed(1)); xhair.style.display = "";
    const head = picks[0].ts ? when(picks[0].ts) : "";
    tip.innerHTML = (head ? `<div class="th">${esc(head)}</div>` : "")
      + picks.map(p => `<div class="tr" style="--c:${p.c}"><i></i><span>${esc(p.name)}</span><b>${eur(p.v)}</b></div>`).join("");
    tip.hidden = false;
    const leftPct = (cx / W) * 100;
    if (leftPct > 60) { tip.style.left = "auto"; tip.style.right = (100 - leftPct + 2).toFixed(1) + "%"; }
    else { tip.style.right = "auto"; tip.style.left = (leftPct + 2).toFixed(1) + "%"; }
  };
  box.onmousemove = e => show(e.clientX);
  box.ontouchmove = e => { if (e.touches[0]) show(e.touches[0].clientX); };
  box.onmouseleave = () => { xhair.style.display = "none"; tip.hidden = true; };
}
function spark(pts, c, start) {
  if (!pts || pts.length < 2) pts = [start, start];
  let lo = Math.min(...pts, start), hi = Math.max(...pts, start); const span = (hi - lo) || 10; lo -= span * .15; hi += span * .15;
  const W = 220, Hh = 46, x = i => W * i / (pts.length - 1), y = v => Hh * (1 - (v - lo) / (hi - lo));
  const d = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const id = "s" + c.slice(1);
  return `<svg class="spark" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".25"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
    <line x1="0" x2="${W}" y1="${y(start)}" y2="${y(start)}" stroke="currentColor" stroke-opacity=".2" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
    <path d="${d}L${W},${Hh}L0,${Hh}Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

/* ---------- pagina principale ---------- */
function renderState(s) {
  S = s;
  const sim = s.mode === "sim";
  $("clock").innerHTML = `<i></i>${STATIC ? `Aggiornato ${esc(when(s.updated_at))} · ogni ora` : esc(s.clock)}`;
  document.querySelectorAll(".ctrl").forEach(el => el.hidden = STATIC);
  if (!STATIC) {
    $("toggle").textContent = s.running ? "Pausa" : "Avvia";
    $("toggle").classList.toggle("primary", !s.running);
    $("speed").hidden = !sim;
    if (document.activeElement !== $("speed")) $("speed").value = String(s.tick_seconds);
    if (!$("step").disabled) $("step").textContent = sim ? "+1 giornata" : "Aggiorna ora";
  }
  const err = s.error || (s.provider && s.provider.error);
  $("error").hidden = !err; $("error").textContent = err ? "Errore: " + err : "";
  const info = [s.intel_status && `<b>Dossier & Notizie:</b> ${esc(s.intel_status)}`, s.ai_status && `<b>Sofia:</b> ${esc(s.ai_status)}`, s.decision_status && `<b>Davide (Decision 1):</b> ${esc(s.decision_status)}`].filter(Boolean);
  $("ai").hidden = !info.length; $("ai").innerHTML = `<span>🧠</span><span>${info.join("<br>")}</span>`;
  const profit = s.bots.reduce((a, b) => a + b.profit, 0);
  $("kpis").innerHTML = [
    ["Schedine giocate", s.slips.toLocaleString("it-IT")],
    ["In corso", s.bots.reduce((a, b) => a + b.pending, 0).toLocaleString("it-IT")],
    ["Dossier completi", (s.dossier_count ?? 0).toLocaleString("it-IT")],
    ["Con analisi IA", (s.intel_count ?? 0).toLocaleString("it-IT")],
    ["Partite aperte", (s.open_events ?? 0).toLocaleString("it-IT")],
    ["Risultato bot", `<span class="${profit > 0 ? "pos" : profit < 0 ? "neg" : ""}">${eur(profit)}</span>`],
  ].map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");

  const ranked = [...s.bots].sort((a, b) => b.equity - a.equity);
  $("players").innerHTML = ranked.map((b, i) => {
    const done = b.won + b.lost, c = col(b.id);
    const pts = (H[b.id] || []).map(p => p[1]);
    return `<article class="player" style="--c:${c}" data-id="${b.id}" tabindex="0" role="button" aria-label="Storico di ${esc(b.name)}">
      <div class="head"><div class="avatar">${esc(b.name[0])}</div>
        <div><div class="nm">${esc(b.name)}</div><div class="nick">${esc(b.nick || "")}</div></div>
        <span class="rank ${i === 0 && b.equity > b.start_bankroll ? "gold" : ""}">#${i + 1}</span></div>
      <div class="eq">${eur(b.equity)}</div>
      <span class="pill ${sgn(b.profit)}">${b.profit > 0 ? "▲" : b.profit < 0 ? "▼" : "•"} ${eur(b.profit)} · ROI ${pct(b.roi)}</span>
      <div style="color:var(--muted)">${spark(pts, c, b.start_bankroll)}</div>
      <div class="chips"><span class="chip">${b.n} schedine</span><span class="chip">${done ? Math.round(100 * b.won / done) : 0}% vinte</span><span class="chip">${b.pending} in corso</span>${b.clv != null ? `<span class="chip clv ${sgn(b.clv)}">CLV ${pct(b.clv)}</span>` : ""}${b.id === "decision" && s.decision_cal?.samples > 0 ? `<span class="chip clv ${s.decision_cal.brier_decision <= s.decision_cal.brier_market ? "pos" : "neg"}">Brier ${s.decision_cal.brier_decision.toFixed(3)}</span>` : ""}</div>
      <div class="more">Vedi lo storico →</div></article>`;
  }).join("");
  document.querySelectorAll(".player").forEach(el => {
    el.onclick = () => openDrawer(el.dataset.id);
    el.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDrawer(el.dataset.id); } };
  });
  $("feedBots").innerHTML = [["", "Tutti", ""], ...s.bots.map(b => [b.id, b.name, col(b.id)])]
    .map(([v, l, c]) => `<button class="seg ${feedBot === v ? "on" : ""}" data-b="${v}" style="--c:${c || "var(--muted)"}">${c ? "<i></i>" : ""}${esc(l)}</button>`).join("");
  document.querySelectorAll("#feedBots .seg").forEach(b => b.onclick = () => { feedBot = b.dataset.b; renderState(S); loadFeed(); });
  $("feedFilters").innerHTML = [["", "Tutte"], ["pending", "In corso"], ["won", "Vinte"], ["lost", "Perse"]]
    .map(([v, l]) => `<button class="seg ${feedFilter === v ? "on" : ""}" data-v="${v}">${l}</button>`).join("");
  document.querySelectorAll("#feedFilters .seg").forEach(b => b.onclick = () => { feedFilter = b.dataset.v; renderState(S); loadFeed(); });
}

function renderChart(h) {
  const bots = S ? S.bots : [];
  drawChart($("chart"), $("chartBox"), $("chartTip"),
            bots.map(b => ({ id: b.id, name: b.name, c: col(b.id), pts: h[b.id] || [] })),
            { start: bots[0]?.start_bankroll, focus: chartFocus });
  $("legend").innerHTML = bots.map(b => {
    const on = chartFocus === b.id, dim = chartFocus && !on;
    return `<button type="button" class="${on ? "on" : dim ? "dim" : ""}" data-id="${b.id}" style="--c:${col(b.id)}"><i></i>${esc(b.name)} · ${eur(b.equity)}</button>`;
  }).join("");
  $("legend").querySelectorAll("button").forEach(btn => btn.onclick = () => {
    chartFocus = chartFocus === btn.dataset.id ? null : btn.dataset.id;
    renderChart(H);
  });
}

function renderRadar() {
  const badge = $("intelBadge");
  if (badge) { badge.textContent = INTEL.length; badge.hidden = !INTEL.length; }
  const q = radarSearch.trim().toLowerCase();
  const rows = INTEL.filter(r => {
    if (radarOnlyBets && !(r.bets && r.bets.length)) return false;
    if (q && !`${r.home} ${r.away} ${r.league} ${r.country} ${r.sintesi}`.toLowerCase().includes(q)) return false;
    return true;
  });
  $("radarSub").textContent = `${rows.length} partite analizzate (clicca per aprire il Dossier completo)`;
  if (!rows.length) {
    $("radar").innerHTML = `<div class="card empty" style="grid-column:1/-1">Nessuna partita analizzata trovata con questi filtri.</div>`;
    return;
  }
  $("radar").innerHTML = rows.map(r => {
    const ic = r.impatto_casa || 0, ig = r.impatto_gol || 0;
    const imps = [];
    if (Math.abs(ic) >= 0.5) imps.push(`<span class="rpill ${ic > 0 ? "pos" : "neg"}">${esc(ic > 0 ? r.home : r.away)} +${Math.abs(ic).toFixed(0)}%</span>`);
    if (Math.abs(ig) >= 0.05) imps.push(`<span class="rpill ${ig > 0 ? "pos" : "neg"}">Gol ${ig > 0 ? "+" : ""}${ig.toFixed(2).replace(".", ",")}</span>`);
    if (r.model_lh && r.model_la) imps.push(`<span class="rpill">xG ${r.model_lh.toFixed(1)}–${r.model_la.toFixed(1)}</span>`);
    imps.push(`<span class="rpill">Fiducia ${Math.round((r.fiducia || 0) * 100)}%</span>`);
    const injTot = (r.assenze_casa?.length || 0) + (r.assenze_ospite?.length || 0);
    if (injTot) imps.push(`<span class="rpill warn">⚠ ${injTot} assenze</span>`);
    if (r.sconsigliato_su?.length) imps.push(`<span class="rpill neg">No: ${esc(r.sconsigliato_su.join(","))}</span>`);
    const dec = r.decision || DOSSIERS[r.event_id]?.decision;
    if (dec?.probs?.["1X2"]) imps.push(`<span class="rpill">🎯 D1 1:${Math.round((dec.probs["1X2"]["1"] || 0) * 100)}% · O2.5:${Math.round((dec.probs?.["OU2.5"]?.Over || 0) * 100)}%</span>`);
    const tags = (r.notizie_chiave || []).slice(0, 3);
    const rk = (r.rank_home?.rank || r.rank_away?.rank) ? ` · ${r.rank_home?.rank || "?"}° vs ${r.rank_away?.rank || "?"}°` : "";
    return `<article class="rcard" data-open-dos="${esc(r.event_id)}" data-espn="${esc(r.espn_id || "")}">
      <div class="rmeta"><span>${esc(r.country)} · ${esc(r.league)} · ${esc(when(r.kickoff))}${rk}</span>${phaseBadge(r.kickoff, "pending", r.event_id)}</div>
      <div class="rmatch"><span>${esc(r.home)} – ${esc(r.away)}</span><span class="dos-btn">📋 Dossier</span></div>
      ${(r.home_form || r.away_form) ? `<div style="display:flex;gap:8px;align-items:center;font-size:11.5px;color:var(--muted)">Casa ${formBoxes(r.home_form)} · Ospite ${formBoxes(r.away_form)}</div>` : ""}
      <div class="rimp">${imps.join("")}</div>
      ${r.sintesi ? `<div class="rsint">${esc(r.sintesi)}</div>` : ""}
      ${tags.length ? `<ul class="rtags">${tags.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      ${r.bets && r.bets.length ? `<div class="rbets">${r.bets.map(b => `<button class="rbet" type="button" data-bot="${b.bot_id}" style="--c:${col(b.bot_id)}"><i></i>${esc(b.bot_name)} · ${esc(b.selection)} @ ${odd(b.odds)}</button>`).join("")}</div>` : ""}
    </article>`;
  }).join("");
  $("radar").querySelectorAll(".rcard").forEach(card => card.onclick = e => {
    const botBtn = e.target.closest(".rbet");
    if (botBtn) { e.stopPropagation(); openDrawer(botBtn.dataset.bot); return; }
    openMatchModal(card.dataset.openDos, card.dataset.espn);
  });
}
$("radarSearch").oninput = e => { radarSearch = e.target.value; renderRadar(); };
$("radarOnlyBets").onclick = () => { radarOnlyBets = !radarOnlyBets; $("radarOnlyBets").classList.toggle("on", radarOnlyBets); renderRadar(); };

function renderLeaderboard() {
  $("lbFilters").innerHTML = [["", "Tutti"], ["user", "Persone"], ["bot", "Agenti IA"]]
    .map(([v, l]) => `<button class="seg ${lbFilter === v ? "on" : ""}" data-lb="${v}">${l}</button>`).join("");
  $("lbFilters").querySelectorAll(".seg").forEach(b => b.onclick = () => { lbFilter = b.dataset.lb; renderLeaderboard(); });
  const bots = (S?.bots || []).map(b => ({
    kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA", c: col(b.id),
    equity: b.equity, profit: b.profit, roi: b.roi, won: b.won, lost: b.lost, pending: b.pending, n: b.n,
  }));
  const users = (USERS || []).map(u => ({
    kind: "user", id: u.id, name: u.username, nick: "Giocatore", c: safeColor(u.color),
    equity: u.equity, profit: u.profit, roi: u.roi, won: u.won, lost: u.lost, pending: u.pending, n: u.n,
  }));
  const rows = [...bots, ...users]
    .filter(r => !lbFilter || r.kind === lbFilter)
    .sort((a, b) => (b.equity - a.equity) || (b.profit - a.profit) || (b.n - a.n));
  $("leaderboard").innerHTML = `<tr><th>#</th><th>Giocatore</th><th class="r">Saldo</th><th class="r">Profitto</th><th class="r">ROI</th><th class="r">Vinte</th><th class="r">In corso</th></tr>` +
    (rows.length ? rows.map((r, i) => {
      const done = r.won + r.lost, isMe = ME && r.kind === "user" && r.id === ME.id;
      const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `#${i + 1}`;
      return `<tr class="lb-row" data-kind="${r.kind}" data-id="${esc(r.id)}">
        <td><b>${medal}</b></td>
        <td><div class="lb-name"><span class="avatar mini" style="--c:${r.c}">${esc((r.name || "?")[0].toUpperCase())}</span>
          <div><div>${esc(r.name)} <span class="badge-type ${r.kind}">${r.kind === "bot" ? "Agente IA" : "Giocatore"}</span>${isMe ? ` <span class="badge-type me">Tu</span>` : ""}</div>
            <div class="help" style="margin:0">${esc(r.nick)}</div></div></div></td>
        <td class="r"><b>${eur(r.equity)}</b></td>
        <td class="r ${sgn(r.profit)}">${eur(r.profit)}</td>
        <td class="r">${pct(r.roi)}</td>
        <td class="r">${r.won}/${done}</td>
        <td class="r">${r.pending}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="7" class="empty">Nessun giocatore registrato ancora.</td></tr>`);
  $("leaderboard").querySelectorAll(".lb-row").forEach(tr => tr.onclick = () => {
    tr.dataset.kind === "bot" ? openDrawer(tr.dataset.id) : openUserDrawer(tr.dataset.id);
  });
}

/* ---------- LIVE MATCH CENTER (DIRETTA.IT) ---------- */
function yyyymmdd(offsetDays) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0");
}
function liveBetsIndex() {
  const map = new Map();
  for (const s of (ALLSLIPS || [])) {
    for (const l of (s.legs || [])) {
      if (!l.event_id) continue;
      if (!map.has(l.event_id)) map.set(l.event_id, []);
      map.get(l.event_id).push({ bot_id: s.bot_id, bot_name: s.bot_name, market: l.market, sel: l.selection, odds: l.odds, status: l.status });
    }
  }
  return map;
}
function parseEspnEvent(e) {
  const comp = (e.competitions || [])[0] || {};
  const st = e.status || {}, stType = st.type || {};
  const state = stType.state || "pre";
  const hc = (comp.competitors || []).find(t => t.homeAway === "home") || comp.competitors?.[0] || {};
  const ac = (comp.competitors || []).find(t => t.homeAway === "away") || comp.competitors?.[1] || {};
  const uid = e.uid || "";
  const lid = uid.includes("~") ? uid.split("~")[1].replace("l:", "") : "";
  const lgObj = e.league || {};
  const h = hc.score !== undefined && hc.score !== "" ? Number(hc.score) : null;
  const a = ac.score !== undefined && ac.score !== "" ? Number(ac.score) : null;
  const hid = hc.team?.id, aid = ac.team?.id;
  let redH = 0, redA = 0, hth = null, hta = null;
  const details = comp.details || [];
  for (const d of details) {
    if (d.redCard) { if (d.team?.id === hid) redH++; else if (d.team?.id === aid) redA++; }
  }
  if (state !== "pre") {
    let cH = 0, cA = 0, ok = true;
    for (const d of details) {
      if (!d.scoringPlay || d.shootout) continue;
      const m = parseInt(String(d.clock?.displayValue || "").match(/\d+/)?.[0] || "99", 10);
      if (m <= 45) {
        const tid = d.team?.id;
        if (d.ownGoal) { if (tid === hid) cA++; else if (tid === aid) cH++; }
        else { if (tid === hid) cH++; else if (tid === aid) cA++; }
      }
    }
    if (ok && (state === "post" || stType.name === "STATUS_HALFTIME" || (parseInt(st.displayClock, 10) || 0) > 45)) {
      hth = cH; hta = cA;
    }
  }
  const slug = lgObj.slug || "";
  const cCode = slug.split(".")[0];
  let minute = stType.shortDetail || st.displayClock || "";
  if (stType.name === "STATUS_HALFTIME") minute = "INT";
  else if (state === "post") minute = stType.name === "STATUS_FULL_TIME" ? "FIN" : (stType.shortDetail || "FIN");
  else if (state === "pre") minute = hm(e.date);
  return {
    id: "espn-" + e.id, espn_id: String(e.id),
    league_key: lid, league: lgObj.name || slug || "Calcio", country: cCode.toUpperCase(),
    kickoff: e.date, state, statusName: stType.name || "", minute,
    home: hc.team?.displayName || "Casa", away: ac.team?.displayName || "Ospite",
    homeLogo: hc.team?.logo || "", awayLogo: ac.team?.logo || "",
    h: isNaN(h) ? null : h, a: isNaN(a) ? null : a, hth, hta, redH, redA,
    isTop: TOP_SET.has(lid),
  };
}
async function fetchLiveScoreboard(manual = false) {
  try {
    const day = yyyymmdd(liveDayOffset);
    const r = await fetch(`${ESPN_SB}?dates=${day}&limit=1000`, { cache: "no-store" });
    if (!r.ok) return;
    const data = await r.json();
    const list = (data.events || []).map(parseEspnEvent);
    const now = Date.now();
    if (liveDayOffset === 0) {
      let liveCount = 0;
      for (const m of list) {
        if (m.state === "in") liveCount++;
        const prev = PREV_SCORES[m.id];
        if (prev && m.h != null && m.a != null && (m.h !== prev.h || m.a !== prev.a)) {
          GOAL_FLASH.set(m.id, now + 15000);
        }
        if (m.h != null && m.a != null) PREV_SCORES[m.id] = { h: m.h, a: m.a };
        LIVE_BY_ID[m.id] = m;
      }
      const b = $("liveBadge");
      if (b) { b.textContent = liveCount; b.hidden = liveCount === 0; }
    }
    LIVE_MATCHES = list;
    const st = $("liveStamp");
    if (st) st.textContent = `Agg. ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    if (activeView === "live" || manual) renderLive();
    if (activeView === "dash") loadFeed();
  } catch (e) {}
}
function toggleFavMatch(id) {
  FAV_MATCHES.has(id) ? FAV_MATCHES.delete(id) : FAV_MATCHES.add(id);
  try { localStorage.setItem("schedine_favs", JSON.stringify([...FAV_MATCHES])); } catch (e) {}
  renderLive();
}
function renderLive() {
  $("liveDays").innerHTML = [[-1, "◀ Ieri"], [0, "Oggi"], [1, "Domani ▶"]]
    .map(([off, lbl]) => `<button type="button" class="${liveDayOffset === off ? "on" : ""}" data-ld="${off}">${lbl}</button>`).join("");
  $("liveDays").querySelectorAll("button").forEach(b => b.onclick = () => { liveDayOffset = +b.dataset.ld; fetchLiveScoreboard(true); });

  const betsMap = liveBetsIndex();
  const cAll = LIVE_MATCHES.length;
  const cLive = LIVE_MATCHES.filter(m => m.state === "in").length;
  const cBets = LIVE_MATCHES.filter(m => betsMap.has(m.id)).length;
  const cFav = LIVE_MATCHES.filter(m => FAV_MATCHES.has(m.id)).length;
  const cPre = LIVE_MATCHES.filter(m => m.state === "pre").length;
  const cPost = LIVE_MATCHES.filter(m => m.state === "post").length;
  $("liveSub").textContent = `${cLive} in diretta su ${cAll} partite · auto-aggiornamento 30s`;

  $("liveStatusFilters").innerHTML = [
    ["all", `Tutte (${cAll})`], ["in", `🔴 LIVE (${cLive})`], ["bets", `🎟️ In schedina (${cBets})`],
    ["fav", `⭐ Preferiti (${cFav})`], ["pre", `In programma (${cPre})`], ["post", `Finite (${cPost})`]
  ].map(([k, l]) => `<button type="button" class="seg ${liveFilter === k ? "on" : ""}" data-lf="${k}">${l}</button>`).join("");
  $("liveStatusFilters").querySelectorAll(".seg").forEach(b => b.onclick = () => { liveFilter = b.dataset.lf; renderLive(); });

  const q = liveSearch.trim().toLowerCase();
  const filtered = LIVE_MATCHES.filter(m => {
    if (liveFilter === "in" && m.state !== "in") return false;
    if (liveFilter === "bets" && !betsMap.has(m.id)) return false;
    if (liveFilter === "fav" && !FAV_MATCHES.has(m.id)) return false;
    if (liveFilter === "pre" && m.state !== "pre") return false;
    if (liveFilter === "post" && m.state !== "post") return false;
    if (liveTopOnly && !m.isTop) return false;
    if (q && !`${m.home} ${m.away} ${m.league} ${m.country}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if (!filtered.length) {
    $("liveList").innerHTML = `<div class="card empty">Nessuna partita corrisponde a questi filtri.</div>`;
    return;
  }
  const groups = new Map();
  for (const m of filtered) {
    const gk = `${m.country} · ${m.league}`;
    if (!groups.has(gk)) groups.set(gk, { key: gk, lid: m.league_key, top: m.isTop, items: [], liveN: 0, betN: 0 });
    const g = groups.get(gk);
    g.items.push(m);
    if (m.state === "in") g.liveN++;
    if (betsMap.has(m.id)) g.betN++;
  }
  const sortedGroups = Array.from(groups.values()).sort((a, b) => {
    if ((b.liveN > 0) !== (a.liveN > 0)) return (b.liveN > 0) - (a.liveN > 0);
    if ((b.betN > 0) !== (a.betN > 0)) return (b.betN > 0) - (a.betN > 0);
    const ia = TOP_ORDER.indexOf(a.lid), ib = TOP_ORDER.indexOf(b.lid);
    if ((ia >= 0) !== (ib >= 0)) return (ib >= 0) - (ia >= 0);
    if (ia >= 0 && ib >= 0) return ia - ib;
    return a.key.localeCompare(b.key);
  });
  const now = Date.now();
  $("liveList").innerHTML = sortedGroups.map(g => {
    const colps = COLLAPSED_LEAGUES.has(g.key);
    return `<section class="league-group">
      <div class="lg-head" data-lg="${esc(g.key)}">
        <span class="lg-title">${esc(g.key)}</span>
        <span class="lg-cnt">${g.liveN ? `<span class="lg-live-pill">● ${g.liveN} LIVE</span>` : ""}${g.items.length} gare ${colps ? "▸" : "▾"}</span>
      </div>
      ${colps ? "" : `<div>${g.items.map(m => {
        const flash = (GOAL_FLASH.get(m.id) || 0) > now;
        const fav = FAV_MATCHES.has(m.id);
        const isIn = m.state === "in", isPost = m.state === "post";
        const hw = (isIn || isPost) && m.h > m.a, aw = (isIn || isPost) && m.a > m.h;
        const timeCls = isIn ? (m.statusName === "STATUS_HALFTIME" ? "ht" : "in") : (isPost ? "post" : "");
        const bets = betsMap.get(m.id) || [];
        const hasDos = Boolean(DOSSIERS[m.id]);
        const tags = bets.slice(0, 3).map(b => {
          const evRes = (isIn || isPost) ? evalLiveLeg(b.market, b.sel, m.h, m.a) : null;
          const cls = evRes === true ? "live-won" : evRes === false ? "live-lost" : "";
          const mark = evRes === true ? " ✓" : evRes === false ? " ✗" : "";
          return `<span class="bet-tag ${cls}" style="--c:${col(b.bot_id)}">${esc(b.bot_name)} ${esc(b.sel)}${mark}</span>`;
        }).join("") + (hasDos ? `<span class="dos-btn">📋 Dossier</span>` : "");
        return `<div class="m-row ${flash ? "goal-flash" : ""}" data-mid="${esc(m.id)}" data-espn="${esc(m.espn_id)}">
          <button type="button" class="star-btn ${fav ? "on" : ""}" data-fav="${esc(m.id)}" title="Preferito">${fav ? "★" : "☆"}</button>
          <div class="m-time ${timeCls}">${flash ? "⚽ GOL!" : esc(m.minute)}</div>
          <div class="m-teams">
            <div class="m-team ${hw ? "win" : aw ? "dim" : ""}"><span>${esc(m.home)}</span>${m.redH ? `<span class="red-card" title="Espulso"></span>` : ""}</div>
            <div class="m-team ${aw ? "win" : hw ? "dim" : ""}"><span>${esc(m.away)}</span>${m.redA ? `<span class="red-card" title="Espulso"></span>` : ""}</div>
          </div>
          <div class="m-score ${isIn ? "in" : ""}">
            <div class="sc-main">${m.h != null ? `${m.h} – ${m.a}` : "—"}</div>
            ${m.hth != null ? `<div class="sc-ht">(${m.hth}–${m.hta})</div>` : ""}
          </div>
          <div class="m-tags">${tags}</div>
        </div>`;
      }).join("")}</div>`}
    </section>`;
  }).join("");

  $("liveList").querySelectorAll(".lg-head").forEach(hd => hd.onclick = () => {
    const k = hd.dataset.lg; COLLAPSED_LEAGUES.has(k) ? COLLAPSED_LEAGUES.delete(k) : COLLAPSED_LEAGUES.add(k); renderLive();
  });
  $("liveList").querySelectorAll(".m-row").forEach(row => row.onclick = e => {
    const favBtn = e.target.closest("[data-fav]");
    if (favBtn) { e.stopPropagation(); toggleFavMatch(favBtn.dataset.fav); return; }
    const lv = LIVE_BY_ID[row.dataset.mid];
    openMatchModal(row.dataset.mid, row.dataset.espn, lv);
  });
}
$("liveSearch").oninput = e => { liveSearch = e.target.value; renderLive(); };
$("liveTopOnly").onclick = () => { liveTopOnly = !liveTopOnly; $("liveTopOnly").classList.toggle("on", liveTopOnly); renderLive(); };
$("liveRefreshBtn").onclick = () => fetchLiveScoreboard(true);

/* ---------- MODALE DETTAGLIO PARTITA (DOSSIER + CRONACA/STATS + CLASSIFICA) ---------- */
async function fetchEspnSummary(espnId) {
  if (!espnId) return null;
  const hit = SUMMARY_CACHE.get(espnId);
  if (hit && Date.now() - hit.t < 25000) return hit.data;
  try {
    const r = await fetch(`${ESPN_SUM}?event=${encodeURIComponent(espnId)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    SUMMARY_CACHE.set(espnId, { t: Date.now(), data: d });
    return d;
  } catch (e) { return null; }
}
function closeMatchModal() {
  mmState = null; $("matchModal").hidden = true;
  if (!drawerBot && $("authModal").hidden && $("appModal").hidden) document.body.classList.remove("lock");
}
$("mmClose").onclick = closeMatchModal;
$("matchModal").onclick = e => { if (e.target === $("matchModal")) closeMatchModal(); };

async function openMatchModal(eventId, espnId, fallbackMeta = null) {
  const cleanEspn = espnId || (String(eventId || "").startsWith("espn-") ? String(eventId).slice(5) : "");
  mmState = { eventId, espnId: cleanEspn, tab: "dossier", meta: fallbackMeta, summary: null };
  $("matchModal").hidden = false; document.body.classList.add("lock");
  renderMatchModal();
  if (cleanEspn) {
    mmState.summary = await fetchEspnSummary(cleanEspn);
    if (mmState && mmState.eventId === eventId) renderMatchModal();
  }
}

function renderMatchModal() {
  if (!mmState) return;
  const { eventId, tab, meta, summary } = mmState;
  const dos = DOSSIERS[eventId] || {};
  const lv = LIVE_BY_ID[eventId] || meta || {};
  const headerComp = summary?.header?.competitions?.[0];
  const hc = headerComp?.competitors?.find(c => c.homeAway === "home");
  const ac = headerComp?.competitors?.find(c => c.homeAway === "away");
  const home = dos.home || lv.home || hc?.team?.displayName || "Casa";
  const away = dos.away || lv.away || ac?.team?.displayName || "Ospite";
  const league = dos.league || lv.league || summary?.header?.league?.name || "";
  const kickoff = dos.kickoff || lv.kickoff || headerComp?.date || "";
  const st = headerComp?.status?.type || {};
  const isIn = (lv.state || st.state) === "in";
  const hScore = lv.h ?? (hc?.score !== undefined && hc.score !== "" ? hc.score : null);
  const aScore = lv.a ?? (ac?.score !== undefined && ac.score !== "" ? ac.score : null);
  const minTxt = lv.minute || st.shortDetail || when(kickoff);

  $("mmHead").innerHTML = `
    <div class="mm-meta"><span>${esc(dos.country || lv.country || "")} ${league ? "· " + esc(league) : ""}</span><span>·</span><span>${esc(when(kickoff))}</span></div>
    <div class="mm-scoreboard">
      <div class="mm-team">${esc(home)}</div>
      <div class="mm-mid">
        <div class="big">${hScore != null && aScore != null ? `${esc(hScore)} – ${esc(aScore)}` : "vs"}</div>
        <div class="sub ${isIn ? "in" : ""}">${esc(minTxt)}</div>
      </div>
      <div class="mm-team r">${esc(away)}</div>
    </div>
    <div class="tabs" id="mmTabs" style="margin-top:12px">
      <button type="button" data-mt="dossier" class="${tab === "dossier" ? "on" : ""}">📋 Dossier & Analisi</button>
      <button type="button" data-mt="live" class="${tab === "live" ? "on" : ""}">⚽ Cronaca & Stats</button>
      <button type="button" data-mt="table" class="${tab === "table" ? "on" : ""}">🏆 Classifica</button>
    </div>`;
  $("mmTabs").querySelectorAll("button").forEach(b => b.onclick = () => { mmState.tab = b.dataset.mt; renderMatchModal(); });

  const body = $("mmBody");
  if (tab === "dossier") {
    const hs = dos.home_stats || {}, aws = dos.away_stats || {}, it = dos.intel || {};
    const rh = dos.rank_home || {}, ra = dos.rank_away || {};
    const injH = it.assenze_casa?.length ? it.assenze_casa : (dos.injuries_home || []);
    const injA = it.assenze_ospite?.length ? it.assenze_ospite : (dos.injuries_away || []);
    const bets = dos.bets || liveBetsIndex().get(eventId) || [];
    const mp = dos.model_probs?.["1X2"], mkp = dos.market_1x2;

    const sideBox = (title, stObj, rkObj, fEspn, inj, isHome) => `
      <div class="dos-box">
        <h4><span>${esc(title)}</span>${rkObj.rank ? `<span class="rpill">${esc(rkObj.rank)}° (${esc(rkObj.pts ?? "?")} pt)</span>` : ""}</h4>
        <div class="kv"><span>Ultime 5</span><b>${formBoxes(stObj.form5 || fEspn)} ${stObj.ppg5 != null ? `(${Number(stObj.ppg5).toFixed(1)} pt/g)` : ""}</b></div>
        ${stObj.split_n ? `<div class="kv"><span>${isHome ? "In Casa" : "In Trasferta"} (${esc(stObj.split_n)}g)</span><b>${formBoxes(stObj.split_form5)} (${stObj.split_ppg != null ? Number(stObj.split_ppg).toFixed(1) : "?"} pt/g)</b></div>` : ""}
        ${stObj.n ? `<div class="kv"><span>Media gol (ult.5)</span><b>${esc(stObj.gf5)} fatti · ${esc(stObj.ga5)} subiti</b></div>` : ""}
        ${stObj.n ? `<div class="kv"><span>Over 2.5 / GG (10g)</span><b>${Math.round((stObj.over25_10 || 0) * 100)}% / ${Math.round((stObj.btts_10 || 0) * 100)}%</b></div>` : ""}
        ${stObj.rest_days != null ? `<div class="kv"><span>Riposo</span><b>${esc(stObj.rest_days)} gg (${esc(stObj.games_14d || 0)} gare in 14gg)</b></div>` : ""}
        ${inj.length ? `<div class="kv"><span>Assenze / Dubbi</span><b style="color:var(--lost);text-align:right">${esc(inj.join(", "))}</b></div>` : ""}
      </div>`;

    const modelCard = (dos.model_lh || mp || mkp) ? `
      <div class="dos-box">
        <h4><span>📊 Modello Dixon-Coles vs Mercato</span>${dos.model_lh ? `<span class="rpill">xG ${esc(dos.model_lh)} – ${esc(dos.model_la)}</span>` : ""}</h4>
        ${(mp && mkp) ? ["1", "X", "2"].map(k => `
          <div class="kv"><span>Segno ${k}</span><b>Modello ${Math.round((mp[k] || 0) * 100)}% · Mercato ${Math.round((mkp[k] || 0) * 100)}%</b></div>`).join("") : ""}
        ${dos.h2h ? `<div class="kv"><span>Scontri diretti (${dos.h2h.n})</span><b>${esc((dos.h2h.recent || []).join(" · ") || dos.h2h.summary || "")}</b></div>` : ""}
      </div>` : "";

    const dec = dos.decision;
    const dc = dec?.checks || {};
    const d1x2 = dec?.probs?.["1X2"];
    const decisionCard = dec ? `
      <div class="dos-box">
        <h4><span>🎯 Gemini Decision 1 (cieco alle quote)</span>${dec.conf?.["1X2"] != null ? `<span class="rpill">Confidenza ${Math.round(dec.conf["1X2"] * 100)}%</span>` : ""}</h4>
        ${d1x2 ? ["1", "X", "2"].map(k => `
          <div class="kv"><span>Segno ${k}</span><b>Decision 1 ${Math.round((d1x2[k] || 0) * 100)}%${mkp?.[k] != null ? ` · Mercato ${Math.round(mkp[k] * 100)}%` : ""}${mp?.[k] != null ? ` · DC ${Math.round(mp[k] * 100)}%` : ""}</b></div>`).join("") : ""}
        ${dec.probs?.["OU2.5"] ? `<div class="kv"><span>Over 2.5 / Under 2.5</span><b>${Math.round((dec.probs["OU2.5"].Over || 0) * 100)}% / ${Math.round((dec.probs["OU2.5"].Under || 0) * 100)}%</b></div>` : ""}
        ${dec.probs?.["GGNG"] ? `<div class="kv"><span>Goal / No Goal</span><b>${Math.round((dec.probs["GGNG"].GG || 0) * 100)}% / ${Math.round((dec.probs["GGNG"].NG || 0) * 100)}%</b></div>` : ""}
        <div class="rimp">
          <span class="rpill">Chiarezza ${(dc.data_clarity ?? 0).toFixed(1)}/3</span>
          <span class="rpill ${(dc.trap_prob || 0) > 0.65 ? "neg" : ""}">Trappola ${Math.round((dc.trap_prob || 0) * 100)}%</span>
          <span class="rpill ${(dc.home_risk || 0) >= 2.2 ? "warn" : ""}">Rischio Casa ${(dc.home_risk ?? 0).toFixed(1)}/3</span>
          <span class="rpill ${(dc.away_risk || 0) >= 2.2 ? "warn" : ""}">Rischio Ospite ${(dc.away_risk ?? 0).toFixed(1)}/3</span>
          <span class="rpill">Edge campo ${(dc.home_edge ?? 2).toFixed(1)}/4</span>
          <span class="rpill">Ritmo gol ${(dc.goal_tempo ?? 1.5).toFixed(1)}/3</span>
        </div>
      </div>` : "";

    const intelCard = (it.sintesi || (it.notizie_chiave || []).length || dos.af_advice) ? `
      <div class="dos-box">
        <h4><span>📰 Notizie & Analisi IA</span>${it.fiducia != null ? `<span class="rpill">Fiducia ${Math.round(it.fiducia * 100)}%</span>` : ""}</h4>
        ${it.sintesi ? `<div style="font-size:13px;color:var(--ink2);line-height:1.45">${esc(it.sintesi)}</div>` : ""}
        ${it.sconsigliato_su?.length ? `<div class="rimp"><span class="rpill neg">Esiti sconsigliati: ${esc(it.sconsigliato_su.join(", "))}</span></div>` : ""}
        ${(it.notizie_chiave || []).length ? `<ul class="rtags">${it.notizie_chiave.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
        ${dos.af_advice ? `<div class="help" style="margin:0">API-Football: ${esc(dos.af_advice)}</div>` : ""}
      </div>` : "";

    const betsCard = bets.length ? `
      <div class="dos-box">
        <h4><span>🎟️ Giocate su questa partita</span><span class="rpill">${bets.length}</span></h4>
        ${bets.map(b => `<div style="padding:8px 10px;border-radius:10px;background:var(--chip);font-size:12.5px">
          <b style="color:${col(b.bot_id)}">${esc(b.bot_name)}</b> · <span class="pick">${esc(b.market)}:${esc(b.selection)}</span> @ <b>${odd(b.odds)}</b>
          ${b.note ? `<div style="margin-top:4px;color:var(--ink2)">${esc(b.note)}</div>` : ""}
        </div>`).join("")}
      </div>` : "";

    const hasAny = hs.n || aws.n || it.sintesi || dos.model_lh || dec || bets.length;
    body.innerHTML = hasAny ? `
      <div class="dos-grid">${sideBox(home, hs, rh, dos.espn_form_home, injH, true)}${sideBox(away, aws, ra, dos.espn_form_away, injA, false)}</div>
      ${modelCard}${decisionCard}${intelCard}${betsCard}
    ` : `<div class="card empty">Dossier dettagliato non ancora disponibile per questa competizione (i bot analizzano i campionati principali). Controlla i tab <b>Cronaca & Stats</b> o <b>Classifica</b>!</div>`;
  } else if (tab === "live") {
    if (!summary) { body.innerHTML = `<div class="card empty">Caricamento dati live da ESPN…</div>`; return; }
    const events = (summary.keyEvents || []).filter(ev => ev.text || ev.shortText);
    const tlHtml = events.length ? `<div class="dos-box"><h4><span>⏱️ Cronaca chiave</span></h4><div class="timeline">${events.map(ev => `
      <div class="tl-item"><div class="tl-min">${esc(ev.clock?.displayValue || (ev.type?.type === "kickoff" ? "0'" : "•"))}</div>
      <div><b>${esc(ev.type?.text || "")}</b> ${esc(ev.text || ev.shortText || "")}</div></div>`).join("")}</div></div>` : "";

    const bTeams = summary.boxscore?.teams || [];
    let statsHtml = "";
    if (bTeams.length === 2) {
      const m0 = Object.fromEntries((bTeams[0].statistics || []).map(s => [s.name, s]));
      const m1 = Object.fromEntries((bTeams[1].statistics || []).map(s => [s.name, s]));
      const keys = [["possessionPct", "Possesso %"], ["totalShots", "Tiri totali"], ["shotsOnTarget", "Tiri in porta"],
                    ["wonCorners", "Calci d'angolo"], ["foulsCommitted", "Falli"], ["offsides", "Fuorigioco"], ["saves", "Parate"]];
      const rows = keys.filter(([k]) => m0[k] && m1[k]).map(([k, lbl]) => {
        const v0 = parseFloat(m0[k].displayValue) || 0, v1 = parseFloat(m1[k].displayValue) || 0, tot = (v0 + v1) || 1;
        return `<div><div style="text-align:center;font-size:11.5px;color:var(--muted);margin-bottom:2px">${lbl}</div>
          <div class="stat-bar-row"><b>${esc(m0[k].displayValue)}</b>
            <div class="stat-bar-track"><div class="stat-bar-h" style="width:${(100 * v0 / tot).toFixed(1)}%"></div><div class="stat-bar-a" style="width:${(100 * v1 / tot).toFixed(1)}%"></div></div>
            <b style="text-align:right">${esc(m1[k].displayValue)}</b></div></div>`;
      }).join("");
      if (rows) statsHtml = `<div class="dos-box"><h4><span>📈 Statistiche partita</span></h4>${rows}</div>`;
    }
    const rosters = summary.rosters || [];
    const lineupsHtml = rosters.some(r => (r.roster || []).length) ? `<div class="lineup-grid">${rosters.map(r => {
      const xi = (r.roster || []).filter(p => p.starter);
      const sub = (r.roster || []).filter(p => !p.starter);
      return `<div class="dos-box"><h4><span>${esc(r.team?.displayName || "")}</span>${r.formation ? `<span class="rpill">${esc(r.formation)}</span>` : ""}</h4>
        <div style="font-size:12.5px;display:grid;gap:3px">${xi.map(p => `<div><b>${esc(p.jersey || "")}</b> ${esc(p.athlete?.shortName || p.athlete?.displayName || "")} <span style="color:var(--muted)">${esc(p.position?.abbreviation || "")}</span></div>`).join("") || "In attesa formazioni"}</div>
        ${sub.length ? `<div class="help" style="margin:4px 0 0">Panchina: ${esc(sub.slice(0, 9).map(p => p.athlete?.shortName || "").join(", "))}</div>` : ""}
      </div>`;
    }).join("")}</div>` : "";
    body.innerHTML = (tlHtml || statsHtml || lineupsHtml) ? `${statsHtml}${tlHtml}${lineupsHtml}` : `<div class="card empty">Cronaca, statistiche e formazioni saranno disponibili a ridosso del fischio d'inizio.</div>`;
  } else if (tab === "table") {
    const entries = summary?.standings?.groups?.[0]?.standings?.entries || [];
    if (!entries.length) { body.innerHTML = `<div class="card empty">Classifica non disponibile per questa competizione.</div>`; return; }
    const rows = entries.map(ent => {
      const st = Object.fromEntries((ent.stats || []).map(s => [s.name, s.displayValue]));
      const tname = String(ent.team || "");
      const hl = tname.toLowerCase() === home.toLowerCase() || tname.toLowerCase() === away.toLowerCase();
      return `<tr class="${hl ? "tr-hl" : ""}"><td>${esc(st.rank || "")}</td><td>${esc(tname)}</td>
        <td class="r">${esc(st.gamesPlayed || "")}</td><td class="r">${esc(st.wins || "")}</td>
        <td class="r">${esc(st.ties || "")}</td><td class="r">${esc(st.losses || "")}</td>
        <td class="r">${esc(st.pointDifferential || "")}</td><td class="r"><b>${esc(st.points || "")}</b></td></tr>`;
    }).join("");
    body.innerHTML = `<div class="card" style="padding:12px"><div class="scroll"><table class="tbl">
      <tr><th>#</th><th>Squadra</th><th class="r">G</th><th class="r">V</th><th class="r">P</th><th class="r">S</th><th class="r">DR</th><th class="r">Pt</th></tr>
      ${rows}</table></div></div>`;
  }
}

/* ---------- palinsesto e schedina utente ---------- */
function localDayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dayOffset(k) {
  const t = parseTS(k);
  if (isNaN(t)) return 99;
  const now = new Date(), d = new Date(t);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}
function dayTitle(k) {
  const off = dayOffset(k), d = new Date(parseTS(k));
  const full = d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
  return off === 0 ? `Oggi · ${full}` : off === 1 ? `Domani · ${full}` : full;
}
function saveCart() { try { sessionStorage.setItem("schedine_cart", JSON.stringify(CART)); } catch (e) {} }
function togglePick(ev, market, sel, pick) {
  slipMsg = null;
  const idx = CART.findIndex(x => x.event_id === ev.id);
  if (idx >= 0 && CART[idx].market === market && CART[idx].selection === sel) {
    CART.splice(idx, 1);
  } else {
    if (idx < 0 && CART.length >= 12) { slipMsg = { err: true, text: "Massimo 12 partite in una schedina." }; renderSlipBox(); return; }
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market, market_label: (CATALOG.labels || {})[market] || market, selection: sel,
      odds: pick.o, bookmaker: pick.b, estimated: !!pick.e,
    };
    if (idx >= 0) CART[idx] = item; else CART.push(item);
  }
  saveCart(); renderEvents(); renderSlipBox();
}
function renderEvents() {
  const all = (CATALOG?.events || []).filter(ev => Date.parse(ev.kickoff) > Date.now() + 60_000);
  const lMap = new Map(), dCounts = { "": all.length, "0": 0, "1": 0, "2": 0, "3+": 0 };
  for (const ev of all) {
    const lk = ev.league_key || ev.league;
    const cur = lMap.get(lk) || { key: lk, name: ev.league, country: ev.country, n: 0, top: TOP_SET.has(ev.league_key) };
    cur.n += 1; lMap.set(lk, cur);
    const off = dayOffset(ev.kickoff);
    if (off === 0) dCounts["0"] += 1; else if (off === 1) dCounts["1"] += 1; else if (off === 2) dCounts["2"] += 1; else if (off >= 3) dCounts["3+"] += 1;
  }
  $("eventsSub").textContent = all.length ? `${all.length} partite in ${lMap.size} competizioni (prossimi 7 giorni)` : "palinsesto in aggiornamento";
  $("evDays").innerHTML = [["", "Tutti (7 gg)"], ["0", "Oggi"], ["1", "Domani"], ["2", "Dopodomani"], ["3+", "+3–7 giorni"]]
    .map(([v, l]) => `<button class="seg ${evDay === v ? "on" : ""}" data-d="${v}">${l} (${dCounts[v] || 0})</button>`).join("");
  $("evDays").querySelectorAll(".seg").forEach(b => b.onclick = () => { evDay = b.dataset.d; evLimit = 25; renderEvents(); });

  const sortedLeagues = Array.from(lMap.values()).sort((a, b) => (b.top - a.top) || (b.n - a.n) || a.name.localeCompare(b.name));
  const selEl = $("evLeagueSelect");
  selEl.innerHTML = `<option value="">Tutte le competizioni (${all.length})</option>` +
    sortedLeagues.map(l => `<option value="${esc(l.key)}">${esc(l.country ? `${l.country} · ${l.name}` : l.name)} (${l.n})</option>`).join("");
  selEl.value = lMap.has(evLeague) ? evLeague : "";
  selEl.onchange = e => { evLeague = e.target.value; evLimit = 25; renderEvents(); };

  $("evLeagues").innerHTML = PLAY_LEAGUES.map(([v, l]) => `<button class="seg ${evLeague === v ? "on" : ""}" data-l="${v}">${l}</button>`).join("");
  $("evLeagues").querySelectorAll(".seg").forEach(b => b.onclick = () => { evLeague = b.dataset.l; evLimit = 25; renderEvents(); });

  const q = evSearch.trim().toLowerCase();
  const filtered = all.filter(ev => {
    const off = dayOffset(ev.kickoff);
    if (evDay === "0" && off !== 0) return false;
    if (evDay === "1" && off !== 1) return false;
    if (evDay === "2" && off !== 2) return false;
    if (evDay === "3+" && off < 3) return false;
    if (evLeague && (ev.league_key || ev.league) !== evLeague) return false;
    if (q && !(`${ev.home} ${ev.away} ${ev.league} ${ev.country}`).toLowerCase().includes(q)) return false;
    return true;
  });
  const list = filtered.slice(0, evLimit);
  const picked = new Map(CART.map(x => [x.event_id, x]));
  if (!list.length) { $("eventsList").innerHTML = `<div class="card empty">Nessuna partita trovata con questi filtri.</div>`; return; }
  const labels = CATALOG.labels || {};
  let lastDay = null, html = "";
  for (const ev of list) {
    const dk = localDayKey(parseTS(ev.kickoff));
    if (dk !== lastDay) { lastDay = dk; html += `<div class="day-sep">${esc(dayTitle(ev.kickoff))}</div>`; }
    const p = picked.get(ev.id), open = expandedEvents.has(ev.id);
    const qbtn = (mkt, sel, lbl) => {
      const pk = ev.odds?.[mkt]?.[sel];
      if (!pk) return `<div class="qbtn" style="opacity:.4;cursor:default"><span>${lbl}</span><b>—</b></div>`;
      const on = p && p.market === mkt && p.selection === sel;
      return `<button type="button" class="qbtn ${on ? "on" : ""}" data-ev="${esc(ev.id)}" data-m="${esc(mkt)}" data-s="${esc(sel)}">
        <span>${esc(lbl)}${pk.e ? " · stima" : ""}</span><b>${odd(pk.o)}</b></button>`;
    };
    const extraMkts = open ? Object.entries(ev.odds).filter(([m]) => m !== "1X2").map(([mkt, sels]) =>
      `<div class="mkt-grp"><div class="mkt-lbl">${esc(labels[mkt] || mkt)}</div><div class="mkt-pills">${Object.entries(sels).map(([sel, pk]) => {
        const on = p && p.market === mkt && p.selection === sel;
        return `<button type="button" class="qbtn ${on ? "on" : ""}" data-ev="${esc(ev.id)}" data-m="${esc(mkt)}" data-s="${esc(sel)}">
          <span>${esc(sel)}${pk.e ? " · stima" : ""}</span><b>${odd(pk.o)}</b></button>`;
      }).join("")}</div></div>`
    ).join("") : "";
    const rk = (ev.home_rank || ev.away_rank) ? ` · ${ev.home_rank || "?"}° vs ${ev.away_rank || "?"}°` : "";
    html += `<article class="match-card">
      <div class="match-top">
        <div style="min-width:0">
          <div class="match-meta"><span>${esc(ev.country)} · ${esc(ev.league)} · ${esc(when(ev.kickoff))}${rk}</span>
            ${(ev.has_dossier || ev.has_intel) ? `<button type="button" class="dos-btn" data-dos="${esc(ev.id)}" data-espn="${esc(ev.espn_id || "")}">📋 Dossier${ev.has_intel ? " + IA" : ""}</button>` : ""}
          </div>
          <div class="match-teams">${esc(ev.home)} – ${esc(ev.away)}</div>
          ${(ev.home_form || ev.away_form) ? `<div style="margin-top:4px;font-size:11px;color:var(--muted);display:flex;gap:8px;flex-wrap:wrap">Casa ${formBoxes(ev.home_form)} · Ospite ${formBoxes(ev.away_form)}</div>` : ""}
        </div>
        <div class="qrow">
          ${qbtn("1X2", "1", "1")}${qbtn("1X2", "X", "X")}${qbtn("1X2", "2", "2")}
          <button type="button" class="seg more-btn" data-more="${esc(ev.id)}">${open ? "Chiudi" : "+ Mercati"}</button>
        </div>
      </div>
      ${open ? `<div class="more-mkts">${extraMkts || `<div class="help">Solo 1X2 disponibile.</div>`}</div>` : ""}
    </article>`;
  }
  if (filtered.length > evLimit) html += `<button class="btn" id="evMoreBtn" style="width:100%;margin-top:4px">Mostra altre (${filtered.length - evLimit} rimaste)</button>`;
  $("eventsList").innerHTML = html;
  const byId = new Map(list.map(e => [e.id, e]));
  $("eventsList").querySelectorAll(".qbtn[data-ev]").forEach(b => b.onclick = () => {
    const ev = byId.get(b.dataset.ev), pk = ev?.odds?.[b.dataset.m]?.[b.dataset.s];
    if (ev && pk) togglePick(ev, b.dataset.m, b.dataset.s, pk);
  });
  $("eventsList").querySelectorAll("[data-more]").forEach(b => b.onclick = () => {
    const id = b.dataset.more; expandedEvents.has(id) ? expandedEvents.delete(id) : expandedEvents.add(id); renderEvents();
  });
  $("eventsList").querySelectorAll("[data-dos]").forEach(b => b.onclick = () => openMatchModal(b.dataset.dos, b.dataset.espn, byId.get(b.dataset.dos)));
  if ($("evMoreBtn")) $("evMoreBtn").onclick = () => { evLimit += 25; renderEvents(); };
}
function renderSlipBox() {
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  const stake = Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0);
  const pot = stake * (CART.length ? totOdds : 0);
  const kind = CART.length === 0 ? "Nessuna selezione" : CART.length === 1 ? "Singola" : `Multipla · ${CART.length}`;
  $("betslip").innerHTML = `
    <div class="slip-hd">
      <div class="hd-info"><div class="who">La tua schedina <span class="kind">${kind}</span></div>
        <div class="meta">${ME ? `Saldo disponibile: ${eur(ME.bankroll)}` : "Accedi o registrati gratis con 1.000 €"}</div></div>
      ${CART.length ? `<button class="seg" id="bsClear" style="margin-left:auto">Svuota</button>` : ""}
    </div>
    ${CART.length ? `<div class="bs-legs">${CART.map((x, i) => `<div class="bs-leg">
      <div style="min-width:0"><div class="leg-meta">${esc(x.league)}</div>
        <div style="font-weight:700;font-size:13.5px">${esc(x.home)} – ${esc(x.away)}</div>
        <div class="leg-pick" style="margin-top:2px"><span>${esc(x.market_label)}</span><span class="pick">${esc(x.selection)}</span></div></div>
      <div class="leg-odd" style="min-width:60px;padding:5px 8px"><span class="olbl">Quota</span><span class="oval" style="font-size:15px">${odd(x.odds)}</span></div>
      <button type="button" class="bs-del" data-del="${i}" aria-label="Rimuovi">✕</button>
    </div>`).join("")}</div>` : `<div class="empty" style="padding:26px 16px">Clicca una quota dal palinsesto per costruire la tua schedina.</div>`}
    <div class="slip-cut"></div>
    <div class="bs-body">
      <div class="stake-row">
        <div class="field"><label for="bsStake">Importo (€)</label><input class="inp" id="bsStake" type="number" min="1" step="0.5" value="${esc(stakeVal)}"></div>
        <div class="quick-stakes">${[5, 10, 25, 50].map(v => `<button type="button" class="seg" data-qs="${v}">${v} €</button>`).join("")}</div>
      </div>
      <input class="inp" id="bsNote" maxlength="200" placeholder="Motivazione (facoltativa)" value="${esc(noteVal)}">
      <div class="slip-ft" style="padding:8px 0 4px;background:transparent">
        <div class="fcol"><div class="fk">Importo</div><div class="fv">${eur(stake)}</div></div>
        <div class="fcol c"><div class="fk">Quota totale</div><div class="fv">${CART.length ? odd(totOdds) : "—"}</div></div>
        <div class="fcol r"><div class="fk">Vincita pot.</div><div class="fv pot">${eur(pot)}</div></div>
      </div>
      ${slipMsg ? `<div class="msg ${slipMsg.err ? "err" : "ok"}">${esc(slipMsg.text)}</div>` : ""}
      <button type="button" class="btn primary" id="bsSubmit" style="padding:11px 16px" ${CART.length ? "" : "disabled"}>
        ${ME ? "Gioca schedina" : "Accedi per giocare"}
      </button>
      ${CART.length ? `<button type="button" class="wa-btn wa-full" id="bsWhatsapp">${WA_SVG}<span>Invia schedina su WhatsApp</span></button>` : ""}
    </div>`;
  if ($("bsClear")) $("bsClear").onclick = () => { CART = []; saveCart(); renderEvents(); renderSlipBox(); };
  $("betslip").querySelectorAll("[data-del]").forEach(b => b.onclick = () => { CART.splice(+b.dataset.del, 1); saveCart(); renderEvents(); renderSlipBox(); });
  $("betslip").querySelectorAll("[data-qs]").forEach(b => b.onclick = () => { stakeVal = b.dataset.qs; renderSlipBox(); });
  $("bsStake").oninput = e => { stakeVal = e.target.value; renderSlipBox(); const i = $("bsStake"); i.focus(); i.setSelectionRange?.(i.value.length, i.value.length); };
  $("bsNote").oninput = e => { noteVal = e.target.value; };
  $("bsSubmit").onclick = submitUserSlip;
  if ($("bsWhatsapp")) $("bsWhatsapp").onclick = () => openWhatsApp(formatCartWhatsApp());
}
async function submitUserSlip() {
  if (!CART.length) return;
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const token = await ensureSession();
  if (!token) { openAuthModal("login"); return; }
  const btn = $("bsSubmit");
  btn.disabled = true; btn.textContent = "Invio…"; slipMsg = null;
  try {
    const r = await fetch(`${SB_URL}/functions/v1/place-slip`, {
      method: "POST",
      headers: { ...sbHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({
        stake: Number(String(stakeVal).replace(",", ".")),
        note: noteVal.trim() || null,
        legs: CART.map(x => ({ event_id: x.event_id, market: x.market, selection: x.selection })),
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Errore nel salvataggio schedina");
    CART = []; noteVal = ""; saveCart();
    slipMsg = { err: false, text: `Schedina #${String(d.slip_id).padStart(4, "0")} giocata! Saldo: ${eur(d.bankroll)}.` };
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderEvents(); renderSlipBox();
    if (drawerBot === ME.id) openUserDrawer(ME.id);
  } catch (err) {
    slipMsg = { err: true, text: err.message || "Impossibile giocare la schedina" };
    renderSlipBox();
  }
}
$("evSearch").oninput = e => { evSearch = e.target.value; evLimit = 25; renderEvents(); };

function openWhatsApp(text) {
  const url = "https://wa.me/?text=" + encodeURIComponent(text);
  if (IS_NATIVE_APP) {
    window.location.href = url;
    return;
  }
  const w = window.open(url, "_blank", "noopener,noreferrer");
  if (!w) window.location.href = url;
}

function formatSlipWhatsApp(s) {
  const isBot = Boolean(S?.bots?.some(b => b.id === s.bot_id));
  const stKey = safeStatus(s.status);
  const whoLabel = isBot ? `${s.bot_name} (Agente IA)` : `${s.bot_name || "Giocatore"}`;
  const kind = s.legs.length === 1 ? "Singola" : `Multipla x${s.legs.length}`;
  const lines = [
    `⚽ *CombiBet* · Schedina ${ticketNo(s.id)}`,
    `👤 *${whoLabel}* · ${kind} · ${ST_EMOJI[stKey] || ""} ${ST[stKey]}`,
    "",
  ];
  for (const l of s.legs || []) {
    const lv = LIVE_BY_ID[l.event_id];
    const sc = l.score
      ? ` [${l.score.h}-${l.score.a}]`
      : (lv && (lv.state === "in" || lv.state === "post") && lv.h != null ? ` [${lv.h}-${lv.a}]` : "");
    lines.push(`• *${l.home} - ${l.away}*${sc}`);
    lines.push(`  ${l.market_label || l.market}: *${l.selection}* @ ${odd(l.odds)}${l.kickoff ? " · " + hm(l.kickoff) : ""}`);
  }
  lines.push("");
  if (s.status === "won") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ✅ Vinta: *${eur(s.payout)}*`);
  else if (s.status === "lost") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ❌ Persa`);
  else if (s.status === "void") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ↩️ Rimborsata: ${eur(s.payout)}`);
  else lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · Vincita pot: *${eur(s.stake * s.total_odds)}*`);
  if (s.note) lines.push(`💬 ${String(s.note).trim().slice(0, 160)}`);
  lines.push("");
  lines.push(`🔗 ${PUBLIC_URL}?${isBot ? "bot" : "user"}=${encodeURIComponent(s.bot_id)}`);
  return lines.join("\n");
}

function formatPlayerSlipsWhatsApp(d, rows) {
  const b = d.bot;
  const isBot = Boolean(S?.bots?.some(x => x.id === b.id));
  const role = isBot ? (b.nick || "Agente IA") : "Giocatore";
  const fltLabel = { "": "Tutte", pending: "In corso", won: "Vinte", lost: "Perse", void: "Rimborsate" }[drawerFilter] || "Tutte";
  const ordered = drawerFilter
    ? [...rows]
    : [...rows].sort((a, x) => ((x.status === "pending") - (a.status === "pending")) || (x.id - a.id));
  const header = [
    `⚽ *CombiBet* · Schedine di *${b.name}* (${role})`,
    `💰 Saldo: ${eur(b.equity)} · Profitto: ${eur(b.profit)} · ROI ${pct(b.roi)}`,
    `📋 Filtro: ${fltLabel} (${ordered.length} schedine)`,
    "",
  ];
  const footer = [
    "",
    `🔗 Apri profilo e schedine: ${PUBLIC_URL}?${isBot ? "bot" : "user"}=${encodeURIComponent(b.id)}`,
  ];
  const body = [];
  let shown = 0;
  for (const s of ordered.slice(0, 5)) {
    const stKey = safeStatus(s.status);
    const legsTxt = (s.legs || []).map(l => `${l.home}-${l.away} (${l.selection} @${odd(l.odds)})`).join(" + ");
    const outTxt = s.status === "won" ? `Vinta ${eur(s.payout)}` : s.status === "lost" ? "Persa" : s.status === "void" ? "Rimborsata" : `Pot. ${eur(s.stake * s.total_odds)}`;
    const entry = `${ST_EMOJI[stKey] || ""} *${ticketNo(s.id)}* · ${eur(s.stake)} @ ${odd(s.total_odds)} → ${outTxt}\n  ${legsTxt}`;
    const testLen = [...header, ...body, entry, ...footer].join("\n").length;
    if (testLen > 2050 && shown > 0) break;
    body.push(entry);
    shown += 1;
  }
  if (!shown) body.push("Nessuna schedina presente con questo filtro.");
  else if (ordered.length > shown) body.push(`\n…e altre ${ordered.length - shown} schedine su CombiBet.`);
  return [...header, ...body, ...footer].join("\n");
}

function formatCartWhatsApp() {
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  const stake = Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0);
  const kind = CART.length === 1 ? "Singola" : `Multipla x${CART.length}`;
  const author = ME ? ME.username : "La mia bozza";
  const lines = [
    `⚽ *CombiBet* · Schedina di *${author}* (${kind})`,
    "",
  ];
  for (const x of CART) {
    lines.push(`• *${x.home} - ${x.away}* (${x.league})`);
    lines.push(`  ${x.market_label}: *${x.selection}* @ ${odd(x.odds)}`);
  }
  lines.push("");
  lines.push(`💶 Importo: ${eur(stake)} · Quota tot: *${odd(totOdds)}* · Vincita pot: *${eur(stake * totOdds)}*`);
  if (noteVal.trim()) lines.push(`💬 ${noteVal.trim().slice(0, 160)}`);
  lines.push("");
  lines.push(`🔗 Gioca su CombiBet: ${PUBLIC_URL}`);
  return lines.join("\n");
}

function slipHTML(s, compact) {
  const noteTxt = s.note || "";
  const legs = s.legs.map(l => {
    const lv = LIVE_BY_ID[l.event_id];
    const hasLive = !l.score && lv && (lv.state === "in" || lv.state === "post") && lv.h != null;
    const sc = l.score
      ? `<span class="score-badge">${esc(l.score.h)}–${esc(l.score.a)}${l.score.hth != null ? ` <small>(pt ${esc(l.score.hth)}–${esc(l.score.hta)})</small>` : ""}</span>`
      : hasLive
        ? `<span class="score-badge ${lv.state === "in" ? "live" : ""}">${esc(lv.h)}–${esc(lv.a)} <small>${esc(lv.minute)}</small></span>`
        : "";
    let dotCls = safeStatus(l.status);
    if (l.status === "pending" && hasLive) {
      const evR = evalLiveLeg(l.market, l.selection, lv.h, lv.a);
      if (evR === true) dotCls = "won";
      else if (evR === false) dotCls = "lost";
    }
    const book = l.estimated ? `<span class="est">stima</span>` : esc(l.bookmaker);
    const clv = l.clv != null ? `<span class="clv ${sgn(l.clv)}">CLV ${pct(l.clv)}</span>` : "";
    const rk = (l.home_rank || l.away_rank) ? `<span class="rpill" style="padding:1px 6px;font-size:10.5px">${esc(l.home_rank || "?")}° vs ${esc(l.away_rank || "?")}°</span>` : "";
    const injN = (l.assenze_casa?.length || 0) + (l.assenze_ospite?.length || 0);
    const injBadge = injN ? `<span class="rpill warn" style="padding:1px 6px;font-size:10.5px">⚠ ${injN} ass.</span>` : "";
    const dosBtn = (l.has_dossier || l.espn_id || String(l.event_id || "").startsWith("espn-"))
      ? `<button type="button" class="dos-btn" data-open-match="${esc(l.event_id)}" data-espn="${esc(l.espn_id || "")}">📋 Dossier</button>` : "";
    const showNews = l.news && !noteTxt.includes(l.news.slice(0, 40));
    return `<div class="leg">
      <div class="leg-info">
        <div class="leg-meta"><span>${esc(l.country)} · ${esc(l.league)} · ${esc(when(l.kickoff))}</span>${phaseBadge(l.kickoff, l.status, l.event_id)}${rk}${injBadge}</div>
        <div class="leg-match"><span class="dot ${dotCls}"></span><span>${esc(l.home)} – ${esc(l.away)}</span>${sc}${dosBtn}</div>
        <div class="leg-pick"><span>${esc(l.market_label)}</span><span class="pick">${esc(l.selection)}</span><span>${book} · ${Math.round(l.prob * 100)}%</span>${clv}${l.home_form || l.away_form ? `<span style="margin-left:auto">${formBoxes(l.home_form)} · ${formBoxes(l.away_form)}</span>` : ""}</div>
      </div>
      <div class="leg-odd"><span class="olbl">Quota</span><span class="oval">${odd(l.odds)}</span></div>
      ${showNews ? `<div class="leg-news">📰 ${esc(l.news)}</div>` : ""}
    </div>`;
  }).join("");
  const kind = s.legs.length === 1 ? "Singola" : `Multipla · ${s.legs.length}`;
  const sure = (s.note || "").startsWith("Surebet") ? ` <span class="sure">SUREBET</span>` : "";
  const c = col(s.bot_id);
  const stKey = safeStatus(s.status);
  const shareKey = `${s.bot_id}:${s.id}`;
  SLIP_SHARE_MAP.set(shareKey, s);
  let outLabel = "Vincita pot.", outVal = eur(s.stake * s.total_odds), outCls = "pot";
  if (stKey === "won") { outLabel = "Vincita"; outVal = eur(s.payout); outCls = "pos"; }
  else if (stKey === "lost") { outLabel = "Vincita"; outVal = eur(0); outCls = "neg"; }
  else if (stKey === "void") { outLabel = "Rimborso"; outVal = eur(s.payout); outCls = ""; }
  return `<article class="slip ${stKey}" style="--c:${c}">
    <div class="slip-hd">
      ${compact ? "" : `<div class="avatar mini" style="--c:${c}">${esc((s.bot_name || "?")[0])}</div>`}
      <div class="hd-info">
        <div class="who">${compact ? `${kind}${sure}` : `${esc(s.bot_name)} <span class="kind">${kind}</span>${sure}`}</div>
        <div class="meta"><span class="tno">${ticketNo(s.id)}</span><span>·</span><span>${esc(when(s.created_at))}</span></div>
      </div>
      <div class="slip-hd-right">
        <button type="button" class="wa-btn wa-mini" data-wa-slip="${esc(shareKey)}" title="Invia schedina su WhatsApp">${WA_SVG}<span>Invia</span></button>
        <span class="st ${stKey}">${ST[stKey]}</span>
      </div>
    </div>
    <div class="slip-legs">${legs}</div>
    <div class="slip-cut"></div>
    <div class="slip-ft">
      <div class="fcol"><div class="fk">Importo</div><div class="fv">${eur(s.stake)}</div></div>
      <div class="fcol c"><div class="fk">Quota totale</div><div class="fv">${odd(s.total_odds)}</div></div>
      <div class="fcol r"><div class="fk">${outLabel}</div><div class="fv ${outCls}">${outVal}</div></div>
    </div>
    ${s.note ? `<div class="slip-note"><span>💬</span><span>${esc(s.note)}</span></div>` : ""}
  </article>`;
}
function wireDossierButtons(root) {
  root.querySelectorAll("[data-open-match]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    openMatchModal(btn.dataset.openMatch, btn.dataset.espn);
  });
  root.querySelectorAll("[data-wa-slip]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const s = SLIP_SHARE_MAP.get(btn.dataset.waSlip);
    if (s) openWhatsApp(formatSlipWhatsApp(s));
  });
}
async function loadFeed() {
  let rows = STATIC ? ALLSLIPS : await api("api/slips?" + new URLSearchParams({ bot: feedBot, status: feedFilter, limit: 40 }));
  if (STATIC) rows = rows.filter(s => (!feedBot || s.bot_id === feedBot) && (!feedFilter || s.status === feedFilter)).slice(0, 40);
  $("feed").innerHTML = rows.length ? rows.map(s => slipHTML(s)).join("") : `<div class="card empty">Nessuna schedina qui.</div>`;
  wireDossierButtons($("feed"));
}
function renderMarkets(rows) {
  $("markets").innerHTML = `<tr><th>Mercato</th><th class="r">Sel.</th><th class="r">Prese</th><th class="r">Attese</th><th class="r">ROI</th></tr>` +
    (rows.length ? rows.map(r => `<tr><td>${esc(r.label)}</td><td class="r">${r.n}</td><td class="r">${r.hit}%</td><td class="r">${r.exp_hit}%</td><td class="r ${r.flat_roi > 0 ? "pos" : "neg"}">${pct(r.flat_roi)}</td></tr>`).join("")
      : `<tr><td colspan="5" class="empty">In attesa dei primi risultati…</td></tr>`);
}
function renderLeagues(rows) {
  $("leagues").innerHTML = `<tr><th>Competizione</th><th class="r">Schedine</th><th class="r">✓</th><th class="r">✗</th></tr>` +
    (rows.length ? rows.map(r => `<tr><td>${esc(r.league)}<div class="help" style="margin:0">${esc(r.country)}</div></td><td class="r">${r.slips}</td><td class="r">${r.won || 0}</td><td class="r">${r.lost || 0}</td></tr>`).join("")
      : `<tr><td colspan="4" class="empty">Nessun dato</td></tr>`);
}

/* ---------- storico di un portafoglio ---------- */
async function openDrawer(id) {
  drawerBot = id; drawerTab = "slips"; drawerFilter = "";
  $("overlay").classList.add("on"); $("drawer").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false");
  $("drawer").scrollTop = 0; document.body.classList.add("lock");
  $("dhBar").innerHTML = `<button class="close" id="close" aria-label="Chiudi">✕</button>`;
  $("close").onclick = closeDrawer; $("dhIntro").hidden = true; $("dhIntro").innerHTML = "";
  $("db").innerHTML = `<div class="empty">Carico lo storico…</div>`;
  try { renderDrawer(await api("api/bot?id=" + encodeURIComponent(id))); }
  catch (e) { $("db").innerHTML = `<div class="empty">Storico non disponibile, riprova tra poco.</div>`; }
}
async function openUserDrawer(id) {
  drawerBot = id; drawerTab = "slips"; drawerFilter = "";
  $("overlay").classList.add("on"); $("drawer").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false");
  $("drawer").scrollTop = 0; document.body.classList.add("lock");
  $("dhBar").innerHTML = `<button class="close" id="close" aria-label="Chiudi">✕</button>`;
  $("close").onclick = closeDrawer; $("dhIntro").hidden = true; $("dhIntro").innerHTML = "";
  $("db").innerHTML = `<div class="empty">Carico lo storico…</div>`;
  try {
    const [uRows, sRows, hRows] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(id)}&select=*`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
      fetch(`${SB_URL}/rest/v1/user_slips?user_id=eq.${encodeURIComponent(id)}&select=*,user_legs(*)&order=id.desc&limit=200`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
      fetch(`${SB_URL}/rest/v1/user_history?user_id=eq.${encodeURIComponent(id)}&order=ts.asc&limit=600`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
    ]);
    const u = uRows[0];
    if (!u) throw new Error("Giocatore non trovato");
    COLORS[u.id] = safeColor(u.color);
    const normSlips = (sRows || []).map(s => ({
      id: s.id, bot_id: u.id, bot_name: u.username, created_at: s.created_at,
      stake: Number(s.stake), total_odds: Number(s.total_odds), status: s.status, payout: Number(s.payout || 0),
      settled_at: s.settled_at, note: s.note,
      legs: (s.user_legs || []).map(l => ({
        id: l.id, event_id: l.event_id, market: l.market, market_label: l.market_label,
        selection: l.selection, odds: Number(l.odds), bookmaker: l.bookmaker,
        estimated: l.estimated, prob: 1 / Math.max(1.01, Number(l.odds)),
        status: l.status, home: l.home, away: l.away, league: l.league, country: l.country,
        kickoff: l.kickoff, score: l.score_json,
      })),
    }));
    const dailyMap = {}, mkMap = {};
    let oddSum = 0, closedN = 0, streakN = 0, streakKind = null;
    for (const s of normSlips) {
      if (s.status !== "pending") {
        closedN += 1; oddSum += s.total_odds;
        const day = (s.settled_at || s.created_at || "").slice(0, 10);
        if (day) dailyMap[day] = (dailyMap[day] || 0) + (s.payout - s.stake);
      }
      if (s.status === "won" || s.status === "lost") {
        if (!streakKind) { streakKind = s.status; streakN = 1; }
        else if (s.status === streakKind && streakN >= 0) streakN += 1;
        else streakN = -Math.abs(streakN);
      }
      for (const l of s.legs) {
        if (l.status !== "won" && l.status !== "lost") continue;
        const m = mkMap[l.market] || (mkMap[l.market] = { market: l.market, label: l.market_label, n: 0, won: 0, oddSum: 0 });
        m.n += 1; m.won += l.status === "won" ? 1 : 0; m.oddSum += l.odds;
      }
    }
    const daily = Object.entries(dailyMap).sort((a, b) => b[0].localeCompare(a[0])).map(([day, profit]) => ({ day, profit: Math.round(profit * 100) / 100 }));
    const markets = Object.values(mkMap).sort((a, b) => b.n - a.n).map(m => ({ ...m, hit: Math.round(1000 * m.won / m.n) / 10, avg_odds: Math.round(100 * m.oddSum / m.n) / 100 }));
    renderDrawer({
      bot: { id: u.id, name: u.username, nick: "Giocatore", description: `Account registrato · saldo di partenza ${eur(u.start_bankroll)}.`,
             bankroll: u.bankroll, start_bankroll: u.start_bankroll, n: u.n, won: u.won, lost: u.lost, pending: u.pending,
             at_risk: u.at_risk, equity: u.equity, profit: u.profit, roi: u.roi, best: u.best },
      equity: (hRows || []).map(r => [r.ts, Number(r.equity)]),
      daily, markets, streak: { n: Math.abs(streakN), kind: streakKind },
      avg_odds: closedN ? Math.round(100 * oddSum / closedN) / 100 : 0, learning: null, slips: normSlips,
    });
  } catch (e) { $("db").innerHTML = `<div class="empty">Storico non disponibile, riprova tra poco.</div>`; }
}
function closeDrawer() {
  drawerBot = null;
  $("overlay").classList.remove("on"); $("drawer").classList.remove("on"); $("drawer").setAttribute("aria-hidden", "true");
  if (!mmState && $("authModal").hidden && $("appModal").hidden) document.body.classList.remove("lock");
}
function renderDrawer(d) {
  D = d; const b = d.bot, c = col(b.id);
  $("drawer").style.setProperty("--c", c); $("drawer").scrollTop = 0;
  const done = b.won + b.lost;
  const rows = d.slips.filter(s => !drawerFilter || s.status === drawerFilter);
  $("dhBar").innerHTML = `<div class="avatar" style="--c:${c}">${esc(b.name[0])}</div>
    <div style="min-width:0"><h3>${esc(b.name)}</h3><div class="nick">${esc(b.nick || "")}</div></div>
    <button type="button" class="wa-btn" id="drawerWaHead" style="margin-left:auto" title="Invia schedine su WhatsApp">${WA_SVG}<span>WhatsApp</span></button>
    <button class="close" id="close" style="margin-left:0" aria-label="Chiudi">✕</button>`;
  $("dhIntro").hidden = !b.description; $("dhIntro").innerHTML = b.description ? `<p>${esc(b.description)}</p>` : "";
  $("close").onclick = closeDrawer;
  $("drawerWaHead").onclick = () => openWhatsApp(formatPlayerSlipsWhatsApp(d, rows));
  const streak = d.streak && d.streak.n ? `${d.streak.n} ${d.streak.kind === "won" ? (d.streak.n > 1 ? "vinte" : "vinta") : (d.streak.n > 1 ? "perse" : "persa")} di fila` : "—";
  const kp = [["Saldo", eur(b.equity)], ["Profitto", `<span class="${b.profit > 0 ? "pos" : b.profit < 0 ? "neg" : ""}">${eur(b.profit)}</span>`],
              ["ROI", pct(b.roi)], ["CLV medio", b.clv != null ? `<span class="${sgn(b.clv)}">${pct(b.clv)}</span>` : "—"],
              ["Schedine vinte", `${done ? Math.round(100 * b.won / done) : 0}%`], ["Schedine", b.n],
              ["In gioco", eur(b.at_risk)], ["Quota media", d.avg_odds ? d.avg_odds.toLocaleString("it-IT") : "—"],
              ["Vincita più alta", eur(b.best)], ["Serie", streak]];
  const days = d.daily.slice(0, 30);
  const maxAbs = Math.max(1, ...days.map(r => Math.abs(r.profit)));
  const bars = days.length ? days.map(r => {
    const w = 50 * Math.abs(r.profit) / maxAbs, pos = r.profit >= 0;
    return `<div class="bar"><span class="m" style="color:var(--muted)">${new Date(r.day + "T12:00:00Z").toLocaleDateString("it-IT", { day: "2-digit", month: "short" })}</span>
      <div class="track"><div class="fill" style="left:${pos ? 50 : 50 - w}%; width:${Math.max(w, .6)}%; background:${pos ? "var(--won)" : "var(--lost)"}"></div></div>
      <b class="${pos ? "pos" : "neg"}" style="text-align:right">${eur(r.profit)}</b></div>`;
  }).join("") : `<div class="empty" style="padding:12px 0">Nessuna giornata chiusa ancora: le prime schedine si chiudono a fine partita.</div>`;
  const mk = d.markets.length ? `<table class="tbl"><tr><th>Mercato</th><th class="r">Selezioni</th><th class="r">Prese</th><th class="r">Quota media</th></tr>
      ${d.markets.map(r => `<tr><td>${esc(r.label)}</td><td class="r">${r.n}</td><td class="r">${r.hit}%</td><td class="r">${r.avg_odds}</td></tr>`).join("")}</table>`
      : `<div class="empty">Nessuna selezione refertata ancora.</div>`;
  const lr = d.learning;
  const learnCard = lr ? `<div class="card learn" style="padding:16px">
      <div class="learn-head"><h3 style="margin:0; font-size:15px">Apprendimento dai dati</h3>
        <span class="rpill ${lr.active ? "pos" : ""}">${lr.active ? "Attivo" : "In raccolta dati"}${lr.stake_mult && lr.stake_mult !== 1 ? ` · puntate ${Math.round(lr.stake_mult * 100)}%` : ""}</span></div>
      <div style="font-size:13px; color:var(--ink2)">${esc(lr.note)}</div>
      ${(lr.favored?.length || lr.avoided?.length) ? `<div class="learn-tags">${(lr.favored || []).map(t => `<span class="rpill pos">▲ ${esc(t)}</span>`).join("")}${(lr.avoided || []).map(t => `<span class="rpill neg">▼ ${esc(t)}</span>`).join("")}</div>` : ""}
    </div>` : "";
  const dc = d.decision_cal;
  const decCard = dc ? `<div class="card learn" style="padding:16px">
      <div class="learn-head"><h3 style="margin:0; font-size:15px">🎯 Calibrazione Gemini Decision 1</h3>
        <span class="rpill ${dc.samples > 0 && dc.brier_decision <= dc.brier_market ? "pos" : ""}">${dc.samples} refertate / ${dc.evaluated_total} valutate · blend ${Math.round((dc.blend_weight || 0.32) * 100)}%</span></div>
      <div style="font-size:13px; color:var(--ink2)">${esc(dc.note)}</div>
      ${dc.samples > 0 ? `<table class="tbl">
        <tr><th>Metrica (più basso = migliore)</th><th class="r">Decision 1</th><th class="r">Mercato</th><th class="r">Dixon-Coles</th><th class="r">Blend</th></tr>
        <tr><td>Brier Score 1X2</td><td class="r ${dc.brier_decision <= dc.brier_market ? "pos" : "neg"}"><b>${dc.brier_decision.toFixed(3)}</b></td><td class="r">${dc.brier_market.toFixed(3)}</td><td class="r">${dc.brier_dixon != null ? dc.brier_dixon.toFixed(3) : "—"}</td><td class="r ${dc.brier_blend <= dc.brier_market ? "pos" : ""}">${dc.brier_blend.toFixed(3)}</td></tr>
        <tr><td>Log-Loss 1X2</td><td class="r">${dc.logloss_decision.toFixed(3)}</td><td class="r">${dc.logloss_market.toFixed(3)}</td><td class="r">—</td><td class="r">—</td></tr>
        ${dc.ou25_brier_decision != null ? `<tr><td>Brier Over/Under 2.5</td><td class="r ${dc.ou25_brier_decision <= dc.ou25_brier_market ? "pos" : "neg"}">${dc.ou25_brier_decision.toFixed(3)}</td><td class="r">${dc.ou25_brier_market.toFixed(3)}</td><td class="r">—</td><td class="r">—</td></tr>` : ""}
        ${dc.btts_brier_decision != null ? `<tr><td>Brier Goal/No Goal</td><td class="r ${dc.btts_brier_decision <= dc.btts_brier_market ? "pos" : "neg"}">${dc.btts_brier_decision.toFixed(3)}</td><td class="r">${dc.btts_brier_market.toFixed(3)}</td><td class="r">—</td><td class="r">—</td></tr>` : ""}
      </table>
      <div class="help" style="margin:2px 0 0">Batte il Brier del mercato nel <b>${dc.beats_market_pct}%</b> delle partite.</div>
      ${(dc.bins || []).length ? `<table class="tbl">
        <tr><th>Fascia prob. 1X2</th><th class="r">Prevista</th><th class="r">Osservata</th><th class="r">Campione</th></tr>
        ${dc.bins.map(x => `<tr><td>${esc(x.label)}</td><td class="r">${x.pred_avg}%</td><td class="r"><b>${x.obs_rate}%</b></td><td class="r">${x.n}</td></tr>`).join("")}
      </table>` : ""}` : ""}
    </div>` : "";
  $("db").innerHTML = `
    <div class="dkpis">${kp.map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("")}</div>
    ${decCard}${learnCard}
    <div class="card" style="padding:16px 16px 10px"><h3 style="margin:0 0 6px; font-size:15px">Saldo nel tempo</h3>
      <div class="chart-box" id="dChartBox"><svg id="dChart" viewBox="0 0 1000 240" preserveAspectRatio="none" style="width:100%;height:200px;display:block"></svg><div class="chart-tip" id="dChartTip" hidden></div></div></div>
    <div class="card" style="padding:16px"><h3 style="margin:0 0 10px; font-size:15px">Giorno per giorno</h3><div class="bars">${bars}</div></div>
    <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap">
      <div class="tabs"><button data-t="slips" class="${drawerTab === "slips" ? "on" : ""}">Schedine (${d.slips.length})</button><button data-t="markets" class="${drawerTab === "markets" ? "on" : ""}">Per mercato</button></div>
      ${drawerTab === "slips" ? `<div class="filters" style="margin:0">${[["", "Tutte"], ["pending", "In corso"], ["won", "Vinte"], ["lost", "Perse"], ["void", "Rimborsate"]]
        .map(([v, l]) => `<button class="seg ${drawerFilter === v ? "on" : ""}" data-f="${v}">${l}</button>`).join("")}</div>
        <button type="button" class="wa-btn" id="drawerWaBtn" style="margin-left:auto">${WA_SVG}<span>Invia su WhatsApp (${rows.length})</span></button>` : ""}
    </div>
    <div>${drawerTab === "slips" ? (rows.length ? rows.map(s => slipHTML(s, true)).join("") : `<div class="card empty">Nessuna schedina.</div>`) : `<div class="card">${mk}</div>`}</div>`;
  drawChart($("dChart"), $("dChartBox"), $("dChartTip"), [{ id: "d" + b.id, name: b.name, c, pts: d.equity || [] }], { Hh: 240, start: b.start_bankroll });
  $("db").querySelectorAll(".tabs button").forEach(x => x.onclick = () => { drawerTab = x.dataset.t; renderDrawer(D); });
  $("db").querySelectorAll("[data-f]").forEach(x => x.onclick = () => { drawerFilter = x.dataset.f; renderDrawer(D); });
  if ($("drawerWaBtn")) $("drawerWaBtn").onclick = () => openWhatsApp(formatPlayerSlipsWhatsApp(d, rows));
  wireDossierButtons($("db"));
}
$("overlay").onclick = closeDrawer;
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (!$("appModal").hidden) closeAppModal();
    else if (!$("authModal").hidden) closeAuthModal();
    else if (mmState) closeMatchModal();
    else if (drawerBot) closeDrawer();
  }
});

/* ---------- PWA, App Modal e Deep Link ---------- */
let deferredInstallPrompt = null;
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true || IS_NATIVE_APP;

function renderPwaInstallBox() {
  const box = $("pwaInstallBox");
  if (!box) return;
  if (isStandalone()) {
    box.innerHTML = `<div class="msg ok">✅ CombiBet è già installata su questo dispositivo.</div>`;
    return;
  }
  if (deferredInstallPrompt) {
    box.innerHTML = `<div class="app-actions"><button type="button" class="btn primary" id="pwaInstallBtn">⚡ Installa CombiBet ora</button></div>`;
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
    box.innerHTML = `<ol class="app-steps">
      <li>Apri questo sito con <b>Safari</b> su iPhone o iPad.</li>
      <li>Tocca l'icona <b>Condividi</b> (quadrato con freccia in su) e scegli <b>Aggiungi a schermata Home</b>.</li>
    </ol>`;
    return;
  }
  box.innerHTML = `<ol class="app-steps">
    <li>Su <b>PC (Chrome o Edge)</b>: clicca l'icona <b>Installa</b> nella barra degli indirizzi in alto a destra oppure <b>Menu (⋮) → Installa CombiBet</b>.</li>
    <li>Su <b>Android (Chrome/Edge)</b>: tocca <b>Menu (⋮) → Aggiungi a schermata Home / Installa app</b>, oppure scarica l'<b>APK</b> qui sotto.</li>
  </ol>`;
}

function openAppModal() {
  renderPwaInstallBox();
  $("appModal").hidden = false;
  document.body.classList.add("lock");
}
function closeAppModal() {
  $("appModal").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden) document.body.classList.remove("lock");
}
if ($("openAppModal")) {
  if (IS_NATIVE_APP) $("openAppModal").hidden = true;
  $("openAppModal").onclick = openAppModal;
}
if ($("footerAppBtn")) $("footerAppBtn").onclick = openAppModal;
if ($("appClose")) $("appClose").onclick = closeAppModal;
if ($("appModal")) $("appModal").onclick = e => { if (e.target === $("appModal")) closeAppModal(); };

window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!$("appModal").hidden) renderPwaInstallBox();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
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
  const botId = params.get("bot");
  const userId = params.get("user");
  if (botId && S?.bots?.some(b => b.id === botId)) {
    openDrawer(botId);
  } else if (userId && /^[0-9a-f-]{36}$/i.test(userId)) {
    openUserDrawer(userId);
  }
}

/* ---------- aggiornamento ---------- */
async function refresh(full) {
  try {
    if (STATIC === null) await detect();
    const st = await api("api/state");
    if (full) {
      const [h, m, l, intel, cat, dos] = await Promise.all([
        api("api/history"), api("api/markets"), api("api/leagues"),
        api("api/intel").catch(() => []),
        api("api/events").catch(() => ({ labels: {}, events: [] })),
        api("api/dossiers").catch(() => ({})),
      ]);
      H = h; INTEL = Array.isArray(intel) ? intel : [];
      if (cat && Array.isArray(cat.events)) CATALOG = cat;
      if (dos && typeof dos === "object") DOSSIERS = dos;
      renderState(st); renderChart(h); renderRadar(); renderEvents(); renderSlipBox();
      renderMarkets(m); renderLeagues(l);
      if (STATIC) ALLSLIPS = await api("api/slips");
      else ALLSLIPS = await api("api/slips?limit=150").catch(() => []);
      await Promise.all([loadFeed(), loadLeaderboard(), loadMe()]);
      fetchLiveScoreboard(false);
    } else {
      renderState(st);
      renderLeaderboard();
    }
  } catch (e) { $("error").hidden = false; $("error").textContent = "Dati non raggiungibili, riprovo tra poco."; }
}
renderAuthBar(); renderSlipBox();
handleOAuthReturn();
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
  setInterval(() => refresh(STATIC || ++n % 4 === 0), STATIC ? 60000 : 2000);
  setInterval(() => { if (document.visibilityState === "visible") fetchLiveScoreboard(false); }, 30000);
});
