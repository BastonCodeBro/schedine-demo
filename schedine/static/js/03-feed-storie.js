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
  let out = `<defs>${list.map(s => `<linearGradient id="g${esc(s.id)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${safeColor(s.c)}" stop-opacity=".22"/><stop offset="1" stop-color="${safeColor(s.c)}" stop-opacity="0"/></linearGradient>`).join("")}</defs>`;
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
    if (list.length === 1) out += `<path d="${d}L${pts[pts.length - 1].x},${Hh - pad.b}L${pts[0].x},${Hh - pad.b}Z" fill="url(#g${esc(s.id)})"/>`;
    out += `<path d="${d}" fill="none" stroke="${safeColor(s.c)}" stroke-width="${dim ? 1.4 : 2.6}" opacity="${dim ? .3 : 1}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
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
  box.ontouchend = () => { xhair.style.display = "none"; tip.hidden = true; };
  box.ontouchcancel = () => { xhair.style.display = "none"; tip.hidden = true; };
}

/* ---------- pagina principale ---------- */
function renderState(s) {
  S = s;
  const sim = s.mode === "sim";
  $("clock").innerHTML = `<i></i>${STATIC ? `Aggiornato ${esc(hm(s.updated_at) || when(s.updated_at))}` : esc(s.clock)}`;
  $("clock").title = STATIC ? `Dati aggiornati ${when(s.updated_at)}, ogni ora` : "";
  $("adminBar").hidden = STATIC;
  if (!STATIC) {
    $("toggle").textContent = s.running ? "Pausa" : "Avvia";
    $("toggle").classList.toggle("primary", !s.running);
    $("speed").hidden = !sim;
    if (document.activeElement !== $("speed")) $("speed").value = String(s.tick_seconds);
    if (!$("step").disabled) $("step").textContent = sim ? "+1 giornata" : "Aggiorna ora";
  }
  const err = !STATIC && (s.error || (s.provider && s.provider.error));
  $("error").hidden = !err; $("error").textContent = err ? "Errore: " + err : "";
  const info = STATIC ? [] : [s.intel_status && `<b>Dossier e notizie:</b> ${esc(s.intel_status)}`, s.ai_status && `<b>Sofia:</b> ${esc(s.ai_status)}`, s.decision_status && `<b>Davide:</b> ${esc(s.decision_status)}`].filter(Boolean);
  $("ai").hidden = !info.length; $("ai").innerHTML = `<span>${info.join("<br>")}</span>`;
  const profit = s.bots.reduce((a, b) => a + b.profit, 0);
  $("kpis").innerHTML = [
    ["Schedine giocate", s.slips.toLocaleString("it-IT")],
    ["In corso", s.bots.reduce((a, b) => a + b.pending, 0).toLocaleString("it-IT")],
    ["Partite aperte", (s.open_events ?? 0).toLocaleString("it-IT")],
    ["Dossier pronti", (s.dossier_count ?? 0).toLocaleString("it-IT")],
    ["Con analisi IA", (s.intel_count ?? 0).toLocaleString("it-IT")],
    ["Risultato agenti", `<span class="${profit > 0 ? "pos" : profit < 0 ? "neg" : ""}">${eur(profit)}</span>`],
  ].map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
  renderAgents(s);
  renderFeedTabs();
}

const PAUSE_RE = /mancante|in pausa/i;
const DECISION_AGENTS = new Set(["decision", "ingegnere", "cronista", "ritardatario", "giudice", "eretica"]);
function agentPaused(id) {
  if (!S) return false;
  if (id === "ia") return PAUSE_RE.test(S.ai_status || "");
  if (DECISION_AGENTS.has(id)) return PAUSE_RE.test(S.decision_status || "");
  return false;
}
/* ---------- Storie degli agenti (come sui social) ---------- */
const STORY_HOURS = 36, STORY_MS = 7000;
let STORY_SEEN = (() => { try { return JSON.parse(localStorage.getItem("cb_story_seen") || "{}") || {}; } catch (e) { return {}; } })();
let storyState = null;
function saveStorySeen() {
  const keys = Object.keys(STORY_SEEN);
  if (keys.length > 400) keys.sort((a, b) => STORY_SEEN[a] - STORY_SEEN[b]).slice(0, keys.length - 400).forEach(k => delete STORY_SEEN[k]);
  try { localStorage.setItem("cb_story_seen", JSON.stringify(STORY_SEEN)); } catch (e) {}
}
function slipLiveInfo(s) {
  let live = 0, ok = 0, ko = 0;
  for (const l of s.legs || []) {
    const lv = LIVE_BY_ID[l.event_id];
    if (l.score || !lv || lv.state !== "in" || lv.h == null) continue;
    live++;
    const r = evalLiveLeg(l.market, l.selection, lv.h, lv.a);
    if (r === true) ok++; else if (r === false) ko++;
  }
  return { live, ok, ko };
}
/* Storie come su Instagram: una storia per ogni schedina giocata nelle ultime 36 ore,
   sia degli agenti sia delle persone, senza testi. Chi ha storie da vedere sta davanti, chi le ha gia' viste va in coda. */
function storySlipsOf(id) {
  return [...(ALLSLIPS || []), ...(USER_SLIPS || [])].filter(sl => sl.bot_id === id);
}
function storyItems(id) {
  const lim = Date.now() - STORY_HOURS * 3600e3, out = [], seen = new Set();
  for (const sl of storySlipsOf(id)) {
    if (!Array.isArray(sl.legs) || !sl.legs.length || seen.has(sl.id)) continue;
    const tc = parseTS(sl.created_at);
    if (!(tc >= lim)) continue;
    seen.add(sl.id);
    out.push({ key: `${id}:${sl.id}`, t: tc, s: sl });
  }
  out.sort((a, b) => a.t - b.t);
  return out.slice(-10);
}
function storySummary(id) {
  const items = storyItems(id);
  const unseen = items.filter(it => !STORY_SEEN[it.key]);
  const label = unseen.length > 1 ? `${unseen.length} nuove` : unseen.length ? "1 nuova" : "";
  const lastUnseen = unseen.length ? unseen[unseen.length - 1].t : 0;
  const lastAny = items.length ? items[items.length - 1].t : 0;
  return { items, unseen: unseen.length, label, cls: unseen.length ? "new" : "", lastUnseen, lastAny };
}
/* Agenti + persone che hanno giocato di recente (le persone compaiono solo se hanno storie). */
function storyPeople() {
  const adj = botLiveAdj();
  const out = (S?.bots || []).map(b => ({ b: liveBot(b, adj), user: false }));
  const ids = new Set(out.map(x => x.b.id));
  for (const sl of USER_SLIPS || []) {
    if (ids.has(sl.bot_id)) continue;
    ids.add(sl.bot_id);
    const u = (USERS || []).find(x => x.id === sl.bot_id) || {};
    out.push({ user: true, b: { id: sl.bot_id, name: u.username || sl.bot_name || "Giocatore", nick: "Giocatore", color: u.color,
      equity: Number(u.equity ?? u.bankroll ?? 0), bankroll: Number(u.bankroll ?? 0), profit: Number(u.profit || 0),
      start_bankroll: Number(u.start_bankroll || 1000) } });
  }
  return out;
}
function storyOrder() {
  if (!S) return [];
  const rank = sm => sm.unseen ? 2 : sm.items.length ? 1 : 0;
  return storyPeople().map(p => ({ ...p, sm: storySummary(p.b.id) }))
    .filter(x => !x.user || x.sm.items.length)
    .sort((x, y) => rank(y.sm) - rank(x.sm)
      || (rank(x.sm) === 2 ? y.sm.lastUnseen - x.sm.lastUnseen : y.sm.lastAny - x.sm.lastAny)
      || (y.b.equity || 0) - (x.b.equity || 0));
}
function storyLegRow(l, type) {
  const lv = LIVE_BY_ID[l.event_id];
  let sc = "", mark = "";
  if (l.score) sc = `${esc(l.score.h)}–${esc(l.score.a)}`;
  else if (lv && (lv.state === "in" || lv.state === "post") && lv.h != null) sc = `${esc(lv.h)}–${esc(lv.a)}${lv.state === "in" ? ` <small>${esc(lv.minute || "")}</small>` : ""}`;
  const st = safeStatus(l.status);
  if (st === "won") mark = `<i class="sl-mk ok">✓</i>`;
  else if (st === "lost") mark = `<i class="sl-mk ko">✗</i>`;
  else if (type === "live" && lv && lv.state === "in" && lv.h != null) {
    const r = evalLiveLeg(l.market, l.selection, lv.h, lv.a);
    mark = r === true ? `<i class="sl-mk ok">✓</i>` : r === false ? `<i class="sl-mk ko">✗</i>` : "";
  }
  const spIcon = l.sport === "basketball" ? "🏀 " : l.sport === "tennis" ? "🎾 " : "";
  return `<div class="sl-leg">
      <div class="sl-m"><b>${legCrest(l, "home", "xs")}${esc(l.home)} – ${legCrest(l, "away", "xs")}${esc(l.away)}</b>${sc ? `<span class="sl-sc">${sc}</span>` : ""}<span class="sl-when">${spIcon}${esc(l.league || "")}</span></div>
      ${mark}<span class="sl-pick">${esc(pickText(l))}</span><span class="sl-odd">${odd(l.odds)}</span>
    </div>`;
}
function storyItemHTML(it) {
  const sl = it.s, legs = sl.legs || [], show = legs.slice(0, 6);
  const more = legs.length > show.length ? `<div class="sl-more">+ altre ${legs.length - show.length} partite</div>` : "";
  const sh = sl.system?.short || "";
  const kind = sh ? (/^sistema/i.test(sh) ? sh : `Sistema ${sh}`) : legs.length === 1 ? "Singola" : `Multipla da ${legs.length}`;
  const st = safeStatus(sl.status), li = st === "pending" ? slipLiveInfo(sl) : { live: 0 };
  const badge = st === "won" ? (partialWin(sl) ? `<div class="st-badge part">🟠 Vinta in parte · ${esc(kind)}</div>` : `<div class="st-badge won">✅ Vinta · ${esc(kind)}</div>`)
    : st === "lost" ? `<div class="st-badge lost">❌ Persa · ${esc(kind)}</div>`
    : st === "void" ? `<div class="st-badge">↩️ Rimborsata · ${esc(kind)}</div>`
    : li.live ? `<div class="st-badge live"><span class="st-dot"></span>In diretta · ${esc(kind)}</div>`
    : `<div class="st-badge">🎟️ ${esc(kind)}</div>`;
  const sub = st === "won" ? `Incassati ${eur(sl.payout)} con ${eur(sl.stake)} giocati · netto ${netEur(slipNet(sl))}`
    : st === "lost" ? `${eur(sl.stake)} giocati`
    : st === "void" ? `${eur(sl.stake)} rimborsati`
    : `${eur(sl.stake)} giocati · possibile vincita ${eur(sl.stake * sl.total_odds)}`;
  return `${badge}
    <div class="st-big">Quota ${odd(sl.total_odds)}</div>
    <div class="st-sub">${sub}</div>
    <div class="st-legs">${show.map(l => storyLegRow(l, li.live ? "live" : st)).join("")}${more}</div>`;
}
function openStories(botId) {
  const order = storyOrder().filter(x => x.sm.items.length).map(x => x.b.id);
  if (!order.includes(botId)) { (S?.bots || []).some(b => b.id === botId) ? openDrawer(botId) : openUserDrawer(botId); return; }
  if (!storyState) overlayOpened();
  storyState = { order, bi: order.indexOf(botId), ii: 0, items: [], t0: 0, elapsed: 0, paused: false, raf: 0 };
  $("storyView").hidden = false; syncBodyLock();
  storyLoadBot();
}
function storyLoadBot() {
  const st = storyState, id = st.order[st.bi];
  st.items = storyItems(id);
  const firstUnseen = st.items.findIndex(it => !STORY_SEEN[it.key]);
  st.ii = firstUnseen >= 0 ? firstUnseen : 0;
  storyShow();
}
function storyShow() {
  const st = storyState;
  if (!st) return;
  const it = st.items[st.ii];
  if (!it) { closeStories(); return; }
  const p = storyPeople().find(x => x.b.id === st.order[st.bi]);
  const b = p?.b || { id: it.s.bot_id, name: it.s.bot_name, nick: "Giocatore" }, isUser = p ? p.user : true;
  const c = isUser ? safeColor(b.color || COLORS[b.id]) : col(b.id);
  STORY_SEEN[it.key] = Date.now(); saveStorySeen();
  $("storyFrame").style.setProperty("--c", c);
  $("storyBars").innerHTML = st.items.map((x, i) => `<span class="sb"><i style="width:${i < st.ii ? 100 : 0}%"></i></span>`).join("");
  $("storyHead").innerHTML = `<button type="button" class="sh-who" id="storyWho" aria-label="Apri il profilo di ${esc(b.name)}">${avatarHTML(b.id, b.name, c, { cls: "mini" })}
    <span class="sh-txt"><b>${esc(b.name)}</b> <span>${esc(b.nick || "")}</span><small>${esc(ago(new Date(it.t).toISOString()))}</small></span></button>
    <span class="sh-pause" id="storyPauseTag" hidden>In pausa</span>
    <button type="button" class="sh-close" id="storyClose" aria-label="Chiudi le storie">${IC_X}</button>`;
  $("storyBody").innerHTML = storyItemHTML(it);
  const canCopy = safeStatus(it.s.status) === "pending" && copyableLegs(it.s, playableEvents()).length > 0;
  $("storyFoot").innerHTML = `<button type="button" class="btn" id="storyProfile">Vedi profilo</button>
    ${canCopy ? `<button type="button" class="btn primary" id="storyCopy">${IC_COPY}Copia schedina</button>` : ""}`;
  $("storyClose").onclick = e => { e.stopPropagation(); closeStories(); };
  const openProf = e => { e.stopPropagation(); const id = b.id; swapOverlay(closeStories, () => isUser ? openUserDrawer(id) : openDrawer(id)); };
  $("storyProfile").onclick = openProf;
  $("storyWho").onclick = openProf;
  if ($("storyCopy")) $("storyCopy").onclick = e => { e.stopPropagation(); const sl = it.s; swapOverlay(closeStories, () => copySlip(sl)); };
  st.elapsed = 0; st.t0 = performance.now(); st.paused = false;
  cancelAnimationFrame(st.raf);
  st.raf = requestAnimationFrame(storyTick);
}
function storyTick(now) {
  const st = storyState;
  if (!st || !storyState) return;
  const el = st.paused ? st.elapsed : st.elapsed + (now - st.t0);
  const bar = $("storyBars").children[st.ii]?.firstElementChild;
  const auto = prefOn("combibet_story_auto");
  if (bar) bar.style.width = Math.min(100, el / STORY_MS * 100) + "%";
  if (!st.paused && el >= STORY_MS && auto) { storyNext(); return; }
  if (st.paused || !auto || el >= STORY_MS) { st.raf = 0; return; }
  st.raf = requestAnimationFrame(storyTick);
}
function storyPause(on) {
  const st = storyState;
  if (!st || st.paused === on) return;
  if (on) { st.elapsed += performance.now() - st.t0; st.paused = true; if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; } }
  else { st.t0 = performance.now(); st.paused = false; if (!st.raf && prefOn("combibet_story_auto")) st.raf = requestAnimationFrame(storyTick); }
  if ($("storyPauseTag")) $("storyPauseTag").hidden = !on;
}
function storyNext() {
  const st = storyState;
  if (!st) return;
  if (st.ii < st.items.length - 1) { st.ii++; storyShow(); return; }
  if (st.bi < st.order.length - 1) { st.bi++; storyLoadBot(); return; }
  closeStories();
}
function storyPrev() {
  const st = storyState;
  if (!st) return;
  if (st.ii > 0) { st.ii--; storyShow(); return; }
  if (st.bi > 0) { st.bi--; st.items = storyItems(st.order[st.bi]); st.ii = Math.max(0, st.items.length - 1); storyShow(); return; }
  storyShow();
}
function closeStories(fromPop = false) {
  if (!storyState) return;
  cancelAnimationFrame(storyState.raf);
  storyState = null;
  $("storyView").hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
  if (S) renderAgents(S);
}
(() => {
  const fr = $("storyFrame");
  if (!fr) return;
  let down = null, holdT = 0;
  fr.addEventListener("pointerdown", e => {
    if (e.target.closest("button, a")) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    holdT = setTimeout(() => storyPause(true), 220);
  });
  const end = e => {
    clearTimeout(holdT);
    if (!down) return;
    const d = down; down = null;
    const dy = e.clientY - d.y, dx = e.clientX - d.x, held = performance.now() - d.t;
    if (storyState?.paused) storyPause(false);
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) { closeStories(); return; }
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { dx < 0 ? storyNext() : storyPrev(); return; }
    if (held > 220) return;
    const r = fr.getBoundingClientRect();
    (e.clientX - r.left) < r.width * 0.3 ? storyPrev() : storyNext();
  };
  fr.addEventListener("pointerup", end);
  fr.addEventListener("pointercancel", () => { clearTimeout(holdT); down = null; if (storyState?.paused) storyPause(false); });
  $("storyView").addEventListener("click", e => { if (e.target === $("storyView")) closeStories(); });
  document.addEventListener("keydown", e => {
    if (!storyState) return;
    if (e.key === "Escape") closeStories();
    else if (e.key === "ArrowRight") storyNext();
    else if (e.key === "ArrowLeft") storyPrev();
    else if (e.key === " ") { e.preventDefault(); storyPause(!storyState.paused); }
  });
  document.addEventListener("visibilitychange", () => { if (storyState) storyPause(document.hidden); });
})();

function renderAgents(s) {
  const ranked = storyOrder();
  $("players").innerHTML = ranked.map(({ b, sm, user }) => {
    const c = user ? safeColor(b.color || COLORS[b.id]) : col(b.id), g = profitPct({ profit: b.profit, start: b.start_bankroll }), on = FOLLOW.has(b.id);
    const ring = sm.unseen ? "unseen" : sm.items.length ? "seen" : "";
    return `<article class="agc" style="--c:${c}">
      <button type="button" class="agc-main" data-open-story="${esc(b.id)}" aria-label="${sm.items.length ? `Storie di ${esc(b.name)}${sm.unseen ? `, ${sm.unseen} da vedere` : ""}` : `Profilo e schedine di ${esc(b.name)}`}">
        <span class="agc-top">
          <span class="agc-ring ${ring}">${avatarHTML(b.id, b.name, c, user ? { av: USER_AV.get(b.id) } : undefined)}</span>
          <span class="agc-txt"><span class="agc-name">${esc(b.name)}</span><span class="agc-nick">${esc(b.nick || "")}</span></span>
        </span>
        <span class="agc-story ${sm.cls ? "s-" + sm.cls : ""}${sm.unseen ? "" : " old"}">${esc(sm.label || " ")}</span>
        <span class="agc-eq" title="Soldi disponibili: le puntate in corso sono già tolte">${eur(b.bankroll ?? b.equity)}</span>
        <span class="agc-roi ${sgn(g)}">${pct(Math.round(g * 10) / 10)}<small> dall'inizio</small></span>
        ${!user ? `<span class="agc-fol">👥 ${followersOf(b.id)} seguaci</span>` : ""}
        ${!user && agentPaused(b.id) ? `<span class="agc-pause">In pausa</span>` : ""}
      </button>
      <button type="button" class="btn sm agc-follow ${on ? "on" : ""}" data-follow="${esc(b.id)}" aria-pressed="${on}">${on ? "Segui già" : "Segui"}</button>
    </article>`;
  }).join("");
  $("players").querySelectorAll("[data-open-story]").forEach(el => el.onclick = () => openStories(el.dataset.openStory));
  // le storie sono le schedine: chi le ha gia' viste va in fondo (come Instagram), i dati delle persone arrivano dopo
  $("players").querySelectorAll("[data-follow]").forEach(el => el.onclick = () => toggleFollow(el.dataset.follow));
}
function renderFeedTabs() {
  const nf = FOLLOW.size;
  const nb = BOOKMARKS.size;
  $("feedTabs").innerHTML = [
    ["all", "Tutti"],
    ["slips", "Schedine"],
    ["open", "🟢 Solo aperte"],
    ["follow", nf ? `Seguiti (${nf})` : "Seguiti"],
    ["favteams", "⭐ Mie squadre"],
    ["saved", nb ? `🔖 Salvati (${nb})` : "🔖 Salvati"],
    ["pending", "In corso"],
    ["done", "Concluse"],
  ].map(([v, l]) => `<button type="button" role="tab" aria-selected="${feedTab === v}" class="${feedTab === v ? "on" : ""}" data-ft="${v}">${l}</button>`).join("");
  $("feedTabs").querySelectorAll("[data-ft]").forEach(b => b.onclick = () => {
    feedTab = b.dataset.ft;
    resetFeedState();
    renderFeedTabs();
    loadFeed();
  });
}

/* Andamento: per non fare confusione si parte dai 4 agenti con piu' soldi; poi si aggiungono o tolgono a mano
   agenti e persone (la scelta resta sul dispositivo). */
const CHART_MAX = 8;
let CHART_SEL = null;
try { const v = JSON.parse(localStorage.getItem("cb_chart_sel") || "null"); if (Array.isArray(v)) CHART_SEL = v.slice(0, CHART_MAX); } catch (e) {}
const USER_HIST = new Map();
function saveChartSel() { try { localStorage.setItem("cb_chart_sel", JSON.stringify(CHART_SEL)); } catch (e) {} }
async function loadUserHist(id) {
  if (USER_HIST.has(id)) return;
  USER_HIST.set(id, null);
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_history?user_id=eq.${encodeURIComponent(id)}&select=ts,equity&order=ts.desc,id.desc&limit=600`, { headers: sbHeaders(), cache: "no-store" });
    const rows = r.ok ? await r.json() : [];
    // gli ultimi 600 punti, poi in ordine: a parita' di orario (schedine chiuse insieme) vale l'ordine di inserimento
    USER_HIST.set(id, (rows || []).reverse().map(x => [x.ts, Number(x.equity)]));
  } catch (e) { USER_HIST.set(id, []); }
  renderChart(H);
}
function renderChart(h) {
  const adj = botLiveAdj();
  const bots = S ? S.bots.map(b => liveBot(b, adj)) : [];
  const people = (USERS || []).filter(u => u && u.id);
  if (!CHART_SEL) {
    if (!bots.length) return;
    CHART_SEL = [...bots].sort((x, y) => (y.equity || 0) - (x.equity || 0)).slice(0, 4).map(b => b.id);
  }
  const series = [];
  for (const id of CHART_SEL) {
    const b = bots.find(x => x.id === id);
    if (b) { series.push({ id, name: b.name, c: col(id), pts: h[id] || [], money: b.bankroll ?? b.equity, user: false }); continue; }
    const u = people.find(x => x.id === id);
    if (!u) continue;
    if (!USER_HIST.has(id)) loadUserHist(id);
    COLORS[id] = COLORS[id] || safeColor(u.color);
    series.push({ id, name: u.username || "Giocatore", c: safeColor(u.color), pts: USER_HIST.get(id) || [], money: Number(u.bankroll ?? u.equity ?? 0), user: true });
  }
  // due linee dello stesso colore non si distinguono: la seconda prende un colore libero
  const PALETTE = ["#0ea5e9", "#f59e0b", "#a855f7", "#ef4444", "#14b8a6", "#84cc16", "#ec4899", "#6366f1"];
  const used = new Set();
  for (const x of series) {
    const k = String(x.c).toLowerCase();
    if (used.has(k)) x.c = PALETTE.find(p => !used.has(p)) || x.c;
    used.add(String(x.c).toLowerCase());
  }
  if (chartFocus && !CHART_SEL.includes(chartFocus)) chartFocus = null;
  drawChart($("chart"), $("chartBox"), $("chartTip"), series.map(x => ({ id: x.id, name: x.name, c: x.c, pts: x.pts })),
            { start: bots[0]?.start_bankroll || 1000, focus: chartFocus });
  const free = CHART_SEL.length < CHART_MAX;
  const addBots = bots.filter(b => !CHART_SEL.includes(b.id)).sort((x, y) => (y.equity || 0) - (x.equity || 0));
  const addPeople = people.filter(u => !CHART_SEL.includes(u.id)).slice(0, 60);
  $("legend").innerHTML = series.map(x => {
    const on = chartFocus === x.id, dim = chartFocus && !on;
    return `<span class="lg-chip ${on ? "on" : dim ? "dim" : ""}" style="--c:${x.c}">
      <button type="button" class="lg-main" data-id="${esc(x.id)}" title="Metti in evidenza"><i></i>${esc(x.name)} · ${eur(x.money)}</button>
      <button type="button" class="lg-x" data-rm="${esc(x.id)}" aria-label="Togli ${esc(x.name)} dal grafico">×</button></span>`;
  }).join("") + (free && (addBots.length || addPeople.length) ? `<select class="lg-add" id="chartAdd" aria-label="Aggiungi al grafico">
      <option value="">+ Aggiungi</option>
      ${addBots.length ? `<optgroup label="Agenti IA">${addBots.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("")}</optgroup>` : ""}
      ${addPeople.length ? `<optgroup label="Persone">${addPeople.map(u => `<option value="${esc(u.id)}">${esc(u.username || "Giocatore")}</option>`).join("")}</optgroup>` : ""}
    </select>` : "");
  $("legend").querySelectorAll(".lg-main").forEach(btn => btn.onclick = () => {
    chartFocus = chartFocus === btn.dataset.id ? null : btn.dataset.id;
    renderChart(H);
  });
  $("legend").querySelectorAll(".lg-x").forEach(btn => btn.onclick = () => {
    CHART_SEL = CHART_SEL.filter(x => x !== btn.dataset.rm);
    saveChartSel(); renderChart(H);
  });
  if ($("chartAdd")) $("chartAdd").onchange = e => {
    const id = e.target.value;
    if (!id || CHART_SEL.includes(id)) return;
    CHART_SEL = [...CHART_SEL, id].slice(0, CHART_MAX);
    saveChartSel(); renderChart(H);
  };
  if (!series.length) $("legend").insertAdjacentHTML("afterbegin", `<span class="help" style="margin:0">Aggiungi un agente o una persona per vedere l'andamento.</span>`);
}

