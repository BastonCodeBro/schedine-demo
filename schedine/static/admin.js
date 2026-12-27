/* CombiBet - dashboard di amministrazione.
   Legge i dati con le funzioni Supabase admin_* (che controllano is_admin lato server),
   i giri nel cloud dal Worker Cloudflare (/admin/*) e i bot dai dati pubblicati. */
"use strict";
const SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S";
const WORKER = "https://combibet-sveglia.andreaviola1111.workers.dev";
const FREE_DB_BYTES = 500 * 1024 * 1024;       // piano gratuito Supabase
const FREE_STORAGE_BYTES = 1024 * 1024 * 1024;
function geminiSortRank(name) {
  const s = String(name || "").toLowerCase();
  const ver = (re) => {
    const m = s.match(re);
    return m ? (Number(m[1]) * 100 + Number(m[2] || 0)) : 0;
  };
  // Gruppo 0: Gemini testuali dal piu' recente/capace al meno; 1: Gemma; 2: Decision; 3: Embedding; 4: TTS; 5: altro
  if (s.includes("decision")) return [2, -ver(/decision-(\d+)(?:\.(\d+))?/), s.includes("lite") ? 1 : 0, s];
  if (s.includes("embed")) return [3, -ver(/embedding-(\d+)(?:\.(\d+))?/), 0, s];
  if (s.includes("tts")) return [4, -ver(/gemini-(\d+)(?:\.(\d+))?/), s.includes("lite") ? 1 : 0, s];
  if (s.startsWith("gemma")) return [1, -ver(/gemma-(\d+)(?:\.(\d+))?/), -ver(/(\d+)b/), s];
  if (s.startsWith("gemini-")) {
    const tier = /pro|ultra|hydrogen|neon|carbon|argon/.test(s) ? 0 : (s.includes("lite") ? 2 : 1);
    return [0, -ver(/gemini-(\d+)(?:\.(\d+))?/), tier, s];
  }
  return [5, 0, 0, s];
}
function cmpGeminiName(a, b) {
  const ka = geminiSortRank(a), kb = geminiSortRank(b);
  for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return String(ka[3]).localeCompare(String(kb[3]));
}
const SERVICE_NAMES = { espn: "ESPN (partite, quote, risultati)", gemini: "Google Gemini (IA)", oddsapi: "The Odds API (quote)",
  footballdata: "Football-Data (xG, tiri, arbitri)", clubelo: "ClubElo (rating Elo)", openmeteo: "Open-Meteo (meteo)", googlenews: "Google News", bluesky: "Bluesky", telegram: "Telegram",
  groq: "Groq (IA gratuita)", openrouter: "OpenRouter (IA gratuita)", nvidia: "NVIDIA (IA gratuita)", artificialanalysis: "Artificial Analysis (classifica IA)", rss: "Feed RSS testate", supabase: "Supabase",
  "github-pages": "Dati pubblicati (Pages)", hibp: "HaveIBeenPwned (password)", altro: "Altro" };
const TAB_NAMES = { dash: "Per te", live: "Live", play: "Gioca", rank: "Classifica", chat: "Chat IA", intel: "Notizie" };
const PLATFORM_NAMES = { "app-android": "App Android", "app-windows": "App Windows", app: "App", pwa: "App installata (PWA)", web: "Sito web" };

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const escTip = s => esc(s).replace(/\n/g, "&#10;");
const debounce = (fn, ms = 150) => { let t = 0; return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); }; };
const num = (v, d = 0) => Number(v || 0).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });
const eur = v => "€ " + num(v, 2);
const eur0 = v => "€ " + num(v, 0);
const pctf = (v, d = 1) => v == null || !isFinite(v) ? "—" : num(v, d) + "%";
const bytes = b => { b = Number(b || 0); const u = ["B", "KB", "MB", "GB"]; let i = 0; while (b >= 1024 && i < 3) { b /= 1024; i++; } return num(b, i ? 1 : 0) + " " + u[i]; };
const ts = v => v ? new Date(v).getTime() : NaN;
const dt = v => { const t = ts(v); return isFinite(t) ? new Date(t).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"; };
const dshort = v => { const t = ts(v); return isFinite(t) ? new Date(t).toLocaleDateString("it-IT", { day: "2-digit", month: "short" }) : "—"; };
const ago = v => {
  const t = ts(v); if (!isFinite(t)) return "mai";
  const s = (Date.now() - t) / 1000;
  if (s < 0) return "tra " + dur(-s);
  if (s < 60) return "ora";
  if (s < 3600) return Math.floor(s / 60) + " min fa";
  if (s < 86400) return Math.floor(s / 3600) + " h fa";
  if (s < 86400 * 30) return Math.floor(s / 86400) + " g fa";
  return dshort(v);
};
const dur = s => { s = Math.max(0, Math.round(Number(s || 0))); if (s < 60) return s + " s"; if (s < 3600) return Math.floor(s / 60) + " min " + (s % 60 ? (s % 60) + " s" : ""); return Math.floor(s / 3600) + " h " + Math.floor((s % 3600) / 60) + " min"; };
const romeDay = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
let REGION = null; try { REGION = new Intl.DisplayNames(["it"], { type: "region" }); } catch (e) {}
const flag = cc => /^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)) : "";
const country = cc => { if (!cc || cc === "?") return "Sconosciuto"; let n = cc; try { n = REGION ? REGION.of(cc) : cc; } catch (e) {} return `${flag(cc)} ${n}`; };
const safeColor = c => /^#[0-9a-fA-F]{6}$/.test(String(c || "")) ? c : "#6366f1";
const AV_PREFIX = `${SB_URL}/storage/v1/object/public/avatars/`;
function avatar(u, size = 28) {
  const a = String(u.avatar || "");
  let src = "";
  if (a.startsWith("preset:")) src = `avatars/${a.slice(7).replace(/[^a-z0-9]/gi, "")}.svg`;
  else if (a.startsWith(AV_PREFIX) && /^[A-Za-z0-9_./?=-]+$/.test(a.slice(AV_PREFIX.length))) src = a;
  if (src) return `<img class="av" style="width:${size}px;height:${size}px" src="${esc(src)}" alt="">`;
  return `<span class="av" style="width:${size}px;height:${size}px;background:${safeColor(u.color)}">${esc(String(u.username || "?").slice(0, 1).toUpperCase())}</span>`;
}

