/* CombiBet - dashboard di amministrazione.
   Legge i dati con le funzioni Supabase admin_* (che controllano is_admin lato server),
   i giri nel cloud dal Worker Cloudflare (/admin/*) e i bot dai dati pubblicati. */
"use strict";
const SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S";
const WORKER = "https://combibet-sveglia.andreaviola1111.workers.dev";
const FREE_DB_BYTES = 500 * 1024 * 1024;       // piano gratuito Supabase
const FREE_STORAGE_BYTES = 1024 * 1024 * 1024;
const GEMINI_ORDER = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite",
  "gemma-4-31b-it", "gemma-4-26b-a4b-it", "gemini-decision-1", "gemini-embedding-2", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
const SERVICE_NAMES = { espn: "ESPN (partite, quote, risultati)", gemini: "Google Gemini (IA)", oddsapi: "The Odds API (quote)",
  apifootball: "API-Football", openmeteo: "Open-Meteo (meteo)", googlenews: "Google News", bluesky: "Bluesky", telegram: "Telegram",
  groq: "Groq (riserva IA)", openrouter: "OpenRouter (riserva IA)", rss: "Feed RSS testate", supabase: "Supabase",
  "github-pages": "Dati pubblicati (Pages)", hibp: "HaveIBeenPwned (password)", altro: "Altro" };
const TAB_NAMES = { dash: "Per te", live: "Live", play: "Gioca", rank: "Classifica", bots: "Agenti", search: "Cerca", me: "Profilo" };
const PLATFORM_NAMES = { "app-android": "App Android", "app-windows": "App Windows", app: "App", pwa: "App installata (PWA)", web: "Sito web" };

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 0) => Number(v || 0).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });
const eur = v => "€ " + num(v, 2);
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
  else if (a.startsWith(AV_PREFIX)) src = a;
  if (src) return `<img class="av" style="width:${size}px;height:${size}px" src="${esc(src)}" alt="">`;
  return `<span class="av" style="width:${size}px;height:${size}px;background:${safeColor(u.color)}">${esc(String(u.username || "?").slice(0, 1).toUpperCase())}</span>`;
}