function renderRadar() {
  const q = radarSearch.trim().toLowerCase();
  const rows = INTEL.filter(r => {
    if (radarOnlyBets && !(r.bets && r.bets.length)) return false;
    if (q && !`${r.home} ${r.away} ${r.league} ${r.country} ${r.sintesi}`.toLowerCase().includes(q)) return false;
    return true;
  });
  $("radarSub").textContent = `${rows.length} partite raccontate dall'IA: tocca una partita per leggere tutto`;
  if (!rows.length) {
    $("radar").innerHTML = `<div class="card empty" style="grid-column:1/-1">Nessuna partita analizzata trovata con questi filtri.</div>`;
    return;
  }
  $("radar").innerHTML = rows.map(r => {
    const ic = r.impatto_casa || 0, ig = r.impatto_gol || 0;
    const imps = [];
    if (Math.abs(ic) >= 2) imps.push(`<span class="rpill ${ic > 0 ? "pos" : "neg"}">Notizie a favore di ${esc(ic > 0 ? r.home : r.away)}</span>`);
    if (Math.abs(ig) >= 0.15) imps.push(`<span class="rpill">${ig > 0 ? "Si attendono tanti gol" : "Si attendono pochi gol"}</span>`);
    const injTot = (r.assenze_casa?.length || 0) + (r.assenze_ospite?.length || 0);
    if (injTot) imps.push(`<span class="rpill warn">${injTot === 1 ? "1 assente" : `${injTot} assenti`}</span>`);
    const wPill = weatherPill(r.weather);
    const tags = (r.notizie_chiave || []).map(plainText).filter(t => t.length > 15).slice(0, 3);
    const rk = (r.rank_home?.rank && r.rank_away?.rank) ? ` · ${r.rank_home.rank}ª contro ${r.rank_away.rank}ª in classifica` : "";
    return `<article class="rcard" role="button" tabindex="0" data-open-dos="${esc(r.event_id)}" data-espn="${esc(r.espn_id || "")}">
      <div class="rmeta"><span>${esc(r.country)} · ${esc(r.league)} · ${esc(when(r.kickoff))}${rk}</span>${phaseBadge(r.kickoff, "pending", r.event_id)}${wPill}</div>
      <div class="rmatch"><span>${legCrest(r, "home")}${esc(r.home)} – ${legCrest(r, "away")}${esc(r.away)}</span><span class="dos-btn">${IC_DOC}Apri</span></div>
      ${(r.home_form || r.away_form) ? `<div style="display:flex;gap:8px;align-items:center;font-size:11.5px;color:var(--muted)"><span style="flex:none">Ultime partite</span><span style="margin-left:auto;display:grid;gap:3px;justify-items:end"><span>${esc(r.home)} ${formBoxes(r.home_form)}</span><span>${esc(r.away)} ${formBoxes(r.away_form)}</span></span></div>` : ""}
      ${imps.length ? `<div class="rimp">${imps.join("")}</div>` : ""}
      ${plainText(r.sintesi) ? `<div class="rsint">${esc(plainText(r.sintesi))}</div>` : ""}
      ${tags.length ? `<ul class="rtags">${tags.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      ${r.bets && r.bets.length ? `<div class="rbets">${r.bets.map(b => `<button class="rbet" type="button" data-bot="${esc(b.bot_id)}" style="--c:${col(b.bot_id)}">${avatarHTML(b.bot_id, b.bot_name, col(b.bot_id), { cls: "xs" })}${esc(b.bot_name)}: ${esc(b.market ? pickText({ ...b, home: r.home, away: r.away }) : b.selection)}</button>`).join("")}</div>` : ""}
    </article>`;
  }).join("");
  $("radar").querySelectorAll(".rcard").forEach(card => {
    const open = e => {
      const botBtn = e.target.closest(".rbet");
      if (botBtn) { e.stopPropagation(); openDrawer(botBtn.dataset.bot); return; }
      openMatchModal(card.dataset.openDos, card.dataset.espn);
    };
    card.onclick = open;
    card.onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && e.target === card) { e.preventDefault(); open(e); } };
  });
}
$("radarSearch").oninput = debounce(e => { radarSearch = e.target.value; renderRadar(); }, 150);
$("radarOnlyBets").onclick = () => { radarOnlyBets = !radarOnlyBets; $("radarOnlyBets").classList.toggle("on", radarOnlyBets); renderRadar(); };

function lbRows(periodDays = null) {
  if (periodDays) {
    const pBots = S?.period_bots?.[String(periodDays)];
    let bots;
    if (Array.isArray(pBots)) {
      bots = pBots.map(b => ({
        kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA", c: col(b.id),
        start: b.start_bankroll || 1000, n: Number(b.n || 0), won: Number(b.won || 0), lost: Number(b.lost || 0),
        pending: 0, staked: Number(b.staked || 0), returned: Number(b.returned || 0), reloads: 0,
        equity: 1000 + Number(b.profit || 0), profit: Number(b.profit || 0), roi: Number(b.roi || 0),
      }));
    } else {
      const cutoff = Date.now() - periodDays * 86400_000;
      const botAgg = new Map();
      for (const b of (S?.bots || [])) {
        botAgg.set(b.id, { kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA", c: col(b.id),
                           start: b.start_bankroll || 1000, n: 0, won: 0, lost: 0, pending: 0, staked: 0, returned: 0, reloads: 0 });
      }
      for (const s of (ALLSLIPS || [])) {
        if (s.status === "pending") continue;
        const ts = parseTS(s.settled_at || s.created_at);
        if (isNaN(ts) || ts < cutoff) continue;
        const g = botAgg.get(s.bot_id);
        if (!g) continue;
        g.n += 1; const es = slipEsito(s); if (es === "won") g.won += 1; if (es === "lost") g.lost += 1;
        g.staked += Number(s.stake || 0); g.returned += Number(s.payout || 0);
      }
      bots = [...botAgg.values()].map(g => {
        const profit = Math.round((g.returned - g.staked) * 100) / 100;
        const roi = g.staked ? Math.round(10000 * profit / g.staked) / 100 : 0;
        return { ...g, equity: 1000 + profit, profit, roi };
      });
    }
    const users = (PERIOD_LB || []).map(u => ({
      kind: "user", id: u.id, name: u.username, nick: "Giocatore", bio: u.bio || "", c: safeColor(u.color), start: 1000,
      equity: 1000 + Number(u.profit || 0), profit: Number(u.profit || 0), roi: Number(u.roi || 0),
      won: u.won || 0, lost: u.lost || 0, pending: 0, n: u.n || 0, reloads: u.reloads_count || 0, avatar: USER_AV.get(u.id) || "",
    }));
    return [...bots, ...users].filter(r => r.n > 0).map(r => ({ ...r, fol: followersOf(r.id) })).sort((a, b) => (b.profit - a.profit) || (b.roi - a.roi) || (b.n - a.n));
  }
  const adj = botLiveAdj();
  const bots = (S?.bots || []).map(b0 => {
    const b = liveBot(b0, adj);
    return {
      kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA", bio: AGENT_BIO[b.id] || b.description || "", c: col(b.id), start: b.start_bankroll,
      equity: Number(b.bankroll || 0), atRisk: Number(b.at_risk || 0), profit: Number(b.profit || 0), roi: Number(b.roi || 0), won: b.won || 0, lost: b.lost || 0,
      pending: b.pending || 0, n: b.n || 0, reloads: 0, liveDelta: b.live_delta || 0, liveN: b.live_n || 0, inPlay: b.live_in_play || 0,
    };
  });
  const users = (USERS || []).map(u => ({
    kind: "user", id: u.id, name: u.username, nick: "Giocatore", bio: u.bio || "", c: safeColor(u.color), start: u.start_bankroll || 1000,
    equity: Number(u.bankroll || 0), atRisk: Number(u.at_risk || 0), profit: Number(u.profit || 0), roi: Number(u.roi || 0), won: u.won || 0, lost: u.lost || 0,
    pending: u.pending || 0, n: u.n || 0, reloads: u.reloads_count || 0, avatar: u.avatar || "",
  }));
  return [...bots, ...users].map(r => ({ ...r, fol: followersOf(r.id) })).sort((a, b) => (b.equity - a.equity) || (b.profit - a.profit) || (b.n - a.n));
}
function openPlayer(kind, id) { kind === "bot" ? openDrawer(id) : openUserDrawer(id); }

