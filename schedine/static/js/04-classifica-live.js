/* ---------- Classifica ---------- */
let lbSort = "equity";
const LB_PREV = new Map(), LB_MOVE = new Map(), LB_FLASH = new Map();
let CREDITS_AT = 0, creditsBusy = false;
const lbKey = r => `${r.kind}:${r.id}`;
const winRate = r => (r.won + r.lost) ? r.won / (r.won + r.lost) : 0;
const eurN = v => eur(Math.abs(v)).replace("€ ", "") + " €";
/** Guadagno o perdita realizzati (schedine chiuse) rispetto al saldo di partenza. */
const profitPct = r => r.start ? Math.round(1000 * Number(r.profit || 0) / r.start) / 10 : 0;
/** Tiene traccia di chi sale/scende e di chi ha cambiato saldo dall'ultimo aggiornamento. */
function trackLbChanges(all) {
  const now = Date.now();
  // finche' i dati arrivano (agenti, poi persone) l'elenco cambia forma: niente frecce ne' lampeggi finti
  const sameSet = !!S && CREDITS_AT > 0 && LB_PREV.size === all.length && all.every(r => LB_PREV.has(lbKey(r)));
  if (!sameSet) LB_PREV.clear();
  all.forEach((r, i) => {
    const k = lbKey(r), prev = sameSet ? LB_PREV.get(k) : null;
    // freccia solo per chi ha cambiato saldo (non per chi scala di un posto perche' superato da altri)
    if (prev && Math.abs(prev.eq - r.equity) >= 0.01) {
      if (prev.rank !== i + 1) LB_MOVE.set(k, { d: prev.rank - (i + 1), until: now + 10 * 60000 });
      LB_FLASH.set(k, { dir: r.equity > prev.eq ? "up" : "down", diff: r.equity - prev.eq, until: now + 8000 });
    }
    LB_PREV.set(k, { rank: i + 1, eq: r.equity });
  });
  for (const [k, v] of LB_MOVE) if (v.until < now) LB_MOVE.delete(k);
  for (const [k, v] of LB_FLASH) if (v.until < now) LB_FLASH.delete(k);
}
function lbMoveHTML(r) {
  const m = LB_MOVE.get(lbKey(r));
  if (!m || !m.d) return "";
  return m.d > 0 ? `<span class="lb-mv up" title="Salito di ${m.d} ${m.d === 1 ? "posizione" : "posizioni"}">▲${m.d}</span>`
                 : `<span class="lb-mv down" title="Sceso di ${-m.d} ${m.d === -1 ? "posizione" : "posizioni"}">▼${-m.d}</span>`;
}
const lowSampleLimit = () => lbPeriod === "7" ? 5 : lbPeriod === "30" ? 10 : 30;
function lbTags(r) {
  const t = [];
  const closed = (r.won || 0) + (r.lost || 0);
  const minS = lowSampleLimit();
  if (closed === 0) t.push(`<span class="lb-tag low-sample" title="Nessuna schedina refertata ancora">In attesa di dati</span>`);
  else if (closed < minS) t.push(`<span class="lb-tag low-sample" title="Campione ridotto: servono almeno ${minS} schedine chiuse per giudicare bene">⚠️ Pochi dati (${closed})</span>`);
  if (r.inPlay) t.push(`<span class="lb-tag live"><span class="live-dot"></span>${r.inPlay} in campo</span>`);
  if (r.liveN) t.push(`<span class="lb-tag prov" title="Partita finita: il saldo è già aggiornato, il prossimo giro del motore lo conferma">⚡ ${r.liveDelta >= 0 ? "+" : "−"}${eurN(r.liveDelta)} appena refertate</span>`);
  if (r.reloads > 0) t.push(`<span class="lb-tag" title="Ha usato la ricarica salva-bancarotta">♻️ Ricaricato</span>`);
  return t.join("");
}
function renderLbStamp() {
  const el = $("lbStamp");
  if (!el) return;
  const t = CREDITS_AT ? new Date(CREDITS_AT).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  el.innerHTML = `<span class="live-dot"></span><span>In tempo reale${t ? ` · ${t}` : ""}</span>`;
  el.title = "Saldi delle persone aggiornati ogni 20 secondi; quelli degli agenti appena finisce la partita";
}
function setRankMode(mode) {
  rankMode = mode === "models" ? "models" : "rank";
  const main = $("rankMainWrap"), mv = $("modelsView"), tabs = $("rankModeTabs");
  if (main) main.hidden = rankMode !== "rank";
  if (mv) mv.hidden = rankMode !== "models";
  if (tabs) {
    tabs.querySelectorAll("[data-rm]").forEach(b => {
      const on = b.dataset.rm === rankMode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    });
  }
  if (rankMode === "models") {
    renderCalibration();
    if (typeof ensureCalibration === "function") ensureCalibration();
  }
}
if ($("rankModeTabs")) {
  $("rankModeTabs").querySelectorAll("[data-rm]").forEach(b => b.onclick = () => setRankMode(b.dataset.rm));
}

function renderCalibration() {
  const mv = $("modelsView");
  if (!mv) return;
  const cal = CALIBRATION;
  if (!cal) {
    mv.innerHTML = `<div class="card empty">Caricamento dati di calibrazione modelli…</div>`;
    return;
  }
  const tr = cal.tournament || {};
  const dc = cal.decision_cal || {};
  const ic = cal.intel_cal || {};
  const xg = cal.xg_stats || {};
  const bots = Array.isArray(cal.bots_clv) ? cal.bots_clv : [];
  const bins = Array.isArray(dc.bins) ? dc.bins : [];

  // Curva di calibrazione SVG (probabilita' predetta vs frequenza reale)
  let calSvg = `<div class="empty" style="padding:18px 0">Servono ancora partite refertate per disegnare la curva di calibrazione.</div>`;
  if (bins.length >= 2) {
    const W = 440, H = 220, padL = 42, padR = 16, padT = 16, padB = 34;
    const iw = W - padL - padR, ih = H - padT - padB;
    const sx = p => padL + (Math.max(0, Math.min(100, p)) / 100) * iw;
    const sy = p => padT + (1 - Math.max(0, Math.min(100, p)) / 100) * ih;
    const pts = bins.filter(b => b.pred_avg != null && b.obs_rate != null)
      .sort((a, b) => a.pred_avg - b.pred_avg);
    const poly = pts.map(p => `${sx(p.pred_avg).toFixed(1)},${sy(p.obs_rate).toFixed(1)}`).join(" ");
    const grid = [0, 25, 50, 75, 100].map(v => `
      <line x1="${padL}" y1="${sy(v).toFixed(1)}" x2="${W - padR}" y2="${sy(v).toFixed(1)}" stroke="var(--line)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(sy(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${v}%</text>
      <text x="${sx(v).toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="10" fill="var(--muted)">${v}%</text>
    `).join("");
    const dots = pts.map(p => `<g>
      <circle cx="${sx(p.pred_avg).toFixed(1)}" cy="${sy(p.obs_rate).toFixed(1)}" r="${Math.min(8, Math.max(3.5, 2.5 + Math.sqrt(p.n || 1) * 0.6)).toFixed(1)}" fill="var(--brand)" stroke="var(--card)" stroke-width="1.5">
        <title>${esc(p.label)}: predetto ${p.pred_avg}%, osservato ${p.obs_rate}% (n=${p.n})</title>
      </circle>
    </g>`).join("");
    calSvg = `<svg viewBox="0 0 ${W} ${H}" class="cal-svg" role="img" aria-label="Curva di calibrazione probabilità predetta contro osservata">
      ${grid}
      <line x1="${sx(0)}" y1="${sy(0)}" x2="${sx(100)}" y2="${sy(100)}" stroke="var(--muted)" stroke-dasharray="5 4" stroke-width="1.2"/>
      ${pts.length >= 2 ? `<polyline fill="none" stroke="var(--brand)" stroke-width="2.5" points="${poly}"/>` : ""}
      ${dots}
      <text x="${padL + iw / 2}" y="${H - 1}" text-anchor="middle" font-size="10" fill="var(--muted)">Probabilità predetta</text>
    </svg>`;
  }

  const tourRows = (tr.ranking || []).length
    ? `<table class="tbl"><tr><th>Modello</th><th class="r">Log-Loss</th><th class="r">vs Mercato</th></tr>
        ${tr.ranking.map((x, i) => {
          const delta = tr.logloss_market != null ? (x.logloss - tr.logloss_market) : null;
          const cls = delta == null ? "" : (delta < -0.001 ? "pos" : delta > 0.001 ? "neg" : "");
          return `<tr><td>${i === 0 ? "🏆 " : ""}${esc(x.name)}</td><td class="r">${i === 0 ? `<b>${x.logloss.toFixed(4)}</b>` : x.logloss.toFixed(4)}</td><td class="r ${cls}">${delta == null ? "—" : (delta > 0 ? "+" : "") + delta.toFixed(4)}</td></tr>`;
        }).join("")}</table>`
    : `<div class="empty">Servono almeno 40 partite refertate per il torneo dei modelli (${tr.samples || 0} attuali).</div>`;

  const botsRows = bots.length
    ? `<table class="tbl"><tr><th>Agente</th><th class="r">CLV medio</th><th class="r">Campione</th><th class="r">ROI</th><th class="r">Win %</th></tr>
        ${bots.map(b => {
          const clvTxt = b.clv != null ? `${b.clv > 0 ? "+" : ""}${Number(b.clv).toFixed(2)}%` : "—";
          const clvCls = b.clv != null ? (b.clv > 0 ? "pos" : b.clv < 0 ? "neg" : "") : "";
          const lowTag = (b.clv_n || 0) < 30 ? ` <span class="lb-tag low-sample">pochi dati</span>` : "";
          return `<tr><td><button type="button" class="name-link" data-cal-bot="${esc(b.id)}">${esc(b.name)}</button></td>
            <td class="r ${clvCls}"><b>${clvTxt}</b></td><td class="r">${b.clv_n || 0}${lowTag}</td>
            <td class="r ${sgn(b.roi)}">${pct(b.roi)}</td><td class="r">${Math.round(b.win_rate || 0)}%</td></tr>`;
        }).join("")}</table>`
    : `<div class="empty">Nessun dato CLV disponibile al momento.</div>`;

  const oq = cal.odds_quality || null;
  const oqCard = oq && ((oq.real?.n || 0) > 0 || (oq.estimated?.n || 0) > 0)
    ? `<div class="card" style="margin-top:14px">
      <h3>📊 Quote vere vs Quote stimate (Agenti)</h3>
      <p class="help">Confronto trasparente tra le schedine chiuse basate solo su quote reali dei bookmaker e quelle che includono almeno una quota stimata dal modello.</p>
      <div class="scroll"><table class="tbl">
        <tr><th>Origine quote</th><th class="r">Schedine chiuse</th><th class="r">ROI</th><th class="r">Win %</th></tr>
        <tr><td>Solo quote reali</td><td class="r">${oq.real?.n || 0}</td><td class="r ${sgn(oq.real?.roi || 0)}">${pct(oq.real?.roi || 0)}</td><td class="r">${Math.round(oq.real?.win_rate || 0)}%</td></tr>
        <tr><td>Almeno 1 quota stimata</td><td class="r">${oq.estimated?.n || 0}</td><td class="r ${sgn(oq.estimated?.roi || 0)}">${pct(oq.estimated?.roi || 0)}</td><td class="r">${Math.round(oq.estimated?.win_rate || 0)}%</td></tr>
      </table></div>
    </div>`
    : "";

  const xgPct = xg.total_results ? Math.round(100 * (xg.with_xg || 0) / xg.total_results) : 0;
  mv.innerHTML = `
    <div class="dkpis" style="margin-bottom:14px">
      <div class="kpi"><div class="k">Partite calibrate (Decision)</div><div class="v">${dc.samples || 0} <small style="font-size:12px;color:var(--muted)">/ ${dc.evaluated_total || 0}</small></div></div>
      <div class="kpi"><div class="k">Brier calibrato vs Mercato</div><div class="v">${dc.brier_calibrated != null ? dc.brier_calibrated.toFixed(3) : "—"} <small style="font-size:12px;color:var(--muted)">vs ${dc.brier_market != null ? dc.brier_market.toFixed(3) : "—"}</small></div></div>
      <div class="kpi"><div class="k">Batte il mercato</div><div class="v">${dc.beats_market_pct != null ? `${dc.beats_market_pct}%` : "—"}</div></div>
      <div class="kpi"><div class="k">Risultati con xG reali</div><div class="v">${xg.with_xg || 0} <small style="font-size:12px;color:var(--muted)">(${xgPct}%)</small></div></div>
    </div>
    <div class="cols2">
      <div class="card">
        <h3>🏆 Torneo dei Modelli (Vera)</h3>
        <p class="help">${esc(tr.best ? `Campione attuale: ${tr.best} su ${tr.samples || 0} partite.` : "Confronto trasparente su Log-Loss (più basso = migliore).")}</p>
        <div class="scroll">${tourRows}</div>
      </div>
      <div class="card">
        <h3>📈 Curva di Calibrazione (1X2)</h3>
        <p class="help">${esc(dc.note || "La linea tratteggiata a 45° indica calibrazione perfetta: quando il modello dice 60%, l'evento accade nel 60% dei casi.")}</p>
        ${calSvg}
        ${ic && ic.samples ? `<div class="help" style="margin-top:8px">Intel fiducia verificata su <b>${ic.samples}</b> gare${ic.note ? `: ${esc(ic.note)}` : ""}</div>` : ""}
      </div>
    </div>
    <div class="card" style="margin-top:14px">
      <h3>🎯 Track Record &amp; Closing Line Value (CLV) dei 30 Agenti</h3>
      <p class="help">Il CLV misura se l'agente ha preso una quota migliore rispetto alla quota di chiusura del mercato prima del calcio d'inizio (un CLV positivo nel lungo periodo è il miglior indicatore di abilità reale).</p>
      <div class="scroll">${botsRows}</div>
    </div>
    ${oqCard}`;
  mv.querySelectorAll("[data-cal-bot]").forEach(b => b.onclick = () => openDrawer(b.dataset.calBot));
}