// ------------------------------------------------------------------ accesso
let AUTH = null;
try { AUTH = JSON.parse(localStorage.getItem("schedine_auth") || "null"); } catch (e) {}
const sbHeaders = tok => tok ? { apikey: SB_KEY, Authorization: "Bearer " + tok } : { apikey: SB_KEY };
function saveAuth(a) { AUTH = a; try { localStorage.setItem("schedine_auth", JSON.stringify(a)); } catch (e) {} }
async function token() {
  if (!AUTH || !AUTH.refresh_token) return null;
  if (!AUTH.expires_at || Date.now() / 1000 > AUTH.expires_at - 60) {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: AUTH.refresh_token }),
    });
    if (!r.ok) { AUTH = null; try { localStorage.removeItem("schedine_auth"); } catch (e) {} return null; }
    const d = await r.json();
    saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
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
  if (!confirm("Uscire dall'account anche nell'app su questo dispositivo?")) return;
  if (AUTH?.access_token) fetch(`${SB_URL}/auth/v1/logout`, { method: "POST", headers: sbHeaders(AUTH.access_token) }).catch(() => {});
  AUTH = null; try { localStorage.removeItem("schedine_auth"); } catch (e) {}
  showLogin("Sei uscito.");
};
function showLogin(msg) { $("app").hidden = true; $("login").hidden = false; if (msg) $("loginMsg").textContent = msg; }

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
document.addEventListener("mousemove", e => {
  const el = e.target.closest?.("[data-tip]");
  if (!el) { tip.style.display = "none"; return; }
  tip.innerHTML = el.getAttribute("data-tip");
  tip.style.display = "block";
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 10;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y < 8) y = e.clientY + 16;
  tip.style.left = x + "px"; tip.style.top = y + "px";
});
document.addEventListener("scroll", () => { tip.style.display = "none"; }, true);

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
    const t = tipFn ? tipFn(r) : `${esc(label(r))}<br><b>${esc(fmt(r.v))}</b>`;
    const rad = Math.min(4, bw / 2, h);
    const path = h > 0 ? `M${x},${T + ih} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${T + ih} Z` : "";
    g += `<rect class="hit" x="${L + i * slot}" y="${T}" width="${slot}" height="${ih}" data-tip="${esc(t)}"/>` + (path ? `<path class="bar" d="${path}"/>` : "");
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
  points.forEach((p, i) => { if (i % step === 0 || i === points.length - 1) g += `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="7" fill="transparent" data-tip="${esc(dt(p.t))}<br><b>${esc(fmt(p.v))}</b>"/>`; });
  g += `<text x="${L}" y="${H - 4}">${esc(dshort(x0))}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${esc(dshort(x1))}</text>`;
  return `<svg class="chart" style="height:160px" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Andamento">${g}</svg>`;
}
function hbars(rows, { label = r => r.k, max = 12, fmt = num } = {}) {
  rows = (rows || []).filter(r => r.n > 0);
  if (!rows.length) return `<div class="empty">Ancora nessun dato</div>`;
  const tot = rows.reduce((a, r) => a + Number(r.n), 0), top = Math.max(...rows.map(r => Number(r.n)));
  return `<div class="hb">${rows.slice(0, max).map(r => `<div class="hb-row" data-tip="${esc(label(r))}<br><b>${esc(fmt(r.n))}</b> (${pctf(100 * r.n / tot)})">
    <span class="hb-k">${esc(label(r))}</span><span class="hb-t"><span class="hb-f" style="display:block;width:${(100 * r.n / top).toFixed(1)}%"></span></span>
    <span class="hb-v">${esc(fmt(r.n))} <small>${pctf(100 * r.n / tot, 0)}</small></span></div>`).join("")}</div>`;
}
const card = (title, body, sub = "") => `<div class="card"><h3>${esc(title)}${sub ? ` <span class="sub">${esc(sub)}</span>` : ""}</h3>${body}</div>`;
const kpi = (l, v, s = "", t = "") => `<div class="kpi"${t ? ` data-tip="${esc(t)}"` : ""}><div class="l">${esc(l)}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`;
function sortable(tableEl, rows, cols, rowHtml, onClick) {
  let key = null, dir = -1;
  const body = tableEl.querySelector("tbody");
  const draw = () => {
    const list = key ? [...rows].sort((a, b) => {
      const c = cols.find(c => c.k === key), va = c.v(a), vb = c.v(b);
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
    }) : rows;
    body.innerHTML = list.map(rowHtml).join("") || `<tr><td colspan="${cols.length}" class="empty">Nessun risultato</td></tr>`;
    if (onClick) body.querySelectorAll("tr[data-id]").forEach(tr => tr.onclick = () => onClick(tr.dataset.id));
  };
  tableEl.querySelectorAll("th[data-sort]").forEach(th => th.onclick = () => {
    const k = th.dataset.sort; dir = key === k ? -dir : -1; key = k; draw();
  });
  draw();
}

