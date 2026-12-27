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
  const all = (CATALOG?.events || []).filter(ev => parseTS(ev.kickoff) > Date.now() + 60_000);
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

  const hasFav = Object.keys(FAV_TEAMS || {}).length > 0 || Object.keys(FAV_LEAGUES || {}).length > 0;
  const playLeagues = hasFav ? [["", "Tutti"], ["__fav__", "⭐ Mie squadre"], ...PLAY_LEAGUES.slice(1)] : PLAY_LEAGUES;
  $("evLeagues").innerHTML = playLeagues.map(([v, l]) => `<button class="seg ${evLeague === v ? "on" : ""}" data-l="${v}">${l}</button>`).join("");
  $("evLeagues").querySelectorAll(".seg").forEach(b => b.onclick = () => { evLeague = b.dataset.l; evLimit = 25; renderEvents(); });

  const q = evSearch.trim().toLowerCase();
  const filtered = all.filter(ev => {
    const off = dayOffset(ev.kickoff);
    if (evDay === "0" && off !== 0) return false;
    if (evDay === "1" && off !== 1) return false;
    if (evDay === "2" && off !== 2) return false;
    if (evDay === "3+" && off < 3) return false;
    if (evLeague === "__fav__") { if (!hasFavTeamOrLeague([ev])) return false; }
    else if (evLeague.startsWith("__sport:")) { if ((ev.sport || "soccer") !== evLeague.slice(8)) return false; }
    else if (evLeague && (ev.league_key || ev.league) !== evLeague) return false;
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
    const primaryMkt = ev.odds?.["1X2"] ? "1X2" : "ML";
    const spIcon = ev.sport === "basketball" ? "🏀 " : ev.sport === "tennis" ? "🎾 " : "";
    const extraMkts = open ? Object.entries(ev.odds).filter(([m]) => m !== primaryMkt).map(([mkt, sels]) =>
      `<div class="mkt-grp"><div class="mkt-lbl">${esc(labels[mkt] || mkt)}</div><div class="mkt-pills">${Object.entries(sels).map(([sel, pk]) => {
        const on = p && p.market === mkt && p.selection === sel;
        const scMeta = mkt === "SCORER"
          ? (pk.sd === "H" ? ` · ${ev.home.split(" ")[0]}` : pk.sd === "A" ? ` · ${ev.away.split(" ")[0]}` : "") + (pk.xi ? " ✓XI" : "")
          : "";
        return `<button type="button" class="qbtn ${on ? "on" : ""}" data-ev="${esc(ev.id)}" data-m="${esc(mkt)}" data-s="${esc(sel)}">
          <span>${esc(sel + scMeta)}${pk.e ? " · stima" : ""}</span><b>${odd(pk.o)}</b></button>`;
      }).join("")}</div></div>`
    ).join("") : "";
    const wBadge = weatherPill(ev.weather);
    const cns = CONSENSUS[ev.id];
    const cnsPill = cns && cns.total ? `<span class="mc-tag" title="Scelte degli utenti">👥 ${cns.total}</span>` : "";
    const nMore = Object.entries(ev.odds || {}).filter(([m]) => m !== primaryMkt).reduce((n, [, sels]) => n + Object.keys(sels || {}).length, 0);
    const teamRow = side => `<div class="mc-team">${legCrest(ev, side)}<span class="mc-name">${esc(ev[side])}</span>
        ${ev[side + "_rank"] ? `<span class="mc-rk">${esc(ev[side + "_rank"])}°</span>` : ""}
        ${ev[side + "_form"] ? `<span class="mc-form">${formBoxes(ev[side + "_form"])}</span>` : ""}</div>`;
    const hasDos = ev.has_dossier || ev.has_intel;
    const primaryBtns = primaryMkt === "1X2"
      ? `${qbtn("1X2", "1", "1")}${qbtn("1X2", "X", "X")}${qbtn("1X2", "2", "2")}`
      : `${qbtn("ML", "1", "1")}${qbtn("ML", "2", "2")}`;
    html += `<article class="match-card${p ? " picked" : ""}">
      <div class="mc-hd">
        <span class="mc-time">${esc(hm(ev.kickoff))}</span>
        <span class="mc-lg">${spIcon}${esc(ev.league)}${ev.country ? ` <span class="mc-cty">· ${esc(ev.country)}</span>` : ""}</span>
        ${wBadge}${cnsPill}
      </div>
      <div class="mc-body">
        <div class="mc-teams">${teamRow("home")}${teamRow("away")}</div>
        ${hasDos ? `<button type="button" class="mc-dos" data-dos="${esc(ev.id)}" data-espn="${esc(ev.espn_id || "")}" title="Notizie e analisi della partita">${IC_DOC}<span>Notizie</span></button>` : ""}
      </div>
      <div class="qrow">
        ${primaryBtns}
        <button type="button" class="more-btn ${open ? "on" : ""}" data-more="${esc(ev.id)}" aria-expanded="${open}" title="${open ? "Chiudi gli altri mercati" : "Altri mercati"}">${open ? "Chiudi" : nMore ? `+${nMore}` : "+"}</button>
      </div>
      ${open ? `<div class="more-mkts">${extraMkts || `<div class="help">Solo ${primaryMkt} disponibile.</div>`}</div>` : ""}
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
const SYS_PRESETS = {
  "2/3": { legs: 3, ks: [2], label: "Sistema 2/3 (1 errore)" },
  "trixie": { legs: 3, ks: [2, 3], label: "Trixie (3 doppie + 1 tripla)" },
  "3/4": { legs: 4, ks: [3], label: "Sistema 3/4 (1 errore)" },
  "2/4": { legs: 4, ks: [2], label: "Sistema 2/4 (2 errori)" },
  "yankee": { legs: 4, ks: [2, 3, 4], label: "Yankee (11 colonne)" },
  "4/5": { legs: 5, ks: [4], label: "Sistema 4/5 (1 errore)" },
  "3/5": { legs: 5, ks: [3], label: "Sistema 3/5 (2 errori)" },
  "5/6": { legs: 6, ks: [5], label: "Sistema 5/6 (1 errore)" },
  "4/6": { legs: 6, ks: [4], label: "Sistema 4/6 (2 errori)" },
};
function validSystemsFor(n) {
  if (n < 3) return [];
  return Object.entries(SYS_PRESETS).filter(([, p]) => p.legs === n).map(([code, p]) => [code, p.label]);
}
function calcSystemPreview(code, legs, stake) {
  const preset = SYS_PRESETS[code];
  if (!preset || legs.length < 3) return null;
  const n = legs.length, cols = [];
  const comb = (k, start = 0, cur = []) => {
    if (cur.length === k) { cols.push([...cur]); return; }
    for (let i = start; i <= n - (k - cur.length); i++) { cur.push(i); comb(k, i + 1, cur); cur.pop(); }
  };
  for (const k of preset.ks) if (k <= n) comb(k);
  if (!cols.length || cols.length > 60) return null;
  const unit = stake / cols.length;
  let sumMult = 0;
  for (const c of cols) sumMult += c.reduce((p, idx) => p * Number(legs[idx].odds || 1), 1);
  return { code, label: preset.label, columns: cols.length, unitStake: unit, effectiveOdds: sumMult / cols.length, maxPayout: unit * sumMult };
}
/* analyzeCartAI() e UI del Check IA sono in 06b-check-ia.js */
let showFirstSlipPushPrompt = false;
function renderSlipBox() {
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  const stake = Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0);
  const sysOpts = validSystemsFor(CART.length);
  if (sysCode && !sysOpts.some(([c]) => c === sysCode)) sysCode = "";
  const sysPrev = sysCode ? calcSystemPreview(sysCode, CART, stake) : null;
  const pot = sysPrev ? sysPrev.maxPayout : stake * (CART.length ? totOdds : 0);
  const dispOdds = sysPrev ? sysPrev.effectiveOdds : totOdds;
  const kind = CART.length === 0 ? "Nessuna selezione" : sysPrev ? sysPrev.label : CART.length === 1 ? "Singola" : `Multipla · ${CART.length}`;
  const aiCheck = analyzeCartAI();
  const aiLegByEv = new Map((aiCheck?.legs || []).map(l => [l.event_id, l]));
  $("betslip").innerHTML = `
    <div class="slip-hd">
      <div class="hd-info"><div class="who">La tua schedina <span class="kind">${esc(kind)}</span></div>
        <div class="meta">${ME ? `Saldo disponibile: ${eur(ME.bankroll)}` : "Registrati gratis: 1.000 € virtuali"}</div></div>
      ${CART.length ? `<button class="seg" id="bsClear" style="margin-left:auto">Svuota</button>` : ""}
    </div>
    ${CART.length ? `<div class="bs-legs${CART.length >= 5 ? " many" : ""}">${CART.map((x, i) => {
      const al = aiLegByEv.get(x.event_id);
      const aiPill = al ? `<button type="button" class="bs-ai-pill ${al.cls}" data-ai-focus="${esc(x.event_id)}" title="${esc(al.label)} · probabilità stimata ~${al.pPct}% (tocca per dettagli)">${al.icon}<span>${esc(al.label)}</span></button>` : "";
      return `<div class="bs-leg">
      <div style="min-width:0"><div class="leg-meta"><span>${esc(x.league)}</span>${aiPill}</div>
        <div style="font-weight:700;font-size:13.5px">${legCrest(x, "home", "xs")}${esc(x.home)} – ${legCrest(x, "away", "xs")}${esc(x.away)}</div>
        <div class="leg-pick" style="margin-top:2px"><span>${esc(x.market_label)}</span><span class="pick">${esc(pickText(x))}</span></div></div>
      <div class="leg-odd" style="min-width:60px;padding:5px 8px"><span class="olbl">Quota</span><span class="oval" style="font-size:15px">${odd(x.odds)}</span></div>
      <button type="button" class="bs-del" data-del="${i}" aria-label="Rimuovi ${esc(x.home)} – ${esc(x.away)}">${IC_X}</button>
    </div>`;
    }).join("")}</div>` : `<div class="empty" style="padding:26px 16px">Clicca una quota dal palinsesto per costruire la tua schedina.</div>`}
    <div class="slip-cut"></div>
    <div class="bs-body">
      ${sysOpts.length ? `<div class="sys-box">
        <label for="bsSys" style="font-weight:700;color:var(--muted)">Modalità di gioco</label>
        <select id="bsSys">
          <option value="">Multipla classica (${CART.length} partite)</option>
          ${sysOpts.map(([c, l]) => `<option value="${c}" ${sysCode === c ? "selected" : ""}>${esc(l)}</option>`).join("")}
        </select>
        ${sysPrev ? `<div class="help" id="bsSysHelp" style="margin:0">${sysPrev.columns} colonne da ${eur(sysPrev.unitStake)} ciascuna</div>` : ""}
      </div>` : ""}
      ${aiCheck ? renderAiCheckHTML(aiCheck) : ""}
      <div class="stake-row">
        <div class="field"><label for="bsStake">Importo (€)</label><input class="inp" id="bsStake" type="text" inputmode="decimal" autocomplete="off" value="${esc(stakeVal)}"></div>
        <div class="quick-stakes">${[5, 10, 25, 50].map(v => `<button type="button" class="seg ${String(stakeVal) === String(v) ? "on" : ""}" data-qs="${v}">${v} €</button>`).join("")}</div>
      </div>
      <input class="inp" id="bsNote" maxlength="200" placeholder="Motivazione (facoltativa)" value="${esc(noteVal)}">
      <div class="slip-ft" style="padding:8px 0 4px;background:transparent">
        <div class="fcol"><div class="fk">Importo</div><div class="fv" id="bsFvStake">${eur(stake)}</div></div>
        <div class="fcol c"><div class="fk">${sysPrev ? "Quota media" : "Quota totale"}</div><div class="fv">${CART.length ? odd(dispOdds) : "—"}</div></div>
        <div class="fcol r"><div class="fk">${sysPrev ? "Vincita max" : "Vincita pot."}</div><div class="fv pot" id="bsFvPot">${eur(pot)}</div></div>
      </div>
      ${slipMsg ? `<div class="msg ${slipMsg.err ? "err" : "ok"}">${esc(slipMsg.text)}</div>` : ""}
      ${showFirstSlipPushPrompt && !PUSH_ON ? `<div class="push-slip-prompt" id="bsPushPrompt">
        <div class="psp-txt"><b>🔔 Vuoi gli avvisi su gol e risultati di questa schedina?</b><small>Ti avvisiamo appena segnano o quando si chiude.</small></div>
        <div class="psp-btns"><button type="button" class="btn sm primary" id="bsPushYes">Attiva avvisi</button><button type="button" class="btn sm ghost" id="bsPushNo">Non ora</button></div>
      </div>` : ""}
      <button type="button" class="btn primary" id="bsSubmit" style="padding:11px 16px" ${CART.length ? "" : "disabled"}>
        ${ME ? "Gioca schedina" : "Registrati gratis e gioca"}
      </button>
      ${CART.length ? `<div style="display:grid;grid-template-columns:1fr auto;gap:8px">
        <button type="button" class="wa-btn wa-full" id="bsWhatsapp">${WA_SVG}<span>WhatsApp</span></button>
        <button type="button" class="btn" id="bsCardImg" title="Scarica o condividi immagine PNG">📸 Card</button>
      </div>` : ""}
    </div>`;
  if ($("bsClear")) $("bsClear").onclick = () => { CART = []; sysCode = ""; aiCheckExpanded = false; aiCheckFocusEid = ""; saveCart(); renderEvents(); renderSlipBox(); };
  if ($("bsSys")) $("bsSys").onchange = e => { sysCode = e.target.value; renderSlipBox(); };
  $("betslip").querySelectorAll("[data-del]").forEach(b => b.onclick = () => { CART.splice(+b.dataset.del, 1); saveCart(); renderEvents(); renderSlipBox(); });
  $("betslip").querySelectorAll("[data-ai-focus]").forEach(b => b.onclick = () => {
    aiCheckExpanded = true;
    aiCheckFocusEid = b.dataset.aiFocus || "";
    renderSlipBox();
    requestAnimationFrame(() => $("aiCheckBox")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  });
  wireAiCheckBox(aiCheck);
  $("betslip").querySelectorAll("[data-qs]").forEach(b => b.onclick = () => { stakeVal = b.dataset.qs; renderSlipBox(); });
  // Aggiorna solo i totali: ridisegnare tutta la schedina a ogni tasto spostava il cursore e invertiva le cifre.
  $("bsStake").oninput = e => {
    const clean = e.target.value.replace(/[^\d.,]/g, "");
    if (clean !== e.target.value) e.target.value = clean;
    stakeVal = clean;
    const st = Math.max(0, Number(clean.replace(",", ".")) || 0);
    const sp = sysCode ? calcSystemPreview(sysCode, CART, st) : null;
    const tot = CART.reduce((a, x) => a * x.odds, 1);
    $("bsFvStake").textContent = eur(st);
    $("bsFvPot").textContent = eur(sp ? sp.maxPayout : st * (CART.length ? tot : 0));
    if (sp && $("bsSysHelp")) $("bsSysHelp").textContent = `${sp.columns} colonne da ${eur(sp.unitStake)} ciascuna`;
    $("betslip").querySelectorAll("[data-qs]").forEach(b => b.classList.toggle("on", b.dataset.qs === clean));
    updateAiStakeHint(st);
    renderCartBar();
  };
  $("bsNote").oninput = e => { noteVal = e.target.value; };
  $("bsSubmit").onclick = submitUserSlip;
  if ($("bsPushYes")) $("bsPushYes").onclick = async () => {
    const b = $("bsPushYes");
    b.disabled = true;
    showFirstSlipPushPrompt = false;
    try { await toggleDeviceNotify(); } catch (e) {}
    renderSlipBox();
  };
  if ($("bsPushNo")) $("bsPushNo").onclick = () => {
    showFirstSlipPushPrompt = false;
    try { localStorage.setItem("cb_push_after_slip_no", "1"); } catch (e) {}
    renderSlipBox();
  };
  if ($("bsWhatsapp")) $("bsWhatsapp").onclick = () => openWhatsApp(formatCartWhatsApp());
  if ($("bsCardImg")) $("bsCardImg").onclick = () => shareSlipImage({
    id: 0, bot_id: ME?.id || "bozza", bot_name: ME?.username || "La mia schedina",
    created_at: new Date().toISOString(), stake: Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0), total_odds: dispOdds, status: "pending", payout: 0,
    note: noteVal.trim(), legs: CART.map(x => ({ ...x, status: "pending" })),
  });
  const bsEl = $("betslip");
  if (bsEl) bsEl.classList.toggle("tall", bsEl.scrollHeight > window.innerHeight - 104);
  renderCartBar();
}
async function submitUserSlip() {
  if (!CART.length) return;
  if (!ME || !AUTH) { askSignup("giocare la tua schedina"); return; }
  const token = await ensureSession();
  if (!token) { openAuthModal("login"); return; }
  const stNum = Number(String(stakeVal).replace(",", "."));
  if (!Number.isFinite(stNum) || stNum <= 0) {
    slipMsg = { err: true, text: "Inserisci un importo valido maggiore di 0 €." };
    renderSlipBox();
    return;
  }
  if (sysCode) {
    const sp = calcSystemPreview(sysCode, CART, Number.isFinite(stNum) ? stNum : 0);
    if (sp && sp.unitStake < 0.10) {
      const minSt = Math.ceil(sp.columns * 10) / 100;
      slipMsg = { err: true, text: `Importo troppo basso per questo sistema: servono almeno ${eur(minSt)} (0,10 € a colonna × ${sp.columns} colonne).` };
      renderSlipBox();
      return;
    }
  }
  if (prefOn("combibet_confirm_play", false)) {
    if (!confirm(`Giochi questa schedina con ${eur(stNum)}? I soldi vengono scalati subito dal saldo.`)) return;
  }
  const btn = $("bsSubmit");
  btn.disabled = true; btn.textContent = "Invio…"; slipMsg = null;
  try {
    const r = await fetch(`${SB_URL}/functions/v1/place-slip`, {
      method: "POST",
      headers: { ...sbHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({
        stake: stNum,
        note: noteVal.trim() || null,
        system_code: sysCode || undefined,
        legs: CART.map(x => ({ event_id: x.event_id, market: x.market, selection: x.selection })),
      }),
    });
    const d = await safeJson(r);
    if (!r.ok) {
      const fallback = r.status === 429 ? "Stai inviando troppo in fretta: aspetta qualche secondo e riprova."
        : r.status === 503 ? "Servizio temporaneamente occupato: riprova tra qualche secondo."
        : "Errore nel salvataggio schedina";
      throw new Error(d.error || fallback);
    }
    CART = []; noteVal = ""; sysCode = ""; saveCart();
    // i soldi si scalano subito anche a schermo, senza aspettare il ricaricamento dei dati
    if (ME && Number.isFinite(Number(d.bankroll))) { ME.bankroll = Number(d.bankroll); renderAuthBar(); }
    slipMsg = { err: false, text: `Schedina #${String(d.slip_id).padStart(4, "0")} giocata! Saldo: ${eur(d.bankroll)}.` };
    await Promise.all([loadMe(), loadLeaderboard(), loadConsensus()]);
    try {
      const canPush = IS_NATIVE_APP || (typeof pushSupported === "function" && pushSupported());
      const optedOut = localStorage.getItem("cb_push_after_slip_no") === "1";
      const firstTime = Number(ME?.n || 0) <= 1 || !localStorage.getItem("cb_first_slip_push_shown");
      if (!PUSH_ON && canPush && !optedOut && firstTime) {
        showFirstSlipPushPrompt = true;
        localStorage.setItem("cb_first_slip_push_shown", "1");
      }
    } catch (e) {}
    renderEvents(); renderSlipBox();
    if (drawerBot === ME.id) openUserDrawer(ME.id);
  } catch (err) {
    slipMsg = { err: true, text: err.message || "Impossibile giocare la schedina" };
    renderSlipBox();
  }
}
$("evSearch").oninput = debounce(e => { evSearch = e.target.value; evLimit = 25; renderEvents(); }, 150);