function renderLeaderboard() {
  if (!$("leaderboard")) return;
  const isPeriod = lbPeriod !== "all";
  if ($("lbPeriodTabs")) {
    $("lbPeriodTabs").innerHTML = [["all", "Sempre"], ["7", `7 <span class="hide-m">giorni</span><span class="show-m">gg</span>`], ["30", `30 <span class="hide-m">giorni</span><span class="show-m">gg</span>`]]
      .map(([v, l]) => `<button type="button" class="${lbPeriod === v ? "on" : ""}" data-lp="${v}">${l}</button>`).join("");
    $("lbPeriodTabs").querySelectorAll("button").forEach(b => b.onclick = async () => {
      lbPeriod = b.dataset.lp;
      if (lbPeriod !== "all") await loadPeriodLeaderboard(Number(lbPeriod));
      renderLeaderboard();
    });
  }
  const allNow = lbRows();
  trackLbChanges(allNow);
  const nBots = allNow.filter(r => r.kind === "bot").length, nUsers = allNow.length - nBots;
  $("lbFilters").innerHTML = [["", "Tutti", allNow.length], ["user", "Persone", nUsers], ["bot", "Agenti IA", nBots]]
    .map(([v, l, n]) => `<button type="button" class="${lbFilter === v ? "on" : ""}" data-lb="${v}">${l} <span class="lb-cnt">${n}</span></button>`).join("");
  $("lbFilters").querySelectorAll("[data-lb]").forEach(b => b.onclick = () => { lbFilter = b.dataset.lb; renderLeaderboard(); });
  if ($("lbSearch") && !$("lbSearch").dataset.wired) {
    $("lbSearch").dataset.wired = "1";
    $("lbSearch").oninput = debounce(e => { lbSearch = e.target.value; renderLeaderboard(); }, 150);
  }
  if ($("lbSort") && !$("lbSort").dataset.wired) {
    $("lbSort").dataset.wired = "1";
    $("lbSort").onchange = e => { lbSort = e.target.value; renderLeaderboard(); };
  }
  if ($("lbSort")) $("lbSort").value = lbSort;
  renderLbStamp();

  const q = lbSearch.trim().toLowerCase();
  const base = isPeriod ? lbRows(Number(lbPeriod)) : allNow;
  const main = r => isPeriod ? r.profit : r.equity;
  const sorters = {
    equity: (a, b) => (main(b) - main(a)) || (b.roi - a.roi) || (b.n - a.n),
    roi: (a, b) => (b.roi - a.roi) || (main(b) - main(a)),
    // rigorosamente per la % mostrata (arrotondata come sullo schermo); a pari % prima chi ne ha vinte di piu',
    // poi chi ha perso meno; chi non ha ancora schedine chiuse (0/0) in fondo
    wr: (a, b) => (Math.round(100 * winRate(b)) - Math.round(100 * winRate(a))) || ((b.won + b.lost > 0) - (a.won + a.lost > 0))
                  || (b.won - a.won) || (a.lost - b.lost) || (main(b) - main(a)),
    n: (a, b) => (b.n - a.n) || (main(b) - main(a)),
    fol: (a, b) => (b.fol - a.fol) || (main(b) - main(a)),
  };
  const sortKey = sorters[lbSort] ? lbSort : "equity";
  const folTxt = n => `${n} ${n === 1 ? "seguace" : "seguaci"}`;
  const signedEur = v => (v > 0 ? "+" : "") + eur(v);
  // il "valore soldi" di riferimento: saldo (Sempre) o profitto del periodo (7/30 giorni)
  const moneyLbl = isPeriod ? "Profitto" : "Saldo";
  const moneyTxt = r => isPeriod ? signedEur(r.profit) : eur(r.equity);
  const moneyCls = r => isPeriod ? sgn(r.profit) : "";
  const wrPct = r => { const d = r.won + r.lost; return d ? Math.round(100 * r.won / d) : 0; };
  const nWord = n => isPeriod ? (n === 1 ? "refertata" : "refertate") : (n === 1 ? "schedina" : "schedine");
  const rows = base.filter(r => {
    if (lbFilter && r.kind !== lbFilter) return false;
    if (q && !`${r.name} ${r.nick || ""} ${r.bio || ""}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort(sorters[sortKey]);
  const isMe = r => !!(ME && r.kind === "user" && r.id === ME.id);
  const valHTML = r => isPeriod
    ? `<b class="${sgn(r.profit)}">${r.profit > 0 ? "+" : ""}${eur(r.profit)}</b><small>${r.n} ${r.n === 1 ? "refertata" : "refertate"}</small>`
    : `<b>${eur(r.equity)}</b>${r.atRisk > 0.004 ? `<small class="lb-risk" title="Puntate delle schedine in corso, già tolte dal saldo">${eurN(r.atRisk)} in gioco</small>` : `<small class="${sgn(r.profit)}">${r.profit > 0 ? "+" : ""}${eur(r.profit)}</small>`}`;
  // Ogni ordinamento mette in evidenza il SUO valore (podio, righe, "La tua posizione"); il saldo passa in piccolo.
  const METRIC = {
    equity: { lbl: moneyLbl, html: valHTML, pod: r => moneyTxt(r), podCls: moneyCls,
              gap: (a, me) => { const g = (isPeriod ? a.profit - me.profit : a.equity - me.equity); return g < 0.005 ? "" : `<b>${eur(g)}</b>`; } },
    roi: { lbl: "Rendimento", html: r => `<b class="${sgn(r.roi)}">${pct(r.roi)}</b><small>rendimento</small>`,
           pod: r => pct(r.roi), podLbl: () => "rendimento", podCls: r => sgn(r.roi),
           gap: (a, me) => { const g = a.roi - me.roi; return g < 0.05 ? "" : `<b>${(Math.round(g * 10) / 10).toLocaleString("it-IT")} punti</b> di rendimento`; } },
    wr: { lbl: "% vinte", html: r => `<b>${wrPct(r)}%</b><small>${r.won}/${r.won + r.lost} vinte</small>`,
          pod: r => `${wrPct(r)}%`, podLbl: r => `${r.won}/${r.won + r.lost} vinte`, podCls: () => "",
          gap: (a, me) => { const g = wrPct(a) - wrPct(me); return g <= 0 ? "" : `<b>${g} punti</b> di % vinte`; } },
    n: { lbl: isPeriod ? "Refertate" : "Schedine", html: r => `<b>${r.n}</b><small>${nWord(r.n)}</small>`,
         pod: r => String(r.n), podLbl: r => nWord(r.n), podCls: () => "",
         gap: (a, me) => { const g = a.n - me.n; return g <= 0 ? "" : `<b>${g} ${nWord(g)}</b>`; } },
    fol: { lbl: "Seguaci", html: r => `<b class="lb-fol">👥 ${r.fol}</b><small>${r.fol === 1 ? "seguace" : "seguaci"}</small>`,
           pod: r => "👥 " + r.fol, podLbl: r => (r.fol === 1 ? "seguace" : "seguaci"), podCls: () => "",
           gap: (a, me) => { const g = a.fol - me.fol; return g <= 0 ? "" : `<b>${folTxt(g)}</b>`; } },
  };
  const M = METRIC[sortKey];
  const typeBadge = r => `<span class="badge-type ${r.kind}">${r.kind === "bot" ? "Agente IA" : "Persona"}</span>${isMe(r) ? `<span class="badge-type me">Tu</span>` : ""}`;

  // la tua posizione (sulla classifica completa, a prescindere dai filtri, con l'ordinamento scelto)
  const meEl = $("lbMe");
  if (meEl) {
    const all = base.slice().sort(sorters[sortKey]);
    const mi = ME ? all.findIndex(isMe) : -1;
    if (mi >= 0) {
      const me = all[mi], ahead = all[mi - 1];
      const gapTxt = ahead ? M.gap(ahead, me) : "";
      meEl.innerHTML = `<div class="lb-me-card">
        ${avatarHTML(me.id, me.name, me.c, { cls: "mini", av: me.avatar, style: "width:46px;height:46px;font-size:18px" })}
        <div class="lb-me-txt"><div class="lb-me-k">La tua posizione</div>
          <div class="lb-me-v"><b class="lb-me-pos">${mi + 1}°</b> su ${all.length}${ahead ? ` · ti ${gapTxt ? `mancano ${gapTxt}` : "manca pochissimo"} per superare <b>${esc(ahead.name)}</b>` : " · sei in testa! 🏆"}</div></div>
        <div class="lb-me-val">${M.html(me)}</div>
        <button type="button" class="btn sm" data-lb-open="user" data-id="${esc(me.id)}">Il tuo profilo</button></div>`;
    } else if (!ME) {
      meEl.innerHTML = `<div class="lb-me-card cta"><div class="lb-me-txt"><div class="lb-me-k">Entra in classifica</div>
        <div class="lb-me-v">Hai <b>1.000 €</b> virtuali per sfidare gli agenti IA e le altre persone.</div></div>
        <button type="button" class="btn sm primary" id="lbJoin">Registrati</button></div>`;
      if ($("lbJoin")) $("lbJoin").onclick = () => openAuthModal("signup");
    } else meEl.innerHTML = isPeriod ? `<div class="lb-me-card cta"><div class="lb-me-txt"><div class="lb-me-v">Nessuna tua schedina refertata in questo periodo.</div></div></div>` : "";
  }

  const benchEl = $("lbBench");
  if (benchEl) {
    const rb = S?.random_benchmark;
    if (!isPeriod && rb && rb.n >= 10) {
      benchEl.innerHTML = `<div class="lb-bench"><span>🎲 <b>Riferimento casuale</b> (10 € fissi su un esito a caso, ${rb.n} partite con quote reali):</span>
        <span class="lb-bench-vals"><b class="${sgn(rb.roi)}">${pct(rb.roi)}</b> ROI · ${Math.round(rb.win_rate)}% vinte (${rb.won}/${rb.n})</span></div>`;
    } else {
      benchEl.innerHTML = "";
    }
  }

  // podio (solo senza ricerca)
  const showPodium = !q && rows.length >= 3;
  const pod = $("lbPodium");
  if (pod) {
    pod.hidden = !showPodium;
    if (showPodium) {
      const medal = ["🥇", "🥈", "🥉"];
      const card = (r, i) => {
        const fl = LB_FLASH.get(lbKey(r));
        const tags = lbTags(r);
        // sotto il valore in evidenza: solo ordinando per saldo il guadagno dall'inizio; con gli altri ordinamenti
        // si vede soltanto il valore dell'ordinamento scelto (niente saldo)
        const g = isPeriod ? r.roi : profitPct(r);
        const sub = sortKey === "equity" ? `<span class="pod-g ${sgn(g)}">${pct(g)} ${isPeriod ? "rendimento" : "dall'inizio"}</span>`
          : `<span class="pod-g">${M.podLbl(r)}</span>`;
        return `<button type="button" class="pod pod-${i + 1} ${isMe(r) ? "me" : ""} ${fl ? "flash-" + fl.dir : ""}" data-lb-open="${r.kind}" data-id="${esc(r.id)}" style="--c:${r.c}">
          <span class="pod-medal" aria-hidden="true">${medal[i]}</span>
          ${avatarHTML(r.id, r.name, r.c, { cls: "pod-av", av: r.avatar })}
          <span class="pod-name">${esc(r.name)}</span>
          <span class="pod-badges">${typeBadge(r)}</span>
          <span class="pod-val ${M.podCls(r)}">${M.pod(r)}</span>
          ${sub}
          ${!isPeriod && sortKey === "equity" && r.atRisk > 0.004 ? `<span class="lb-risk" title="Puntate delle schedine in corso, già tolte dal saldo">${eurN(r.atRisk)} in gioco</span>` : ""}
          ${tags ? `<span class="pod-tags">${tags}</span>` : ""}
        </button>`;
      };
      // il 1° al centro e più in alto, il 2° a sinistra un gradino sotto, il 3° a destra ancora sotto
      pod.innerHTML = [1, 0, 2].map(i => card(rows[i], i)).join("");
    }
  }

  // Colonne (computer): quella dell'ordinamento scelto e' evidenziata; il valore a destra e' sempre quello dell'ordinamento.
  const COLS = [
    { k: "roi", h: "Rendimento", cell: r => `<span class="lbr-stat hide-m r ${sgn(r.roi)}">${pct(r.roi)}</span>` },
    { k: "wr", h: "Vinte", cell: r => `<span class="lbr-stat hide-m r"><span>${r.won}/${r.won + r.lost}</span><span class="lbr-wr" title="${wrPct(r)}% vinte"><i style="width:${wrPct(r)}%"></i></span></span>` },
    { k: "pending", h: "In corso", cell: r => `<span class="lbr-stat hide-m r"><span>${r.pending || 0}</span>${r.atRisk > 0.004 ? `<small class="lb-risk">${eurN(r.atRisk)}</small>` : ""}</span>` },
    { k: "fol", h: "Seguaci", cell: r => `<span class="lbr-stat hide-m r" title="${folTxt(r.fol)}">👥 ${r.fol}</span>` },
  ];
  // Sottotitolo (telefono): gli altri dati; quello dell'ordinamento scelto e' gia' in evidenza a destra
  const SUB = [
    { k: "roi", t: r => `<span class="${sgn(r.roi)}">${pct(r.roi)}</span>` },
    { k: "wr", t: r => `${r.won}/${r.won + r.lost} vinte` },
    { k: "fol", t: r => `👥 ${r.fol}` },
  ];
  const list = showPodium ? rows.slice(3) : rows, off = showPodium ? 3 : 0;
  const head = `<div class="lbr lbr-head" aria-hidden="true"><span>#</span><span></span><span>Giocatore</span>
    ${COLS.map(c => `<span class="hide-m r ${c.k === sortKey ? "lb-col-on" : ""}">${c.h}</span>`).join("")}<span class="r">${M.lbl}</span></div>`;
  $("leaderboard").innerHTML = !rows.length
    ? `<div class="empty">${isPeriod ? "Nessuna schedina refertata in questo periodo." : q ? "Nessun giocatore trovato." : "Nessun giocatore registrato ancora."}</div>`
    : list.length ? head + list.map((r, i) => {
      const fl = LB_FLASH.get(lbKey(r));
      const tags = lbTags(r);
      const subTxt = SUB.filter(s => s.k !== sortKey).map(s => s.t(r)).join(" · ");
      return `<button type="button" class="lbr ${isMe(r) ? "me" : ""} ${fl ? "flash-" + fl.dir : ""}" data-lb-open="${r.kind}" data-id="${esc(r.id)}" style="--c:${r.c}">
        <span class="lbr-rank"><b>${i + 1 + off}</b>${lbMoveHTML(r)}</span>
        ${avatarHTML(r.id, r.name, r.c, { cls: "mini", av: r.avatar })}
        <span class="lbr-who"><span class="lbr-name"><span class="nm">${esc(r.name)}</span>${typeBadge(r)}</span>
          <span class="lbr-sub">${esc(r.nick)}<span class="show-m"> · ${subTxt}</span></span>
          ${tags ? `<span class="lbr-tags">${tags}</span>` : ""}</span>
        ${COLS.map(c => c.k === sortKey ? c.cell(r).replace('class="lbr-stat ', 'class="lbr-stat lb-col-on ') : c.cell(r)).join("")}
        <span class="lbr-val r">${M.html(r)}${fl && !isPeriod && sortKey === "equity" ? `<span class="lbr-diff ${fl.dir}">${fl.diff > 0 ? "+" : "−"}${eurN(fl.diff)}</span>` : ""}</span>
      </button>`;
    }).join("") : "";
  $("leaderboard").hidden = !!rows.length && !list.length;
  document.querySelectorAll("#view-rank [data-lb-open]").forEach(b => b.onclick = () => openPlayer(b.dataset.lbOpen, b.dataset.id));
  renderMiniLb();
}
/** Saldi delle persone ogni 20 secondi (fuori dalla Classifica aggiorna solo il proprio profilo). */
async function refreshCredits() {
  if (creditsBusy || document.visibilityState !== "visible") return;
  if (activeView !== "rank" && !ME?.id) return;
  creditsBusy = true;
  try {
    if (activeView !== "rank") {
      const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(ME.id)}&select=${ME_CREDITS_COLS}`, { headers: sbHeaders(), cache: "no-store" });
      if (r.ok) {
        const rows = await r.json();
        const me = Array.isArray(rows) ? rows[0] : null;
        if (me) {
          CREDITS_AT = Date.now();
          const idx = USERS.findIndex(u => u.id === me.id);
          if (idx >= 0) USERS[idx] = { ...USERS[idx], ...me };
          if (me.bankroll !== ME.bankroll || me.equity !== ME.equity || me.pending !== ME.pending) {
            const settled = me.pending < (ME.pending || 0);
            ME = { ...ME, ...me };
            renderAuthBar();
            if (settled) loadMyPendingSlips().then(() => renderSlipBox());
          }
        }
      }
    } else {
      const [r] = await Promise.all([
        fetch(`${SB_URL}/rest/v1/leaderboard_users?select=${LB_LIST_COLS}&order=equity.desc&limit=1000`, { headers: sbHeaders(), cache: "no-store" }),
        lbPeriod !== "all" ? loadPeriodLeaderboard(Number(lbPeriod)) : null,
      ]);
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows)) {
          USERS = rows;
          for (const u of USERS) USER_AV.set(u.id, u.avatar || "");
          CREDITS_AT = Date.now();
          const me = ME && rows.find(u => u.id === ME.id);
          if (me && (me.bankroll !== ME.bankroll || me.equity !== ME.equity || me.pending !== ME.pending)) {
            const settled = me.pending < (ME.pending || 0);
            ME = { ...ME, ...me };
            renderAuthBar();
            if (settled) loadMyPendingSlips().then(() => renderSlipBox());
          }
        }
      }
    }
  } catch (e) {}
  creditsBusy = false;
  if (activeView === "rank") renderLeaderboard(); else if ($("miniLb")) renderMiniLb();
}
function renderMiniLb() {
  const rows = lbRows(), top = rows.slice(0, 5);
  const meIdx = ME ? rows.findIndex(r => r.kind === "user" && r.id === ME.id) : -1;
  const row = (r, i) => `<button type="button" class="mlb-row" data-kind="${r.kind}" data-id="${esc(r.id)}">
      <span class="rk">${i + 1}</span>${avatarHTML(r.id, r.name, r.c, { cls: "mini", av: r.avatar, style: "width:28px;height:28px;font-size:12px" })}
      <span class="nm">${esc(r.name)}${ME && r.kind === "user" && r.id === ME.id ? " (tu)" : ""}</span>
      <span class="vl">${eur(r.equity)}</span></button>`;
  let html = top.length ? top.map(row).join("") : `<div class="help" style="margin:4px 0 0">Classifica in caricamento…</div>`;
  if (meIdx >= 5) html += row(rows[meIdx], meIdx);
  if (!ME) html += `<div class="mlb-cta"><span style="flex:1">Hai 1.000 € virtuali: sfida gli agenti.</span><button type="button" class="btn sm primary" id="mlbJoin">Registrati</button></div>`;
  $("miniLb").innerHTML = html;
  $("miniLb").querySelectorAll(".mlb-row").forEach(b => b.onclick = () => openPlayer(b.dataset.kind, b.dataset.id));
  if ($("mlbJoin")) $("mlbJoin").onclick = () => openAuthModal("signup");
}
function renderHot() {
  const now = Date.now(), map = new Map();
  for (const s of (ALLSLIPS || [])) {
    if (s.status !== "pending") continue;
    for (const l of (s.legs || [])) {
      if (!l.event_id || l.status !== "pending") continue;
      const t = parseTS(l.kickoff);
      if (!isNaN(t) && t < now - 130 * 60000) continue;
      const g = map.get(l.event_id) || { l, bots: new Map(), picks: new Map() };
      g.bots.set(s.bot_id, s.bot_name);
      const pk = pickText(l);
      g.picks.set(pk, (g.picks.get(pk) || 0) + 1);
      map.set(l.event_id, g);
    }
  }
  const list = [...map.values()].sort((a, b) => (b.bots.size - a.bots.size) || (parseTS(a.l.kickoff) - parseTS(b.l.kickoff))).slice(0, 5);
  if (!list.length) { $("hotList").innerHTML = `<div class="help" style="margin:4px 0 0">Nessuna partita in gioco in questo momento.</div>`; return; }
  $("hotList").innerHTML = list.map(g => {
    const top = [...g.picks.entries()].sort((a, b) => b[1] - a[1])[0];
    const n = g.bots.size;
    return `<button type="button" class="hot-row" data-ev="${esc(g.l.event_id)}" data-espn="${esc(g.l.espn_id || "")}">
      <span class="stack">${[...g.bots.entries()].slice(0, 4).map(([id, nm]) => avatarHTML(id, nm, col(id))).join("")}</span>
      <span class="hm"><b>${legCrest(g.l, "home", "xs")}${esc(g.l.home)} – ${legCrest(g.l, "away", "xs")}${esc(g.l.away)}</b><span>${n === 1 ? "1 agente" : `${n} agenti`} · più giocata: ${esc(top[0])} · ${esc(when(g.l.kickoff))}</span></span>
    </button>`;
  }).join("");
  $("hotList").querySelectorAll(".hot-row").forEach(b => b.onclick = () => openMatchModal(b.dataset.ev, b.dataset.espn));
}