// ------------------------------------------------------------------ accesso
const ADMIN_AUTH_KEY = "combibet_admin_auth";
const ADMIN_LOGOUT_KEY = "combibet_admin_logged_out";
const ADMIN_IDLE_MS = 60 * 60000;
let AUTH = null;
let refreshPromise = null;
let pollTimer = null;
let lastAdminActivity = Date.now();
function touchAdminActivity() { lastAdminActivity = Date.now(); }
["pointerdown", "keydown"].forEach(ev => document.addEventListener(ev, touchAdminActivity, { passive: true }));
try {
  AUTH = JSON.parse(sessionStorage.getItem(ADMIN_AUTH_KEY) || "null");
  if (!AUTH && !sessionStorage.getItem(ADMIN_LOGOUT_KEY)) {
    const legacy = JSON.parse(localStorage.getItem("schedine_auth") || "null");
    if (legacy && legacy.refresh_token) {
      AUTH = legacy;
      sessionStorage.setItem(ADMIN_AUTH_KEY, JSON.stringify(legacy));
    }
  }
} catch (e) {}
const sbHeaders = tok => tok ? { apikey: SB_KEY, Authorization: "Bearer " + tok } : { apikey: SB_KEY };
function saveAuth(a) {
  AUTH = a;
  touchAdminActivity();
  try {
    sessionStorage.removeItem(ADMIN_LOGOUT_KEY);
    sessionStorage.setItem(ADMIN_AUTH_KEY, JSON.stringify(a));
    const cur = JSON.parse(localStorage.getItem("schedine_auth") || "null");
    if (cur && cur.user?.id && cur.user.id === a?.user?.id) {
      localStorage.setItem("schedine_auth", JSON.stringify(a));
    }
  } catch (e) {}
}
window.addEventListener("storage", e => {
  if (e.key !== "schedine_auth" || !e.newValue || !AUTH?.user?.id) return;
  try {
    const next = JSON.parse(e.newValue);
    if (next && next.refresh_token && next.user?.id === AUTH.user.id) {
      AUTH = next;
      sessionStorage.setItem(ADMIN_AUTH_KEY, JSON.stringify(next));
    }
  } catch (err) {}
});
function clearAdminSession(msg) {
  AUTH = null;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  try {
    sessionStorage.removeItem(ADMIN_AUTH_KEY);
    sessionStorage.setItem(ADMIN_LOGOUT_KEY, "1");
  } catch (e) {}
  if (msg) showLogin(msg);
}
async function token() {
  if (!AUTH || !AUTH.refresh_token) return null;
  if (Date.now() - lastAdminActivity > ADMIN_IDLE_MS) {
    clearAdminSession("Sessione scaduta per inattività. Accedi di nuovo.");
    return null;
  }
  if (!AUTH.expires_at || Date.now() / 1000 > AUTH.expires_at - 60) {
    if (!refreshPromise) {
      refreshPromise = (async () => {
        try {
          const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
            method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: AUTH.refresh_token }),
          });
          if (!r.ok) {
            if (r.status === 400 || r.status === 401) clearAdminSession();
            return null;
          }
          const d = await r.json();
          saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
          return AUTH.access_token;
        } catch (e) {
          return (AUTH && AUTH.expires_at && Date.now() / 1000 < AUTH.expires_at) ? AUTH.access_token : null;
        }
      })().finally(() => { refreshPromise = null; });
    }
    return refreshPromise;
  }
  return AUTH.access_token;
}
async function rpc(name, args = {}) {
  const tok = await token();
  if (!tok) throw new Error("Sessione scaduta: accedi di nuovo");
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" }, body: JSON.stringify(args), cache: "no-store",
  });
  const txt = await r.text();
  let d = null; try { d = txt ? JSON.parse(txt) : null; } catch (e) {}
  if (!r.ok) throw new Error((d && (d.message || d.error)) || `Errore ${r.status}`);
  return d;
}
async function worker(path, opts = {}) {
  const tok = await token();
  if (!tok) throw new Error("Sessione scaduta");
  const r = await fetch(WORKER + path, { ...opts, headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Errore ${r.status}`);
  return d;
}

$("loginForm").onsubmit = async e => {
  e.preventDefault();
  $("lErr").hidden = true;
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("lEmail").value.trim(), password: $("lPass").value }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error_description || d.msg || "Credenziali non valide");
    saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
    $("lPass").value = "";
    boot();
  } catch (err) { $("lErr").textContent = err.message; $("lErr").hidden = false; }
};
$("logout").onclick = () => {
  if (!confirm("Uscire dalla dashboard admin?")) return;
  if (AUTH?.access_token) fetch(`${SB_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: sbHeaders(AUTH.access_token) }).catch(() => {});
  clearAdminSession("Sei uscito.");
};
function showLogin(msg) { $("app").hidden = true; $("login").hidden = false; if (msg) $("loginMsg").textContent = msg; }

// Accesso con Google (OAuth PKCE senza librerie). Nell'app Android "CombiBet Admin" Google si apre nel browser
// (le WebView sono bloccate da Google): la pagina torna qui nel browser con ?app=1 e rimanda il codice all'app.
const IN_ADMIN_APP = /CombiBetAdmin\//.test(navigator.userAgent);
document.documentElement.classList.toggle("in-admin-app", IN_ADMIN_APP);
const PKCE_KEY = "cb_admin_pkce";
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
$("googleBtn").onclick = async () => {
  const btn = $("googleBtn");
  $("lErr").hidden = true; btn.disabled = true; $("googleTxt").textContent = "Apertura di Google…";
  setTimeout(() => { btn.disabled = false; $("googleTxt").textContent = "Continua con Google"; }, 5000);
  try {
    if (!window.crypto?.subtle) throw new Error("Questo browser non supporta l'accesso con Google: usa email e password.");
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    localStorage.setItem(PKCE_KEY, JSON.stringify({ v: verifier, t: Date.now() }));
    const redirect = location.origin + location.pathname + (IN_ADMIN_APP ? "?app=1" : "");
    const qs = new URLSearchParams({ provider: "google", redirect_to: redirect, code_challenge: challenge, code_challenge_method: "s256" });
    location.assign(`${SB_URL}/auth/v1/authorize?${qs}`);
  } catch (err) { $("lErr").textContent = err.message; $("lErr").hidden = false; btn.disabled = false; }
};
// true = la pagina ha finito qui (rimando all'app), false = prosegui con boot()
async function handleOAuthReturn() {
  const url = new URL(location.href);
  const code = url.searchParams.get("code");
  const oauthErr = url.searchParams.get("error_description");
  const fromApp = url.searchParams.get("app") === "1";
  if (!code && !oauthErr) return false;
  ["code", "error", "error_code", "error_description", "state", "app"].forEach(k => url.searchParams.delete(k));
  history.replaceState(null, "", url.pathname + url.search + location.hash);
  if (fromApp && !IN_ADMIN_APP) {
    // siamo nel browser aperto dall'app: il codice va riconsegnato all'app, che ha la chiave PKCE
    const q = code ? "code=" + encodeURIComponent(code) : "error_description=" + encodeURIComponent(oauthErr);
    const target = `intent://auth-callback?${q}#Intent;scheme=combibetadmin;package=com.bastoncodebro.combibet.admin;end`;
    showLogin(code ? "Accesso con Google riuscito. Torna nell'app per entrare nella dashboard." : "Accesso con Google annullato.");
    $("googleBtn").hidden = true; $("loginForm").hidden = true;
    document.querySelectorAll("#login .sub").forEach(p => { if (p.id !== "loginMsg") p.hidden = true; });
    $("appBackBtn").href = target; $("appBack").hidden = false;
    setTimeout(() => { location.href = target; }, 300);
    return true;
  }
  let pk = null;
  try { pk = JSON.parse(localStorage.getItem(PKCE_KEY) || "null"); localStorage.removeItem(PKCE_KEY); } catch (e) {}
  const fail = m => { showLogin(); $("lErr").textContent = m; $("lErr").hidden = false; };
  if (oauthErr) { fail("Accesso con Google annullato o non riuscito: " + oauthErr.replace(/\+/g, " ")); return true; }
  if (!pk?.v || Date.now() - (pk.t || 0) > 30 * 60 * 1000) { fail("La richiesta di accesso è scaduta: premi di nuovo \"Continua con Google\"."); return true; }
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=pkce`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: pk.v }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error(d.error_description || d.msg || "Accesso con Google non riuscito");
    saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
    return false;
  } catch (err) { fail(err.message); return true; }
}

// ------------------------------------------------------------------ utilita' interfaccia
function toast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; t.setAttribute("role", "status");
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}
async function act(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { alert(e.message || String(e)); return null; }
  finally { if (btn) btn.disabled = false; }
}
const tip = $("tip");
function renderTip(tipEl, raw) {
  tipEl.textContent = "";
  const lines = String(raw || "").split("\n");
  lines.forEach((line, idx) => {
    if (idx > 0) tipEl.appendChild(document.createElement("br"));
    const re = /\*\*([^*]+)\*\*/g;
    let last = 0, m;
    while ((m = re.exec(line))) {
      if (m.index > last) tipEl.appendChild(document.createTextNode(line.slice(last, m.index)));
      const b = document.createElement("b");
      b.textContent = m[1];
      tipEl.appendChild(b);
      last = re.lastIndex;
    }
    if (last < line.length) tipEl.appendChild(document.createTextNode(line.slice(last)));
  });
}
document.addEventListener("mousemove", e => {
  const el = e.target.closest?.("[data-tip]");
  if (!el) { tip.style.display = "none"; return; }
  renderTip(tip, el.getAttribute("data-tip"));
  tip.style.display = "block";
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 10;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y < 8) y = e.clientY + 16;
  tip.style.left = x + "px"; tip.style.top = y + "px";
});
document.addEventListener("scroll", () => { tip.style.display = "none"; }, true);
// sul telefono non c'e' il passaggio del mouse: un tocco su un elemento con spiegazione la mostra vicino al dito
let tipTimer = 0;
document.addEventListener("click", e => {
  const el = e.target.closest?.("[data-tip]");
  const touch = matchMedia("(hover: none)").matches;
  if (!el || (!touch && !el.classList.contains("info"))) return;
  if (el.classList.contains("info")) e.stopPropagation();
  renderTip(tip, el.getAttribute("data-tip")); tip.style.display = "block";
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  let y = r.top - h - 8;
  if (y < 60) y = r.bottom + 8;
  tip.style.left = x + "px"; tip.style.top = y + "px";
  clearTimeout(tipTimer); tipTimer = setTimeout(() => { tip.style.display = "none"; }, 5000);
}, true);

// grafico a colonne (una serie): niceMax, 3 righe guida, etichette rade, tooltip su tutta la colonna
function niceMax(v) { if (v <= 4) return Math.max(1, Math.ceil(v)); const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
function colChart(rows, { fmt = v => num(v), label = r => r.x, tipFn } = {}) {
  if (!rows.length) return `<div class="empty">Nessun dato</div>`;
  const W = 640, H = 200, L = 34, B = 22, T = 8, R = 4;
  const max = niceMax(Math.max(...rows.map(r => r.v), 0));
  const iw = W - L - R, ih = H - T - B, slot = iw / rows.length, bw = Math.max(2, slot - 2);
  let g = "";
  for (let i = 0; i <= 2; i++) {
    const v = max * i / 2, y = T + ih - ih * i / 2;
    g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 3.5}" text-anchor="end">${esc(fmt(v))}</text>`;
  }
  const every = Math.ceil(rows.length / 10);
  rows.forEach((r, i) => {
    const h = max ? ih * r.v / max : 0, x = L + i * slot + 1, y = T + ih - h;
    const t = tipFn ? tipFn(r) : `${label(r)}\n**${fmt(r.v)}**`;
    const rad = Math.min(4, bw / 2, h);
    const path = h > 0 ? `M${x},${T + ih} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${T + ih} Z` : "";
    g += `<rect class="hit" x="${L + i * slot}" y="${T}" width="${slot}" height="${ih}" data-tip="${escTip(t)}"/>` + (path ? `<path class="bar" d="${path}"/>` : "");
    if (i % every === 0) g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(label(r))}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Grafico">${g}</svg>`;
}
function lineChart(points, { fmt = v => num(v) } = {}) {
  if (points.length < 2) return `<div class="empty">Storico insufficiente</div>`;
  const W = 640, H = 160, L = 46, B = 18, T = 8, R = 6;
  const xs = points.map(p => p.t), ys = points.map(p => p.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.1 || 1, lo = y0 - pad, hi = y1 + pad;
  const X = t => L + (W - L - R) * (t - x0) / ((x1 - x0) || 1), Y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  let g = "";
  [lo, (lo + hi) / 2, hi].forEach(v => { g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 6}" y="${Y(v) + 3.5}" text-anchor="end">${esc(fmt(v))}</text>`; });
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  g += `<path class="ar" d="${d} L${X(x1)},${H - B} L${X(x0)},${H - B} Z"/><path class="ln" d="${d}"/>`;
  const step = Math.max(1, Math.floor(points.length / 60));
  points.forEach((p, i) => { if (i % step === 0 || i === points.length - 1) g += `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="7" fill="transparent" data-tip="${escTip(`${dt(p.t)}\n**${fmt(p.v)}**`)}"/>`; });
  g += `<text x="${L}" y="${H - 4}">${esc(dshort(x0))}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${esc(dshort(x1))}</text>`;
  return `<svg class="chart" style="height:160px" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Andamento">${g}</svg>`;
}
function hbars(rows, { label = r => r.k, max = 12, fmt = num } = {}) {
  rows = (rows || []).filter(r => r.n > 0);
  if (!rows.length) return `<div class="empty">Ancora nessun dato</div>`;
  const tot = rows.reduce((a, r) => a + Number(r.n), 0), top = Math.max(...rows.map(r => Number(r.n)));
  return `<div class="hb">${rows.slice(0, max).map(r => `<div class="hb-row" data-tip="${escTip(`${label(r)}\n**${fmt(r.n)}** (${pctf(100 * r.n / tot)})`)}">
    <span class="hb-k">${esc(label(r))}</span><span class="hb-t"><span class="hb-f" style="display:block;width:${(100 * r.n / top).toFixed(1)}%"></span></span>
    <span class="hb-v">${esc(fmt(r.n))} <small>${pctf(100 * r.n / tot, 0)}</small></span></div>`).join("")}</div>`;
}
const card = (title, body, sub = "") => `<div class="card"><h3>${esc(title)}${sub ? ` <span class="sub">${esc(sub)}</span>` : ""}</h3>${body}</div>`;
const info = t => t ? `<button class="info" type="button" aria-label="Cosa significa" data-tip="${escTip(t)}">i</button>` : "";
const kpi = (l, v, s = "", t = "", o = {}) => `<div class="kpi"><div class="l">${esc(l)}${info(t)}</div>
  <div class="vr"><div class="v">${v}</div>${o.delta || ""}</div>${s ? `<div class="s">${s}</div>` : ""}${o.spark ? `<div class="spark">${o.spark}</div>` : ""}</div>`;
// variazione rispetto al periodo precedente: verde se migliora, rosso se peggiora (invert dove "meno" e' meglio)
function delta(cur, prev, { invert = false, fmt = v => num(v) } = {}) {
  cur = Number(cur); prev = prev == null ? null : Number(prev);
  if (prev == null || !isFinite(cur) || !isFinite(prev)) return "";
  const per = `nei ${D.days} giorni prima`;
  if (prev === 0 && cur === 0) return `<span class="delta" data-tip="${escTip(`Uguale a ${per}`)}">= uguale</span>`;
  if (prev === 0) return `<span class="delta up" data-tip="${escTip(`${per[0].toUpperCase() + per.slice(1)} era zero`)}">▲ nuovo</span>`;
  const p = 100 * (cur - prev) / Math.abs(prev);
  if (Math.abs(p) < 1) return `<span class="delta" data-tip="${escTip(`Quasi uguale a ${per}`)}">= stabile</span>`;
  const good = (p > 0) !== invert;
  return `<span class="delta ${good ? "up" : "down"}" data-tip="${escTip(`${per[0].toUpperCase() + per.slice(1)}: **${fmt(prev)}**`)}">${p > 0 ? "▲" : "▼"} ${num(Math.abs(p), Math.abs(p) < 10 ? 1 : 0)}%</span>`;
}
function spark(vals) {
  vals = (vals || []).map(Number).filter(v => isFinite(v));
  if (vals.length < 2 || !vals.some(v => v)) return "";
  const W = 100, H = 30, max = Math.max(...vals) || 1, step = W / (vals.length - 1);
  const pts = vals.map((v, i) => `${(i * step).toFixed(2)},${(H - 2 - (H - 4) * v / max).toFixed(2)}`);
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="sa" d="M0,${H} L${pts.join(" L")} L${W},${H} Z"/><path class="sl" d="M${pts.join(" L")}"/></svg>`;
}
// titolo di sezione con una riga che spiega a cosa serve
const sec = (title, desc = "", extra = "") => `<div class="sec"><h2>${title}${extra ? ` <small>${extra}</small>` : ""}</h2>${desc ? `<p>${desc}</p>` : ""}</div>`;
// giudizio semplice (Buono / Nella media / Da migliorare) con la posizione su una scala colorata
function gauge(title, value, { good, ok, max, fmt = v => pctf(v, 0), explain = "", tipText = "" }) {
  const head = `<div class="kpi" style="border:0;padding:0;box-shadow:none;background:none"><div class="l">${esc(title)}${info(tipText)}</div></div>`;
  if (value == null || !isFinite(value)) return `<div class="card gauge">${head}<div class="gv">—</div><p>Servono più dati: torna a guardare tra qualche giorno.</p></div>`;
  value = Math.round(value * 10) / 10;
  const lv = value >= good ? ["good", "Buono"] : value >= ok ? ["warn", "Nella media"] : ["bad", "Da migliorare"];
  const pos = value <= ok ? 33 * value / (ok || 1) : value <= good ? 33 + 33 * (value - ok) / ((good - ok) || 1) : 66 + 34 * Math.min(1, (value - good) / ((max - good) || 1));
  return `<div class="card gauge">${head}
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap"><span class="gv">${esc(fmt(value))}</span><span class="pill ${lv[0]}">${lv[1]}</span></div>
    <div class="scale" aria-hidden="true"><i style="left:${Math.max(1, Math.min(99, pos)).toFixed(1)}%"></i></div><p>${explain}</p></div>`;
}
// colonne impilate (es. visitatori nuovi + di ritorno)
function stackChart(rows, series, { label = r => r.x } = {}) {
  if (!rows.length) return `<div class="empty">Nessun dato</div>`;
  const W = 640, H = 200, L = 34, B = 22, T = 8, R = 4;
  const tot = r => series.reduce((a, s) => a + Number(r[s.k] || 0), 0);
  const max = niceMax(Math.max(...rows.map(tot), 0));
  const iw = W - L - R, ih = H - T - B, slot = iw / rows.length, bw = Math.max(2, slot - 2);
  let g = "";
  for (let i = 0; i <= 2; i++) { const v = max * i / 2, y = T + ih - ih * i / 2; g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 3.5}" text-anchor="end">${esc(num(v))}</text>`; }
  const every = Math.ceil(rows.length / 10);
  rows.forEach((r, i) => {
    const x = L + i * slot + 1; let y = T + ih;
    const t = `${label(r)}\n` + series.map(s => `${s.label}: **${num(r[s.k] || 0)}**`).join("\n");
    series.forEach(s => { const h = max ? ih * Number(r[s.k] || 0) / max : 0; if (h > 0) { y -= h; g += `<rect class="${s.cls}" x="${x}" y="${y}" width="${bw}" height="${h}" rx="1.5"/>`; } });
    g += `<rect class="hit" x="${L + i * slot}" y="${T}" width="${slot}" height="${ih}" data-tip="${escTip(t)}"/>`;
    if (i % every === 0) g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(label(r))}</text>`;
  });
  return `<div class="legend">${series.map(s => `<span><i class="${s.leg}"></i>${esc(s.label)}</span>`).join("")}</div><svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Grafico">${g}</svg>`;
}
const DAYS_IT = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
const DAYS_LONG = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
function heatmap(cells) {
  const m = {}; let max = 0;
  for (const c of cells || []) { m[c.w + "-" + c.h] = c.n; max = Math.max(max, c.n); }
  if (!max) return `<div class="empty">Ancora nessuna visita nel periodo</div>`;
  let h = `<div class="heat" role="img" aria-label="Visite per giorno della settimana e ora"><span></span>`;
  for (let hr = 0; hr < 24; hr++) h += `<span class="hl">${hr % 3 === 0 ? hr : ""}</span>`;
  for (let w = 1; w <= 7; w++) {
    h += `<span class="dl">${DAYS_IT[w - 1]}</span>`;
    for (let hr = 0; hr < 24; hr++) {
      const n = m[w + "-" + hr] || 0, a = n ? 18 + 82 * n / max : 0;
      h += `<span class="c"${n ? ` style="background:color-mix(in srgb, var(--series) ${a.toFixed(0)}%, var(--chip))"` : ""} data-tip="${escTip(`${DAYS_LONG[w - 1]}, ore ${hr}:00–${hr}:59\n**${num(n)}** ${n === 1 ? "visita" : "visite"}`)}"></span>`;
    }
  }
  return h + `</div><div class="heat-scale">meno <span style="background:var(--chip)"></span><span style="background:color-mix(in srgb, var(--series) 35%, var(--chip))"></span><span style="background:color-mix(in srgb, var(--series) 70%, var(--chip))"></span><span style="background:var(--series)"></span> più</div>`;
}
function wireClickRow(tr, handler) {
  tr.setAttribute("role", "button");
  tr.setAttribute("tabindex", "0");
  tr.onclick = handler;
  tr.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handler(e); } };
}
function sortable(tableEl, rows, cols, rowHtml, onClick) {
  let key = null, dir = -1;
  const body = tableEl.querySelector("tbody");
  const draw = () => {
    const list = key ? [...rows].sort((a, b) => {
      const c = cols.find(c => c.k === key), va = c.v(a), vb = c.v(b);
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
    }) : rows;
    body.innerHTML = list.map(rowHtml).join("") || `<tr><td colspan="${cols.length}" class="empty">Nessun risultato</td></tr>`;
    if (onClick) body.querySelectorAll("tr[data-id]").forEach(tr => wireClickRow(tr, () => onClick(tr.dataset.id)));
  };
  tableEl.querySelectorAll("th[data-sort]").forEach(th => th.onclick = () => {
    const k = th.dataset.sort; dir = key === k ? -dir : -1; key = k; draw();
  });
  draw();
}

// ------------------------------------------------------------------ dati
const D = { ov: null, users: [], sessions: [], api: null, content: null, settings: {}, runs: null, bots: [], days: 30,
  extra: null, state: null, botSlips: [], social: [], follows: [], ins: null };
const pub = name => fetch(`data/${name}?t=${Date.now()}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null);
function unpackCompactSlips(d) {
  if (Array.isArray(d)) return d;
  const ev = d?.events || {};
  return (d?.slips || []).map(s => ({
    ...s,
    legs: (s.legs || []).map(({ _no, ...l }) => {
      const leg = { slip_id: s.id, ...(ev[l.event_id] || {}), ...l };
      for (const k of _no || []) delete leg[k];
      return leg;
    }),
  }));
}
let loadSeq = 0;
let trafficFilter = { q: "", f: "all" };
let gameFilter = { s: "all", q: "" };
async function loadAll() {
  const seq = ++loadSeq;
  D.days = Number($("period").value) || 30;
  $("reload").disabled = true; $("updated").textContent = "Carico i dati…";
  const res = await Promise.allSettled([
    rpc("admin_overview", { p_days: D.days }),
    rpc("admin_users"),
    rpc("admin_sessions", { p_limit: 600 }),
    rpc("admin_api", { p_days: Math.min(90, Math.max(14, D.days)) }),
    rpc("admin_content", { p_limit: 300 }),
    fetch(`${SB_URL}/rest/v1/app_settings?select=*`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []),
    worker("/admin/runs"),
    pub("state.json"),
    rpc("admin_extra", { p_days: D.days }),
    pub("slips_compact.json").then(d => d ? unpackCompactSlips(d) : pub("slips.json")).catch(() => pub("slips.json")),
    pub("social.json"),
    pub("follows.json"),
    rpc("admin_insights", { p_days: D.days }),
    rpc("admin_list_reports", { p_limit: 50 }).catch(() => []),
  ]);
  if (seq !== loadSeq) return;
  const val = (i, d) => res[i].status === "fulfilled" ? res[i].value : (console.warn(res[i].reason), d);
  D.ov = val(0, null); D.users = val(1, []) || []; D.sessions = val(2, []) || []; D.api = val(3, null);
  D.content = val(4, null); D.runs = val(6, null);
  const rawSettings = val(5, []);
  D.settings = Object.fromEntries((Array.isArray(rawSettings) ? rawSettings : []).map(r => [r.key, r.value]));
  const st = val(7, null); D.state = st; D.bots = st?.bots || [];
  D.extra = val(8, null);
  const sl = val(9, []); D.botSlips = Array.isArray(sl) ? sl : [];
  const so = val(10, []); D.social = Array.isArray(so) ? so : (so?.items || []);
  const fo = val(11, []); D.follows = Array.isArray(fo) ? fo : [];
  D.ins = val(12, null);
  D.reports = Array.isArray(val(13, [])) ? val(13, []) : [];
  const failed = res.filter(r => r.status === "rejected").map(r => r.reason?.message).filter(Boolean);
  $("updated").textContent = `Dati aggiornati alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })} · si aggiornano da soli ogni 2 minuti` +
    (failed.length ? ` · alcune parti non sono state caricate: ${[...new Set(failed)].join("; ")}` : "");
  $("reload").disabled = false;
  renderAll();
}
function renderAll() {
  const fns = { overview: renderOverview, users: renderUsers, traffic: renderTraffic, agents: renderAgents, api: renderApi, game: renderGame, settings: renderSettings, audit: renderAudit };
  const ae = document.activeElement;
  const editingIn = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT");
  for (const [k, fn] of Object.entries(fns)) {
    const secEl = $("tab-" + k);
    if (editingIn && secEl && secEl.contains(ae)) continue;
    try { fn(); } catch (e) { console.error(k, e); secEl.innerHTML = `<div class="card err">Errore nel disegnare questa sezione: ${esc(e.message)}</div>`; }
  }
}

// ------------------------------------------------------------------ Panoramica
function alerts() {
  // [livello, testo, scheda dove risolverlo]
  const out = [];
  const runs = D.api?.runs || [];
  const last = runs[0];
  if (!last) out.push(["warn", "Nessun giro del cloud registrato finora: il primo arriva entro 15 minuti dalla pubblicazione.", "api"]);
  else {
    if (Date.now() - ts(last.ts) > 45 * 60000) out.push(["bad", `L'ultimo giro automatico è di ${ago(last.ts)}: la sveglia potrebbe essersi fermata.`, "api"]);
    if (last.ok === false) out.push(["bad", `L'ultimo giro automatico ha avuto errori: ${String(last.error || "").slice(0, 180)}`, "api"]);
    const q = last.data?.quotas || {};
    if (q.oddsapi_remaining != null && Number(q.oddsapi_remaining) < 50) out.push(["warn", `The Odds API: restano solo ${q.oddsapi_remaining} richieste questo mese.`, "api"]);
    const blocked = Object.entries(last.data?.state_quotas?.ai_blocked || {});
    if (blocked.some(([m]) => m === "gemini-4-hydrogen")) out.push(["warn", "Gemini 4 Hydrogen ha finito la quota di oggi: l'IA usa i modelli successivi.", "api"]);
    if (blocked.length >= 5) out.push(["bad", `${blocked.length} modelli Gemini sono senza quota: l'IA potrebbe fermarsi.`, "api"]);
  }
  const sys = D.ov?.system;
  if (sys && sys.db_bytes > FREE_DB_BYTES * 0.8) out.push(["warn", `Database al ${pctf(100 * sys.db_bytes / FREE_DB_BYTES, 0)} del piano gratuito.`, "api"]);
  const stale = (D.content?.slips || []).filter(s => s.status === "pending" && s.first_kickoff && Date.now() - ts(s.first_kickoff) > 3 * 86400000);
  if (stale.length) out.push(["warn", `${stale.length === 1 ? "1 schedina risulta" : stale.length + " schedine risultano"} ancora in corso a 3+ giorni dalla partita.`, "game"]);
  if (D.settings.maintenance === true) out.push(["warn", "La manutenzione è attiva: nessuno può giocare né commentare.", "settings"]);
  if (D.settings.ai_paused === true) out.push(["warn", "L'IA è in pausa dalla dashboard.", "settings"]);
  if ((D.settings.bots_paused || []).length) out.push(["warn", `Agenti in pausa: ${(D.settings.bots_paused || []).join(", ")}.`, "agents"]);
  if (D.bots.length) {
    const idle = agentStats().filter(a => !a.paused && !(a.lastAct > Date.now() - 86400000));
    if (idle.length >= 3) out.push(["warn", `${idle.length} agenti non giocano né scrivono da più di 24 ore: ${idle.map(a => a.name).join(", ")}.`, "agents"]);
  }
  if (D.state?.updated_at && Date.now() - ts(D.state.updated_at) > 60 * 60000) out.push(["bad", `I dati pubblicati del sito sono fermi da ${ago(D.state.updated_at)}.`, "api"]);
  const coolNow = (D.extra?.cooldowns || []).filter(c => ts(c.until) > Date.now());
  if (coolNow.length >= 4) out.push(["warn", `${coolNow.length} modelli IA in pausa in questo momento (${coolNow.map(c => c.model).join(", ")}).`, "api"]);
  if (D.extra && !(D.extra.llm_keys || []).some(k => k.present)) out.push(["warn", "La chat IA non ha una chiave OpenRouter: risponde solo con i testi di riserva.", "api"]);
  const banned = D.users.filter(u => u.banned_at).length;
  if (banned) out.push(["", `${banned === 1 ? "1 account sospeso" : banned + " account sospesi"}.`, "users"]);
  return out;
}
// semafori dei servizi in cima alla panoramica
function services() {
  const out = [];
  const last = (D.api?.runs || [])[0];
  const runAge = last ? Date.now() - ts(last.ts) : Infinity;
  out.push(["Giri automatici", !last || runAge > 45 * 60000 || last.ok === false ? "bad" : runAge > 25 * 60000 ? "warn" : "", last ? `ultimo ${ago(last.ts)}` : "nessuno"]);
  const pubAge = D.state?.updated_at ? Date.now() - ts(D.state.updated_at) : Infinity;
  out.push(["Dati del sito", pubAge > 60 * 60000 ? "bad" : pubAge > 35 * 60000 ? "warn" : "", D.state?.updated_at ? `aggiornati ${ago(D.state.updated_at)}` : "non letti"]);
  const blocked = Object.keys(last?.data?.state_quotas?.ai_blocked || {}).length;
  const coolNow = (D.extra?.cooldowns || []).filter(c => ts(c.until) > Date.now()).length;
  const paused = Math.max(blocked, coolNow);
  out.push(["IA", D.settings.ai_paused ? "warn" : paused >= 5 ? "bad" : paused >= 2 ? "warn" : "", D.settings.ai_paused ? "in pausa" : paused ? `${paused} ${paused === 1 ? "modello" : "modelli"} in pausa` : "tutti i modelli disponibili"]);
  const db = D.ov?.system?.db_bytes;
  if (db) out.push(["Database", db > FREE_DB_BYTES * 0.9 ? "bad" : db > FREE_DB_BYTES * 0.7 ? "warn" : "", `${pctf(100 * db / FREE_DB_BYTES, 0)} dello spazio gratuito`]);
  return out;
}
let ovMetric = "visitors";
function renderOverview() {
  const o = D.ov;
  if (!o) { $("tab-overview").innerHTML = `<div class="card empty">Dati non disponibili: premi il pulsante di aggiornamento.</div>`; return; }
  const u = o.users, a = o.active, g = o.game, s = o.social, r = o.retention, x = D.extra, I = D.ins;
  const C = I?.compare?.cur || {}, P = I?.compare?.prev || null;
  const pv = k => P ? P[k] : null;
  const ag = D.bots.length ? agentStats() : [];
  const margin = g.staked > 0 ? 100 * (g.staked - g.returned) / g.staked : null;
  const al = alerts(), svc = services();
  const byDay = o.by_day || [];
  const dayLbl = r => dshort(r.d);
  const serie = k => byDay.map(d => d[k] || 0);
  const per = D.days === 365 ? "nell'ultimo anno" : `negli ultimi ${D.days} giorni`;

  // ---- stato generale
  const bad = al.filter(x => x[0] === "bad").length, warn = al.filter(x => x[0] === "warn").length;
  const lv = bad ? "bad" : warn ? "warn" : "good";
  const title = lv === "good" ? "Tutto funziona" : `${bad + warn} ${bad + warn === 1 ? "cosa da controllare" : "cose da controllare"}`;
  const interactions = ["comments", "posts", "reactions", "follows", "shares"].reduce((t, k) => t + Number(C[k] || 0), 0);
  const interPrev = P ? ["comments", "posts", "reactions", "follows", "shares"].reduce((t, k) => t + Number(P[k] || 0), 0) : null;
  const lead = I ? `${per[0].toUpperCase() + per.slice(1)}: <b>${num(C.active)}</b> ${C.active === 1 ? "persona ha" : "persone hanno"} usato CombiBet, ` +
    `<b>${num(C.signups)}</b> ${C.signups === 1 ? "nuovo iscritto" : "nuovi iscritti"}, <b>${num(C.slips)}</b> ${C.slips === 1 ? "schedina giocata" : "schedine giocate"} e <b>${num(interactions)}</b> interazioni (commenti, reazioni, follow…).` : "";
  const hero = `<div class="card hero ${lv}">
    <div class="hero-ic" aria-hidden="true">${lv === "good" ? "✓" : lv === "warn" ? "!" : "⛔"}</div>
    <div style="min-width:0">
      <h3>${esc(title)}</h3>
      ${lead ? `<p class="lead">${lead}</p>` : ""}
      <div class="svcs">${svc.map(([k, l, t]) => `<span class="svc"><span class="dot ${l}"></span><b>${esc(k)}</b> ${esc(t)}</span>`).join("")}</div>
      <div class="live">
        <span class="pill good"><span class="pulse"></span> ${num(a.online_now)} online ora</span>
        <span class="pill">${num(a.dau)} attivi oggi</span>
        <span class="pill">${num(u.total)} iscritti in tutto</span>
        <span class="pill">+${num(u.new_1d)} iscritti oggi</span>
      </div>
      ${al.length ? `<div class="alist">${al.map(([l, t, tab]) => `<div class="aitem ${l}"><span>${l === "bad" ? "⛔" : l === "warn" ? "⚠️" : "ℹ️"} ${esc(t)}</span>${tab ? `<button class="btn sm" type="button" data-go="${tab}">Apri</button>` : ""}</div>`).join("")}</div>` : ""}
    </div></div>`;

  // ---- numeri principali con confronto
  const main = `<div class="kpis big" style="margin-top:12px">
    ${kpi("Persone attive", num(C.active ?? a.mau), "iscritti e visitatori che hanno aperto l'app", "Persone diverse (iscritte o no) che hanno aperto CombiBet nel periodo. La freccia confronta con il periodo precedente della stessa durata.", { delta: delta(C.active, pv("active")), spark: spark(serie("visitors")) })}
    ${kpi("Nuovi iscritti", num(C.signups ?? u.new_30d), `${num(u.total)} iscritti in tutto`, "Account creati nel periodo.", { delta: delta(C.signups, pv("signups")), spark: spark(serie("signups")) })}
    ${kpi("Schedine giocate", num(C.slips ?? g.slips), `da ${num(C.players)} ${C.players === 1 ? "giocatore" : "giocatori"}${C.won_pct != null ? ` · vinte ${pctf(C.won_pct, 0)}` : ""}`, "Schedine giocate dalle persone (non dagli agenti) nel periodo.", { delta: delta(C.slips, pv("slips")), spark: spark(serie("slips")) })}
    ${kpi("Tempo medio per visita", C.avg_session_s != null ? esc(dur(C.avg_session_s)) : esc(dur(a.avg_session_s)), `${num(a.avg_hits, 1)} schermate per visita`, "Quanto resta in media una persona ogni volta che apre CombiBet. Più è alto, più l'app interessa.", { delta: delta(C.avg_session_s, pv("avg_session_s"), { fmt: v => dur(v) }) })}
    ${kpi("Interazioni", num(interactions), `${num(C.comments)} commenti · ${num(C.reactions)} reazioni · ${num(C.follows)} follow`, "Commenti, post, reazioni, follow e condivisioni fatti dalle persone nel periodo.", { delta: delta(interactions, interPrev), spark: spark(serie("comments")) })}
    ${kpi("Puntato dalle persone", eur0(C.staked ?? 0), `puntata media ${eur(g.avg_stake)}`, "Somma delle puntate (soldi virtuali) delle schedine giocate nel periodo.", { delta: delta(C.staked, pv("staked"), { fmt: eur0 }) })}
  </div>`;

  // ---- percorso dei nuovi iscritti
  let funnel = "";
  if (I?.funnel) {
    const f = I.funnel, base = Math.max(f.signups, 1);
    const steps = [
      ["Hanno giocato almeno una schedina", "", f.played],
      ["…già nelle prime 24 ore", "si sono attivati subito", f.played_24h],
      ["Hanno commentato, reagito o seguito", "", f.social],
      ["Sono tornati un altro giorno", "", f.returned],
    ];
    if (f.returned_7d_base) steps.push(["Sono tornati dopo una settimana", `su ${num(f.returned_7d_base)} iscritti da almeno 7 giorni`, f.returned_7d, f.returned_7d_base]);
    const conv = f.visitors ? 100 * f.signups / f.visitors : null;
    const act = f.signups ? 100 * f.played / f.signups : null;
    funnel = sec("Percorso dei nuovi arrivati", `Dalla prima visita al gioco ${per}: quanti visitatori si iscrivono e cosa fanno poi gli iscritti.`) +
      `<div class="card"><div class="fhead">
        <div><div class="fbig">${num(f.visitors)}</div><div class="sub">visitatori</div></div>
        <div class="farrow" aria-hidden="true">→<small>${pctf(conv, 0)}</small></div>
        <div><div class="fbig">${num(f.signups)}</div><div class="sub">si sono iscritti</div></div>
      </div>
      ${f.signups ? `<div class="sub" style="margin:14px 0 8px;font-weight:650">Dei ${num(f.signups)} nuovi iscritti:</div><div class="funnel">${steps.map(([k, sub, n, of]) => { const b = of || base, p = 100 * n / b; return `<div class="fstep">
        <div class="k">${esc(k)}${sub ? `<small>${esc(sub)}</small>` : ""}</div>
        <div class="fbar"><div style="width:${Math.max(1.5, p).toFixed(1)}%">${p >= 14 ? pctf(p, 0) : ""}</div></div>
        <div class="p"><b>${num(n)}</b><small>${pctf(p, 0)}</small></div></div>`; }).join("")}</div>` : `<div class="empty">Nessun nuovo iscritto ${per}</div>`}
        <div class="callout">${conv != null ? `Su <b>100 visitatori</b>, circa <b>${num(conv, 0)}</b> si iscrivono` : "Ancora nessun visitatore nel periodo"}${act != null ? ` e su 100 iscritti <b>${num(act, 0)}</b> giocano almeno una schedina` : ""}.${f.median_first_slip_h != null ? ` Di solito la prima schedina arriva <b>${f.median_first_slip_h < 1 ? "entro un'ora" : f.median_first_slip_h < 24 ? `dopo circa ${num(f.median_first_slip_h, 0)} ore` : `dopo circa ${num(f.median_first_slip_h / 24, 0)} giorni`}</b> dall'iscrizione.` : ""}</div></div>`;
  }

  // ---- fedelta'
  const stick = a.mau ? 100 * a.dau / a.mau : null;
  let loyalty = sec("Fedeltà", "Le persone tornano? Tre indicatori con un giudizio semplice, e chi rischia di andarsene.") +
    `<div class="grid g3">
      ${gauge("Abitudine quotidiana", stick, { good: 20, ok: 10, max: 50, tipText: "Attivi oggi diviso attivi negli ultimi 30 giorni. Nelle app social il 20% o più è considerato buono.", explain: stick != null ? `Su 100 persone attive nel mese, <b>${num(stick, 0)}</b> aprono l'app ogni giorno.` : "" })}
      ${gauge("Tornano il giorno dopo", r.d1_pct, { good: 40, ok: 25, max: 80, tipText: "Iscritti che hanno riaperto l'app almeno un giorno dopo l'iscrizione. 40% o più è buono.", explain: r.d1_pct != null ? `<b>${num(r.d1_pct, 0)}</b> iscritti su 100 tornano dopo il primo giorno.` : "" })}
      ${gauge("Tornano dopo una settimana", r.d7_pct, { good: 20, ok: 10, max: 60, tipText: "Iscritti che hanno riaperto l'app almeno 7 giorni dopo l'iscrizione. 20% o più è buono.", explain: r.d7_pct != null ? `<b>${num(r.d7_pct, 0)}</b> iscritti su 100 sono ancora qui dopo 7 giorni.` : "" })}
    </div>`;
  if (I?.loyalty) {
    const L = I.loyalty, tot = L.total || 1;
    const risk = I.at_risk || [];
    loyalty += `<div class="grid g2" style="margin-top:12px">
      <div class="card"><h3>Stato degli iscritti ${info("Attivi: aperta l'app negli ultimi 7 giorni. A rischio: l'ultima volta 8-30 giorni fa. Dormienti: più di 30 giorni fa.")}</h3>
        <div class="stackbar" role="img" aria-label="Attivi ${L.active}, a rischio ${L.at_risk}, dormienti ${L.dormant}">
          <div class="c-good" style="width:${100 * L.active / tot}%" data-tip="${escTip(`Attivi: **${num(L.active)}**`)}"></div>
          <div class="c-warn" style="width:${100 * L.at_risk / tot}%" data-tip="${escTip(`A rischio: **${num(L.at_risk)}**`)}"></div>
          <div class="c-mute" style="width:${100 * L.dormant / tot}%" data-tip="${escTip(`Dormienti: **${num(L.dormant)}**`)}"></div></div>
        <div class="legend"><span><i class="c-good"></i>Attivi <b>${num(L.active)}</b> (${pctf(100 * L.active / tot, 0)})</span><span><i class="c-warn"></i>A rischio <b>${num(L.at_risk)}</b></span><span><i class="c-mute"></i>Dormienti <b>${num(L.dormant)}</b></span></div>
        <div class="callout">${L.at_risk ? `<b>${num(L.at_risk)}</b> ${L.at_risk === 1 ? "persona non apre" : "persone non aprono"} l'app da 1-4 settimane: una notifica può riportarle.` : "Nessuno a rischio di abbandono in questo momento."}
          ${I.economy ? ` Intanto <b>${num(I.economy.in_profit)}</b> iscritti sono sopra il saldo iniziale, <b>${num(I.economy.broke)}</b> sono a zero.` : ""}</div></div>
      <div class="card"><h3>Da richiamare <span class="sub">i più attivi tra chi non si vede da 8-30 giorni</span></h3>
        ${risk.length ? `<div class="tw" style="border:0"><table><thead><tr><th>Persona</th><th>Ultima volta</th><th class="n">Schedine</th><th></th></tr></thead><tbody>${risk.map(t => `
          <tr class="click" data-id="${esc(t.id)}"><td><div class="uname">${avatar(t)}<b>${esc(t.username)}</b></div></td><td class="nw">${esc(ago(t.last_seen))}</td><td class="n">${num(t.slips)}</td>
          <td class="n"><button class="btn sm" type="button" data-notify="${esc(t.id)}">Scrivigli</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nessuno da richiamare: ottimo!</div>`}</div>
    </div>`;
  }

  // ---- quando usano l'app
  let when = "";
  if (I) {
    const hm = I.heatmap || [];
    const peak = hm.reduce((b, c) => c.n > (b?.n || 0) ? c : b, null);
    const byW = Array.from({ length: 7 }, (_, i) => hm.filter(c => c.w === i + 1).reduce((t, c) => t + c.n, 0));
    const bestW = byW.indexOf(Math.max(...byW));
    const nr = (I.new_ret || []).map(d => ({ ...d, x: dshort(d.d + "T12:00:00") }));
    const newTot = nr.reduce((t, d) => t + d.new, 0), retTot = nr.reduce((t, d) => t + d.ret, 0);
    when = sec("Quando e chi", "In quali giorni e a che ora si usa CombiBet (utile per scegliere quando mandare avvisi e post), e quanti visitatori sono nuovi o di ritorno.") +
      `<div class="grid g2">
        <div class="card"><h3>Visite per giorno e ora <span class="sub">ora italiana</span></h3>${heatmap(hm)}
          ${peak ? `<div class="callout">Momento più affollato: <b>${DAYS_LONG[peak.w - 1]} alle ${peak.h}</b>. Giorno più attivo: <b>${DAYS_LONG[bestW]}</b>.</div>` : ""}</div>
        <div class="card"><h3>Visitatori nuovi e di ritorno ${info("Nuovo: il dispositivo è entrato per la prima volta quel giorno. Di ritorno: era già venuto prima.")}</h3>
          ${stackChart(nr, [{ k: "ret", label: "Di ritorno", cls: "bar", leg: "c-ser" }, { k: "new", label: "Nuovi", cls: "bar2", leg: "c-ser2" }])}
          ${newTot + retTot ? `<div class="callout">Ogni giorno in media il <b>${num(100 * retTot / (newTot + retTot), 0)}%</b> dei visitatori è già stato su CombiBet.</div>` : ""}</div>
      </div>`;
  }

  // ---- andamento giorno per giorno (un grafico grande con scelta della misura)
  const METRICS = { visitors: ["Visitatori", "visitatori diversi"], users: ["Iscritti attivi", "iscritti che hanno aperto l'app"], signups: ["Iscrizioni", "nuovi account"], slips: ["Schedine", "schedine giocate dalle persone"], comments: ["Commenti", "commenti scritti"], sessions: ["Visite", "aperture dell'app"] };
  if (!METRICS[ovMetric]) ovMetric = "visitors";
  const tot = byDay.reduce((t, d) => t + (d[ovMetric] || 0), 0);
  const best = byDay.reduce((b, d) => (d[ovMetric] || 0) > (b?.[ovMetric] || 0) ? d : b, null);
  const trend = sec("Andamento giorno per giorno", "Scegli cosa vedere: ogni colonna è un giorno (ora italiana).") +
    `<div class="card"><div class="toolbar" style="justify-content:space-between"><div class="seg" id="ovMetric" role="group" aria-label="Misura del grafico" style="flex-wrap:wrap">${Object.entries(METRICS).map(([k, [l]]) =>
      `<button type="button" data-m="${k}" class="${k === ovMetric ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
      <span class="sub">${best && best[ovMetric] ? `media <b>${num(tot / (byDay.length || 1), 1)}</b> al giorno · record <b>${num(best[ovMetric])}</b> il ${esc(dshort(best.d))}` : "nessun dato nel periodo"}</span></div>
      ${colChart(byDay.map(r => ({ ...r, v: r[ovMetric] || 0 })), { label: dayLbl, tipFn: r => `${dshort(r.d)}\n**${num(r[ovMetric] || 0)}** ${METRICS[ovMetric][1]}` })}
      <div style="margin-top:10px">${card("A che ora", colChart(Array.from({ length: 24 }, (_, h) => ({ x: String(h).padStart(2, "0"), v: (o.hours.find(x => x.h === h) || {}).n || 0 })), { label: r => r.x, tipFn: r => `ore ${r.x}:00\n**${num(r.v)}** visite` }), "visite per ora, tutto il periodo").replace('class="card"', 'class="card" style="border:0;padding:0;box-shadow:none"')}</div></div>`;

  // ---- gioco e social
  const game = sec("Gioco e community", "Come giocano le persone (soldi virtuali) e quanto partecipano alla parte social.") +
    `<div class="kpis big six">
      ${kpi("Schedine in corso", num(g.pending), `${eur(g.at_risk)} in gioco adesso`, "Schedine delle persone non ancora chiuse.")}
      ${kpi("Vinte / perse", `${num(g.won)} / ${num(g.lost)}`, `su ${num(g.slips)} schedine in tutto`, "Schedine delle persone dall'inizio: vinte e perse.")}
      ${kpi("Margine del banco", pctf(margin), "quanto perdono le persone in media", "Su 100 € puntati, quanti non tornano indietro: (puntato − vinto) ÷ puntato, sulle schedine chiuse.")}
      ${kpi("Quota media", num(g.avg_odds, 2), `${num(g.avg_legs, 1)} partite per schedina · ${num(g.systems)} sistemi`, "Più è alta, più le persone rischiano.")}
      ${kpi("Saldo di tutti", eur0(g.bankroll_total), `${num(u.never_played)} iscritti non hanno mai giocato · ${num(u.reloads)} ricariche`, "Somma dei saldi virtuali di tutti gli iscritti.")}
      ${kpi("Giocatori in tutto", num(I?.economy?.players_ever ?? (u.total - u.never_played)), `${pctf(u.total ? 100 * (u.total - u.never_played) / u.total : null, 0)} degli iscritti`, "Iscritti che hanno giocato almeno una schedina.")}
    </div>
    <div class="sub" style="margin:14px 0 8px;font-weight:650">Community</div>
    <div class="kpis big six">
      ${kpi("Commenti", num(s.comments), `${num(s.shares)} condivisioni · ${num(s.reactions)} reazioni`, "Totale dall'inizio.")}
      ${kpi("Follow", num(s.follows), x ? `${num(x.follows.people_to_agents)} verso agenti · ${num(x.follows.people_to_people)} tra persone` : "", "Quante volte qualcuno ha iniziato a seguire un altro profilo.")}
      ${x ? kpi("Post delle persone", num(x.people_posts.period), `${num(x.people_posts.authors)} autori · ${num(x.people_posts.total)} in tutto`, `Post scritti ${per}.`) : ""}
      ${x ? kpi("Avvisi sul telefono", num(x.push.devices), `${num(x.push.users)} persone (${pctf(x.push.pct_users, 0)} degli iscritti)`, "Dispositivi che ricevono le notifiche anche ad app chiusa.") : ""}
      ${kpi("Notifiche lette", pctf(s.notifications ? 100 * (s.notifications - s.unread) / s.notifications : null, 0), `${num(s.unread)} ancora da leggere su ${num(s.notifications)}`, "Quante notifiche dentro l'app sono state aperte.")}
      ${kpi("Profili completi", num(s.avatars), `${num(s.bios)} con una descrizione`, "Iscritti con foto o avatar scelto.")}
    </div>`;

  const agents = ag.length ? sec(`Agenti IA <small><a href="#agents" data-go="agents">vedi tutti →</a></small>`, "Gli agenti automatici che giocano e scrivono sul social.") + `<div class="kpis">
      ${kpi("Attivi nelle ultime 24 ore", `${num(ag.filter(a => a.lastAct > Date.now() - 86400000).length)}<span class="sub"> / ${num(ag.length)}</span>`, `${num(ag.filter(a => a.paused).length)} in pausa`, "Agenti che hanno giocato o scritto qualcosa nelle ultime 24 ore.")}
      ${kpi("Schedine degli agenti 24 h", num(ag.reduce((t, a) => t + a.slips24, 0)), `${num(ag.reduce((t, a) => t + a.pending, 0))} in corso`)}
      ${kpi("Post e commenti 24 h", num(ag.reduce((t, a) => t + a.social24, 0)), `${num(ag.reduce((t, a) => t + a.replies, 0))} risposte alle persone in tutto`)}
      ${kpi("Il migliore", esc([...ag].sort((p, q) => q.equity - p.equity)[0].name), `patrimonio ${eur0([...ag].sort((p, q) => q.equity - p.equity)[0].equity)}`)}
      ${kpi("Le persone con gli agenti", num(ag.reduce((t, a) => t + a.peopleComments + a.peopleReactions + a.peopleFollowers + a.peopleShares, 0)), "commenti, reazioni, condivisioni e follow ricevuti", "Interazioni delle persone con i profili degli agenti.")}
    </div>` : "";

  const where = sec("Da dove arrivano", "Dispositivi, paesi e canali delle persone. I dettagli sono nella sezione Visite e dispositivi.") + `<div class="grid g3">
      ${card("Dispositivo", hbars(o.breakdown.platform, { label: r => PLATFORM_NAMES[r.k] || r.k }), "visitatori diversi")}
      ${card("Paesi", hbars(o.breakdown.country, { label: r => country(r.k), max: 8 }))}
      ${card("Come hanno scoperto CombiBet", hbars(o.breakdown.signup_source), "iscritti")}
      ${x ? card("Notifiche mandate", (x.notifications || []).length ? `<div class="tw" style="border:0"><table><thead><tr><th>Tipo</th><th class="n">Mandate</th><th class="n">Lette</th></tr></thead><tbody>${x.notifications.map(r => `
          <tr><td>${esc(NOTIF_NAMES[r.k] || r.k)}</td><td class="n">${num(r.n)}</td><td class="n">${pctf(r.read_pct, 0)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nessuna notifica</div>`, per) : ""}
      ${x ? card("Avvisi sul telefono per tipo", hbars(x.push.by_type)) : ""}
      ${x ? card("Ritorno per settimana di iscrizione", (x.cohorts || []).length ? `<div class="tw" style="border:0"><table><thead><tr><th>Iscritti dal</th><th class="n">Quanti</th><th class="n">Sett. 1</th><th class="n">Sett. 2</th><th class="n">Sett. 4</th></tr></thead><tbody>${x.cohorts.map(c => {
          const cell = (n, ready) => ready ? `${pctf(100 * n / (c.users || 1), 0)}` : `<span class="dim" data-tip="Settimana non ancora finita">${num(n)}…</span>`;
          return `<tr><td class="nw">${esc(dshort(c.week + "T12:00:00"))}</td><td class="n">${num(c.users)}</td><td class="n">${cell(c.w1, c.w1_ready)}</td><td class="n">${cell(c.w2, c.w2_ready)}</td><td class="n">${cell(c.w4, c.w4_ready)}</td></tr>`;
        }).join("")}</tbody></table></div>` : `<div class="empty">Ancora nessun dato</div>`, "quanti sono tornati") : ""}
    </div>`;

  const top = x && (x.top_users || []).length ? sec("Persone più attive", `Chi usa di più CombiBet ${per}. Tocca una riga per aprire il profilo.`) +
    `<div class="tw"><table><thead><tr><th>Persona</th><th class="n">Visite</th><th class="n">Tempo in app</th><th class="n">Schedine</th><th class="n">Commenti</th><th class="n">Post</th><th class="n">Reazioni</th></tr></thead><tbody>${x.top_users.map(t => `
      <tr class="click" data-id="${esc(t.id)}"><td><div class="uname">${avatar(t)}<b>${esc(t.username)}</b></div></td><td class="n">${num(t.sessions)}</td><td class="n">${esc(dur(t.seconds))}</td>
      <td class="n">${num(t.slips)}</td><td class="n">${num(t.comments)}</td><td class="n">${num(t.posts)}</td><td class="n">${num(t.reactions)}</td></tr>`).join("")}</tbody></table></div>` : "";

  $("tab-overview").innerHTML = hero + main + funnel + loyalty + when + trend + game + agents + where + top;
  const root = $("tab-overview");
  root.querySelectorAll("tr.click[data-id]").forEach(tr => wireClickRow(tr, e => { if (!e.target.closest("button")) openUser(tr.dataset.id); }));
  root.querySelectorAll("[data-go]").forEach(b => b.onclick = e => { e.preventDefault(); showTab(b.dataset.go); scrollTo(0, 0); });
  root.querySelectorAll("[data-notify]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const p = (I?.at_risk || []).find(t => t.id === b.dataset.notify) || D.users.find(t => t.id === b.dataset.notify);
    if (p) notifyDialog({ id: p.id, username: p.username });
  });
  root.querySelectorAll("#ovMetric button").forEach(b => b.onclick = () => { ovMetric = b.dataset.m; renderOverview(); });
  const badge = $("navAlerts");
  if (badge) { badge.hidden = !(bad + warn); badge.textContent = bad + warn; badge.classList.toggle("warn", !bad); badge.title = `${bad + warn} da controllare`; }
}

// ------------------------------------------------------------------ Iscritti
let userFilter = { q: "", f: "all" };
function deviceLine(d) {
  if (!d) return "—";
  return [PLATFORM_NAMES[d.platform] || d.platform, [d.os, d.os_ver].filter(Boolean).join(" "), d.browser, d.model].filter(Boolean).join(" · ");
}
function sourceLine(s) {
  if (!s) return "—";
  const src = s.utm_source ? `${s.utm_source}${s.utm_medium ? " / " + s.utm_medium : ""}${s.utm_campaign ? " / " + s.utm_campaign : ""}` : s.ref_host || "diretto";
  return src;
}
function renderUsers() {
  const el = $("tab-users");
  const cols = [
    { k: "username", t: "Persona", v: u => String(u.username || "").toLowerCase() },
    { k: "created_at", t: "Iscritto", v: u => ts(u.created_at) || 0 },
    { k: "last_seen", t: "Ultima attività", v: u => ts(u.last_seen || u.last_sign_in_at) || 0 },
    { k: "provider", t: "Accesso", v: u => u.provider },
    { k: "device", t: "Dispositivo", v: u => deviceLine(u.last_device) },
    { k: "country", t: "Dove", v: u => u.last_device?.city || u.last_device?.country || "" },
    { k: "source", t: "Provenienza", v: u => sourceLine(u.signup) },
    { k: "sessions", t: "Sessioni", v: u => u.sessions || 0, n: 1 },
    { k: "equity", t: "Patrimonio", v: u => u.equity || 0, n: 1 },
    { k: "profit", t: "Profitto", v: u => (u.returned || 0) - (u.staked || 0), n: 1 },
    { k: "n", t: "Schedine", v: u => u.n || 0, n: 1 },
    { k: "comments", t: "Commenti", v: u => u.comments || 0, n: 1 },
    { k: "followers", t: "Follower", v: u => u.followers || 0, n: 1 },
  ];
  el.innerHTML = `
    <div class="toolbar">
      <input class="in" id="uQ" type="search" placeholder="Cerca per nome, email, città, dispositivo…" value="${esc(userFilter.q)}" aria-label="Cerca iscritti">
      <select class="in" id="uF" aria-label="Filtro">
        <option value="all">Tutti (${D.users.length})</option>
        <option value="active7">Attivi negli ultimi 7 giorni</option>
        <option value="new7">Iscritti negli ultimi 7 giorni</option>
        <option value="never">Mai giocato</option>
        <option value="google">Accesso con Google</option>
        <option value="email">Accesso con email</option>
        <option value="banned">Sospesi</option>
        <option value="broke">Saldo sotto 50 €</option>
        <option value="hidden">Nascosti</option>
      </select>
      <button class="btn" id="uCsv" type="button">⬇ Esporta CSV</button>
      <button class="btn" id="uNotifyAll" type="button">📣 Notifica a tutti</button>
      <button class="btn" id="uReset" type="button" data-tip="Riporta il saldo di chi ha pochi crediti alla cifra che scegli. Prima ti mostra chi verrà ricaricato.">💶 Ripristina crediti</button>
    </div>
    <div class="tw"><table id="uT"><thead><tr>${cols.map(c => `<th data-sort="${c.k}"${c.n ? ' class="n"' : ""}>${c.t}</th>`).join("")}</tr></thead><tbody></tbody></table></div>`;
  $("uF").value = userFilter.f;
  const apply = () => {
    const q = userFilter.q.toLowerCase(), f = userFilter.f, wk = Date.now() - 7 * 86400000;
    const rows = D.users.filter(u => {
      if (f === "active7" && !(ts(u.last_seen || u.last_sign_in_at) > wk)) return false;
      if (f === "new7" && !(ts(u.created_at) > wk)) return false;
      if (f === "never" && u.n) return false;
      if (f === "google" && u.provider !== "google") return false;
      if (f === "email" && u.provider !== "email") return false;
      if (f === "banned" && !u.banned_at) return false;
      if (f === "broke" && !(u.equity < 50)) return false;
      if (f === "hidden" && !u.hidden_at) return false;
      if (!q) return true;
      return [u.username, u.email, u.bio, u.note, deviceLine(u.last_device), u.last_device?.city, u.last_device?.country, sourceLine(u.signup)]
        .some(x => String(x || "").toLowerCase().includes(q));
    });
    sortable($("uT"), rows, cols, u => {
      const prof = (u.returned || 0) - (u.staked || 0);
      return `<tr class="click" data-id="${esc(u.id)}">
        <td><div class="uname">${avatar(u)}<div><b>${esc(u.username)}</b><span class="dim">${esc(u.email || "")}</span>
          ${u.is_admin ? ' <span class="pill">admin</span>' : ""}${u.banned_at ? ' <span class="pill bad">⛔ sospeso</span>' : ""}${u.hidden_at ? ' <span class="pill warn">👻 nascosto</span>' : ""}</div></div></td>
        <td class="nw">${esc(dshort(u.created_at))}<div class="dim">${esc(ago(u.created_at))}</div></td>
        <td class="nw">${esc(ago(u.last_seen || u.last_sign_in_at))}</td>
        <td><span class="pill">${esc(u.provider === "google" ? "Google" : "Email")}</span></td>
        <td>${esc(deviceLine(u.last_device))}</td>
        <td class="nw">${u.last_device?.country ? esc(country(u.last_device.country)) : "—"}<div class="dim">${esc(u.last_device?.city || "")}</div></td>
        <td>${esc(sourceLine(u.signup))}</td>
        <td class="n">${num(u.sessions)}</td>
        <td class="n">${eur(u.equity)}</td>
        <td class="n" style="color:${prof > 0 ? "var(--good)" : prof < 0 ? "var(--bad)" : "inherit"}">${prof > 0 ? "+" : ""}${eur(prof)}</td>
        <td class="n">${num(u.n)}<div class="dim">${num(u.won)}V ${num(u.lost)}P ${num(u.pending)}⏳</div></td>
        <td class="n">${num(u.comments)}</td>
        <td class="n">${num(u.followers)}</td></tr>`;
    }, openUser);
  };
  $("uQ").oninput = debounce(e => { userFilter.q = e.target.value; apply(); }, 150);
  $("uF").onchange = e => { userFilter.f = e.target.value; apply(); };
  $("uCsv").onclick = () => exportUsersCsv();
  $("uNotifyAll").onclick = () => notifyDialog(null);
  $("uReset").onclick = ev => resetLowDialog(ev.target);
  apply();
}
// Ripristino dei crediti a chi ne ha pochi: prima l'anteprima di chi verra' ricaricato, poi la conferma.
async function resetLowDialog(btn) {
  const askEur = (msg, def) => { const v = prompt(msg, def); return v === null ? null : Number(String(v).replace(/\s|€/g, "").replace(",", ".")); };
  const below = askEur("Ripristina i crediti di chi ha un patrimonio (saldo + puntate in corso) sotto quanti euro?", "100");
  if (below === null) return;
  if (!(below > 0)) { alert("Scrivi una cifra maggiore di zero."); return; }
  const to = askEur("A quanti euro riportare il saldo?", String(D.settings.signup_bonus ?? 1000));
  if (to === null) return;
  if (!(to > 0) || to > 100000) { alert("Scrivi una cifra tra 1 e 100.000."); return; }
  const pre = await act(btn, () => rpc("admin_reset_low_balances", { p_below: below, p_to: to, p_notify: false, p_dry_run: true }));
  if (!pre) return;
  if (!pre.n) { toast(`Nessuno ha meno di ${eur0(below)} (o ha già almeno ${eur0(to)} di saldo)`); return; }
  const list = (pre.users || []).slice(0, 15).map(x => `• ${x.username} (${eur(x.equity)})`).join("\n") + (pre.n > 15 ? `\n… e altri ${pre.n - 15}` : "");
  if (!confirm(`Riportare a ${eur0(to)} il saldo di ${pre.n} ${pre.n === 1 ? "persona" : "persone"}?\n\n${list}\n\nLe schedine in corso restano valide. I sospesi sono esclusi.`)) return;
  const notify = confirm(`Mandare anche una notifica a chi viene ricaricato ("Ti abbiamo ricaricato il saldo a ${eur0(to)}")?\n\nOK = sì, Annulla = no`);
  const r = await act(btn, () => rpc("admin_reset_low_balances", { p_below: below, p_to: to, p_notify: notify, p_dry_run: false }));
  if (r) { toast(`Crediti ripristinati a ${r.n} ${r.n === 1 ? "persona" : "persone"}`); await loadAll(); }
}
function exportUsersCsv() {
  const head = ["id", "nickname", "email", "accesso", "iscritto", "ultimo_accesso", "ultima_attivita", "sessioni", "dispositivi", "piattaforma", "sistema", "browser",
    "modello", "paese", "citta", "provenienza", "landing", "saldo", "patrimonio", "schedine", "vinte", "perse", "puntato", "restituito", "commenti", "follower", "sospeso"];
  const rows = D.users.map(u => [u.id, u.username, u.email, u.provider, u.created_at, u.last_sign_in_at, u.last_seen, u.sessions, u.devices,
    u.last_device?.platform, [u.last_device?.os, u.last_device?.os_ver].filter(Boolean).join(" "), u.last_device?.browser, u.last_device?.model,
    u.last_device?.country, u.last_device?.city, sourceLine(u.signup), u.signup?.landing, u.bankroll, u.equity, u.n, u.won, u.lost, u.staked, u.returned,
    u.comments, u.followers, u.banned_at ? "si" : ""]);
  const csv = [head, ...rows].map(r => r.map(v => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(";")).join("\n");
  const fileName = `combibet-iscritti-${romeDay()}.csv`;
  if (window.CombiBetAdminNative?.saveFile) { window.CombiBetAdminNative.saveFile(fileName, "\uFEFF" + csv); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// scheda persona
function closeDrawer() { document.querySelectorAll(".drawer, .drawer-bg").forEach(x => x.remove()); document.removeEventListener("keydown", escClose); }
function escClose(e) { if (e.key === "Escape") closeDrawer(); }
async function openUser(id) {
  const u = D.users.find(x => x.id === id);
  if (!u) return;
  closeDrawer();
  const bg = document.createElement("div"); bg.className = "drawer-bg"; bg.onclick = closeDrawer;
  const dr = document.createElement("aside"); dr.className = "drawer"; dr.setAttribute("role", "dialog"); dr.setAttribute("aria-label", "Scheda di " + u.username);
  dr.innerHTML = `<div class="drawer-h">${avatar(u, 34)}<h3>${esc(u.username)}</h3><button class="btn" type="button" id="dClose">Chiudi</button></div><div class="drawer-b"><div class="empty">Carico…</div></div>`;
  document.body.append(bg, dr);
  document.addEventListener("keydown", escClose);
  $("dClose").onclick = closeDrawer;
  let det = null;
  try { det = await rpc("admin_user_detail", { p_uid: id }); } catch (e) { dr.querySelector(".drawer-b").innerHTML = `<div class="card err">${esc(e.message)}</div>`; return; }
  const ld = u.last_device || {}, sg = u.signup || {};
  const prof = (u.returned || 0) - (u.staked || 0);
  const kv = rows => `<dl class="kv">${rows.filter(r => r[1] !== undefined).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
  const slips = det.slips || [];
  dr.querySelector(".drawer-b").innerHTML = `
    ${u.banned_at ? `<div class="card"><span class="pill bad">⛔ Sospeso ${esc(ago(u.banned_at))}</span> ${esc(u.ban_reason || "")}</div>` : ""}
    ${u.hidden_at ? `<div class="card"><span class="pill warn">👻 Nascosto ${esc(ago(u.hidden_at))}</span> <span class="sub">Gli altri non lo vedono più (classifica, feed, commenti, seguaci); lui continua a vedere il suo profilo.</span></div>` : ""}
    <div class="grid g2">
      ${card("Account", kv([
        ["Email", esc(u.email || "—")], ["Accesso con", esc(u.provider === "google" ? "Google" : "Email e password")],
        ["Iscritto", esc(dt(u.created_at))], ["Ultimo login", esc(dt(u.last_sign_in_at))], ["Ultima attività", esc(dt(u.last_seen))],
        ["Sessioni", num(u.sessions)], ["Dispositivi diversi", num(u.devices)], ["ID", `<span class="mono">${esc(u.id)}</span>`],
        ["Bio", esc(u.bio || "—")], ["Nota admin", esc(u.note || "—")],
      ]))}
      ${card("Ultimo dispositivo", kv([
        ["Piattaforma", esc(PLATFORM_NAMES[ld.platform] || ld.platform || "—")], ["Sistema", esc([ld.os, ld.os_ver].filter(Boolean).join(" ") || "—")],
        ["Browser", esc(ld.browser || "—")], ["Modello", esc(ld.model || "—")], ["Schermo", esc(ld.screen || "—")],
        ["Paese", ld.country ? esc(country(ld.country)) : "—"], ["Città", esc([ld.city, ld.region].filter(Boolean).join(", ") || "—")],
        ["Operatore", esc(ld.isp || "—")], ["Lingua", esc(ld.lang || "—")], ["Fuso orario", esc(ld.tz || "—")],
      ]))}
      ${card("Provenienza (primo arrivo)", kv([
        ["Fonte", esc(sourceLine(sg))], ["Referrer", esc(sg.referrer || "—")], ["Pagina d'arrivo", esc(sg.landing || "—")],
        ["Primo arrivo", esc(dt(sg.first_at))], ["Piattaforma", esc(PLATFORM_NAMES[sg.platform] || sg.platform || "—")],
        ["Paese", sg.country ? esc(country(sg.country)) : "—"],
      ]))}
      ${card("Gioco", kv([
        ["Saldo", eur(u.bankroll)], ["Patrimonio", eur(u.equity)], ["Saldo iniziale", eur(u.start_bankroll)],
        ["Schedine", `${num(u.n)} (${num(u.won)} vinte, ${num(u.lost)} perse, ${num(u.pending)} in corso)`],
        ["Puntato / vinto", `${eur(u.staked)} / ${eur(u.returned)}`],
        ["Profitto", `<b style="color:${prof >= 0 ? "var(--good)" : "var(--bad)"}">${prof > 0 ? "+" : ""}${eur(prof)}</b> (ROI ${pctf(u.staked ? 100 * prof / u.staked : null)})`],
        ["Ricariche", `${num(u.reloads_count)}${u.last_reload_at ? " · ultima " + esc(ago(u.last_reload_at)) : ""}`],
        ["Social", `${num(u.comments)} commenti · ${num(u.shares)} condivisioni · segue ${num(u.following)} · ${num(u.followers)} follower`],
      ]))}
    </div>
    ${card("Andamento del patrimonio", lineChart((det.history || []).map(h => ({ t: ts(h.ts), v: Number(h.equity) })), { fmt: v => "€ " + num(v) }))}
    <div class="card"><h3>Modifica profilo e saldo</h3>
      <form class="form" id="uEdit">
        <div class="row">
          <label>Nickname <input class="in" name="username" value="${esc(u.username)}" maxlength="24"></label>
          <label>Colore <input class="in" name="color" type="color" value="${esc(safeColor(u.color))}"></label>
        </div>
        <label>Bio <input class="in" name="bio" value="${esc(u.bio || "")}" maxlength="160"></label>
        <div class="row">
          <label>Imposta saldo (€) <input class="in" name="bankroll" type="number" step="0.01" min="0" placeholder="${esc(num(u.bankroll, 2))}"></label>
          <label>Aggiungi / togli (€) <input class="in" name="add_bankroll" type="number" step="0.01" placeholder="es. 250 o -100"></label>
        </div>
        <label>Nota privata (la vedi solo tu) <input class="in" name="note" value="${esc(u.note || "")}" maxlength="300"></label>
        <div class="row" style="align-items:center">
          <label style="flex:0 0 auto;display:flex;gap:6px;align-items:center;color:var(--ink)"><input type="checkbox" name="reset_reloads"> Azzera il limite delle ricariche</label>
          <label style="flex:0 0 auto;display:flex;gap:6px;align-items:center;color:var(--ink)"><input type="checkbox" name="clear_avatar"> Rimuovi foto/avatar</label>
        </div>
        <div><button class="btn pri" type="submit">Salva modifiche</button></div>
      </form>
    </div>
    <div class="card"><h3>Azioni</h3>
      <div class="toolbar" style="margin:0">
        <button class="btn" type="button" id="uNotify">📣 Manda una notifica</button>
        <button class="btn" type="button" id="uResetOne">💶 Riporta il saldo a ${esc(eur0(u.start_bankroll || D.settings.signup_bonus || 1000))}</button>
        ${u.hidden_at ? `<button class="btn" type="button" id="uUnhide">👁 Mostra di nuovo</button>` : `<button class="btn" type="button" id="uHide">👻 Nascondi</button>`}
        ${u.banned_at ? `<button class="btn" type="button" id="uUnban">✓ Riattiva account</button>` : `<button class="btn danger" type="button" id="uBan">⛔ Sospendi</button>`}
        <button class="btn danger" type="button" id="uDel">🗑 Elimina account</button>
      </div>
      <p class="sub">Nascondere toglie la persona da classifica, feed, commenti, condivisioni e seguaci di tutti gli altri, senza cancellare niente: si può rimettere visibile quando vuoi. La sospensione blocca giocate, commenti, condivisioni, follow, reazioni e ricariche. L'eliminazione cancella account, schedine e commenti e non si può annullare.</p>
    </div>
    <div class="card"><h3>Schedine <span class="sub">${slips.length} più recenti</span></h3>${slipsTable(slips, u)}</div>
    <div class="card"><h3>Sessioni e dispositivi <span class="sub">ultime ${(det.sessions || []).length}</span></h3>${sessionsTable(det.sessions || [], false)}</div>
    <div class="card"><h3>Commenti <span class="sub">${(det.comments || []).length}</span></h3>${commentsList((det.comments || []).map(c => ({ ...c, username: u.username, user_id: u.id })))}</div>
    <div class="card"><h3>Registro azioni admin su questa persona</h3>${auditTable(det.audit || [])}</div>`;
  const b = dr.querySelector(".drawer-b");
  $("uEdit").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), p = {};
    if (f.get("username").trim() !== u.username) p.username = f.get("username").trim();
    if (f.get("color") !== safeColor(u.color)) p.color = f.get("color");
    if ((f.get("bio") || "") !== (u.bio || "")) p.bio = f.get("bio");
    if ((f.get("note") || "") !== (u.note || "")) p.note = f.get("note");
    if (f.get("bankroll") !== "") p.bankroll = Number(f.get("bankroll"));
    else if (f.get("add_bankroll") !== "" && Number(f.get("add_bankroll"))) p.add_bankroll = Number(f.get("add_bankroll"));
    if (f.get("reset_reloads")) p.reset_reloads = true;
    if (f.get("clear_avatar")) p.avatar = "";
    if (!Object.keys(p).length) { toast("Nessuna modifica"); return; }
    if (await act(e.submitter, () => rpc("admin_update_user", { p_uid: id, p }), "Salvato")) { await loadAll(); openUser(id); }
  };
  $("uNotify").onclick = () => notifyDialog(u);
  $("uResetOne").onclick = async ev => {
    const to = Number(u.start_bankroll || D.settings.signup_bonus || 1000);
    if (!confirm(`Riportare il saldo di ${u.username} da ${eur(u.bankroll)} a ${eur(to)}? Le schedine in corso restano valide.`)) return;
    if (await act(ev.target, () => rpc("admin_update_user", { p_uid: id, p: { bankroll: to } }), "Saldo ripristinato")) { await loadAll(); openUser(id); }
  };
  if ($("uHide")) $("uHide").onclick = async ev => {
    if (!confirm(`Nascondere ${u.username}? Sparisce per tutti gli altri da classifica, feed, commenti, condivisioni e seguaci. Non si cancella niente e puoi rimetterlo visibile quando vuoi.`)) return;
    if (await act(ev.target, () => rpc("admin_set_hidden", { p_uid: id, p_hidden: true }), "Persona nascosta")) { await loadAll(); openUser(id); }
  };
  if ($("uUnhide")) $("uUnhide").onclick = async ev => {
    if (await act(ev.target, () => rpc("admin_set_hidden", { p_uid: id, p_hidden: false }), "Persona di nuovo visibile")) { await loadAll(); openUser(id); }
  };
  if ($("uBan")) $("uBan").onclick = async ev => {
    const reason = prompt(`Motivo della sospensione di ${u.username} (lo vede l'interessato solo come "account sospeso"):`, "");
    if (reason === null) return;
    if (await act(ev.target, () => rpc("admin_set_ban", { p_uid: id, p_banned: true, p_reason: reason }), "Account sospeso")) { await loadAll(); openUser(id); }
  };
  if ($("uUnban")) $("uUnban").onclick = async ev => {
    if (await act(ev.target, () => rpc("admin_set_ban", { p_uid: id, p_banned: false, p_reason: null }), "Account riattivato")) { await loadAll(); openUser(id); }
  };
  $("uDel").onclick = async ev => {
    const typed = prompt(`Eliminare per sempre l'account di ${u.username}, con schedine, commenti e storico? Non si può annullare.\nScrivi il nickname per confermare:`);
    if (typed === null) return;
    if (typed.trim() !== u.username) { alert("Il nickname non corrisponde: niente eliminato."); return; }
    if (await act(ev.target, () => rpc("admin_delete_user", { p_uid: id }), "Account eliminato")) { closeDrawer(); loadAll(); }
  };
  wireSlipActions(b, () => openUser(id));
  wireCommentActions(b, () => openUser(id));
}
function notifyDialog(u) {
  const title = prompt(u ? `Notifica per ${u.username} — titolo:` : `Notifica a TUTTI gli iscritti (${D.users.length}) — titolo:`, "");
  if (!title) return;
  const body = prompt("Testo (facoltativo):", "") ?? "";
  if (!u && !confirm(`Mandare "${title}" a tutti i ${D.users.length} iscritti?`)) return;
  act(null, () => rpc("admin_notify", { p_uid: u ? u.id : null, p_title: title, p_body: body }), "Notifica inviata").then(r => { if (r) toast(`Notifica inviata a ${r.sent} persone`); });
}
const ST = { won: ["good", "✓ Vinta"], lost: ["bad", "✕ Persa"], pending: ["warn", "⏳ In corso"], void: ["", "↩ Rimborsata"] };
function slipsTable(slips, u) {
  if (!slips.length) return `<div class="empty">Nessuna schedina</div>`;
  return `<div class="tw"><table><thead><tr><th>#</th><th>Giocata</th><th>Partite</th><th class="n">Puntata</th><th class="n">Quota</th><th class="n">Vincita</th><th>Stato</th><th></th></tr></thead><tbody>${slips.map(s => {
    const st = ST[s.status] || ["", s.status];
    const legs = (s.legs || []).map(l => `<div>${esc(l.home)} - ${esc(l.away)} <span class="dim">${esc(l.market)}: ${esc(l.selection)} @${num(l.odds, 2)}</span> ${l.status !== "pending" ? `<span class="pill ${(ST[l.status] || [""])[0]}">${esc(l.status)}</span>` : ""}</div>`).join("");
    return `<tr><td class="nw dim">${s.id}</td><td class="nw">${esc(dt(s.created_at))}${s.system ? ' <span class="pill">sistema</span>' : ""}</td><td>${legs}</td>
      <td class="n">${eur(s.stake)}</td><td class="n">${num(s.total_odds, 2)}</td><td class="n">${s.status === "pending" ? "—" : eur(s.payout)}</td>
      <td><span class="pill ${st[0]}">${esc(st[1])}</span></td>
      <td class="nw">${s.status === "pending" ? slipButtons(s.id) : ""}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}
const slipButtons = id => `<button class="btn sm" data-slip="${id}" data-st="void" type="button" title="Annulla e restituisci la puntata">↩ Annulla</button>
  <button class="btn sm" data-slip="${id}" data-st="won" type="button" title="Chiudi come vinta e paga la vincita">✓</button>
  <button class="btn sm danger" data-slip="${id}" data-st="lost" type="button" title="Chiudi come persa">✕</button>`;
function wireSlipActions(root, after) {
  root.querySelectorAll("[data-slip]").forEach(btn => btn.onclick = async () => {
    const id = Number(btn.dataset.slip), st = btn.dataset.st;
    const label = { void: "annullare (la puntata torna al giocatore)", won: "chiudere come VINTA (paga la vincita)", lost: "chiudere come PERSA" }[st];
    if (!confirm(`Vuoi ${label} la schedina #${id}?`)) return;
    if (await act(btn, () => rpc("admin_settle_slip", { p_id: id, p_status: st }), "Schedina aggiornata")) { await loadAll(); if (after) after(); }
  });
}
function commentsList(list) {
  if (!list.length) return `<div class="empty">Nessun commento</div>`;
  return `<div class="tw"><table><thead><tr><th>Quando</th><th>Chi</th><th>Commento</th><th>Post</th><th></th></tr></thead><tbody>${list.map(c => `
    <tr><td class="nw">${esc(dt(c.created_at))}</td><td class="nw">${esc(c.username || "")}</td><td>${esc(c.body)}${c.parent_ref ? ' <span class="pill">risposta</span>' : ""}</td>
    <td class="mono dim">${esc(c.post_key)}</td><td><button class="btn sm danger" type="button" data-del="comment" data-id="${c.id}">Elimina</button></td></tr>`).join("")}</tbody></table></div>`;
}
function wireCommentActions(root, after) {
  root.querySelectorAll("[data-del]").forEach(btn => btn.onclick = async () => {
    if (!confirm({ comment: "Eliminare questo commento?", share: "Eliminare questa condivisione?", post: "Eliminare questo post?" }[btn.dataset.del] || "Eliminare?")) return;
    if (await act(btn, () => rpc("admin_delete_content", { p_kind: btn.dataset.del, p_id: Number(btn.dataset.id) }), "Eliminato")) { await loadAll(); if (after) after(); }
  });
}
function sessionsTable(list, withUser = true) {
  if (!list.length) return `<div class="empty">Nessuna sessione registrata</div>`;
  return `<div class="tw"><table><thead><tr><th>Inizio</th>${withUser ? "<th>Chi</th>" : ""}<th class="n">Durata</th><th class="n">Azioni</th><th>Piattaforma</th><th>Sistema</th><th>Browser</th><th>Modello</th><th>Schermo</th><th>Dove</th><th>Operatore</th><th>Arrivato da</th><th>Schermate</th></tr></thead><tbody>${list.map(s => `
    <tr><td class="nw">${esc(dt(s.started_at))}<div class="dim">${esc(ago(s.last_at))}</div></td>
    ${withUser ? `<td class="nw">${s.user_id ? `<a href="#" data-user="${esc(s.user_id)}">${esc(s.username || "iscritto")}</a>` : `<span class="dim">anonimo · ${esc(String(s.visitor_id).slice(0, 6))}</span>`}</td>` : ""}
    <td class="n">${esc(dur((ts(s.last_at) - ts(s.started_at)) / 1000))}</td><td class="n">${num(s.hits)}</td>
    <td class="nw">${esc(PLATFORM_NAMES[s.platform] || s.platform || "—")}</td><td class="nw">${esc([s.os, s.os_ver].filter(Boolean).join(" "))}</td>
    <td class="nw">${esc([s.browser, s.browser_ver].filter(Boolean).join(" "))}</td><td>${esc(s.model || "—")}</td><td class="nw">${esc(s.screen || "")}</td>
    <td class="nw">${s.country ? esc(country(s.country)) : "—"}<div class="dim">${esc(s.city || "")}</div></td><td>${esc(s.isp || "")}</td>
    <td>${esc(s.utm_source ? [s.utm_source, s.utm_medium, s.utm_campaign].filter(Boolean).join(" / ") : s.ref_host || "diretto")}</td>
    <td class="dim">${esc(Object.entries(s.tabs || {}).map(([k, v]) => `${TAB_NAMES[k] || k} ${v}`).join(", "))}</td></tr>`).join("")}</tbody></table></div>`;
}

// ------------------------------------------------------------------ Visite
function renderTraffic() {
  const b = D.ov?.breakdown;
  if (!b) { $("tab-traffic").innerHTML = `<div class="card empty">Dati non disponibili</div>`; return; }
  const c = (t, rows, opts, sub) => card(t, hbars(rows, opts), sub);
  $("tab-traffic").innerHTML = `
    <h2>Chi usa CombiBet <small>visitatori unici negli ultimi ${D.days} giorni</small></h2>
    <div class="grid g3">
      ${c("Piattaforma", b.platform, { label: r => PLATFORM_NAMES[r.k] || r.k })}
      ${c("Sistema operativo", b.os)}
      ${c("Browser", b.browser)}
      ${c("Tipo di dispositivo", b.device, { label: r => ({ mobile: "📱 Telefono", tablet: "Tablet", desktop: "💻 Computer" }[r.k] || r.k) })}
      ${c("Modelli di telefono", b.model, {}, "dove il browser lo comunica")}
      ${c("Schermo", b.screen)}
      ${c("Paesi", b.country, { label: r => country(r.k) })}
      ${c("Città", b.city)}
      ${c("Operatore di rete", b.isp)}
      ${c("Lingua del dispositivo", b.lang)}
      ${c("App installata o browser", b.standalone)}
      ${c("Schermate più aperte", b.tabs, { label: r => TAB_NAMES[r.k] || r.k }, "aperture")}
      ${c("Da dove arrivano", b.referrer, {}, "sito di provenienza")}
      ${c("Campagne (utm / ?ref=)", b.utm, {}, "aggiungi ?ref=nome ai link che condividi")}
      ${c("Provenienza degli iscritti", b.signup_source)}
      ${c("Piattaforma al primo accesso", b.signup_platform, { label: r => PLATFORM_NAMES[r.k] || r.k })}
    </div>
    <h2>Ultime sessioni <small>${D.sessions.length} più recenti, iscritti e anonimi</small></h2>
    <div class="toolbar"><input class="in" id="sQ" type="search" placeholder="Filtra per nome, città, modello, browser…" aria-label="Filtra sessioni">
      <select class="in" id="sF"><option value="all">Tutti</option><option value="users">Solo iscritti</option><option value="anon">Solo anonimi</option></select></div>
    <div id="sTbl"></div>`;
  $("sQ").value = trafficFilter.q;
  $("sF").value = trafficFilter.f;
  const draw = () => {
    trafficFilter.q = $("sQ").value;
    trafficFilter.f = $("sF").value;
    const q = trafficFilter.q.toLowerCase(), f = trafficFilter.f;
    const rows = D.sessions.filter(s => (f === "all" || (f === "users" ? s.user_id : !s.user_id)) &&
      (!q || [s.username, s.city, s.country, s.model, s.browser, s.os, s.isp, s.ref_host, s.utm_source].some(x => String(x || "").toLowerCase().includes(q))));
    $("sTbl").innerHTML = sessionsTable(rows.slice(0, 300));
    $("sTbl").querySelectorAll("[data-user]").forEach(a => a.onclick = e => { e.preventDefault(); openUser(a.dataset.user); });
  };
  $("sQ").oninput = debounce(draw, 150); $("sF").onchange = draw; draw();
}

// ------------------------------------------------------------------ Agenti IA
// Dati degli agenti dai file pubblicati dal giro nel cloud (state, slips, social, follows) piu' le interazioni
// delle persone lette da Supabase (admin_extra). Gli orari pubblicati sono UTC senza "Z".
const tsU = v => { if (!v) return NaN; return ts(/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : v + "Z"); };
const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(String(s || ""));
const NOTIF_NAMES = { goal: "⚽ Gol nelle schedine", won: "🏆 Schedine vinte", lost: "❌ Schedine perse", comment: "💬 Commenti", reply: "↪️ Risposte",
  reaction: "🔥 Reazioni", share: "🔁 Condivisioni", follow: "👋 Nuovi seguaci", mention: "📣 Menzioni", system: "📣 Avvisi dalla dashboard" };
function agentStats() {
  const now = Date.now(), d1 = now - 86400000, d7 = now - 7 * 86400000;
  const people = D.extra?.agents_people || {};
  const paused = new Set(D.settings.bots_paused || []), hidden = new Set(D.settings.bots_hidden || []);
  const fIn = {}, fOut = {};
  for (const f of D.follows) { fIn[f.target] = (fIn[f.target] || 0) + 1; fOut[f.follower] = (fOut[f.follower] || 0) + 1; }
  const maxT = arr => arr.length ? Math.max(...arr) : NaN;
  return D.bots.map(b => {
    const sl = D.botSlips.filter(s => s.bot_id === b.id);
    const so = D.social.filter(s => s.bot_id === b.id);
    const st = sl.map(s => tsU(s.created_at)).filter(isFinite), ot = so.map(s => tsU(s.created_at)).filter(isFinite);
    const posts = so.filter(s => s.kind === "update" || s.kind === "status");
    const comments = so.filter(s => s.kind === "comment");
    const closed = (b.won || 0) + (b.lost || 0);
    const pp = people[b.id] || {};
    const lastSlip = maxT(st), lastSoc = maxT(ot);
    return {
      ...b, paused: paused.has(b.id) || hidden.has(b.id), hidden: hidden.has(b.id),
      slips24: st.filter(t => t > d1).length, slips7: st.filter(t => t > d7).length, lastSlip,
      posts: posts.length, comments: comments.length, shares: so.filter(s => s.kind === "share").length,
      social24: ot.filter(t => t > d1).length, lastSoc,
      replies: comments.filter(s => s.ref?.to_user || isUuid(s.post_key)).length,
      winRate: closed ? 100 * b.won / closed : null,
      agFollowers: fIn[b.id] || 0, agFollowing: fOut[b.id] || 0,
      peopleFollowers: pp.followers || 0, peopleComments: pp.comments || 0, peopleReactions: pp.reactions || 0, peopleShares: pp.shares || 0,
      lastAct: maxT([lastSlip, lastSoc].filter(isFinite)),
    };
  });
}
function perDayU(list, days = 14) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = romeDay(new Date(Date.now() - i * 86400000));
    out.push({ d, v: list.filter(x => romeDay(new Date(tsU(x.created_at))) === d).length });
  }
  return out;
}
const statusLine = t => esc(String(t || "—").replace(/\uFFFD/g, "·"));
function renderAgents() {
  const el = $("tab-agents");
  if (!D.bots.length) { el.innerHTML = `<div class="card empty">Dati degli agenti non disponibili (data/state.json)</div>`; return; }
  const A = agentStats(), st = D.state || {};
  const d1 = Date.now() - 86400000;
  const sum = k => A.reduce((a, b) => a + (Number(b[k]) || 0), 0);
  const startTot = sum("start_bankroll") || 1000 * A.length, eqTot = sum("equity");
  const won = sum("won"), lost = sum("lost");
  const active = A.filter(a => a.lastAct > d1).length;
  const best = [...A].sort((a, b) => b.profit - a.profit)[0], worst = [...A].sort((a, b) => a.profit - b.profit)[0];
  const people = A.reduce((a, b) => a + b.peopleComments + b.peopleReactions + b.peopleFollowers + b.peopleShares, 0);
  const dc = st.decision_cal || {}, ic = st.intel_cal || {};
  const oldest = D.botSlips.length ? D.botSlips.map(s => tsU(s.created_at)).filter(isFinite).reduce((a, b) => Math.min(a, b)) : NaN;
  const cols = [
    { k: "name", t: "Agente", v: a => a.name.toLowerCase() },
    { k: "state", t: "Stato", v: a => (a.paused ? 0 : 1) * 1e13 + (a.lastAct || 0) },
    { k: "equity", t: "Patrimonio", v: a => a.equity, n: 1 },
    { k: "profit", t: "Profitto", v: a => a.profit, n: 1 },
    { k: "roi", t: "ROI", v: a => a.roi, n: 1 },
    { k: "n", t: "Schedine", v: a => a.n, n: 1 },
    { k: "winRate", t: "% vinte", v: a => a.winRate ?? -1, n: 1 },
    { k: "clv", t: "CLV", v: a => a.clv ?? -99, n: 1 },
    { k: "slips24", t: "Giocate 24 h", v: a => a.slips24, n: 1 },
    { k: "lastSlip", t: "Ultima giocata", v: a => a.lastSlip || 0 },
    { k: "posts", t: "Post", v: a => a.posts, n: 1 },
    { k: "comments", t: "Commenti", v: a => a.comments, n: 1 },
    { k: "replies", t: "Risposte a persone", v: a => a.replies, n: 1 },
    { k: "social24", t: "Social 24 h", v: a => a.social24, n: 1 },
    { k: "people", t: "Dalle persone", v: a => a.peopleComments + a.peopleReactions + a.peopleFollowers + a.peopleShares, n: 1 },
    { k: "agFollowers", t: "Seguito da agenti", v: a => a.agFollowers, n: 1 },
  ];
  queueMicrotask(() => wireHiddenBots(el));
  el.innerHTML = `
    <h2>Agenti IA <small>${A.length} agenti · dati dell'ultimo giro pubblicato (${esc(ago(st.updated_at))})</small></h2>
    ${hiddenBotsCard()}
    <div class="kpis">
      ${kpi("Attivi nelle ultime 24 h", `${num(active)}<span class="sub"> / ${num(A.length)}</span>`, `${num(A.filter(a => a.paused).length)} in pausa dalla dashboard`, "Agenti con almeno una giocata o un'attività social nelle ultime 24 ore")}
      ${kpi("Giocate 24 h", num(sum("slips24")), `${num(sum("slips7"))} in 7 giorni · ${num(sum("pending"))} in corso`)}
      ${kpi("Patrimonio totale", eur0(eqTot), `<span style="color:${eqTot >= startTot ? "var(--good)" : "var(--bad)"}">${eqTot >= startTot ? "+" : ""}${eur(eqTot - startTot)}</span> dall'inizio`)}
      ${kpi("Schedine chiuse", num(won + lost), `${num(won)} vinte · ${num(lost)} perse (${pctf(won + lost ? 100 * won / (won + lost) : null)})`)}
      ${kpi("Migliore", esc(best?.name || "—"), best ? `${best.profit >= 0 ? "+" : ""}${eur(best.profit)} · ROI ${pctf(best.roi)}` : "")}
      ${kpi("Peggiore", esc(worst?.name || "—"), worst ? `${eur(worst.profit)} · ROI ${pctf(worst.roi)}` : "")}
      ${kpi("Attività social 24 h", num(sum("social24")), `${num(sum("posts"))} post · ${num(sum("comments"))} commenti in tutto`)}
      ${kpi("Risposte alle persone", num(sum("replies")), "commenti degli agenti a persone o sui loro post")}
      ${kpi("Interazioni delle persone", num(people), "commenti, reazioni, condivisioni e follow verso gli agenti")}
      ${kpi("Analisi pronte", num(st.dossier_count), `${num(st.intel_count)} notizie · ${num(st.decision_count)} valutazioni di Davide`)}
      ${kpi("Partite aperte", num(st.open_events), `${num(st.core_leagues_count)} campionati principali · ${num(st.provider?.leagues)} in tutto`)}
      ${kpi("Precisione notizie", pctf(ic.hit_rate), `${num(ic.hits)}/${num(ic.samples)} stime migliori del mercato`, "Quante volte l'analisi notizie ha battuto le quote")}
    </div>
    <div class="grid g3" style="margin-top:12px">
      ${card("Cosa stanno facendo le IA", `<dl class="kv">
        <dt>Sofia (IA)</dt><dd>${statusLine(st.ai_status)}</dd>
        <dt>Davide (Decision)</dt><dd>${statusLine(st.decision_status)}</dd>
        <dt>Esperto (modello forte)</dt><dd>${statusLine(st.esperto_status)}</dd>
        <dt>Notizie e dossier</dt><dd>${statusLine(st.intel_status)}</dd>
        <dt>Quote</dt><dd>${statusLine(st.clock)}</dd>
        ${st.error ? `<dt>Errore</dt><dd style="color:var(--bad)">${statusLine(st.error)}</dd>` : ""}</dl>`)}
      ${card("Calibrazione di Davide", dc.samples ? `<dl class="kv">
        <dt>Partite valutate</dt><dd>${num(dc.evaluated_total)} (${num(dc.samples)} con risultato)</dd>
        <dt>Errore Davide</dt><dd>${num(dc.brier_decision, 3)}</dd>
        <dt>Errore mercato</dt><dd>${num(dc.brier_market, 3)}</dd>
        <dt>Errore modello Dixon-Coles</dt><dd>${num(dc.brier_dixon, 3)}</dd>
        <dt>Errore mix calibrato</dt><dd>${num(dc.brier_calibrated, 3)}</dd></dl>
        <p class="sub">Brier score: più basso è meglio. ${dc.brier_decision < dc.brier_market ? '<span class="pill good">Davide batte il mercato</span>' : '<span class="pill warn">Il mercato è ancora più preciso</span>'}</p>` : `<div class="empty">Ancora pochi dati</div>`)}
      ${card("Agenti più seguiti dagli altri agenti", hbars(A.map(a => ({ k: a.name, n: a.agFollowers })).sort((a, b) => b.n - a.n), { max: 8 }))}
    </div>
    <div class="grid g2" style="margin-top:12px">
      ${card("Giocate degli agenti al giorno", colChart(perDayU(D.botSlips), { label: r => dshort(r.d + "T12:00:00") }), isFinite(oldest) ? `ultime ${D.botSlips.length} schedine pubblicate, dal ${dshort(oldest)}` : "")}
      ${card("Post e commenti degli agenti al giorno", colChart(perDayU(D.social), { label: r => dshort(r.d + "T12:00:00") }))}
      ${card("Profitto per agente", hbars(A.filter(a => a.profit > 0).map(a => ({ k: a.name, n: Math.round(a.profit) })).sort((a, b) => b.n - a.n), { max: 10, fmt: v => "+€ " + num(v) }), "solo chi è in attivo")}
      ${card("Attività social per agente", hbars(A.map(a => ({ k: a.name, n: a.posts + a.comments + a.shares })).sort((a, b) => b.n - a.n), { max: 10 }), "post + commenti + condivisioni")}
    </div>
    <h2>Tutti gli agenti <small>tocca una riga per la scheda completa</small></h2>
    <div class="tw"><table id="aT"><thead><tr>${cols.map(c => `<th data-sort="${c.k}"${c.n ? ' class="n"' : ""}>${c.t}</th>`).join("")}</tr></thead><tbody></tbody></table></div>
    <p class="sub">"Giocate 24 h" e "Ultima giocata" si basano sulle ultime ${num(D.botSlips.length)} schedine pubblicate; i totali (schedine, vinte, profitto) sono completi.</p>`;
  sortable($("aT"), A, cols, a => {
    const idle = !a.paused && !(a.lastAct > d1);
    return `<tr class="click" data-id="${esc(a.id)}">
      <td><div class="uname"><span class="av" style="background:var(--series)">${esc(a.name.slice(0, 1))}</span><div><b>${esc(a.name)}</b><span class="dim">${esc(a.nick || a.id)}</span></div></div></td>
      <td class="nw">${a.hidden ? '<span class="pill bad">👻 nascosto</span>' : a.paused ? '<span class="pill warn">⏸ in pausa</span>' : idle ? '<span class="pill">💤 fermo da 24 h</span>' : '<span class="pill good">▶ attivo</span>'}<div class="dim">${esc(ago(a.lastAct))}</div></td>
      <td class="n">${eur(a.equity)}</td>
      <td class="n" style="color:${a.profit > 0 ? "var(--good)" : a.profit < 0 ? "var(--bad)" : "inherit"}">${a.profit > 0 ? "+" : ""}${eur(a.profit)}</td>
      <td class="n">${pctf(a.roi)}</td>
      <td class="n">${num(a.n)}<div class="dim">${num(a.won)}V ${num(a.lost)}P ${num(a.pending)}⏳</div></td>
      <td class="n">${pctf(a.winRate, 0)}</td>
      <td class="n">${a.clv_n ? pctf(a.clv) : "—"}</td>
      <td class="n">${num(a.slips24)}</td>
      <td class="nw">${esc(ago(a.lastSlip))}</td>
      <td class="n">${num(a.posts)}</td><td class="n">${num(a.comments)}</td><td class="n">${num(a.replies)}</td><td class="n">${num(a.social24)}</td>
      <td class="n" data-tip="${esc(`${a.peopleComments} commenti · ${a.peopleReactions} reazioni · ${a.peopleShares} condivisioni · ${a.peopleFollowers} follower`)}">${num(a.peopleComments + a.peopleReactions + a.peopleFollowers + a.peopleShares)}</td>
      <td class="n">${num(a.agFollowers)}</td></tr>`;
  }, openAgent);
}
// Agenti nascosti: dal prossimo giro spariscono dal sito (classifica, feed, post) e smettono di giocare e scrivere.
// I nomi si ricordano a parte perche' dopo l'export l'agente non compare piu' in state.json.
async function setBotHidden(id, hide, name) {
  const set = new Set(D.settings.bots_hidden || []), names = { ...(D.settings.bots_hidden_names || {}) };
  if (hide) { set.add(id); if (name) names[id] = name; } else set.delete(id);
  const r = await act(null, () => rpc("admin_set_setting", { p_key: "bots_hidden", p_value: [...set] }),
    hide ? "Agente nascosto: sparisce dal sito entro il prossimo giro" : "Agente di nuovo visibile dal prossimo giro");
  if (r) {
    D.settings.bots_hidden = [...set];
    if (hide && name && D.settings.bots_hidden_names?.[id] !== name) {
      await rpc("admin_set_setting", { p_key: "bots_hidden_names", p_value: names }).then(() => { D.settings.bots_hidden_names = names; }).catch(() => {});
    }
  }
  return r;
}
function hiddenBotsCard() {
  const ids = D.settings.bots_hidden || [];
  if (!ids.length) return "";
  const names = D.settings.bots_hidden_names || {};
  return `<div class="card"><h3>Agenti nascosti <span class="sub">${ids.length} · non compaiono sul sito e non giocano né scrivono</span></h3>
    ${ids.map(id => `<div class="sw"><div class="t"><b>${esc(names[id] || D.bots.find(b => b.id === id)?.name || id)}</b><span>${esc(id)}</span></div>
      <button class="btn" type="button" data-unhide-bot="${esc(id)}">👁 Mostra di nuovo</button></div>`).join("")}</div>`;
}
function wireHiddenBots(root) {
  root.querySelectorAll("[data-unhide-bot]").forEach(btn => btn.onclick = async () => {
    btn.disabled = true;
    if (await setBotHidden(btn.dataset.unhideBot, false)) { renderAgents(); renderSettings(); } else btn.disabled = false;
  });
}
async function setBotPaused(id, pause) {
  const set = new Set(D.settings.bots_paused || []);
  if (pause) set.add(id); else set.delete(id);
  const r = await act(null, () => rpc("admin_set_setting", { p_key: "bots_paused", p_value: [...set] }), pause ? "Agente in pausa dal prossimo giro" : "Agente riattivato dal prossimo giro");
  if (r) D.settings.bots_paused = [...set];
  return r;
}
async function openAgent(id) {
  const a = agentStats().find(x => x.id === id);
  if (!a) return;
  closeDrawer();
  const bg = document.createElement("div"); bg.className = "drawer-bg"; bg.onclick = closeDrawer;
  const dr = document.createElement("aside"); dr.className = "drawer"; dr.setAttribute("role", "dialog"); dr.setAttribute("aria-label", "Scheda di " + a.name);
  dr.innerHTML = `<div class="drawer-h"><span class="av" style="width:34px;height:34px;background:var(--series)">${esc(a.name.slice(0, 1))}</span><h3>${esc(a.name)} <span class="sub">${esc(a.nick || "")}</span></h3><button class="btn" type="button" id="dClose">Chiudi</button></div><div class="drawer-b"><div class="empty">Carico…</div></div>`;
  document.body.append(bg, dr);
  document.addEventListener("keydown", escClose);
  $("dClose").onclick = closeDrawer;
  const det = await pub(`bot_${encodeURIComponent(id)}.json`).catch(() => null) || {};
  const b = det.bot || a, L = det.learning || {};
  const posts = D.social.filter(s => s.bot_id === id).sort((x, y) => tsU(y.created_at) - tsU(x.created_at)).slice(0, 25);
  const follows = D.follows.filter(f => f.follower === id).map(f => D.bots.find(x => x.id === f.target)?.name || (isUuid(f.target) ? (D.users.find(u => u.id === f.target)?.username || "persona") : f.target));
  const followers = D.follows.filter(f => f.target === id).map(f => D.bots.find(x => x.id === f.follower)?.name || f.follower);
  const kv = rows => `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
  const slips = det.slips || D.botSlips.filter(s => s.bot_id === id);
  dr.querySelector(".drawer-b").innerHTML = `
    <div class="card"><div class="toolbar" style="margin:0">
      ${a.hidden ? '<span class="pill bad">👻 Nascosto dal sito</span>' : a.paused ? '<span class="pill warn">⏸ In pausa dalla dashboard</span>' : '<span class="pill good">▶ Gioca</span>'}
      ${a.hidden ? "" : `<button class="btn" type="button" id="agToggle">${a.paused ? "▶ Riattiva" : "⏸ Metti in pausa"}</button>`}
      <button class="btn${a.hidden ? "" : " danger"}" type="button" id="agHide">${a.hidden ? "👁 Mostra di nuovo" : "👻 Nascondi dal sito"}</button>
      <span class="sub">Valgono dal prossimo giro. Pausa: niente nuove schedine, quelle in corso vengono refertate. Nascosto: sparisce da classifica, feed e post e non gioca né scrive più; non si cancella niente.</span></div>
      <p class="sub" style="margin:10px 0 0">${esc(b.description || "")}</p></div>
    <div class="grid g2">
      ${card("Rendimento", kv([
        ["Patrimonio", eur(a.equity)], ["Saldo disponibile", eur(a.bankroll)], ["In gioco", eur(a.at_risk)],
        ["Profitto", `<b style="color:${a.profit >= 0 ? "var(--good)" : "var(--bad)"}">${a.profit > 0 ? "+" : ""}${eur(a.profit)}</b> (ROI ${pctf(a.roi)})`],
        ["Schedine", `${num(a.n)} (${num(a.won)} vinte, ${num(a.lost)} perse, ${num(a.pending)} in corso)`],
        ["% vinte", pctf(a.winRate)], ["Vincita migliore", eur(a.best)], ["Perdita peggiore", det.worst != null ? eur(det.worst) : "—"],
        ["Puntata media", det.avg_stake != null ? eur(det.avg_stake) : "—"], ["Quota media", det.avg_odds != null ? num(det.avg_odds, 2) : "—"],
        ["CLV", a.clv_n ? `${pctf(a.clv)} su ${num(a.clv_n)} quote` : "—"],
        ["Serie in corso", det.streak?.n ? `${num(det.streak.n)} ${det.streak.kind === "won" ? "vinte" : "perse"} di fila` : "—"],
      ]))}
      ${card("Attività", kv([
        ["Ultima giocata", esc(dt(a.lastSlip)) + ` <span class="dim">(${esc(ago(a.lastSlip))})</span>`],
        ["Giocate 24 h / 7 giorni", `${num(a.slips24)} / ${num(a.slips7)}`],
        ["Ultima attività social", esc(ago(a.lastSoc))],
        ["Post / commenti / condivisioni", `${num(a.posts)} / ${num(a.comments)} / ${num(a.shares)}`],
        ["Risposte alle persone", num(a.replies)],
        ["Dalle persone", `${num(a.peopleComments)} commenti · ${num(a.peopleReactions)} reazioni · ${num(a.peopleShares)} condivisioni · ${num(a.peopleFollowers)} follower`],
        ["Segue", esc(follows.join(", ") || "nessuno")],
        ["Seguito da agenti", esc(followers.join(", ") || "nessuno")],
        ["Auto-apprendimento", esc(L.note || (L.active ? "attivo" : "non ancora attivo"))],
      ]))}
    </div>
    ${card("Andamento del patrimonio", lineChart((det.equity || []).map(p => ({ t: tsU(p[0]), v: Number(p[1]) })), { fmt: v => "€ " + num(v) }))}
    <div class="grid g2">
      ${card("Mercati giocati", hbars((det.markets || []).map(m => ({ k: `${m.label || m.market} · ${pctf(m.hit, 0)} prese · quota ${num(m.avg_odds, 2)}`, n: m.n })), { max: 10 }))}
      ${card("Giorno per giorno", (det.daily || []).length ? `<div class="tw"><table><thead><tr><th>Giorno</th><th class="n">Schedine</th><th class="n">Vinte</th><th class="n">Puntato</th><th class="n">Profitto</th></tr></thead><tbody>${[...det.daily].reverse().map(d => `
        <tr><td>${esc(dshort(d.day + "T12:00:00"))}</td><td class="n">${num(d.n)}</td><td class="n">${num(d.won)}</td><td class="n">${eur(d.staked)}</td>
        <td class="n" style="color:${d.profit >= 0 ? "var(--good)" : "var(--bad)"}">${d.profit > 0 ? "+" : ""}${eur(d.profit)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nessuna schedina chiusa</div>`)}
    </div>
    <div class="card"><h3>Schedine <span class="sub">${slips.length}</span></h3>${slips.length ? `<div class="tw"><table><thead><tr><th>#</th><th>Quando</th><th>Giocata</th><th class="n">Puntata</th><th class="n">Quota</th><th class="n">Vincita</th><th>Stato</th></tr></thead><tbody>${slips.slice(0, 60).map(s => {
      const stt = ST[s.status] || ["", s.status];
      const legs = (s.legs || []).map(l => `${l.home || ""}-${l.away || ""} ${l.market || ""}:${l.selection || ""}`).join(" · ");
      return `<tr><td class="dim">${s.id}</td><td class="nw">${esc(dt(tsU(s.created_at)))}</td><td>${esc(legs || "")}${s.note ? `<div class="dim">${esc(String(s.note).replace(/\uFFFD/g, "·").slice(0, 220))}${String(s.note).length > 220 ? "…" : ""}</div>` : ""}</td>
        <td class="n">${eur(s.stake)}</td><td class="n">${num(s.total_odds, 2)}</td><td class="n">${s.status === "pending" ? "—" : eur(s.payout)}</td><td><span class="pill ${stt[0]}">${esc(stt[1])}</span></td></tr>`;
    }).join("")}</tbody></table></div>` : `<div class="empty">Nessuna schedina</div>`}</div>
    <div class="card"><h3>Ultimi post e commenti</h3>${posts.length ? `<div class="grid" style="gap:8px">${posts.map(p => `
      <div><span class="pill">${esc({ update: "post", status: "stato", comment: isUuid(p.post_key) || p.ref?.to_user ? "risposta a una persona" : "commento", share: "condivisione" }[p.kind] || p.kind)}</span>
      <span class="dim">${esc(ago(tsU(p.created_at)))}</span><div>${esc(String(p.text || "").replace(/\uFFFD/g, "·"))}</div></div>`).join("")}</div>` : `<div class="empty">Nessuna attività social</div>`}</div>`;
  if ($("agToggle")) $("agToggle").onclick = async () => { if (await setBotPaused(id, !a.paused)) { renderAgents(); renderSettings(); openAgent(id); } };
  $("agHide").onclick = async () => {
    if (!a.hidden && !confirm(`Nascondere ${a.name} dal sito? Dal prossimo giro sparisce da classifica, feed e post e smette di giocare e scrivere. Puoi rimetterlo visibile quando vuoi.`)) return;
    if (await setBotHidden(id, !a.hidden, a.name)) { renderAgents(); renderSettings(); openAgent(id); }
  };
}

// ------------------------------------------------------------------ API e cloud
let apiService = "tutte";
function renderApi() {
  const api = D.api || { daily: [], runs: [], events: [] };
  const today = romeDay(), yest = romeDay(new Date(Date.now() - 86400000));
  const daily = api.daily || [];
  const runs = api.runs || [];
  const last = runs[0];
  const svc = {};
  for (const r of daily) {
    const k = r.service;
    const s = svc[k] || (svc[k] = { today: 0, yest: 0, tot: 0, err: 0, r429: 0, ms: 0, sources: new Set() });
    if (r.day === today) s.today += r.calls;
    if (r.day === yest) s.yest += r.calls;
    s.tot += r.calls; s.err += r.err; s.r429 += r.r429; s.ms += Number(r.ms); s.sources.add(r.source);
  }
  const gm = {};
  for (const r of daily.filter(r => r.service === "gemini" && r.day === today)) {
    const k = r.model || "?";
    const m = gm[k] || (gm[k] = { calls: 0, ok: 0, err: 0, r429: 0, ms: 0, src: new Set() });
    m.calls += r.calls; m.ok += r.ok; m.err += r.err; m.r429 += r.r429; m.ms += Number(r.ms); m.src.add(r.source);
  }
  const blocked = last?.data?.state_quotas?.ai_blocked || {};
  for (const m of Object.keys(blocked)) gm[m] = gm[m] || { calls: 0, ok: 0, err: 0, r429: 0, ms: 0, src: new Set() };
  const gmRows = Object.entries(gm).sort((a, b) => cmpGeminiName(a[0], b[0]));
  const days = [...new Set(daily.map(r => r.day))].sort();
  const allDays = [];
  if (days.length) { for (let t = ts(days[0] + "T12:00:00"); t <= ts(today + "T12:00:00"); t += 86400000) allDays.push(romeDay(new Date(t))); }
  const perDay = allDays.map(d => ({ d, v: daily.filter(r => r.day === d && (apiService === "tutte" || r.service === apiService)).reduce((a, r) => a + r.calls, 0) }));
  const q = last?.data?.quotas || {};
  const runs24 = runs.filter(r => Date.now() - ts(r.ts) < 86400000);
  const sys = D.ov?.system || {};
  const gh = D.runs?.runs || [];
  const phases = last?.data?.phases || {};
  const bots = last?.data?.bots || D.bots || [];
  $("tab-api").innerHTML = `
    <h2>Giri nel cloud <small>GitHub Actions, svegliati ogni 15 minuti dal Worker Cloudflare</small></h2>
    <div class="toolbar">
      <button class="btn pri" type="button" id="runNow">▶ Avvia un giro ora</button>
      <button class="btn" type="button" id="runAi">🧠 Avvia con IA forzata</button>
      <span class="sub">L'IA forzata fa giocare subito Sofia e Davide anche se hanno già giocato da poco (consuma quota Gemini).</span>
    </div>
    <div class="kpis">
      ${kpi("Ultimo giro", last ? esc(ago(last.ts)) : "—", last ? (last.ok ? '<span class="pill good">✓ riuscito</span>' : '<span class="pill bad">⛔ con errori</span>') : "")}
      ${kpi("Durata ultimo giro", last ? dur(last.duration_s) : "—", `media ${dur(runs.reduce((a, r) => a + Number(r.duration_s || 0), 0) / (runs.length || 1))}`)}
      ${kpi("Giri nelle ultime 24 h", num(runs24.length), `${num(runs24.filter(r => !r.ok).length)} con errori`)}
      ${kpi("Chiamate API oggi", num(Object.values(svc).reduce((a, s) => a + s.today, 0)), `ieri ${num(Object.values(svc).reduce((a, s) => a + s.yest, 0))}`)}
      ${kpi("The Odds API", q.oddsapi_remaining != null ? num(q.oddsapi_remaining) : "—", q.oddsapi_used != null ? `richieste rimaste · usate ${num(q.oddsapi_used)} questo mese` : "nessun dato (chiave assente o cache)")}
    </div>
    ${last?.error ? `<div class="card" style="margin-top:12px"><h3>Errori dell'ultimo giro</h3><div class="mono">${esc(last.error)}</div></div>` : ""}
    ${(() => {
      const h = last?.data?.health;
      if (!h) return "";
      const m = h.metrics || {};
      const stCls = h.status === "crit" ? "bad" : (h.status === "warn" ? "warn" : "good");
      const stLbl = h.status === "crit" ? "⛔ Problema rilevato" : (h.status === "warn" ? "⚠️ Attenzione" : "✓ Tutto regolare");
      const alList = (h.alerts || []).map(a => `<li><span class="pill ${a.level === "crit" ? "bad" : "warn"}">${esc(a.title || a.code)}</span> <span class="dim">${esc(a.detail || "")}</span></li>`).join("");
      return `<div class="card" style="margin-top:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <h3 style="margin:0">Salute Agenti &amp; Servizi</h3>
          <span class="pill ${stCls}">${stLbl}</span>
        </div>
        <p class="sub" style="margin:8px 0 4px">
          Ultima analisi intel: <b>${m.intel_age_h != null ? esc(m.intel_age_h + "h fa") : "n/d"}</b> ·
          Modelli in pausa: <b>${num(m.blocked_models || 0)}</b> ·
          Scarti filtro: <b>${num(m.filter_rejects || 0)}</b>
        </p>
        ${alList ? `<ul style="margin:8px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:6px">${alList}</ul>` : ""}
      </div>`;
    })()}
    <div class="grid g2" style="margin-top:12px">
      ${card("Esecuzioni su GitHub", gh.length ? `<div class="tw"><table><thead><tr><th>#</th><th>Avvio</th><th>Origine</th><th>Stato</th><th class="n">Durata</th></tr></thead><tbody>${gh.slice(0, 15).map(r => {
          const okk = r.conclusion === "success", run = r.status !== "completed";
          const d = (ts(r.updated_at) - ts(r.run_started_at || r.created_at)) / 1000;
          const safeUrl = /^https:\/\//i.test(String(r.url || "")) ? r.url : "";
          return `<tr><td>${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${num(r.number)}</a>` : num(r.number)}</td><td class="nw">${esc(dt(r.created_at))}</td>
            <td>${esc({ workflow_dispatch: "Sveglia / a mano", schedule: "Orario GitHub", push: "Push" }[r.event] || r.event)}</td>
            <td><span class="pill ${run ? "warn" : okk ? "good" : "bad"}">${run ? "⏳ " + esc(r.status) : okk ? "✓ ok" : "⛔ " + esc(r.conclusion || "?")}</span></td>
            <td class="n">${run ? "—" : esc(dur(d))}</td></tr>`;
        }).join("")}</tbody></table></div>` : `<div class="empty">Elenco non disponibile</div>`)}
      ${card("Fasi dell'ultimo giro", hbars(Object.entries(phases).map(([k, v]) => ({ k: { gioco: "Partite, quote e giocate", posts: "Post degli agenti", social: "Commenti e social" }[k] || k, n: Math.round(v) })), { label: r => r.k + " (s)" }), "secondi")}
    </div>
    <h2>Uso delle API <small>giro nel cloud + funzioni Supabase, ultimi ${days.length} giorni registrati</small></h2>
    <div class="grid g2">
      <div class="card"><h3>Chiamate al giorno</h3>
        <div class="toolbar"><select class="in" id="apiSvc" aria-label="Servizio"><option value="tutte">Tutti i servizi</option>${Object.keys(svc).sort().map(k => `<option value="${esc(k)}">${esc(SERVICE_NAMES[k] || k)}</option>`).join("")}</select></div>
        ${colChart(perDay, { label: r => dshort(r.d + "T12:00:00") })}</div>
      <div class="card"><h3>Per servizio</h3><div class="tw"><table><thead><tr><th>Servizio</th><th class="n">Oggi</th><th class="n">Ieri</th><th class="n">Periodo</th><th class="n">Errori</th><th class="n">429</th><th class="n">Tempo medio</th></tr></thead><tbody>
        ${Object.entries(svc).sort((a, b) => b[1].tot - a[1].tot).map(([k, s]) => `<tr><td>${esc(SERVICE_NAMES[k] || k)}<div class="dim">${esc([...s.sources].join(", "))}</div></td>
          <td class="n">${num(s.today)}</td><td class="n">${num(s.yest)}</td><td class="n">${num(s.tot)}</td>
          <td class="n" style="color:${s.err / (s.tot || 1) > 0.1 ? "var(--bad)" : "inherit"}">${pctf(100 * s.err / (s.tot || 1))}</td><td class="n">${num(s.r429)}</td>
          <td class="n">${num(s.ms / (s.tot || 1))} ms</td></tr>`).join("") || `<tr><td colspan="7" class="empty">Nessuna chiamata registrata ancora</td></tr>`}
      </tbody></table></div></div>
    </div>
    <h2>Modelli Gemini oggi <small>quota gratuita: si ricarica a mezzanotte del Pacifico (9:00 in Italia)</small></h2>
    <div class="tw"><table><thead><tr><th>Modello</th><th class="n">Chiamate</th><th class="n">Riuscite</th><th class="n">Errori</th><th class="n">429 (limite)</th><th class="n">Tempo medio</th><th>Stato quota</th><th>Usato da</th></tr></thead><tbody>
      ${gmRows.map(([m, s]) => `<tr><td class="mono">${esc(m)}</td><td class="n">${num(s.calls)}</td><td class="n">${num(s.ok)}</td><td class="n">${num(s.err)}</td><td class="n">${num(s.r429)}</td>
        <td class="n">${num(s.ms / (s.calls || 1))} ms</td>
        <td>${blocked[m] ? `<span class="pill warn">⏸ in pausa fino alle ${esc(new Date(blocked[m] * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }))}</span>` : `<span class="pill good">✓ disponibile</span>`}</td>
        <td class="dim">${esc([...s.src].join(", "))}</td></tr>`).join("") || `<tr><td colspan="8" class="empty">Nessuna chiamata Gemini oggi</td></tr>`}
    </tbody></table></div>
    ${last?.data?.state_quotas ? `<p class="sub">Davide (${esc(last?.data?.model_rank?.decision_model || "Decision")}): ${last.data.state_quotas.decision_blocked_until && last.data.state_quotas.decision_blocked_until * 1000 > Date.now() ? "in pausa fino alle " + esc(new Date(last.data.state_quotas.decision_blocked_until * 1000).toLocaleTimeString("it-IT")) : "disponibile"} ·
      Embedding: ${last.data.state_quotas.embed_blocked_until && last.data.state_quotas.embed_blocked_until * 1000 > Date.now() ? "in pausa" : "disponibile"}</p>` : ""}
    ${(() => {
      // classifica dei modelli usata dal giro: punteggi Artificial Analysis + secondi di risposta misurati
      const rk = (api.runs || []).find(r => r.data?.model_rank && !r.data.model_rank.error)?.data?.model_rank;
      if (!rk) return "";
      const lat = rk.latency || {}, lim = rk.role_max_latency || {};
      const coolNow = new Map((D.extra?.cooldowns || []).filter(c => ts(c.until) > Date.now()).map(c => [c.model, c]));
      const PROV = { gemini: "Google Gemini", nvidia: "NVIDIA", groq: "Groq", openrouter: "OpenRouter (:free)" };
      const rows = [...(rk.gemini || []), ...(rk.external || [])].filter(r => r.score != null)
        .sort((a, b) => b.score - a.score || (b.tps || 0) - (a.tps || 0));
      const roles = sec => Object.entries(lim).filter(([, max]) => sec == null || sec <= max).map(([r]) => ({ sofia: "schedine", intel: "notizie", posts: "post" }[r] || r));
      const srcTxt = rk.source === "aa" ? `aggiornati ogni giorno dall'API di Artificial Analysis (indice v${esc(rk.version)})` : `letti dalla classifica il ${esc(rk.static_date)} (con la chiave ARTIFICIAL_ANALYSIS_API_KEY si aggiornano da soli)`;
      const RN = { sofia: "schedine", intel: "notizie", posts: "post" };
      const st = rk.strategy || {};
      const byMax = Object.keys(st).filter(r => st[r] === "max").map(r => RN[r] || r), byEff = Object.keys(st).filter(r => st[r] !== "max").map(r => RN[r] || r);
      const how = byMax.length ? `Per <b>${esc(byMax.join(" e "))}</b> scrive il più intelligente disponibile, anche se lento. Per <b>${esc(byEff.join(" e "))}</b> conta il rapporto intelligenza/tempo: un modello molto più veloce può passare davanti a uno appena più intelligente.` : "Ogni testo prova i modelli dall'alto in basso: il più intelligente disponibile scrive.";
      return sec("Modelli IA in ordine di intelligenza", `${how} Un modello troppo lento per un compito resta come ultima riserva. Punteggi ${srcTxt}.`) +
        `<div class="tw"><table><thead><tr><th>Modello</th><th>Servizio</th><th class="n">Intelligenza</th><th class="n">Risposta</th><th>Usato per</th><th>Stato</th></tr></thead><tbody>${rows.map(r => {
          const tag = r.provider === "gemini" ? r.model : `${r.provider}:${r.model}`;
          const sec = lat[tag], c = coolNow.get(tag), ro = r.provider === "gemini" ? ["tutto"] : roles(sec);
          return `<tr><td class="mono">${esc(r.model)}</td><td>${esc(PROV[r.provider] || r.provider)}</td>
            <td class="n"><b>${num(r.score)}</b>${r.source === "stima" ? ' <span class="dim" data-tip="Non in classifica: stima prudente">~</span>' : ""}</td>
            <td class="n">${sec != null ? esc(num(sec, sec < 10 ? 1 : 0) + " s") : '<span class="dim">—</span>'}</td>
            <td>${ro.length ? esc(ro.join(", ")) : '<span class="dim">solo come riserva (lento)</span>'}</td>
            <td>${c ? `<span class="pill warn">⏸ ${esc(c.reason || "in pausa")}</span>` : '<span class="pill good">✓ pronto</span>'}</td></tr>`;
        }).join("")}</tbody></table></div>
        <p class="sub">Punteggi: <a href="https://artificialanalysis.ai/leaderboards/models" target="_blank" rel="noopener noreferrer">Artificial Analysis Intelligence Index</a>. "~" = stima per i Gemini Flash non in classifica.</p>`;
    })()}
    <h2>Pause dei modelli IA <small>condivise tra giro nel cloud e chat: un modello lento o senza quota viene saltato da tutti</small></h2>
    ${(() => {
      const cl = (D.extra?.cooldowns || []);
      const nowT = Date.now();
      return cl.length ? `<div class="tw"><table><thead><tr><th>Modello</th><th>Motivo</th><th>Da chi</th><th>Fino alle</th><th>Stato</th><th></th></tr></thead><tbody>${cl.map(c => {
        const on = ts(c.until) > nowT;
        return `<tr><td class="mono">${esc(c.model)}</td><td>${esc(c.reason || "")}</td><td>${esc({ cloud: "giro nel cloud", "chat-sofia": "chat IA", admin: "dashboard" }[c.source] || c.source || "")}</td>
          <td class="nw">${esc(dt(c.until))}</td><td>${on ? `<span class="pill warn">⏸ in pausa ancora ${esc(dur((ts(c.until) - nowT) / 1000))}</span>` : '<span class="pill good">✓ di nuovo disponibile</span>'}</td>
          <td>${on ? `<button class="btn sm" type="button" data-unpause="${esc(c.model)}">Sblocca ora</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div>` : `<div class="card empty">Nessuna pausa nelle ultime 24 ore</div>`;
    })()}
    <div class="grid g2" style="margin-top:12px">
      ${card("Chiavi delle IA di riserva", (D.extra?.llm_keys || []).length ? `<dl class="kv">${D.extra.llm_keys.map(k => `<dt>${esc(k.provider)}</dt><dd>${k.present ? '<span class="pill good">✓ presente</span>' : '<span class="pill bad">✕ mancante</span>'} <span class="dim">aggiornata ${esc(ago(k.updated_at))}</span></dd>`).join("")}</dl>` : `<div class="empty">Nessuna chiave condivisa con la chat</div>`, "la chiave non viene mai mostrata")}
      ${card("Chat IA delle persone", (() => {
        const ev = (api.events || []).filter(e => e.source === "chat-sofia" && e.service !== "github-pages");
        const byM = {}; ev.forEach(e => { const k = `${SERVICE_NAMES[e.service] || e.service} · ${e.model || "?"}`; byM[k] = (byM[k] || 0) + 1; });
        return ev.length ? `<p class="sub">Ultime ${num(ev.length)} risposte · ${pctf(100 * ev.filter(e => e.ok).length / ev.length, 0)} riuscite · tempo medio ${num(ev.reduce((t, e) => t + (e.ms || 0), 0) / ev.length)} ms</p>` +
          hbars(Object.entries(byM).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n)) : `<div class="empty">Nessuna domanda recente alla chat</div>`;
      })(), "modelli usati")}
    </div>
    <h2>Funzioni Supabase <small>ultime chiamate esterne di chat-sofia, auth-signup e auth-password</small></h2>
    ${(api.events || []).some(e => e.service !== "github-pages") ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Funzione</th><th>Servizio</th><th>Modello</th><th class="n">Esito</th><th class="n">Tempo</th></tr></thead><tbody>${api.events.filter(e => e.service !== "github-pages").slice(0, 60).map(e => `
      <tr><td class="nw">${esc(dt(e.ts))}</td><td>${esc(e.source)}</td><td>${esc(SERVICE_NAMES[e.service] || e.service)}</td><td class="mono">${esc(e.model || "")}</td>
      <td class="n"><span class="pill ${e.ok ? "good" : "bad"}">${e.ok ? "✓" : "✕"} ${esc(e.status ?? "")}</span></td><td class="n">${num(e.ms)} ms</td></tr>`).join("")}</tbody></table></div>` : `<div class="card empty">Nessuna chiamata registrata ancora</div>`}
    <h2>Risorse del piano gratuito</h2>
    <div class="grid g3">
      ${meterCard("Database Supabase", sys.db_bytes, FREE_DB_BYTES)}
      ${meterCard("Archivio foto (Storage)", sys.storage_bytes, FREE_STORAGE_BYTES, `${num(sys.storage_files)} file`)}
      ${card("Account", `<div class="kpi" style="border:0;padding:0"><div class="v">${num(sys.auth_users)}</div><div class="s">utenti registrati · limite gratuito 50.000 attivi al mese · ${num(sys.unconfirmed)} email non confermate</div></div>`)}
    </div>
    <div class="card" style="margin-top:12px"><h3>Tabelle più grandi</h3>${hbars((sys.tables || []).map(t => ({ k: `${t.k} (${num(Math.max(0, t.rows))} righe)`, n: t.bytes })), { max: 15, fmt: bytes })}</div>
    ${last ? `<details class="raw" style="margin-top:12px"><summary>Dati grezzi dell'ultimo giro</summary><pre>${esc(JSON.stringify(last.data, null, 1))}</pre></details>` : ""}`;
  $("apiSvc").value = apiService;
  $("apiSvc").onchange = e => { apiService = e.target.value; renderApi(); };
  const start = (btn, forza) => act(btn, () => worker("/admin/run", { method: "POST", body: JSON.stringify({ forza_ia: forza }) }), "Giro avviato: i dati arrivano tra 3-8 minuti")
    .then(r => { if (r) setTimeout(loadAll, 8000); });
  $("tab-api").querySelectorAll("[data-unpause]").forEach(b => b.onclick = async () => {
    if (await act(b, () => rpc("admin_clear_cooldown", { p_model: b.dataset.unpause }), "Modello sbloccato")) loadAll();
  });
  $("runNow").onclick = e => start(e.target, false);
  $("runAi").onclick = e => { if (confirm("Avviare un giro forzando subito l'IA? Consuma quota Gemini.")) start(e.target, true); };
}
function meterCard(title, used, total, extra = "") {
  const p = total ? 100 * (used || 0) / total : 0;
  return card(title, `<div class="kpi" style="border:0;padding:0"><div class="v">${bytes(used)}</div><div class="s">su ${bytes(total)} (${pctf(p)})${extra ? " · " + esc(extra) : ""}</div></div>
    <div class="meter ${p > 90 ? "bad" : p > 70 ? "warn" : ""}" role="meter" aria-valuenow="${p.toFixed(0)}" aria-valuemin="0" aria-valuemax="100"><div style="width:${Math.min(100, p).toFixed(1)}%"></div></div>`);
}

// ------------------------------------------------------------------ Gioco e contenuti
function renderGame() {
  const c = D.content || { slips: [], comments: [], shares: [] };
  const g = D.ov?.game || {};
  const reps = Array.isArray(D.reports) ? D.reports : [];
  const openReps = reps.filter(r => r.status === "open").length;
  const repReasonLbl = { offensivo: "Offensivo", spam: "Spam", contenuto_inappropriato: "Inappropriato", altro: "Altro" };
  const repStPill = s => s === "open" ? `<span class="pill warn">Aperta</span>` : s === "resolved" ? `<span class="pill good">Risolta</span>` : `<span class="pill">Ignorata</span>`;
  const repHtml = reps.length
    ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Chi segnala</th><th>Tipo</th><th>Motivo</th><th>Riferimento / Nota</th><th>Stato</th><th></th></tr></thead><tbody>${reps.map(r => `
      <tr><td class="nw">${esc(dt(r.created_at))}</td>
        <td class="nw">${r.reporter_username ? esc(r.reporter_username) : `<span class="dim">Account eliminato</span>`}</td>
        <td>${esc(r.target_kind)}</td>
        <td>${esc(repReasonLbl[r.reason] || r.reason)}</td>
        <td><span class="mono dim">${esc(r.target_ref)}</span>${r.note ? `<div>${esc(r.note)}</div>` : ""}</td>
        <td>${repStPill(r.status)}</td>
        <td class="nw">${r.status === "open"
          ? `<button class="btn sm" type="button" data-rep-act="resolved" data-rep-id="${r.id}">Risolvi</button> <button class="btn sm ghost" type="button" data-rep-act="dismissed" data-rep-id="${r.id}">Ignora</button>`
          : ""}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="card empty">Nessuna segnalazione</div>`;
  $("tab-game").innerHTML = `
    <h2>Segnalazioni degli utenti <small>${openReps} aperte su ${reps.length}</small></h2>
    <div id="gReports">${repHtml}</div>
    <div class="grid g2">
      ${card("Mercati più giocati", hbars(g.markets || []))}
      ${card("Campionati più giocati", hbars(g.leagues || []))}
    </div>
    <h2>Schedine delle persone <small>${c.slips.length} più recenti</small></h2>
    <div class="toolbar"><select class="in" id="gF" aria-label="Filtro schedine"><option value="all">Tutte</option><option value="pending">In corso</option><option value="stale">In corso da troppo (partita 3+ giorni fa)</option><option value="won">Vinte</option><option value="lost">Perse</option></select></div>
    <div id="gSl"></div>
    <h2>Post delle persone <small>${num(D.extra?.people_posts?.total)} in tutto</small></h2>
    <div id="gPosts">${(D.extra?.people_posts?.recent || []).length ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Chi</th><th>Testo</th><th class="n">Commenti</th><th></th></tr></thead><tbody>${D.extra.people_posts.recent.map(p => `
      <tr><td class="nw">${esc(dt(p.created_at))}</td><td class="nw"><a href="#" data-user="${esc(p.user_id)}">${esc(p.username)}</a></td><td>${esc(p.body)}</td><td class="n">${num(p.comments)}</td>
      <td><button class="btn sm danger" type="button" data-del="post" data-id="${p.id}">Elimina</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="card empty">Nessun post</div>`}</div>
    <h2>Commenti <small>${c.comments.length} più recenti</small></h2>
    <div class="toolbar"><input class="in" id="cQ" type="search" placeholder="Cerca nei commenti…" aria-label="Cerca commenti"></div>
    <div id="gCm"></div>
    <h2>Condivisioni <small>${c.shares.length} più recenti</small></h2>
    ${c.shares.length ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Chi</th><th>Testo</th><th>Post</th><th></th></tr></thead><tbody>${c.shares.map(s => `
      <tr><td class="nw">${esc(dt(s.created_at))}</td><td>${esc(s.username)}</td><td>${esc(s.body || "")}</td><td class="mono dim">${esc(s.post_key)}</td>
      <td><button class="btn sm danger" type="button" data-del="share" data-id="${s.id}">Elimina</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="card empty">Nessuna condivisione</div>`}`;
  $("gF").value = gameFilter.s;
  $("cQ").value = gameFilter.q;
  const drawSlips = () => {
    gameFilter.s = $("gF").value;
    const f = gameFilter.s;
    const rows = c.slips.filter(s => f === "all" || (f === "stale" ? s.status === "pending" && s.first_kickoff && Date.now() - ts(s.first_kickoff) > 3 * 86400000 : s.status === f));
    $("gSl").innerHTML = rows.length ? `<div class="tw"><table><thead><tr><th>#</th><th>Quando</th><th>Chi</th><th>Partite</th><th class="n">Puntata</th><th class="n">Quota</th><th class="n">Vincita</th><th>Stato</th><th></th></tr></thead><tbody>${rows.map(s => {
      const st = ST[s.status] || ["", s.status];
      return `<tr><td class="dim">${s.id}</td><td class="nw">${esc(dt(s.created_at))}</td><td class="nw"><a href="#" data-user="${esc(s.user_id)}">${esc(s.username)}</a></td>
        <td>${esc(s.summary || "")}<div class="dim">${num(s.legs)} partite${s.legs_pending ? ` · ${num(s.legs_pending)} da giocare` : ""} · prima ${esc(dt(s.first_kickoff))}</div></td>
        <td class="n">${eur(s.stake)}</td><td class="n">${num(s.total_odds, 2)}</td><td class="n">${s.status === "pending" ? "—" : eur(s.payout)}</td>
        <td><span class="pill ${st[0]}">${esc(st[1])}</span></td><td class="nw">${s.status === "pending" ? slipButtons(s.id) : ""}</td></tr>`;
    }).join("")}</tbody></table></div>` : `<div class="card empty">Nessuna schedina</div>`;
    wireSlipActions($("gSl"));
    $("gSl").querySelectorAll("[data-user]").forEach(a => a.onclick = e => { e.preventDefault(); openUser(a.dataset.user); });
  };
  const drawComments = () => {
    gameFilter.q = $("cQ").value;
    const q = gameFilter.q.toLowerCase();
    $("gCm").innerHTML = commentsList(c.comments.filter(x => !q || String(x.body).toLowerCase().includes(q) || String(x.username).toLowerCase().includes(q)));
    wireCommentActions($("gCm"));
  };
  wireCommentActions($("gPosts"));
  $("gPosts").querySelectorAll("[data-user]").forEach(a => a.onclick = e => { e.preventDefault(); openUser(a.dataset.user); });
  if ($("gReports")) $("gReports").querySelectorAll("[data-rep-act]").forEach(btn => btn.onclick = async () => {
    const ok = await act(btn, () => rpc("admin_resolve_report", { p_id: Number(btn.dataset.repId), p_status: btn.dataset.repAct }),
      btn.dataset.repAct === "resolved" ? "Segnalazione risolta" : "Segnalazione ignorata");
    if (ok) { D.reports = await rpc("admin_list_reports", { p_limit: 50 }).catch(() => D.reports); renderGame(); }
  });
  $("gF").onchange = drawSlips; $("cQ").oninput = debounce(drawComments, 150);
  drawSlips(); drawComments();
  wireCommentActions($("tab-game").querySelector("h2:last-of-type").nextElementSibling || $("tab-game"));
}

// ------------------------------------------------------------------ Impostazioni
function renderSettings() {
  const s = D.settings;
  const sw = (key, title, desc, inverted = false, defaultOn = true) => {
    const on = inverted ? s[key] !== true : (s[key] === undefined ? defaultOn : s[key] === true);
    return `<div class="sw"><div class="t"><b>${esc(title)}</b><span>${esc(desc)}</span></div>
      <label class="tg"><input type="checkbox" data-set="${key}" data-inv="${inverted ? 1 : 0}" ${on ? "checked" : ""} aria-label="${esc(title)}"><span></span></label></div>`;
  };
  const ann = s.announcement || {}, rel = s.reload || {};
  const paused = new Set(s.bots_paused || []);
  $("tab-settings").innerHTML = `
    <div class="grid g2">
      <div class="card"><h3>Interruttori</h3>
        ${sw("signups_enabled", "Nuove iscrizioni", "Se spento, nessuno può creare un account (email o Google).")}
        ${sw("facebook_login", "Accesso con Facebook", "Mostra il pulsante \"Continua con Facebook\". Accendilo solo quando l'app Meta è pubblicata: prima funziona solo per chi la gestisce.", false, false)}
        ${sw("slips_enabled", "Giocate delle persone", "Se spento, nessuno può giocare nuove schedine.")}
        ${sw("comments_enabled", "Commenti e condivisioni", "Se spento, le persone non possono commentare né condividere.")}
        ${sw("maintenance", "Manutenzione", "Blocca giocate, commenti, follow e iscrizioni e mostra un avviso in cima all'app.", false, false)}
        ${sw("ai_paused", "IA attiva (Gemini)", "Se spento, il giro nel cloud non chiama Gemini (Sofia, notizie, post).", true)}
        ${sw("social_paused", "Post e commenti degli agenti", "Se spento, gli agenti giocano ma non scrivono sui social.", true)}
      </div>
      <div class="card"><h3>Annuncio in cima all'app</h3>
        <form class="form" id="annForm">
          <label>Testo (vuoto = nessun annuncio) <textarea class="in" name="text" maxlength="300">${esc(ann.text || "")}</textarea></label>
          <label>Tipo <select class="in" name="level">
            <option value="info">Informazione</option><option value="ok">Buona notizia</option><option value="warn">Attenzione</option><option value="danger">Importante</option></select></label>
          <div class="toolbar" style="margin:0"><button class="btn pri" type="submit">Pubblica annuncio</button><button class="btn" type="button" id="annClear">Togli annuncio</button></div>
          <p class="sub">Ognuno può chiuderlo con la ×; un testo nuovo ricompare a tutti.</p>
        </form>
      </div>
      <div class="card"><h3>Soldi virtuali e limiti</h3>
        <form class="form" id="numForm">
          <div class="row">
            <label>Bonus di benvenuto (€) <input class="in" type="number" name="signup_bonus" min="0" step="1" value="${esc(s.signup_bonus ?? 1000)}"></label>
            <label>Schedine in corso max <input class="in" type="number" name="max_pending_slips" min="1" max="200" step="1" value="${esc(s.max_pending_slips ?? 30)}"></label>
          </div>
          <div class="row">
            <label>Ricarica gratuita (€) <input class="in" type="number" name="amount" min="0" step="1" value="${esc(rel.amount ?? 250)}"></label>
            <label>Si attiva sotto (€) <input class="in" type="number" name="threshold" min="0" step="1" value="${esc(rel.threshold ?? 50)}"></label>
            <label>Ogni quanti giorni <input class="in" type="number" name="cooldown_days" min="0" step="1" value="${esc(rel.cooldown_days ?? 7)}"></label>
          </div>
          <div><button class="btn pri" type="submit">Salva</button></div>
        </form>
      </div>
      <div class="card"><h3>Agenti che giocano</h3>
        <p class="sub">Spegni un agente per metterlo in pausa: dal prossimo giro non gioca nuove schedine (le sue in corso vengono comunque refertate). Per toglierlo del tutto dal sito usa "Nascondi dal sito" nella sua scheda (sezione Agenti IA).</p>
        ${(D.bots || []).filter(b => !(s.bots_hidden || []).includes(b.id)).map(b => `<div class="sw"><div class="t"><b>${esc(b.name)}</b><span>${esc(b.style || b.strategy || b.id)} · patrimonio ${eur(b.equity)}</span></div>
          <label class="tg"><input type="checkbox" data-bot="${esc(b.id)}" ${paused.has(b.id) ? "" : "checked"} aria-label="${esc(b.name)} gioca"><span></span></label></div>`).join("") || `<div class="empty">Elenco agenti non disponibile</div>`}
      </div>
      ${hiddenBotsCard()}
      <div class="card"><h3>Notifiche</h3>
        <p class="sub">Manda un avviso nella campanella di tutti gli iscritti (e sui dispositivi con le notifiche attive).</p>
        <button class="btn" type="button" id="setNotifyAll">📣 Notifica a tutti</button>
      </div>
    </div>`;
  $("annForm").level.value = ann.level || "info";
  const save = (key, value, msg = "Impostazione salvata") => act(null, () => rpc("admin_set_setting", { p_key: key, p_value: value }), msg).then(r => { if (r) D.settings[key] = value; return r; });
  $("tab-settings").querySelectorAll("[data-set]").forEach(inp => inp.onchange = async () => {
    const inv = inp.dataset.inv === "1", key = inp.dataset.set;
    const value = inv ? !inp.checked : inp.checked;
    if (key === "maintenance" && value && !confirm("Attivare la manutenzione? Nessuno potrà giocare né commentare finché non la spegni.")) { inp.checked = false; return; }
    if (!(await save(key, value))) inp.checked = !inp.checked;
  });
  $("tab-settings").querySelectorAll("[data-bot]").forEach(inp => inp.onchange = async () => {
    const set = new Set(D.settings.bots_paused || []);
    if (inp.checked) set.delete(inp.dataset.bot); else set.add(inp.dataset.bot);
    if (!(await save("bots_paused", [...set], inp.checked ? "Agente riattivato dal prossimo giro" : "Agente in pausa dal prossimo giro"))) inp.checked = !inp.checked;
  });
  wireHiddenBots($("tab-settings"));
  $("annForm").onsubmit = e => { e.preventDefault(); save("announcement", { text: e.target.text.value.trim(), level: e.target.level.value }, "Annuncio pubblicato"); };
  $("annClear").onclick = () => { $("annForm").text.value = ""; save("announcement", { text: "", level: "info" }, "Annuncio tolto"); };
  $("numForm").onsubmit = async e => {
    e.preventDefault();
    const f = e.target, n = k => Math.max(0, Number(f[k].value) || 0);
    const subBtn = e.submitter || f.querySelector("button[type=submit]");
    if (subBtn) subBtn.disabled = true;
    try {
      const r1 = await save("signup_bonus", n("signup_bonus"), null);
      const r2 = await save("max_pending_slips", Math.max(1, Math.round(n("max_pending_slips"))), null);
      const r3 = await save("reload", { amount: n("amount"), threshold: n("threshold"), cooldown_days: Math.round(n("cooldown_days")) }, null);
      if (r1 && r2 && r3) toast("Valori salvati");
      else toast("Alcuni valori non sono stati salvati");
    } finally {
      if (subBtn) subBtn.disabled = false;
    }
  };
  $("setNotifyAll").onclick = () => notifyDialog(null);
}

// ------------------------------------------------------------------ Registro
const AUDIT_NAMES = { update_user: "Modifica persona", ban: "Sospensione", unban: "Riattivazione", delete_user: "Eliminazione account", settle_slip: "Schedina chiusa a mano",
  delete_comment: "Commento eliminato", delete_share: "Condivisione eliminata", delete_post: "Post eliminato", clear_cooldown: "Modello IA sbloccato", notify: "Notifica inviata", setting: "Impostazione" };
function auditTable(list) {
  if (!list.length) return `<div class="empty">Nessuna azione registrata</div>`;
  const name = id => (D.users.find(u => u.id === id) || {}).username;
  return `<div class="tw"><table><thead><tr><th>Quando</th><th>Azione</th><th>Su</th><th>Dettagli</th></tr></thead><tbody>${list.map(a => `
    <tr><td class="nw">${esc(dt(a.ts))}</td><td>${esc(AUDIT_NAMES[a.action] || a.action)}</td><td>${esc(name(a.target) || a.target || "")}</td>
    <td class="mono dim">${esc(JSON.stringify(a.details || {}).slice(0, 300))}</td></tr>`).join("")}</tbody></table></div>`;
}
function renderAudit() {
  $("tab-audit").innerHTML = `<h2>Registro delle azioni fatte dalla dashboard</h2>${auditTable(D.content?.audit || [])}`;
}

// ------------------------------------------------------------------ navigazione e avvio
function showTab(t) {
  document.querySelectorAll("#nav button").forEach(b => { const on = b.dataset.tab === t; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  document.querySelectorAll("main > section").forEach(s => s.hidden = s.id !== "tab-" + t);
  try { sessionStorage.setItem("cb_admin_tab", t); } catch (e) {}
  if (location.hash !== "#" + t) history.replaceState(null, "", "#" + t);
}
document.querySelectorAll("#nav button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
$("reload").onclick = loadAll;
function setPeriod(d, reload = true) {
  d = [7, 30, 90, 365].includes(Number(d)) ? Number(d) : 30;
  $("period").value = String(d);
  document.querySelectorAll("#periodSeg button").forEach(b => { const on = Number(b.dataset.d) === d; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  try { localStorage.setItem("cb_admin_days", String(d)); } catch (e) {}
  if (reload) loadAll();
}
document.querySelectorAll("#periodSeg button").forEach(b => b.onclick = () => setPeriod(b.dataset.d));
try { setPeriod(localStorage.getItem("cb_admin_days") || 30, false); } catch (e) { setPeriod(30, false); }
async function boot() {
  if (!AUTH?.refresh_token) { showLogin(); return; }
  try {
    const ok = await rpc("is_admin");
    if (ok !== true) { showLogin("Questo account non è amministratore. Accedi con l'account admin."); return; }
  } catch (e) { showLogin(e.message); return; }
  $("login").hidden = true; $("app").hidden = false;
  $("who").textContent = AUTH.user?.email || "";
  let t = location.hash.slice(1); try { t = t || sessionStorage.getItem("cb_admin_tab") || "overview"; } catch (e) {}
  showTab($("tab-" + t) ? t : "overview");
  await loadAll();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (Date.now() - lastAdminActivity > ADMIN_IDLE_MS) {
      clearAdminSession("Sessione scaduta per inattività. Accedi di nuovo.");
      return;
    }
    if (document.visibilityState === "visible" && !document.querySelector(".drawer")) loadAll();
  }, 120000);
}
handleOAuthReturn().then(done => { if (!done) boot(); });