function openWhatsApp(text) {
  const url = "https://wa.me/?text=" + encodeURIComponent(text);
  if (IS_NATIVE_APP) {
    window.location.href = url;
    return;
  }
  const w = window.open(url, "_blank", "noopener,noreferrer");
  if (!w) window.location.href = url;
}

function inviteUrl() {
  const base = `${PUBLIC_URL}invito.html`;
  return ME?.username ? `${base}?da=${encodeURIComponent(ME.username)}` : base;
}
function inviteMessage() {
  const who = ME?.username ? `Sono ${ME.username}: ` : "";
  return `⚽ ${who}ti sfido su *CombiBet*!\nParti gratis con *1.000 € virtuali* (niente soldi veri), sfida 30 agenti IA su calcio, basket e tennis reali e vediamo chi fa meglio in classifica.\n\n👉 ${inviteUrl()}`;
}
function openInviteModal() {
  const m = $("shareCardModal"), body = $("shareCardBody"), title = $("shareCardTitle");
  if (!m || !body) return;
  if (title) title.textContent = "Invita un amico";
  const url = inviteUrl();
  const canShare = typeof navigator.share === "function";
  body.innerHTML = `<div style="display:grid;gap:12px">
    <p class="help" style="margin:0">Manda il link su WhatsApp o dove preferisci: chi entra parte gratis con <b>1.000 € virtuali</b> e vede subito l'anteprima della sfida.</p>
    <input class="inp" id="invUrlInput" type="text" readonly value="${esc(url)}" aria-label="Link di invito">
    <button type="button" class="wa-btn wa-full" id="invWaBtn">${WA_SVG}<span>Manda su WhatsApp</span></button>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn sm" id="invCopyBtn" style="flex:1">📋 Copia link</button>
      ${canShare ? `<button type="button" class="btn sm" id="invNativeBtn" style="flex:1">📤 Condividi…</button>` : ""}
    </div>
  </div>`;
  const inp = $("invUrlInput");
  if (inp) inp.onclick = () => inp.select();
  if ($("invWaBtn")) $("invWaBtn").onclick = () => openWhatsApp(inviteMessage());
  if ($("invCopyBtn")) $("invCopyBtn").onclick = () => copyDeepLink(url, $("invCopyBtn"));
  if ($("invNativeBtn")) $("invNativeBtn").onclick = () => {
    navigator.share({ title: "Ti hanno sfidato su CombiBet", text: inviteMessage(), url }).catch(() => {});
  };
  if (m.hidden) overlayOpened();
  m.hidden = false;
  syncBodyLock();
}