// ------------------------------------------------------------------ dati
const D = { ov: null, users: [], sessions: [], api: null, content: null, settings: {}, runs: null, bots: [], days: 30 };
async function loadAll() {
  D.days = Number($("period").value) || 30;
  $("reload").disabled = true; $("updated").textContent = "Carico i dati…";
  const res = await Promise.allSettled([
    rpc("admin_overview", { p_days: D.days }),
    rpc("admin_users"),
    rpc("admin_sessions", { p_limit: 600 }),
    rpc("admin_api", { p_days: Math.min(90, Math.max(14, D.days)) }),
    rpc("admin_content", { p_limit: 300 }),
    fetch(`${SB_URL}/rest/v1/app_settings?select=*`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
    worker("/admin/runs"),
    fetch(`data/state.json?t=${Date.now()}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null),
  ]);
  const val = (i, d) => res[i].status === "fulfilled" ? res[i].value : (console.warn(res[i].reason), d);
  D.ov = val(0, null); D.users = val(1, []) || []; D.sessions = val(2, []) || []; D.api = val(3, null);
  D.content = val(4, null); D.runs = val(6, null);
  D.settings = Object.fromEntries((val(5, []) || []).map(r => [r.key, r.value]));
  const st = val(7, null); D.bots = st?.bots || [];
  const failed = res.filter(r => r.status === "rejected").map(r => r.reason?.message).filter(Boolean);
  $("updated").textContent = `Aggiornato alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` +
    (failed.length ? ` · alcune parti non sono state caricate: ${[...new Set(failed)].join("; ")}` : "");
  $("reload").disabled = false;
  renderAll();
}
function renderAll() {
  const fns = { overview: renderOverview, users: renderUsers, traffic: renderTraffic, api: renderApi, game: renderGame, settings: renderSettings, audit: renderAudit };
  for (const [k, fn] of Object.entries(fns)) { try { fn(); } catch (e) { console.error(k, e); $("tab-" + k).innerHTML = `<div class="card err">Errore nel disegnare questa sezione: ${esc(e.message)}</div>`; } }
}

// ------------------------------------------------------------------ Panoramica
function alerts() {
  const out = [];
  const runs = D.api?.runs || [];
  const last = runs[0];
  if (!last) out.push(["warn", "Nessun giro del cloud registrato finora: il primo arriva entro 15 minuti dalla pubblicazione."]);
  else {
    if (Date.now() - ts(last.ts) > 45 * 60000) out.push(["bad", `L'ultimo giro del cloud è di ${ago(last.ts)}: la sveglia potrebbe essersi fermata.`]);
    if (last.ok === false) out.push(["bad", `L'ultimo giro ha avuto errori: ${String(last.error || "").slice(0, 180)}`]);
    const q = last.data?.quotas || {};
    if (q.oddsapi_remaining != null && Number(q.oddsapi_remaining) < 50) out.push(["warn", `The Odds API: restano solo ${q.oddsapi_remaining} richieste questo mese.`]);
    if (q.apifootball_remaining != null && Number(q.apifootball_remaining) < 10) out.push(["warn", `API-Football: restano ${q.apifootball_remaining} richieste oggi.`]);
    const blocked = Object.entries(last.data?.state_quotas?.ai_blocked || {});
    if (blocked.some(([m]) => m === "gemini-4-hydrogen")) out.push(["warn", "Gemini 4 Hydrogen ha finito la quota di oggi: l'IA usa i modelli successivi."]);
    if (blocked.length >= 5) out.push(["bad", `${blocked.length} modelli Gemini sono senza quota: l'IA potrebbe fermarsi.`]);
  }
  const sys = D.ov?.system;
  if (sys && sys.db_bytes > FREE_DB_BYTES * 0.8) out.push(["warn", `Database al ${pctf(100 * sys.db_bytes / FREE_DB_BYTES, 0)} del piano gratuito.`]);
  const stale = (D.content?.slips || []).filter(s => s.status === "pending" && s.first_kickoff && Date.now() - ts(s.first_kickoff) > 3 * 86400000);
  if (stale.length) out.push(["warn", `${stale.length === 1 ? "1 schedina risulta" : stale.length + " schedine risultano"} ancora in corso a 3+ giorni dalla partita: controllale in "Gioco e contenuti".`]);
  if (D.settings.maintenance === true) out.push(["warn", "La manutenzione è attiva: nessuno può giocare né commentare."]);
  if (D.settings.ai_paused === true) out.push(["warn", "L'IA è in pausa dalla dashboard."]);
  if ((D.settings.bots_paused || []).length) out.push(["warn", `Agenti in pausa: ${(D.settings.bots_paused || []).join(", ")}.`]);
  const banned = D.users.filter(u => u.banned_at).length;
  if (banned) out.push(["", `${banned} account sospesi.`]);
  return out;
}
function renderOverview() {
  const o = D.ov;
  if (!o) { $("tab-overview").innerHTML = `<div class="card empty">Dati non disponibili</div>`; return; }
  const u = o.users, a = o.active, g = o.game, s = o.social, r = o.retention;
  const margin = g.staked > 0 ? 100 * (g.staked - g.returned) / g.staked : null;
  const al = alerts();
  const byDay = o.by_day || [];
  const dayLbl = r => dshort(r.d);
  const hours = Array.from({ length: 24 }, (_, h) => ({ x: String(h).padStart(2, "0"), v: (o.hours.find(x => x.h === h) || {}).n || 0 }));
  $("tab-overview").innerHTML = `
    ${al.length ? `<div class="card" style="margin-bottom:12px"><h3>Da controllare</h3><div class="grid" style="gap:6px">${al.map(([lv, t]) =>
      `<div><span class="pill ${lv}">${lv === "bad" ? "⛔ Problema" : lv === "warn" ? "⚠️ Attenzione" : "ℹ️ Info"}</span> ${esc(t)}</div>`).join("")}</div></div>` :
      `<div class="card" style="margin-bottom:12px"><span class="pill good">✓ Tutto regolare</span> <span class="sub">Cloud, quote API, database e impostazioni senza problemi.</span></div>`}
    <h2>Iscritti e attività <small>periodo: ${D.days} giorni</small></h2>
    <div class="kpis">
      ${kpi("Iscritti", num(u.total), `+${num(u.new_7d)} in 7 giorni · +${num(u.new_30d)} in 30`)}
      ${kpi("Nuovi oggi", num(u.new_1d), `${num(u.signed_in_1d)} accessi nelle ultime 24 h`)}
      ${kpi("Online ora", num(a.online_now), "attivi negli ultimi 5 minuti", "Persone e visitatori con l'app aperta negli ultimi 5 minuti")}
      ${kpi("Attivi oggi", num(a.dau), `di cui iscritti ${num(a.dau_users)}`, "Utenti unici (iscritti + visitatori) nelle ultime 24 ore")}
      ${kpi("Attivi 7 giorni", num(a.wau), `iscritti ${num(a.wau_users)}`)}
      ${kpi("Attivi 30 giorni", num(a.mau), `iscritti ${num(a.mau_users)}`)}
      ${kpi("Visitatori", num(a.visitors), `${num(a.anon_visitors)} mai iscritti`, "Dispositivi unici nel periodo")}
      ${kpi("Sessioni", num(a.sessions), `${num(a.avg_hits, 1)} azioni per sessione`)}
      ${kpi("Durata media", dur(a.avg_session_s), `rimbalzo ${pctf(a.bounce_pct)}`, "Rimbalzo: sessioni con una sola schermata")}
      ${kpi("Ritorno dopo 1 giorno", pctf(r.d1_pct), `dopo 7 giorni ${pctf(r.d7_pct)}`, "Iscritti tornati almeno 1 (o 7) giorni dopo l'iscrizione")}
      ${kpi("Conversione", pctf(r.visitor_to_signup_pct), `${num(r.returning_users)} iscritti tornati più giorni`, "Dispositivi che hanno poi fatto l'accesso")}
      ${kpi("Mai giocato", num(u.never_played), `${num(u.banned)} sospesi · ${num(u.reloads)} ricariche`)}
    </div>
    <div class="grid g2" style="margin-top:12px">
      ${card("Iscrizioni al giorno", colChart(byDay.map(r => ({ ...r, v: r.signups })), { label: dayLbl }))}
      ${card("Visitatori unici al giorno", colChart(byDay.map(r => ({ ...r, v: r.visitors })), { label: dayLbl }))}
      ${card("Iscritti attivi al giorno", colChart(byDay.map(r => ({ ...r, v: r.users })), { label: dayLbl }))}
      ${card("Schedine giocate dalle persone al giorno", colChart(byDay.map(r => ({ ...r, v: r.slips })), { label: dayLbl }))}
      ${card("A che ora usano l'app", colChart(hours, { label: r => r.x, tipFn: r => `ore ${r.x}:00<br><b>${num(r.v)}</b> sessioni` }), "ora italiana")}
      ${card("Commenti al giorno", colChart(byDay.map(r => ({ ...r, v: r.comments })), { label: dayLbl }))}
    </div>
    <h2>Gioco e social</h2>
    <div class="kpis">
      ${kpi("Schedine", num(g.slips), `${num(g.pending)} in corso · ${num(g.won)} vinte · ${num(g.lost)} perse`)}
      ${kpi("Puntato", eur(g.staked), `restituito ${eur(g.returned)}`)}
      ${kpi("Margine del banco", pctf(margin), "quanto perdono le persone in media", "(puntato - vinto) / puntato sulle schedine chiuse")}
      ${kpi("In gioco ora", eur(g.at_risk), `saldo totale persone ${eur(g.bankroll_total)}`)}
      ${kpi("Puntata media", eur(g.avg_stake), `quota media ${num(g.avg_odds, 2)} · ${num(g.avg_legs, 1)} partite`)}
      ${kpi("Sistemi", num(g.systems), "schedine a sistema")}
      ${kpi("Commenti", num(s.comments), `${num(s.shares)} condivisioni`)}
      ${kpi("Follow", num(s.follows), `${num(s.reactions)} reazioni`)}
      ${kpi("Notifiche", num(s.notifications), `${num(s.unread)} non lette`)}
      ${kpi("Profili curati", num(s.avatars), `${num(s.bios)} con bio`, "Persone con foto/avatar")}
    </div>
    <div class="grid g3" style="margin-top:12px">
      ${card("Da dove si collegano", hbars(o.breakdown.platform, { label: r => PLATFORM_NAMES[r.k] || r.k }), "visitatori unici")}
      ${card("Paesi", hbars(o.breakdown.country, { label: r => country(r.k), max: 8 }))}
      ${card("Provenienza iscritti", hbars(o.breakdown.signup_source), "primo arrivo")}
    </div>`;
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
      </select>
      <button class="btn" id="uCsv" type="button">⬇ Esporta CSV</button>
      <button class="btn" id="uNotifyAll" type="button">📣 Notifica a tutti</button>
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
      if (!q) return true;
      return [u.username, u.email, u.bio, u.note, deviceLine(u.last_device), u.last_device?.city, u.last_device?.country, sourceLine(u.signup)]
        .some(x => String(x || "").toLowerCase().includes(q));
    });
    sortable($("uT"), rows, cols, u => {
      const prof = (u.returned || 0) - (u.staked || 0);
      return `<tr class="click" data-id="${esc(u.id)}">
        <td><div class="uname">${avatar(u)}<div><b>${esc(u.username)}</b><span class="dim">${esc(u.email || "")}</span>
          ${u.is_admin ? ' <span class="pill">admin</span>' : ""}${u.banned_at ? ' <span class="pill bad">⛔ sospeso</span>' : ""}</div></div></td>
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
  $("uQ").oninput = e => { userFilter.q = e.target.value; apply(); };
  $("uF").onchange = e => { userFilter.f = e.target.value; apply(); };
  $("uCsv").onclick = () => exportUsersCsv();
  $("uNotifyAll").onclick = () => notifyDialog(null);
  apply();
}
function exportUsersCsv() {
  const head = ["id", "nickname", "email", "accesso", "iscritto", "ultimo_accesso", "ultima_attivita", "sessioni", "dispositivi", "piattaforma", "sistema", "browser",
    "modello", "paese", "citta", "provenienza", "landing", "saldo", "patrimonio", "schedine", "vinte", "perse", "puntato", "restituito", "commenti", "follower", "sospeso"];
  const rows = D.users.map(u => [u.id, u.username, u.email, u.provider, u.created_at, u.last_sign_in_at, u.last_seen, u.sessions, u.devices,
    u.last_device?.platform, [u.last_device?.os, u.last_device?.os_ver].filter(Boolean).join(" "), u.last_device?.browser, u.last_device?.model,
    u.last_device?.country, u.last_device?.city, sourceLine(u.signup), u.signup?.landing, u.bankroll, u.equity, u.n, u.won, u.lost, u.staked, u.returned,
    u.comments, u.followers, u.banned_at ? "si" : ""]);
  const csv = [head, ...rows].map(r => r.map(v => { const s = String(v ?? ""); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(";")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `combibet-iscritti-${romeDay()}.csv`; a.click();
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
        ${u.banned_at ? `<button class="btn" type="button" id="uUnban">✓ Riattiva account</button>` : `<button class="btn danger" type="button" id="uBan">⛔ Sospendi</button>`}
        <button class="btn danger" type="button" id="uDel">🗑 Elimina account</button>
      </div>
      <p class="sub">La sospensione blocca giocate, commenti, condivisioni, follow, reazioni e ricariche. L'eliminazione cancella account, schedine e commenti e non si può annullare.</p>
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
      <td><span class="pill ${st[0]}">${st[1]}</span></td>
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
    if (!confirm(btn.dataset.del === "comment" ? "Eliminare questo commento?" : "Eliminare questa condivisione?")) return;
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
  const draw = () => {
    const q = $("sQ").value.toLowerCase(), f = $("sF").value;
    const rows = D.sessions.filter(s => (f === "all" || (f === "users" ? s.user_id : !s.user_id)) &&
      (!q || [s.username, s.city, s.country, s.model, s.browser, s.os, s.isp, s.ref_host, s.utm_source].some(x => String(x || "").toLowerCase().includes(q))));
    $("sTbl").innerHTML = sessionsTable(rows.slice(0, 300));
    $("sTbl").querySelectorAll("[data-user]").forEach(a => a.onclick = e => { e.preventDefault(); openUser(a.dataset.user); });
  };
  $("sQ").oninput = draw; $("sF").onchange = draw; draw();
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
  const gmRows = Object.entries(gm).sort((a, b) => (GEMINI_ORDER.indexOf(a[0]) + 1 || 99) - (GEMINI_ORDER.indexOf(b[0]) + 1 || 99));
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
      ${kpi("API-Football", q.apifootball_remaining != null ? num(q.apifootball_remaining) : "—", q.apifootball_limit != null ? `rimaste oggi su ${num(q.apifootball_limit)}` : "nessun dato (chiave assente)")}
    </div>
    ${last?.error ? `<div class="card" style="margin-top:12px"><h3>Errori dell'ultimo giro</h3><div class="mono">${esc(last.error)}</div></div>` : ""}
    <div class="grid g2" style="margin-top:12px">
      ${card("Esecuzioni su GitHub", gh.length ? `<div class="tw"><table><thead><tr><th>#</th><th>Avvio</th><th>Origine</th><th>Stato</th><th class="n">Durata</th></tr></thead><tbody>${gh.slice(0, 15).map(r => {
          const okk = r.conclusion === "success", run = r.status !== "completed";
          const d = (ts(r.updated_at) - ts(r.run_started_at || r.created_at)) / 1000;
          return `<tr><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${num(r.number)}</a></td><td class="nw">${esc(dt(r.created_at))}</td>
            <td>${esc({ workflow_dispatch: "Sveglia / a mano", schedule: "Orario GitHub", push: "Push" }[r.event] || r.event)}</td>
            <td><span class="pill ${run ? "warn" : okk ? "good" : "bad"}">${run ? "⏳ " + esc(r.status) : okk ? "✓ ok" : "⛔ " + esc(r.conclusion || "?")}</span></td>
            <td class="n">${run ? "—" : esc(dur(d))}</td></tr>`;
        }).join("")}</tbody></table></div>` : `<div class="empty">Elenco non disponibile</div>`)}
      ${card("Fasi dell'ultimo giro", hbars(Object.entries(phases).map(([k, v]) => ({ k: { gioco: "Partite, quote e giocate", posts: "Post degli agenti", social: "Commenti e social", podcast: "Podcast" }[k] || k, n: Math.round(v) })), { label: r => r.k + " (s)" }), "secondi")}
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
    ${last?.data?.state_quotas ? `<p class="sub">Davide (Decision): ${last.data.state_quotas.decision_blocked_until && last.data.state_quotas.decision_blocked_until * 1000 > Date.now() ? "in pausa fino alle " + esc(new Date(last.data.state_quotas.decision_blocked_until * 1000).toLocaleTimeString("it-IT")) : "disponibile"} ·
      Embedding: ${last.data.state_quotas.embed_blocked_until && last.data.state_quotas.embed_blocked_until * 1000 > Date.now() ? "in pausa" : "disponibile"}</p>` : ""}
    <h2>Agenti nell'ultimo giro</h2>
    <div class="tw"><table><thead><tr><th>Agente</th><th class="n">Patrimonio</th><th class="n">Saldo</th><th class="n">In corso</th><th class="n">ROI</th><th>Stato</th></tr></thead><tbody>
      ${bots.map(bb => `<tr><td>${esc(bb.name)} <span class="dim mono">${esc(bb.id)}</span></td><td class="n">${eur(bb.equity)}</td><td class="n">${eur(bb.bankroll)}</td><td class="n">${num(bb.pending)}</td>
        <td class="n" style="color:${bb.roi > 0 ? "var(--good)" : bb.roi < 0 ? "var(--bad)" : "inherit"}">${pctf(bb.roi)}</td>
        <td>${(D.settings.bots_paused || []).includes(bb.id) ? '<span class="pill warn">⏸ in pausa</span>' : '<span class="pill good">▶ gioca</span>'}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">Nessun dato</td></tr>`}
    </tbody></table></div>
    <h2>Funzioni Supabase <small>ultime chiamate esterne di chat-sofia e auth-signup</small></h2>
    ${(api.events || []).length ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Funzione</th><th>Servizio</th><th>Modello</th><th class="n">Esito</th><th class="n">Tempo</th></tr></thead><tbody>${api.events.slice(0, 60).map(e => `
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
  $("tab-game").innerHTML = `
    <div class="grid g2">
      ${card("Mercati più giocati", hbars(g.markets || []))}
      ${card("Campionati più giocati", hbars(g.leagues || []))}
    </div>
    <h2>Schedine delle persone <small>${c.slips.length} più recenti</small></h2>
    <div class="toolbar"><select class="in" id="gF" aria-label="Filtro schedine"><option value="all">Tutte</option><option value="pending">In corso</option><option value="stale">In corso da troppo (partita 3+ giorni fa)</option><option value="won">Vinte</option><option value="lost">Perse</option></select></div>
    <div id="gSl"></div>
    <h2>Commenti <small>${c.comments.length} più recenti</small></h2>
    <div class="toolbar"><input class="in" id="cQ" type="search" placeholder="Cerca nei commenti…" aria-label="Cerca commenti"></div>
    <div id="gCm"></div>
    <h2>Condivisioni <small>${c.shares.length} più recenti</small></h2>
    ${c.shares.length ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Chi</th><th>Testo</th><th>Post</th><th></th></tr></thead><tbody>${c.shares.map(s => `
      <tr><td class="nw">${esc(dt(s.created_at))}</td><td>${esc(s.username)}</td><td>${esc(s.body || "")}</td><td class="mono dim">${esc(s.post_key)}</td>
      <td><button class="btn sm danger" type="button" data-del="share" data-id="${s.id}">Elimina</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="card empty">Nessuna condivisione</div>`}`;
  const drawSlips = () => {
    const f = $("gF").value;
    const rows = c.slips.filter(s => f === "all" || (f === "stale" ? s.status === "pending" && s.first_kickoff && Date.now() - ts(s.first_kickoff) > 3 * 86400000 : s.status === f));
    $("gSl").innerHTML = rows.length ? `<div class="tw"><table><thead><tr><th>#</th><th>Quando</th><th>Chi</th><th>Partite</th><th class="n">Puntata</th><th class="n">Quota</th><th class="n">Vincita</th><th>Stato</th><th></th></tr></thead><tbody>${rows.map(s => {
      const st = ST[s.status] || ["", s.status];
      return `<tr><td class="dim">${s.id}</td><td class="nw">${esc(dt(s.created_at))}</td><td class="nw"><a href="#" data-user="${esc(s.user_id)}">${esc(s.username)}</a></td>
        <td>${esc(s.summary || "")}<div class="dim">${num(s.legs)} partite${s.legs_pending ? ` · ${num(s.legs_pending)} da giocare` : ""} · prima ${esc(dt(s.first_kickoff))}</div></td>
        <td class="n">${eur(s.stake)}</td><td class="n">${num(s.total_odds, 2)}</td><td class="n">${s.status === "pending" ? "—" : eur(s.payout)}</td>
        <td><span class="pill ${st[0]}">${st[1]}</span></td><td class="nw">${s.status === "pending" ? slipButtons(s.id) : ""}</td></tr>`;
    }).join("")}</tbody></table></div>` : `<div class="card empty">Nessuna schedina</div>`;
    wireSlipActions($("gSl"));
    $("gSl").querySelectorAll("[data-user]").forEach(a => a.onclick = e => { e.preventDefault(); openUser(a.dataset.user); });
  };
  const drawComments = () => {
    const q = $("cQ").value.toLowerCase();
    $("gCm").innerHTML = commentsList(c.comments.filter(x => !q || String(x.body).toLowerCase().includes(q) || String(x.username).toLowerCase().includes(q)));
    wireCommentActions($("gCm"));
  };
  $("gF").onchange = drawSlips; $("cQ").oninput = drawComments;
  drawSlips(); drawComments();
  wireCommentActions($("tab-game").querySelector("h2:last-of-type").nextElementSibling || $("tab-game"));
}

// ------------------------------------------------------------------ Impostazioni
function renderSettings() {
  const s = D.settings;
  const sw = (key, title, desc, inverted = false) => {
    const on = inverted ? s[key] !== true : s[key] === true || (s[key] === undefined && !inverted);
    return `<div class="sw"><div class="t"><b>${esc(title)}</b><span>${esc(desc)}</span></div>
      <label class="tg"><input type="checkbox" data-set="${key}" data-inv="${inverted ? 1 : 0}" ${on ? "checked" : ""} aria-label="${esc(title)}"><span></span></label></div>`;
  };
  const ann = s.announcement || {}, rel = s.reload || {};
  const paused = new Set(s.bots_paused || []);
  $("tab-settings").innerHTML = `
    <div class="grid g2">
      <div class="card"><h3>Interruttori</h3>
        ${sw("signups_enabled", "Nuove iscrizioni", "Se spento, nessuno può creare un account (email o Google).")}
        ${sw("slips_enabled", "Giocate delle persone", "Se spento, nessuno può giocare nuove schedine.")}
        ${sw("comments_enabled", "Commenti e condivisioni", "Se spento, le persone non possono commentare né condividere.")}
        ${sw("maintenance", "Manutenzione", "Blocca giocate, commenti, follow e iscrizioni e mostra un avviso in cima all'app.", false)}
        ${sw("ai_paused", "IA attiva (Gemini)", "Se spento, il giro nel cloud non chiama Gemini (Sofia, notizie, post, podcast).", true)}
        ${sw("social_paused", "Post, commenti e podcast degli agenti", "Se spento, gli agenti giocano ma non scrivono sui social.", true)}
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
        <p class="sub">Spegni un agente per metterlo in pausa: dal prossimo giro non gioca nuove schedine (le sue in corso vengono comunque refertate).</p>
        ${(D.bots || []).map(b => `<div class="sw"><div class="t"><b>${esc(b.name)}</b><span>${esc(b.style || b.strategy || b.id)} · patrimonio ${eur(b.equity)}</span></div>
          <label class="tg"><input type="checkbox" data-bot="${esc(b.id)}" ${paused.has(b.id) ? "" : "checked"} aria-label="${esc(b.name)} gioca"><span></span></label></div>`).join("") || `<div class="empty">Elenco agenti non disponibile</div>`}
      </div>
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
  $("annForm").onsubmit = e => { e.preventDefault(); save("announcement", { text: e.target.text.value.trim(), level: e.target.level.value }, "Annuncio pubblicato"); };
  $("annClear").onclick = () => { $("annForm").text.value = ""; save("announcement", { text: "", level: "info" }, "Annuncio tolto"); };
  $("numForm").onsubmit = async e => {
    e.preventDefault();
    const f = e.target, n = k => Math.max(0, Number(f[k].value) || 0);
    await save("signup_bonus", n("signup_bonus"), null);
    await save("max_pending_slips", Math.max(1, Math.round(n("max_pending_slips"))), null);
    await save("reload", { amount: n("amount"), threshold: n("threshold"), cooldown_days: Math.round(n("cooldown_days")) }, "Valori salvati");
  };
  $("setNotifyAll").onclick = () => notifyDialog(null);
}

// ------------------------------------------------------------------ Registro
const AUDIT_NAMES = { update_user: "Modifica persona", ban: "Sospensione", unban: "Riattivazione", delete_user: "Eliminazione account", settle_slip: "Schedina chiusa a mano",
  delete_comment: "Commento eliminato", delete_share: "Condivisione eliminata", notify: "Notifica inviata", setting: "Impostazione" };
function auditTable(list) {
  if (!list.length) return `<div class="empty">Nessuna azione registrata</div>`;
  const name = id => (D.users.find(u => u.id === id) || {}).username;
  return `<div class="tw"><table><thead><tr><th>Quando</th><th>Azione</th><th>Su</th><th>Dettagli</th></tr></thead><tbody>${list.map(a => `
    <tr><td class="nw">${esc(dt(a.ts))}</td><td>${esc(AUDIT_NAMES[a.action] || a.action)}</td><td>${esc(name(a.target) || a.target || "")}</td>
    <td class="mono dim">${esc(JSON.stringify(a.details || {})).slice(0, 300)}</td></tr>`).join("")}</tbody></table></div>`;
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
$("period").onchange = loadAll;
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
  setInterval(() => { if (document.visibilityState === "visible" && !document.querySelector(".drawer")) loadAll(); }, 120000);
}
boot();