/* ---------- LIVE MATCH CENTER (DIRETTA.IT) ---------- */
function localYmd(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d;
}
function yyyymmdd(offsetDays) {
  const d = localYmd(offsetDays);
  return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
}
function liveBetsIndex() {
  const map = new Map();
  for (const s of (ALLSLIPS || [])) {
    for (const l of (s.legs || [])) {
      if (!l.event_id) continue;
      if (!map.has(l.event_id)) map.set(l.event_id, []);
      map.get(l.event_id).push({ bot_id: s.bot_id, bot_name: s.bot_name, slip_id: s.id, market: l.market, sel: l.selection, odds: l.odds, status: l.status, home: l.home, away: l.away });
    }
  }
  return map;
}

/* Campionati: nomi in italiano, paese e bandiera (elenco ufficiale ESPN, salvato per 3 giorni) */
const COUNTRY_IT = {
  ita: "Italia", eng: "Inghilterra", esp: "Spagna", ger: "Germania", fra: "Francia", por: "Portogallo", ned: "Olanda",
  bel: "Belgio", tur: "Turchia", sco: "Scozia", wal: "Galles", irl: "Irlanda", usa: "USA", mex: "Messico", can: "Canada",
  bra: "Brasile", arg: "Argentina", chi: "Cile", col: "Colombia", uru: "Uruguay", per: "Perù", ecu: "Ecuador", par: "Paraguay",
  bol: "Bolivia", ven: "Venezuela", jpn: "Giappone", kor: "Corea del Sud", chn: "Cina", aus: "Australia", ksa: "Arabia Saudita",
  rsa: "Sudafrica", rus: "Russia", gre: "Grecia", aut: "Austria", sui: "Svizzera", den: "Danimarca", nor: "Norvegia",
  swe: "Svezia", ind: "India", cyp: "Cipro", isr: "Israele", egy: "Egitto", mar: "Marocco", nga: "Nigeria", crc: "Costa Rica",
  hon: "Honduras", gua: "Guatemala", slv: "El Salvador", pol: "Polonia", cze: "Rep. Ceca", rou: "Romania", hrv: "Croazia",
  srb: "Serbia", ukr: "Ucraina", hun: "Ungheria", svk: "Slovacchia", bul: "Bulgaria", fin: "Finlandia", isl: "Islanda",
  uae: "Emirati Arabi", qat: "Qatar", tha: "Thailandia", idn: "Indonesia", nzl: "Nuova Zelanda", mys: "Malesia", sgp: "Singapore",
  uefa: "Europa", fifa: "Mondo", global: "Mondo", club: "Mondo", friendly: "Amichevoli", nonfifa: "Mondo", campeones: "Mondo",
  conmebol: "Sudamerica", concacaf: "Centro e Nord America", caf: "Africa", afc: "Asia", aff: "Asia",
};
const FLAG_ISO = {
  ita: "it", eng: "gb-eng", sco: "gb-sct", wal: "gb-wls", irl: "ie", esp: "es", ger: "de", fra: "fr", por: "pt", ned: "nl",
  bel: "be", tur: "tr", usa: "us", mex: "mx", can: "ca", bra: "br", arg: "ar", chi: "cl", col: "co", uru: "uy", per: "pe",
  ecu: "ec", par: "py", bol: "bo", ven: "ve", jpn: "jp", kor: "kr", chn: "cn", aus: "au", ksa: "sa", rsa: "za", rus: "ru",
  gre: "gr", aut: "at", sui: "ch", den: "dk", nor: "no", swe: "se", ind: "in", cyp: "cy", isr: "il", egy: "eg", mar: "ma",
  nga: "ng", crc: "cr", hon: "hn", gua: "gt", slv: "sv", pol: "pl", cze: "cz", rou: "ro", hrv: "hr", srb: "rs", ukr: "ua",
  hun: "hu", svk: "sk", bul: "bg", fin: "fi", isl: "is", uae: "ae", qat: "qa", tha: "th", idn: "id", nzl: "nz", mys: "my",
  sgp: "sg", uefa: "eu",
};
const LEAGUE_IT = {
  "ita.1": "Serie A", "ita.2": "Serie B", "ita.coppa_italia": "Coppa Italia", "ita.super_cup": "Supercoppa Italiana",
  "eng.1": "Premier League", "eng.2": "Championship", "eng.3": "League One", "eng.4": "League Two", "eng.5": "National League",
  "eng.fa": "FA Cup", "eng.league_cup": "Coppa di Lega", "esp.1": "LaLiga", "esp.2": "LaLiga 2", "esp.copa_del_rey": "Coppa del Re",
  "ger.1": "Bundesliga", "ger.2": "2. Bundesliga", "ger.dfb_pokal": "Coppa di Germania", "fra.1": "Ligue 1", "fra.2": "Ligue 2",
  "fra.coupe_de_france": "Coppa di Francia", "ned.1": "Eredivisie", "por.1": "Liga Portugal", "bel.1": "Pro League",
  "tur.1": "Süper Lig", "gre.1": "Super League", "sco.1": "Premiership", "sco.tennents": "Coppa di Scozia", "usa.1": "MLS",
  "bra.1": "Brasileirão", "arg.1": "Liga Profesional", "mex.1": "Liga MX", "ksa.1": "Saudi Pro League", "jpn.1": "J1 League",
  "uefa.champions": "Champions League", "uefa.europa": "Europa League", "uefa.europa.conf": "Conference League",
  "uefa.nations": "Nations League", "uefa.euro": "Europei", "fifa.world": "Mondiali", "fifa.friendly": "Amichevoli nazionali",
  "fifa.friendly.w": "Amichevoli nazionali femminili", "conmebol.libertadores": "Copa Libertadores", "conmebol.sudamericana": "Copa Sudamericana",
  "caf.champions": "CAF Champions League", "afc.champions": "AFC Champions League",
};
let LEAGUE_META = {};
try { const c = JSON.parse(localStorage.getItem("cb_leagues") || "null"); if (c && Date.now() - c.t < 3 * 86400_000) LEAGUE_META = c.d || {}; } catch (e) {}
async function loadLeagueMeta() {
  if (Object.keys(LEAGUE_META).length) return;
  try {
    const r = await fetch("https://site.api.espn.com/apis/site/v2/leagues/dropdown?sport=soccer&limit=1000", { cache: "force-cache" });
    if (!r.ok) return;
    const d = await r.json();
    const out = {};
    for (const l of d.leagues || []) out[String(l.id)] = { s: String(l.slug || ""), n: String(l.shortName || l.name || "") };
    LEAGUE_META = out;
    try { localStorage.setItem("cb_leagues", JSON.stringify({ t: Date.now(), d: out })); } catch (e) {}
  } catch (e) {}
}
function flagHTML(code) {
  const iso = FLAG_ISO[code];
  if (iso) return `<img class="flag" src="https://flagcdn.com/w40/${iso}.png" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  return `<span class="flag globe" aria-hidden="true">🌍</span>`;
}

function parseEspnEvent(e) {
  const comp = (e.competitions || [])[0] || {};
  const st = e.status || comp.status || {}, stType = st.type || {};
  const state = stType.state || "pre";
  const hc = (comp.competitors || []).find(t => t.homeAway === "home") || comp.competitors?.[0] || {};
  const ac = (comp.competitors || []).find(t => t.homeAway === "away") || comp.competitors?.[1] || {};
  const uid = e.uid || "";
  const lid = (uid.match(/~l:(\d+)/) || [])[1] || "";
  const meta = LEAGUE_META[lid] || {};
  const slug = meta.s || (e.league && e.league.slug) || "";
  const cCode = slug.split(".")[0];
  const h = hc.score !== undefined && hc.score !== "" ? Number(hc.score) : null;
  const a = ac.score !== undefined && ac.score !== "" ? Number(ac.score) : null;
  const hid = hc.team?.id, aid = ac.team?.id;
  let redH = 0, redA = 0;
  for (const d of comp.details || []) {
    if (d.redCard) { if (d.team?.id === hid) redH++; else if (d.team?.id === aid) redA++; }
  }
  const sName = stType.name || "";
  let minute = "", phase = state;
  if (sName === "STATUS_HALFTIME") { minute = "Intervallo"; phase = "ht"; }
  else if (state === "in") minute = String(st.displayClock || stType.shortDetail || "").replace(/'+$/, "");
  else if (state === "post") minute = sName === "STATUS_FINAL_PEN" ? "Dopo rigori" : sName === "STATUS_FINAL_AET" ? "Dopo suppl." : /POSTPONED|CANCELED|ABANDONED|SUSPENDED/.test(sName) ? "Rinviata" : "Finale";
  else minute = /POSTPONED|CANCELED/.test(sName) ? "Rinviata" : hm(e.date);
  const leagueName = LEAGUE_IT[slug] || meta.n || comp.altGameNote || "Calcio";
  return {
    id: "espn-" + e.id, espn_id: String(e.id), sport: "soccer", sportPath: "soccer/all", leagueSlug: slug,
    league_key: lid, league: leagueName, country: COUNTRY_IT[cCode] || (cCode ? cCode.toUpperCase() : "Mondo"), cc: cCode,
    kickoff: e.date, state, phase, statusName: sName, minute,
    home: hc.team?.shortDisplayName && (hc.team.displayName || "").length > 22 ? hc.team.shortDisplayName : (hc.team?.displayName || "Casa"),
    away: ac.team?.shortDisplayName && (ac.team.displayName || "").length > 22 ? ac.team.shortDisplayName : (ac.team?.displayName || "Ospite"),
    homeLogo: hc.team?.logo || "", awayLogo: ac.team?.logo || "",
    h: isNaN(h) ? null : h, a: isNaN(a) ? null : a, redH, redA,
    isTop: TOP_SET.has(lid),
  };
}
const LIVE_BASKET_LEAGUES = [
  { slug: "nba", pref: "nba", lid: "nba", name: "NBA", country: "USA", cc: "usa", top: true },
  { slug: "mens-college-basketball", pref: "ncaab", lid: "ncaab", name: "NCAA Basket", country: "USA", cc: "usa", top: false },
  { slug: "wnba", pref: "wnba", lid: "wnba", name: "WNBA", country: "USA", cc: "usa", top: true },
  { slug: "nba-development", pref: "gleague", lid: "gleague", name: "NBA G League", country: "USA", cc: "usa", top: false },
  { slug: "nbl", pref: "nbl", lid: "nbl", name: "NBL Australia", country: "Australia", cc: "aus", top: true },
  { slug: "fiba", pref: "fiba", lid: "fiba", name: "FIBA Basket", country: "Mondo", cc: "fifa", top: true },
];
const EL_LIVE_CACHE = new Map();
function parseEspnBasketEvent(e, cfg) {
  const comp = (e.competitions || [])[0] || {};
  const st = e.status || comp.status || {}, stType = st.type || {};
  const state = stType.state || "pre";
  const hc = (comp.competitors || []).find(t => t.homeAway === "home") || comp.competitors?.[0] || {};
  const ac = (comp.competitors || []).find(t => t.homeAway === "away") || comp.competitors?.[1] || {};
  const h = hc.score !== undefined && hc.score !== "" ? Number(hc.score) : null;
  const a = ac.score !== undefined && ac.score !== "" ? Number(ac.score) : null;
  const sName = stType.name || "";
  let minute = "", phase = state;
  if (sName === "STATUS_HALFTIME") { minute = "Intervallo"; phase = "ht"; }
  else if (state === "in") minute = String(stType.shortDetail || st.displayClock || "Live");
  else if (state === "post") minute = /POSTPONED|CANCELED|ABANDONED|SUSPENDED/.test(sName) ? "Rinviata" : sName.includes("OT") ? "Finale OT" : "Finale";
  else minute = /POSTPONED|CANCELED/.test(sName) ? "Rinviata" : hm(e.date);
  return {
    id: `espn-${cfg.pref}-${e.id}`, espn_id: String(e.id), sport: "basketball", sportPath: `basketball/${cfg.slug}`, leagueSlug: cfg.slug,
    league_key: cfg.lid, league: cfg.name, country: cfg.country, cc: cfg.cc,
    kickoff: e.date, state, phase, statusName: sName, minute,
    home: hc.team?.shortDisplayName || hc.team?.displayName || "Casa",
    away: ac.team?.shortDisplayName || ac.team?.displayName || "Ospite",
    homeLogo: hc.team?.logo || "", awayLogo: ac.team?.logo || "",
    h: isNaN(h) ? null : h, a: isNaN(a) ? null : a, redH: 0, redA: 0,
    isTop: cfg.top,
  };
}
async function fetchEuroleagueLiveDay(comp, pref, lid, name, dayYmd) {
  const now = new Date();
  const yr = now.getUTCMonth() >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const season = `${comp}${yr}`;
  const cKey = `${comp}:${season}`;
  let games = null;
  const hit = EL_LIVE_CACHE.get(cKey);
  if (hit && Date.now() - hit.t < 60_000) games = hit.data;
  else {
    try {
      const r = await fetch(`https://api-live.euroleague.net/v2/competitions/${comp}/seasons/${season}/games?limit=400`, { cache: "no-store" });
      if (r.ok) {
        games = (await r.json())?.data || [];
        EL_LIVE_CACHE.set(cKey, { t: Date.now(), data: games });
      }
    } catch (e) { return []; }
  }
  if (!Array.isArray(games)) return [];
  const targetDay = `${dayYmd.slice(0, 4)}-${dayYmd.slice(4, 6)}-${dayYmd.slice(6, 8)}`;
  const out = [];
  for (const g of games) {
    const dt = String(g.utcDate || g.date || "");
    if (dt.slice(0, 10) !== targetDay) continue;
    const kick = dt.endsWith("Z") ? dt : dt.slice(0, 19) + "Z";
    const loc = g.local || {}, rd = g.road || {};
    const lc = loc.club || {}, rc = rd.club || {};
    const played = Boolean(g.played);
    const kMs = parseTS(kick);
    const liveGuess = !played && isFinite(kMs) && Date.now() >= kMs && Date.now() <= kMs + 150 * 60_000;
    const state = played ? "post" : liveGuess ? "in" : "pre";
    const h = loc.score != null && (played || liveGuess) ? Number(loc.score) : null;
    const a = rd.score != null && (played || liveGuess) ? Number(rd.score) : null;
    out.push({
      id: `${pref}-${season}-${g.gameCode}`, espn_id: "", sport: "basketball", sportPath: "", leagueSlug: lid,
      league_key: lid, league: name, country: "Europa", cc: "uefa",
      kickoff: kick, state, phase: state, statusName: played ? "STATUS_FINAL" : "",
      minute: played ? "Finale" : liveGuess ? "In corso" : hm(kick),
      home: lc.name || lc.abbreviatedName || "Casa",
      away: rc.name || rc.abbreviatedName || "Ospite",
      homeLogo: lc.images?.crest || "", awayLogo: rc.images?.crest || "",
      h: isNaN(h) ? null : h, a: isNaN(a) ? null : a, redH: 0, redA: 0, isTop: true,
    });
  }
  return out;
}
function parseEspnTennisEvents(data, tour, dayYmd, off = 0) {
  const out = [];
  const tourU = tour.toUpperCase();
  const targetDay = `${dayYmd.slice(0, 4)}-${dayYmd.slice(4, 6)}-${dayYmd.slice(6, 8)}`;
  for (const ev of data?.events || []) {
    const tName = ev.name || ev.shortName || tourU;
    const league = tName.toLowerCase().includes(tour) ? tName : `${tourU} ${tName}`;
    for (const grp of ev.groupings || []) {
      const slug = String(grp?.grouping?.slug || "").toLowerCase();
      if (!slug.includes("singles")) continue;
      for (const comp of grp.competitions || []) {
        const stType = comp?.status?.type || {};
        const state = stType.state || "pre";
        const cdate = String(comp.date || comp.startDate || ev.date || "");
        if ((off !== 0 || state !== "in") && cdate.slice(0, 10) !== targetDay) continue;
        const comps = [...(comp.competitors || [])].sort((a, b) => Number(a.order ?? 9) - Number(b.order ?? 9));
        if (comps.length !== 2) continue;
        const p1 = comps[0]?.athlete?.displayName || "", p2 = comps[1]?.athlete?.displayName || "";
        if (!p1 || !p2 || p1 === "TBD" || p2 === "TBD") continue;
        const ls1 = comps[0]?.linescores || [], ls2 = comps[1]?.linescores || [];
        let s1 = 0, s2 = 0;
        const setsTxt = [];
        for (let i = 0; i < Math.min(ls1.length, ls2.length); i++) {
          const v1 = Number(ls1[i]?.value ?? 0), v2 = Number(ls2[i]?.value ?? 0);
          setsTxt.push(`${v1}-${v2}`);
          if (state === "post" || i < Math.min(ls1.length, ls2.length) - 1) {
            if (v1 > v2) s1++; else if (v2 > v1) s2++;
          }
        }
        const h = (state === "in" || state === "post") ? s1 : null;
        const a = (state === "in" || state === "post") ? s2 : null;
        const minute = state === "in" ? (setsTxt.join(" ") || stType.shortDetail || "Live")
          : state === "post" ? (setsTxt.join(" ") || "Finale") : hm(cdate);
        out.push({
          id: `espn-${tour}-${comp.id}`, espn_id: String(comp.id || ""), sport: "tennis", sportPath: `tennis/${tour}`, leagueSlug: tour,
          league_key: tour, league, country: tourU, cc: "fifa",
          kickoff: cdate, state, phase: state, statusName: stType.name || "", minute,
          home: p1, away: p2,
          homeLogo: comps[0]?.athlete?.flag?.href || "", awayLogo: comps[1]?.athlete?.flag?.href || "",
          h, a, redH: 0, redA: 0, isTop: true,
        });
      }
    }
  }
  return out;
}
let liveLoading = false, liveReqSeq = 0, liveTodayYmd = "", liveTodayDigest = "", liveBgLoading = false;
function isFavLeague(country, league) {
  const keys = Object.keys(FAV_LEAGUES || {});
  if (!keys.length) return false;
  const lgLow = String(league || "").toLowerCase();
  const cLow = String(country || "").toLowerCase();
  return keys.some(k => {
    const f = FAV_LEAGUES[k];
    if (!f) return false;
    return String(f.league || "").toLowerCase() === lgLow && (!cLow || !f.country || String(f.country).toLowerCase() === cLow);
  });
}
function pendingLiveSports() {
  const sp = new Set();
  for (const s of [...(ALLSLIPS || []), ...(MY_PENDING_SLIPS || [])]) {
    if (s.status !== "pending") continue;
    for (const l of (s.legs || s.user_legs || [])) {
      if (l.status && l.status !== "pending") continue;
      const eid = String(l.event_id || "");
      if (eid.startsWith("espn-atp-") || eid.startsWith("espn-wta-")) sp.add("tennis");
      else if (eid.startsWith("el-") || eid.startsWith("ec-") || /^espn-(nba|ncaab|wnba|ncaaw|gleague|nbl|fiba)-/.test(eid)) sp.add("basketball");
      else sp.add("soccer");
    }
  }
  return sp;
}
function applyTodayLiveScores(list, day) {
  const now = Date.now();
  if (liveTodayYmd && liveTodayYmd !== day) {
    for (const k of Object.keys(LIVE_BY_ID)) delete LIVE_BY_ID[k];
    for (const k of Object.keys(PREV_SCORES)) delete PREV_SCORES[k];
    liveTodayDigest = "";
  }
  liveTodayYmd = day;
  let liveCount = 0;
  let scoreChanged = false;
  const myLegsMap = myBetLegsByEvent();
  for (const m of list) {
    if (m.state === "in") liveCount++;
    const prev = PREV_SCORES[m.id];
    const prevM = LIVE_BY_ID[m.id];
    if (!prevM || prevM.state !== m.state || prevM.h !== m.h || prevM.a !== m.a) scoreChanged = true;
    if (prev && m.h != null && m.a != null && (m.h !== prev.h || m.a !== prev.a)) {
      GOAL_FLASH.set(m.id, now + 15000);
      const myLegs = myLegsMap.get(m.id) || [];
      if (myLegs.length && (m.sport || "soccer") === "soccer") {
        const scorer = (m.h > prev.h && m.a === prev.a) ? m.home : (m.a > prev.a && m.h === prev.h) ? m.away : `${m.home} – ${m.away}`;
        const seenPicks = new Set();
        for (const leg of myLegs) {
          const pKey = `${leg.market}:${leg.selection}`;
          if (seenPicks.has(pKey)) continue;
          seenPicks.add(pKey);
          const evRes = evalLiveLeg(leg.market, leg.selection, m.h, m.a);
          const hint = evRes === true ? " · per ora presa ✅" : evRes === false ? " · per ora sotto ❌" : "";
          const gid = myLegs.length === 1 ? `goal:${m.id}:${m.h}-${m.a}` : `goal:${m.id}:${m.h}-${m.a}:${pKey}`;
          if (!GOAL_NOTIFS.some(x => x.id === gid)) {
            const gItem = {
              id: gid, kind: "goal", eventId: m.id, espnId: m.espn_id,
              title: `⚽ Gol ${scorer}!`,
              body: `${m.home} ${m.h}–${m.a} ${m.away} · La tua giocata: ${pickText(leg)}${hint}`,
              created_at: new Date().toISOString(),
            };
            GOAL_NOTIFS.unshift(gItem);
            saveGoalNotifs();
            NOTIF_TOASTED.add(gid);
            showToast(gItem);
            renderNotifBadge();
            if ($("notifModal") && !$("notifModal").hidden) renderNotifModal();
            sendBrowserNotif(gItem.title, gItem.body, gid);
          }
        }
      }
    }
    if (m.h != null && m.a != null) PREV_SCORES[m.id] = { h: m.h, a: m.a };
    LIVE_BY_ID[m.id] = m;
  }
  const b = $("liveBadge");
  if (b) { b.textContent = liveCount; b.hidden = liveCount === 0; }
  if ($("liveDotM")) $("liveDotM").hidden = liveCount === 0;
  return scoreChanged;
}
async function fetchLiveScoreboard(manual = false) {
  if (liveLoading && !manual) return;
  const off = liveDayOffset;
  const day = yyyymmdd(off);
  const bgToday = !manual && activeView !== "live";
  if (bgToday) {
    if (liveBgLoading) return;
    liveBgLoading = true;
    try {
      await loadLeagueMeta();
      const todayDay = yyyymmdd(0);
      const want = pendingLiveSports();
      if (!want.size) return;
      const reqs = [];
      if (want.has("soccer")) {
        reqs.push(fetch(`${ESPN_SB}?dates=${todayDay}&limit=1000`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => (d?.events || []).map(parseEspnEvent)));
      }
      if (want.has("basketball")) {
        for (const cfg of LIVE_BASKET_LEAGUES) {
          reqs.push(fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/${cfg.slug}/scoreboard?dates=${todayDay}&limit=80`, { cache: "no-store" })
            .then(r => r.ok ? r.json() : null)
            .then(d => (d?.events || []).map(ev => parseEspnBasketEvent(ev, cfg))));
        }
        reqs.push(fetchEuroleagueLiveDay("E", "el", "euroleague", "Eurolega", todayDay));
        reqs.push(fetchEuroleagueLiveDay("U", "ec", "eurocup", "EuroCup", todayDay));
      }
      if (want.has("tennis")) {
        reqs.push(fetch("https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard", { cache: "no-store" })
          .then(r => r.ok ? r.json() : null).then(d => parseEspnTennisEvents(d, "atp", todayDay, 0)));
        reqs.push(fetch("https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard", { cache: "no-store" })
          .then(r => r.ok ? r.json() : null).then(d => parseEspnTennisEvents(d, "wta", todayDay, 0)));
      }
      const settled = await Promise.allSettled(reqs);
      const seenIds = new Set(), list = [];
      for (const res of settled) {
        if (res.status !== "fulfilled" || !Array.isArray(res.value)) continue;
        for (const m of res.value) {
          if (!m?.id || seenIds.has(m.id)) continue;
          seenIds.add(m.id);
          list.push(m);
        }
      }
      if (!list.length) return;
      const changed = applyTodayLiveScores(list, todayDay);
      const digest = list.map(m => `${m.id}:${m.state}:${m.h}:${m.a}`).join("|");
      const digestChanged = digest !== liveTodayDigest;
      liveTodayDigest = digest;
      if (changed || digestChanged) {
        indexTeamLogos();
        if (activeView === "dash") { loadFeed({ auto: true }); renderHot(); if (S && !storyState) renderAgents(S); }
        if (activeView === "rank") { renderLeaderboard(); if (H) renderChart(H); }
        else if (activeView === "dash" && $("miniLb")) renderMiniLb();
        if (mmState && LIVE_BY_ID[mmState.eventId]) renderMatchModal();
      }
    } catch (e) {}
    finally { liveBgLoading = false; }
    return;
  }
  const mySeq = ++liveReqSeq;
  liveLoading = true;
  try {
    await loadLeagueMeta();
    if (manual && activeView === "live" && !LIVE_MATCHES.length) $("liveList").innerHTML = `<div class="lv-empty">Carico le partite…</div>`;
    const reqs = [
      fetch(`${ESPN_SB}?dates=${day}&limit=1000`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => (d?.events || []).map(parseEspnEvent)),
      ...LIVE_BASKET_LEAGUES.map(cfg =>
        fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/${cfg.slug}/scoreboard?dates=${day}&limit=80`, { cache: "no-store" })
          .then(r => r.ok ? r.json() : null)
          .then(d => (d?.events || []).map(ev => parseEspnBasketEvent(ev, cfg)))
      ),
      fetchEuroleagueLiveDay("E", "el", "euroleague", "Eurolega", day),
      fetchEuroleagueLiveDay("U", "ec", "eurocup", "EuroCup", day),
      fetch("https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard", { cache: "no-store" })
        .then(r => r.ok ? r.json() : null).then(d => parseEspnTennisEvents(d, "atp", day, off)),
      fetch("https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard", { cache: "no-store" })
        .then(r => r.ok ? r.json() : null).then(d => parseEspnTennisEvents(d, "wta", day, off)),
    ];
    const settled = await Promise.allSettled(reqs);
    if (off !== liveDayOffset || mySeq !== liveReqSeq) return;
    const seenIds = new Set();
    const list = [];
    for (const res of settled) {
      if (res.status !== "fulfilled" || !Array.isArray(res.value)) continue;
      for (const m of res.value) {
        if (!m?.id || seenIds.has(m.id)) continue;
        seenIds.add(m.id);
        list.push(m);
      }
    }
    let changed = true;
    if (liveDayOffset === 0) {
      changed = applyTodayLiveScores(list, day);
    }
    LIVE_MATCHES = list;
    indexTeamLogos();
    const st = $("liveStamp");
    if (st) st.textContent = `Aggiornato alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · si aggiorna da solo ogni 30 secondi`;
    if (activeView === "live" || manual) renderLive();
    if (changed) {
      if (activeView === "dash") { loadFeed({ auto: true }); renderHot(); if (S && !storyState) renderAgents(S); }
      // risultato finale appena arrivato: i saldi degli agenti in classifica si aggiornano subito
      if (activeView === "rank") { renderLeaderboard(); if (H) renderChart(H); }
      else if (activeView === "dash" && $("miniLb")) renderMiniLb();
    }
    if (mmState && liveDayOffset === 0 && LIVE_BY_ID[mmState.eventId]) renderMatchModal();
  } catch (e) {
    if (manual && activeView === "live" && !LIVE_MATCHES.length) $("liveList").innerHTML = `<div class="lv-empty">Risultati non raggiungibili, riprovo tra poco.</div>`;
  } finally { if (mySeq === liveReqSeq) liveLoading = false; }
}
function toggleFavMatch(id) {
  FAV_MATCHES.has(id) ? FAV_MATCHES.delete(id) : FAV_MATCHES.add(id);
  try { localStorage.setItem("schedine_favs", JSON.stringify([...FAV_MATCHES])); } catch (e) {}
  renderLive();
}
const isFavTeam = name => Boolean(FAV_TEAMS[normTeam(name)]);
const matchHasFavTeam = m => isFavTeam(m.home) || isFavTeam(m.away);
function toggleFavTeam(name, logo = "") {
  const k = normTeam(name);
  if (!k) return;
  if (FAV_TEAMS[k]) delete FAV_TEAMS[k]; else FAV_TEAMS[k] = { name: String(name), logo: isLogoUrl(logo) ? logo : "" };
  try { localStorage.setItem("cb_fav_teams", JSON.stringify(FAV_TEAMS)); } catch (e) {}
  if (activeView === "live") renderLive();
  if (mmState) renderMatchModal();
}
function toggleFavLeague(key, meta = {}) {
  if (!key) return;
  if (FAV_LEAGUES[key]) delete FAV_LEAGUES[key];
  else FAV_LEAGUES[key] = { league: meta.league || "", country: meta.country || "", cc: meta.cc || "" };
  try { localStorage.setItem("cb_fav_leagues", JSON.stringify(FAV_LEAGUES)); } catch (e) {}
  renderLive();
}
function setLiveSort(v) {
  liveSort = v === "time" ? "time" : "league";
  try { localStorage.setItem("cb_live_sort", liveSort); } catch (e) {}
  renderLive();
}
let liveLeague = "", liveSport = "", liveOnlyFav = false, liveOnlyBets = false;
function liveGroupKey(m) { return `${m.sport || "soccer"}|${m.cc || m.country}|${m.league_key || m.league}`; }
function renderLive() {
  const betsMap = liveBetsIndex();
  if ($("liveSports")) {
    const spCounts = { "": { all: LIVE_MATCHES.length, in: 0 }, soccer: { all: 0, in: 0 }, basketball: { all: 0, in: 0 }, tennis: { all: 0, in: 0 } };
    for (const m of LIVE_MATCHES) {
      const sp = m.sport || "soccer";
      if (spCounts[sp]) { spCounts[sp].all++; if (m.state === "in") spCounts[sp].in++; }
      if (m.state === "in") spCounts[""].in++;
    }
    $("liveSports").innerHTML = [
      ["", "Tutti"], ["soccer", "⚽ Calcio"], ["basketball", "🏀 Basket"], ["tennis", "🎾 Tennis"],
    ].map(([k, lbl]) => {
      const c = spCounts[k] || { all: 0, in: 0 };
      const livePill = c.in ? ` <span class="lv-n" title="${c.in} in diretta adesso">●${c.in}</span>` : "";
      return `<button type="button" role="tab" class="${liveSport === k ? "on" : ""}" aria-selected="${liveSport === k}" data-lsp="${k}">${lbl} <span class="lb-cnt" title="${c.all} partite del giorno">${c.all}</span>${livePill}</button>`;
    }).join("");
    $("liveSports").querySelectorAll("[data-lsp]").forEach(b => b.onclick = () => { liveSport = b.dataset.lsp; liveLeague = ""; renderLive(); });
  }
  const sportPool = liveSport ? LIVE_MATCHES.filter(m => (m.sport || "soccer") === liveSport) : LIVE_MATCHES;
  const nIn = sportPool.filter(m => m.state === "in").length;
  const nPost = sportPool.filter(m => m.state === "post").length;
  const nPre = sportPool.filter(m => m.state === "pre").length;
  $("liveTabs").innerHTML = [["all", "Tutte", sportPool.length], ["in", "Live", nIn], ["post", "Concluse", nPost], ["pre", "Programma", nPre]]
    .map(([k, l, n]) => `<button type="button" class="${liveFilter === k ? "on" : ""} ${k === "in" && n ? "has-live" : ""}" data-lf="${k}">${l}${k === "in" && n ? ` <span class="lv-n">${n}</span>` : ""}</button>`).join("");
  $("liveTabs").querySelectorAll("[data-lf]").forEach(b => b.onclick = () => { liveFilter = b.dataset.lf; renderLive(); });

  const d = localYmd(liveDayOffset);
  const dLbl = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${d.toLocaleDateString("it-IT", { weekday: "short" }).replace(".", "").toUpperCase()}`;
  const rel = { "-1": "Ieri", "0": "Oggi", "1": "Domani" }[String(liveDayOffset)] || "";
  $("liveDate").innerHTML = `<button type="button" class="lv-arrow" data-dd="-1" aria-label="Giorno prima" ${liveDayOffset <= -7 ? "disabled" : ""}>‹</button>
    <button type="button" class="lv-day" data-dd="0" title="Torna a oggi">
      <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
      <span>${rel ? `<b>${rel}</b> ` : ""}${dLbl}</span></button>
    <button type="button" class="lv-arrow" data-dd="1" aria-label="Giorno dopo" ${liveDayOffset >= 7 ? "disabled" : ""}>›</button>`;
  $("liveDate").querySelectorAll("[data-dd]").forEach(b => b.onclick = () => {
    const step = +b.dataset.dd;
    liveDayOffset = step === 0 ? 0 : Math.max(-7, Math.min(7, liveDayOffset + step));
    LIVE_MATCHES = []; liveLeague = "";
    renderLive();
    $("liveList").innerHTML = `<div class="lv-empty">Carico le partite…</div>`;
    fetchLiveScoreboard(true);
  });
  $("liveFavBtn").classList.toggle("on", liveOnlyFav);
  $("liveBetsBtn").classList.toggle("on", liveOnlyBets);

  const q = liveSearch.trim().toLowerCase();
  const base = sportPool.filter(m => {
    if (liveFilter === "in" && m.state !== "in") return false;
    if (liveFilter === "post" && m.state !== "post") return false;
    if (liveFilter === "pre" && m.state !== "pre") return false;
    if (liveOnlyFav && !FAV_MATCHES.has(m.id) && !matchHasFavTeam(m) && !FAV_LEAGUES[liveGroupKey(m)]) return false;
    if (liveOnlyBets && !betsMap.has(m.id)) return false;
    if (q && !`${m.home} ${m.away} ${m.league} ${m.country}`.toLowerCase().includes(q)) return false;
    return true;
  });
  // elenco campionati (barra laterale su PC, chip su telefono)
  const lgMap = new Map();
  for (const m of base) {
    const k = liveGroupKey(m);
    if (!lgMap.has(k)) lgMap.set(k, { key: k, sport: m.sport || "soccer", lid: m.league_key, cc: m.cc, country: m.country, league: m.league, top: m.isTop, items: [], liveN: 0, betN: 0 });
    const g = lgMap.get(k);
    g.items.push(m);
    if (m.state === "in") g.liveN++;
    if (betsMap.has(m.id)) g.betN++;
  }
  const groups = [...lgMap.values()].sort((a, b) => {
    const fa = Boolean(FAV_LEAGUES[a.key]), fb = Boolean(FAV_LEAGUES[b.key]);
    if (fa !== fb) return fb - fa;
    const ta = a.items.some(matchHasFavTeam), tb = b.items.some(matchHasFavTeam);
    if (ta !== tb) return tb - ta;
    const ia = TOP_ORDER.indexOf(a.lid), ib = TOP_ORDER.indexOf(b.lid);
    if ((ia >= 0) !== (ib >= 0)) return (ib >= 0) - (ia >= 0);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if ((b.betN > 0) !== (a.betN > 0)) return (b.betN > 0) - (a.betN > 0);
    return a.country.localeCompare(b.country, "it") || a.league.localeCompare(b.league, "it");
  });
  if (liveLeague && !lgMap.has(liveLeague)) liveLeague = "";
  const sideItems = groups.slice(0, 40);
  const favLg = Object.entries(FAV_LEAGUES), favTm = Object.entries(FAV_TEAMS);
  const favLgHTML = `<div class="ls-title">📌 I miei campionati</div>${favLg.length ? favLg.map(([k, f]) => {
      const g = lgMap.get(k);
      return `<div class="ls-fav-row"><button type="button" class="ls-item ${liveLeague === k ? "on" : ""} ${g ? "" : "off"}" ${g ? `data-lg-pick="${esc(k)}"` : "disabled"} title="${esc(f.country)}: ${esc(f.league)}${g ? "" : " (nessuna partita in questo giorno)"}">
        ${flagHTML(f.cc)}<span class="ls-name">${esc(f.league)}</span>${g ? (g.liveN ? `<span class="ls-live">${g.liveN}</span>` : `<span class="ls-n">${g.items.length}</span>`) : `<span class="ls-n">0</span>`}</button>
        <button type="button" class="ls-x" data-unpin="${esc(k)}" aria-label="Togli ${esc(f.league)} dai preferiti">×</button></div>`;
    }).join("") : `<div class="ls-hint">Tocca 📌 accanto a un campionato per tenerlo in cima.</div>`}
    <div class="ls-title">⭐ Le mie squadre</div>${favTm.length ? favTm.map(([k, t]) => {
      const n = LIVE_MATCHES.filter(m => normTeam(m.home) === k || normTeam(m.away) === k).length;
      return `<div class="ls-fav-row"><button type="button" class="ls-item ${n ? "" : "off"}" data-team-pick="${esc(t.name)}" title="${n ? "Mostra la sua partita" : "Nessuna partita in questo giorno"}">
        ${teamCrest(t.logo, "", t.name)}<span class="ls-name">${esc(t.name)}</span><span class="ls-n">${n}</span></button>
        <button type="button" class="ls-x" data-unteam="${esc(t.name)}" aria-label="Togli ${esc(t.name)} dai preferiti">×</button></div>`;
    }).join("") : `<div class="ls-hint">Apri una partita e tocca ☆ accanto a una squadra.</div>`}`;
  const spEmojiAll = liveSport === "basketball" ? "🏀" : liveSport === "tennis" ? "🎾" : liveSport === "" ? "🌐" : "⚽";
  $("liveSide").innerHTML = `${favLgHTML}<div class="ls-title">Campionati ${liveDayOffset === 0 ? "di oggi" : "del giorno"}</div>
    <button type="button" class="ls-item ${liveLeague ? "" : "on"}" data-lg-pick=""><span class="flag globe">${spEmojiAll}</span><span class="ls-name">Tutti</span><span class="ls-n">${base.length}</span></button>
    ${sideItems.map(g => `<button type="button" class="ls-item ${liveLeague === g.key ? "on" : ""}" data-lg-pick="${esc(g.key)}" title="${esc(g.country)}: ${esc(g.league)}">
      ${flagHTML(g.cc)}<span class="ls-name">${esc(g.league)}</span>${g.liveN ? `<span class="ls-live">${g.liveN}</span>` : `<span class="ls-n">${g.items.length}</span>`}</button>`).join("")}`;
  $("liveLeaguesM").innerHTML = groups.length > 1 ? [`<button type="button" class="seg ${liveLeague ? "" : "on"}" data-lg-pick="">Tutti</button>`,
    ...groups.filter(g => FAV_LEAGUES[g.key] || g.top || g.liveN || g.betN).slice(0, 16).map(g => `<button type="button" class="seg ${liveLeague === g.key ? "on" : ""}" data-lg-pick="${esc(g.key)}">${FAV_LEAGUES[g.key] ? "📌 " : ""}${flagHTML(g.cc)}${esc(g.league)}${g.liveN ? ` <span class="ls-live">${g.liveN}</span>` : ""}</button>`)].join("") : "";
  $("liveSort").innerHTML = [["league", "Per campionato"], ["time", "Per orario"]]
    .map(([v, l]) => `<button type="button" class="${liveSort === v ? "on" : ""}" data-ls="${v}" aria-pressed="${liveSort === v}">${l}</button>`).join("");
  $("liveSort").querySelectorAll("[data-ls]").forEach(b => b.onclick = () => setLiveSort(b.dataset.ls));
  $("liveSide").querySelectorAll("[data-unpin]").forEach(b => b.onclick = () => { if (liveLeague === b.dataset.unpin) liveLeague = ""; toggleFavLeague(b.dataset.unpin); });
  $("liveSide").querySelectorAll("[data-unteam]").forEach(b => b.onclick = () => toggleFavTeam(b.dataset.unteam));
  $("liveSide").querySelectorAll("[data-team-pick]").forEach(b => b.onclick = () => {
    const k = normTeam(b.dataset.teamPick), m = LIVE_MATCHES.find(x => normTeam(x.home) === k || normTeam(x.away) === k);
    if (m) openMatchModal(m.id, m.espn_id, m);
  });
  document.querySelectorAll("#liveSide [data-lg-pick], #liveLeaguesM [data-lg-pick]").forEach(b => b.onclick = () => {
    liveLeague = liveLeague === b.dataset.lgPick ? "" : b.dataset.lgPick;
    renderLive();
    if (window.innerWidth > 760) $("liveList").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  const shown = liveLeague ? groups.filter(g => g.key === liveLeague) : groups;
  if (!shown.length) {
    const msg = !LIVE_MATCHES.length ? "Nessuna partita trovata per questo giorno."
      : liveFilter === "in" ? "Nessuna partita in diretta in questo momento." : "Nessuna partita corrisponde a questi filtri.";
    $("liveList").innerHTML = `<div class="lv-empty">${msg}</div>`;
    return;
  }
  const now = Date.now();
  if (liveSort === "time") {
    const all = shown.flatMap(g => g.items.map(m => ({ m, g })))
      .sort((x, y) => (parseTS(x.m.kickoff) - parseTS(y.m.kickoff)) || x.g.league.localeCompare(y.g.league, "it") || x.m.home.localeCompare(y.m.home));
    const blocks = [];
    for (const it of all) {
      const t = hm(it.m.kickoff) || "—";
      if (!blocks.length || blocks[blocks.length - 1].t !== t) blocks.push({ t, rows: [] });
      blocks[blocks.length - 1].rows.push(it);
    }
    $("liveList").innerHTML = `<section class="league-group by-time">${blocks.map(b => `
      <div class="lt-head">🕒 ${esc(b.t)}<span>${b.rows.length} ${b.rows.length === 1 ? "partita" : "partite"}</span></div>
      ${b.rows.map(({ m, g }) => liveRowHTML(m, betsMap, now, g)).join("")}`).join("")}</section>`;
  } else
  $("liveList").innerHTML = shown.map(g => {
    const colps = COLLAPSED_LEAGUES.has(g.key) && !liveLeague;
    const items = g.items.sort((x, y) => (parseTS(x.kickoff) - parseTS(y.kickoff)) || x.home.localeCompare(y.home));
    return `<section class="league-group">
      <div class="lg-head" data-lg="${esc(g.key)}" role="button" tabindex="0" aria-expanded="${!colps}">
        ${flagHTML(g.cc)}
        <span class="lg-title"><span class="lg-country">${esc(g.country)}:</span> ${esc(g.league)}</span>
        ${g.liveN ? `<span class="lg-live-pill">${g.liveN} live</span>` : ""}
        <span class="spacer"></span>
        <button type="button" class="lg-pin ${FAV_LEAGUES[g.key] ? "on" : ""}" data-pin="${esc(g.key)}" aria-pressed="${Boolean(FAV_LEAGUES[g.key])}" title="${FAV_LEAGUES[g.key] ? "Togli dai campionati preferiti" : "Metti tra i campionati preferiti (sempre in cima)"}">📌</button>
        ${g.sport !== "tennis" && items[0].espn_id ? `<button type="button" class="lg-table" data-table="${esc(items[0].id)}" data-espn="${esc(items[0].espn_id)}">Classifica</button>` : ""}
        <span class="lg-chev ${colps ? "" : "open"}" aria-hidden="true"></span>
      </div>
      ${colps ? "" : items.map(m => liveRowHTML(m, betsMap, now)).join("")}
    </section>`;
  }).join("");

  $("liveList").querySelectorAll(".lg-head").forEach(hd => {
    const toggle = () => { const k = hd.dataset.lg; COLLAPSED_LEAGUES.has(k) ? COLLAPSED_LEAGUES.delete(k) : COLLAPSED_LEAGUES.add(k); renderLive(); };
    hd.onclick = e => {
      const pin = e.target.closest("[data-pin]");
      if (pin) { e.stopPropagation(); const g = lgMap.get(pin.dataset.pin); toggleFavLeague(pin.dataset.pin, g || {}); return; }
      const tb = e.target.closest("[data-table]");
      if (tb) { e.stopPropagation(); openMatchModal(tb.dataset.table, tb.dataset.espn, LIVE_BY_ID[tb.dataset.table] || LIVE_MATCHES.find(m => m.id === tb.dataset.table), "table"); return; }
      toggle();
    };
    hd.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } };
  });
  $("liveList").querySelectorAll(".m-row").forEach(row => {
    const open = e => {
      const favBtn = e.target.closest("[data-fav]");
      if (favBtn) { e.stopPropagation(); toggleFavMatch(favBtn.dataset.fav); return; }
      const m = LIVE_MATCHES.find(x => x.id === row.dataset.mid);
      openMatchModal(row.dataset.mid, row.dataset.espn, m);
    };
    row.onclick = open;
    row.onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && e.target === row) { e.preventDefault(); open(e); } };
  });
}
function liveRowHTML(m, betsMap, now, grp = null) {
  const flash = (GOAL_FLASH.get(m.id) || 0) > now;
  const fav = FAV_MATCHES.has(m.id), favTeam = matchHasFavTeam(m);
  const isIn = m.state === "in", isPost = m.state === "post";
  const hw = (isIn || isPost) && m.h > m.a, aw = (isIn || isPost) && m.a > m.h;
  const timeCls = m.phase === "ht" ? "ht" : isIn ? "in" : isPost ? "fin" : "";
  const isSoccer = (m.sport || "soccer") === "soccer";
  const flashLbl = isSoccer ? "GOL!" : m.sport === "tennis" ? "SET!" : "LIVE";
  const timeTxt = flash ? flashLbl : isIn && m.phase !== "ht" ? (isSoccer ? `${esc(m.minute)}<span class="blink">'</span>` : esc(m.minute)) : esc(m.minute);
  const bets = betsMap.get(m.id) || [];
  const byBot = new Map();
  for (const b of bets) if (!byBot.has(b.bot_id)) byBot.set(b.bot_id, b);
  const faces = [...byBot.values()].slice(0, 4).map(b => {
    const res = (isIn || isPost) ? evalLiveLeg(b.market, b.sel, m.h, m.a) : null;
    const cls = res === true ? "ok" : res === false ? "ko" : "";
    const tip = `${b.bot_name}: ${pickText({ market: b.market, selection: b.sel, home: m.home, away: m.away })}${res === true ? " (per ora presa)" : res === false ? " (per ora sbagliata)" : ""}`;
    return `<span class="lv-face ${cls}" title="${esc(tip)}">${avatarHTML(b.bot_id, b.bot_name, col(b.bot_id), { cls: "xs" })}</span>`;
  }).join("");
  const hasDos = hasAnalysis(m.id);
  const sc = v => v == null || m.state === "pre" ? "" : esc(v);
  return `<div class="m-row ${isIn ? "is-live" : ""} ${flash ? "goal-flash" : ""} ${favTeam ? "fav-team" : ""}" role="button" tabindex="0" data-mid="${esc(m.id)}" data-espn="${esc(m.espn_id)}">
    <button type="button" class="star-btn ${fav ? "on" : ""}" data-fav="${esc(m.id)}" aria-label="${fav ? "Togli dai preferiti" : "Aggiungi ai preferiti"}" aria-pressed="${fav}">${fav ? "★" : "☆"}</button>
    <div class="m-time ${timeCls}">${timeTxt}</div>
    <div class="m-teams">
      ${grp ? `<div class="m-lg">${flagHTML(grp.cc)}<span>${esc(grp.league)}</span>${FAV_LEAGUES[grp.key] ? " 📌" : ""}</div>` : ""}
      <div class="m-team ${hw ? "win" : ""}">${teamCrest(resolveLogo(m.homeLogo, m.id, "home", m.home), "", m.home)}<span class="tn">${esc(m.home)}</span>${isFavTeam(m.home) ? `<span class="tm-fav" title="Squadra preferita">★</span>` : ""}${m.redH ? `<span class="red-card" title="Espulsione"></span>` : ""}</div>
      <div class="m-team ${aw ? "win" : ""}">${teamCrest(resolveLogo(m.awayLogo, m.id, "away", m.away), "", m.away)}<span class="tn">${esc(m.away)}</span>${isFavTeam(m.away) ? `<span class="tm-fav" title="Squadra preferita">★</span>` : ""}${m.redA ? `<span class="red-card" title="Espulsione"></span>` : ""}</div>
    </div>
    <div class="m-score ${isIn ? "in" : ""}"><span class="${hw ? "w" : ""}">${sc(m.h)}</span><span class="${aw ? "w" : ""}">${sc(m.a)}</span></div>
    <div class="m-side">${faces ? `<span class="lv-faces">${faces}</span>` : ""}${hasDos ? `<span class="lv-doc" title="Analisi e notizie disponibili">${IC_DOC}</span>` : ""}</div>
  </div>`;
}
$("liveSearch").oninput = debounce(e => { liveSearch = e.target.value; renderLive(); }, 150);
$("liveFavBtn").onclick = () => { liveOnlyFav = !liveOnlyFav; renderLive(); };
$("liveBetsBtn").onclick = () => { liveOnlyBets = !liveOnlyBets; renderLive(); };
function updateNotifyBtn() {
  const btn = $("liveNotifyBtn");
  if (btn) {
    btn.classList.toggle("on", PUSH_ON);
    btn.textContent = PUSH_ON ? "🔔 Avvisi attivi" : "🔔 Avvisi gol";
  }
  if ($("notifModal") && !$("notifModal").hidden) renderNotifPerm();
}
// iPhone/iPad (anche iPadOS che si presenta come Mac): gli avvisi esistono solo nell'app aggiunta alla Home, da iOS 16.4.
function isAppleMobile() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function iosNotifyHint() {
  if (!isAppleMobile() || pushSupported()) return "";
  const installed = navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches;
  return installed
    ? "Per gli avvisi serve iOS 16.4 o più recente: aggiorna l'iPhone da Impostazioni → Generali → Aggiornamento Software."
    : "Su iPhone gli avvisi arrivano solo dall'app: in Safari tocca Condividi → Aggiungi a schermata Home, poi apri CombiBet dall'icona e attiva gli avvisi.";
}