function formatSlipWhatsApp(s) {
  const isBot = Boolean(S?.bots?.some(b => b.id === s.bot_id));
  const stKey = safeStatus(s.status);
  const whoLabel = isBot ? `${s.bot_name} (Agente IA)` : `${s.bot_name || "Giocatore"}`;
  const kind = s.legs.length === 1 ? "Singola" : `Multipla x${s.legs.length}`;
  const lines = [
    `⚽ *CombiBet* · Schedina ${ticketNo(s.id)}`,
    `👤 *${whoLabel}* · ${kind} · ${stEmoji(s) || ""} ${stLabel(s)}`,
    "",
  ];
  for (const l of s.legs || []) {
    const lv = LIVE_BY_ID[l.event_id];
    const sc = l.score
      ? ` [${l.score.h}-${l.score.a}]`
      : (lv && (lv.state === "in" || lv.state === "post") && lv.h != null ? ` [${lv.h}-${lv.a}]` : "");
    lines.push(`• *${l.home} - ${l.away}*${sc}`);
    lines.push(`  ${pickText(l)} · quota *${odd(l.odds)}*${l.kickoff ? " · " + hm(l.kickoff) : ""}`);
  }
  lines.push("");
  if (s.status === "won") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ${stEmoji(s)} ${stLabel(s)}: incassati *${eur(s.payout)}* (netto ${netEur(slipNet(s))})`);
  else if (s.status === "lost") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ❌ Persa`);
  else if (s.status === "void") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ↩️ Rimborsata: ${eur(s.payout)}`);
  else lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · Vincita pot: *${eur(s.stake * s.total_odds)}*`);
  const story = slipStory(s, isBot);
  if (story) lines.push(`💬 ${story.slice(0, 200)}`);
  lines.push("");
  lines.push(`🔗 ${PUBLIC_URL}?slip=${encodeURIComponent(`${s.bot_id}:${s.id}`)}`);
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
    `💰 Saldo: ${eur(b.bankroll ?? b.equity)}${b.at_risk > 0 ? ` (+${eur(b.at_risk)} in gioco)` : ""} · Guadagno: ${eur(b.profit)}`,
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
    const legsTxt = (s.legs || []).map(l => `${l.home}-${l.away}: ${pickText(l)}`).join(" + ");
    const outTxt = s.status === "won" ? `${stLabel(s)} ${eur(s.payout)} (netto ${netEur(slipNet(s))})` : s.status === "lost" ? "Persa" : s.status === "void" ? "Rimborsata" : `Pot. ${eur(s.stake * s.total_odds)}`;
    const entry = `${stEmoji(s) || ""} *${ticketNo(s.id)}* · ${eur(s.stake)} @ ${odd(s.total_odds)} → ${outTxt}\n  ${legsTxt}`;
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
  const sysPrev = sysCode ? calcSystemPreview(sysCode, CART, stake) : null;
  const kind = sysPrev ? sysPrev.label : (CART.length === 1 ? "Singola" : `Multipla x${CART.length}`);
  const author = ME ? ME.username : "La mia bozza";
  const lines = [
    `⚽ *CombiBet* · Schedina di *${author}* (${kind})`,
    "",
  ];
  for (const x of CART) {
    lines.push(`• *${x.home} - ${x.away}* (${x.league})`);
    lines.push(`  *${pickText(x)}* @ ${odd(x.odds)}`);
  }
  lines.push("");
  if (sysPrev) {
    lines.push(`💶 Importo: ${eur(stake)} (${sysPrev.columns} col. × ${eur(sysPrev.unitStake)}) · Quota media: *${odd(sysPrev.effectiveOdds)}* · Vincita max: *${eur(sysPrev.maxPayout)}*`);
  } else {
    lines.push(`💶 Importo: ${eur(stake)} · Quota tot: *${odd(totOdds)}* · Vincita pot: *${eur(stake * totOdds)}*`);
  }
  if (noteVal.trim()) lines.push(`💬 ${noteVal.trim().slice(0, 160)}`);
  lines.push("");
  lines.push(`🔗 Gioca su CombiBet: ${PUBLIC_URL}`);
  return lines.join("\n");
}

function playableEvents() {
  const lim = Date.now() + 60_000;
  return new Map((CATALOG?.events || []).filter(ev => parseTS(ev.kickoff) > lim).map(ev => [ev.id, ev]));
}
function copyableLegs(s, evMap = playableEvents()) {
  if (safeStatus(s.status) !== "pending") return [];
  return (s.legs || []).filter(l => l.status === "pending" && evMap.get(l.event_id)?.odds?.[l.market]?.[l.selection]);
}
function slipHTML(s, compact, evMap) {
  const noteTxt = s.note || "";
  const isBot = Boolean(S?.bots?.some(b => b.id === s.bot_id));
  const story = slipStory(s, isBot);
  let anyLive = false;
  const banks = bankerIds(s);
  const legs = s.legs.map(l => {
    const lv = LIVE_BY_ID[l.event_id];
    const hasLive = !l.score && lv && (lv.state === "in" || lv.state === "post") && lv.h != null;
    if (hasLive && lv.state === "in") anyLive = true;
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
    const est = l.estimated ? `<span class="est" title="Nessun bookmaker la offre: quota calcolata dal modello">quota stimata</span>` : "";
    const injN = (l.assenze_casa?.length || 0) + (l.assenze_ospite?.length || 0);
    const injBadge = injN ? `<span class="phase soon">${injN} assenze</span>` : "";
    const dosBtn = (l.has_dossier || l.espn_id || String(l.event_id || "").startsWith("espn-"))
      ? `<button type="button" class="icon-btn" data-open-match="${esc(l.event_id)}" data-espn="${esc(l.espn_id || "")}" title="Notizie e analisi della partita" aria-label="Notizie su ${esc(l.home)} – ${esc(l.away)}">${IC_DOC}</button>`
      : `<span></span>`;
    const news = plainText(l.news);
    const showNews = news.length > 25 && !story.includes(news.slice(0, 40));
    const nl = newsList(matchNews(l.event_id, l), l.home, l.away, showNews ? news : "");
    const nCount = nl.count + (showNews ? 1 : 0);
    const more = nCount ? `<details class="more-news"><summary>Notizie sulla partita (${nCount})</summary>
        ${showNews ? `<p class="news-sint">${esc(news)}</p>` : ""}
        ${nl.rows.length ? `<ul>${nl.rows.join("")}</ul>` : ""}
        ${nl.press.length ? `<div class="press-h">Dalla stampa</div><ul class="press">${nl.press.join("")}</ul>` : ""}</details>` : "";
    return `<div class="pleg" data-ev="${esc(l.event_id || "")}"${legOpenAttrs(l)}>
      <span class="dot ${dotCls}" title="${esc(ST[dotCls] || "")}"></span>
      <div class="pleg-info">
        <div class="pleg-match">${legCrest(l, "home")} ${esc(l.home)} – ${legCrest(l, "away")} ${esc(l.away)} ${sc}</div>
        <div class="pleg-meta">${banks.has(l.id) ? `<span class="fissa" title="Fissa del sistema: deve entrare">Fissa</span>` : ""}${esc(l.league)} · ${esc(when(l.kickoff))}${phaseBadge(l.kickoff, l.status, l.event_id)}${est}${injBadge}</div>
      </div>
      <div class="pleg-bet"><b class="pleg-pick" title="${esc(pickLong(l))}">${esc(pickText(l))}</b><span class="pleg-odd">${odd(l.odds)}</span></div>
      ${dosBtn}
      ${more ? `<div class="pleg-news">${more}</div>` : ""}
    </div>`;
  }).join("");
  const kind = s.system?.short ? s.system.short : (s.legs.length === 1 ? "Singola" : `Multipla da ${s.legs.length}`);
  const sure = noteTxt.startsWith("Surebet") ? `<span class="sure">Vincita sicura</span>` : "";
  const c = col(s.bot_id);
  const stKey = safeStatus(s.status);
  const shareKey = `${s.bot_id}:${s.id}`;
  lruSet(SLIP_SHARE_MAP, shareKey, s, 200);
  const live = stKey === "pending" && anyLive;
  const nick = isBot ? (S.bots.find(b => b.id === s.bot_id)?.nick || "") : "Giocatore";
  let sum;
  if (stKey === "won" && partialWin(s)) sum = `<span>Vinto in parte: incassati <b>${eur(s.payout)}</b> su ${eur(s.stake)}</span><span>netto ${netHTML(s)}</span>`;
  else if (stKey === "won" && s.system?.ks) sum = `<span>Sistema vinto: <b class="pos">${eur(s.payout)}</b></span><span>giocati ${eur(s.stake)} · netto ${netHTML(s)}</span>`;
  else if (stKey === "won") sum = `<span>Vinta: <b class="pos">${eur(s.payout)}</b></span><span>giocati ${eur(s.stake)} a quota ${odd(s.total_odds)} · netto ${netHTML(s)}</span>`;
  else if (stKey === "lost") sum = `<span>Persa: <b class="neg">${eur(-s.stake)}</b></span><span>quota ${odd(s.total_odds)}</span>`;
  else if (stKey === "void") sum = `<span>Rimborsata: <b>${eur(s.payout)}</b></span><span>quota ${odd(s.total_odds)}</span>`;
  else sum = `<span>Quota <b>${odd(s.total_odds)}</b></span><span>${eur(s.stake)} diventano <b class="pos">${eur(s.stake * s.total_odds)}</b></span>`;
  const nCopy = copyableLegs(s, evMap).length, canCopy = nCopy > 0;
  const copyLbl = nCopy === s.legs.length ? "Copia schedina" : `Copia ${nCopy} di ${s.legs.length}`;
  // Ovunque (feed, profili, notifiche) la schedina ha la stessa intestazione di un post: foto, nome, quando, tipo
  const who = s.bot_name || authorName(s.bot_id);
  const head = `${avatarHTML(s.bot_id, who, c, { tag: "button", attrs: `type="button" data-open-bot="${esc(s.bot_id)}" data-kind="${isBot ? "bot" : "user"}" aria-label="Profilo di ${esc(who)}"` })}
       <div class="post-who"><div class="post-name"><button type="button" class="name-link" data-open-bot="${esc(s.bot_id)}" data-kind="${isBot ? "bot" : "user"}">${esc(who)}</button> <span class="nick">${esc(nick)}</span></div>
         <div class="post-meta"><span title="${esc(when(s.created_at))}">${esc(ago(s.created_at))}</span><span>·</span><span>${esc(kind)}</span>${compact ? `<span>·</span><span class="tno">${ticketNo(s.id)}</span>` : ""}${sure}</div></div>`;
  const saved = isBookmarked(shareKey);
  return `<article class="post" style="--c:${c}" data-slip-key="${esc(shareKey)}">
    <div class="post-hd">${head}<div class="post-hd-r"><span class="st ${live ? "live" : partialWin(s) ? "part" : stKey}">${live ? "Live" : stLabel(s)}</span><button type="button" class="icon-btn bmk-btn ${saved ? "on" : ""}" data-bmk="${esc(shareKey)}" aria-pressed="${saved}" aria-label="${saved ? "Rimuovi dai salvati" : "Salva nei preferiti"}" title="${saved ? "Salvato nei preferiti" : "Salva nei preferiti"}">${saved ? IC_BMK_ON : IC_BMK}</button></div></div>
    ${story ? `<p class="post-text">${richText(story)}</p>` : ""}
    ${slipKindChip(s)}
    ${systemBoxHTML(s)}
    <div class="post-legs">${legs}</div>
    ${isBot && s.reaction && stKey !== "pending" ? `<div class="post-reply">${avatarHTML(s.bot_id, s.bot_name, c, { cls: "xs" })}<div><b>${esc(s.bot_name)}</b> ${richText(s.reaction)}</div></div>` : ""}
    <div class="post-ft">
      <div class="post-sum">${sum}</div>
      <div class="post-actions">
        ${canCopy ? `<button type="button" class="btn primary" data-copy-slip="${esc(shareKey)}" title="${nCopy === s.legs.length ? "Metti queste selezioni nella tua schedina" : "Le altre selezioni sono già iniziate o non sono nel palinsesto"}">${IC_COPY}${copyLbl}</button>` : ""}
        <button type="button" class="btn send-btn" data-send-slip="${esc(shareKey)}" title="Invia o condividi questa schedina" aria-label="Invia schedina">${IC_SEND}Invia</button>
      </div>
    </div>
    ${socialBlock(shareKey)}
  </article>`;
}

