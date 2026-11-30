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
function closeMatchModal(fromPop = false) {
  if (!mmState && $("matchModal").hidden) return;
  mmState = null; $("matchModal").hidden = true;
  if (!drawerBot && $("authModal").hidden && $("appModal").hidden) document.body.classList.remove("lock");
  if (fromPop !== true) overlayClosed();
}
$("mmClose").onclick = () => closeMatchModal();
$("matchModal").onclick = e => { if (e.target === $("matchModal")) closeMatchModal(); };

async function openMatchModal(eventId, espnId, fallbackMeta = null, tab = null) {
  const cleanEspn = espnId || (String(eventId || "").startsWith("espn-") ? String(eventId).slice(5) : "");
  const lv0 = LIVE_BY_ID[eventId] || fallbackMeta || {};
  const startTab = tab || (DOSSIERS[eventId] && lv0.state !== "in" ? "dossier" : (lv0.state === "in" || lv0.state === "post") ? "live" : "dossier");
  if (!mmState) overlayOpened();
  mmState = { eventId, espnId: cleanEspn, tab: startTab, meta: fallbackMeta, summary: null };
  $("mmBody").scrollTop = 0; document.querySelector(".match-modal").scrollTop = 0;
  $("matchModal").hidden = false; document.body.classList.add("lock");
  renderMatchModal();
  if (cleanEspn) {
    mmState.summary = await fetchEspnSummary(cleanEspn);
    if (mmState && mmState.eventId === eventId) renderMatchModal();
  }
}

const TL_ICON = {
  goal: "⚽", "own-goal": "⚽", "penalty---scored": "⚽", "yellow-card": '<span class="card-ic y"></span>', "red-card": '<span class="card-ic r"></span>',
  "yellow-red-card": '<span class="card-ic r"></span>', substitution: '<span class="sub-ic">⇄</span>', "penalty---missed": "❌", "var": "📺",
};
function diretteTimeline(summary, hc, ac) {
  const hid = hc?.team?.id, aid = ac?.team?.id;
  let gh = 0, ga = 0;
  const rows = [];
  for (const ev of summary.keyEvents || []) {
    const t = ev.type?.type || "";
    const min = ev.clock?.displayValue || "";
    if (t === "halftime") { rows.push(`<div class="tl-sep">Intervallo <b>${gh} – ${ga}</b></div>`); continue; }
    if (t === "end-regular-time") { rows.push(`<div class="tl-sep">Fine partita <b>${gh} – ${ga}</b></div>`); continue; }
    const isGoal = ev.scoringPlay || t === "goal" || t === "own-goal" || t.startsWith("penalty---scored");
    if (!TL_ICON[t] && !isGoal) continue;
    const tid = ev.team?.id;
    const side = tid && tid === aid ? "a" : tid && tid === hid ? "h" : "";
    if (!side) continue;
    if (isGoal) { if (side === "h") gh++; else ga++; }
    const ps = (ev.participants || []).map(p => p.athlete?.displayName || p.athlete?.shortName || "").filter(Boolean);
    let txt;
    if (t === "substitution" && ps.length >= 2) txt = `<span class="in">${esc(ps[0])}</span> <span class="out">${esc(ps[1])}</span>`;
    else if (isGoal) txt = `<b>${esc(ps[0] || "Gol")}</b>${t === "own-goal" ? " (autogol)" : t.startsWith("penalty") ? " (rigore)" : ""}${ps[1] ? ` <span class="assist">(${esc(ps[1])})</span>` : ""}`;
    else txt = esc(ps[0] || ev.type?.text || "");
    const icon = isGoal ? "⚽" : TL_ICON[t];
    const score = isGoal ? `<span class="tl-score">${gh} – ${ga}</span>` : "";
    rows.push(`<div class="tl-row ${side} ${isGoal ? "goal" : ""}">
      <span class="tl-min">${esc(min)}</span><span class="tl-ic">${icon}</span><span class="tl-txt">${side === "h" ? `${score}${txt}` : `${txt}${score}`}</span></div>`);
  }
  return rows.length ? `<div class="dos-box tl-box"><h4><span>Cronaca</span></h4><div class="tl">${rows.join("")}</div></div>` : "";
}
/* ---------- Cosa hanno giocato chi segui (agenti e persone) su questa partita ---------- */
const isUuid = t => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(t));
async function loadFollowedPlays(eventId) {
  if (!mmState || mmState.eventId !== eventId) return;
  mmState.followAt = Date.now();
  const ids = [...FOLLOW].filter(t => isUuid(t) && !(ME && t === ME.id)).slice(0, 150);
  let rows = [];
  if (ids.length) {
    try {
      const r = await fetch(`${SB_URL}/rest/v1/user_legs?event_id=eq.${encodeURIComponent(eventId)}`
        + `&select=id,market,selection,odds,status,slip:user_slips!inner(id,user_id,stake,status,payout,total_odds,system_json,user_legs(count))`
        + `&slip.user_id=in.(${ids.join(",")})&order=id.desc&limit=60`, { headers: sbHeaders(), cache: "no-store" });
      if (r.ok) rows = await r.json();
    } catch (e) {}
  }
  if (!mmState || mmState.eventId !== eventId) return;
  mmState.followUsers = Array.isArray(rows) ? rows : [];
  renderMatchModal();
}
function followedPlays(eventId) {
  const out = [];
  for (const s of (ALLSLIPS || [])) {
    if (!FOLLOW.has(s.bot_id)) continue;
    for (const l of (s.legs || [])) {
      if (l.event_id !== eventId) continue;
      out.push({ kind: "bot", id: s.bot_id, name: s.bot_name || s.bot_id, c: col(s.bot_id), av: "", slipKey: `${s.bot_id}:${s.id}`,
                 market: l.market, selection: l.selection, odds: l.odds, legStatus: l.status,
                 slipStatus: s.status, stake: Number(s.stake || 0), nLegs: (s.legs || []).length, totOdds: s.total_odds, sys: s.system?.short || "" });
    }
  }
  for (const l of (mmState?.followUsers || [])) {
    const sl = l.slip || {}, u = (USERS || []).find(x => x.id === sl.user_id) || {};
    out.push({ kind: "user", id: sl.user_id, name: u.username || "Giocatore", c: safeColor(u.color), av: u.avatar || USER_AV.get(sl.user_id) || "", slipKey: sl.id ? `${sl.user_id}:${sl.id}` : "",
               market: l.market, selection: l.selection, odds: l.odds, legStatus: l.status,
               slipStatus: sl.status, stake: Number(sl.stake || 0), nLegs: Number(sl.user_legs?.[0]?.count || 1), totOdds: sl.total_odds,
               sys: sl.system_json ? "Sistema" : "" });
  }
  return out;
}
function followedPlaysBox(eventId, home, away, lv) {
  const plays = followedPlays(eventId);
  const loading = mmState && mmState.followUsers === undefined && [...FOLLOW].some(isUuid);
  if (!plays.length) {
    if (loading) return `<div class="dos-box fp-box"><h4><span>Cosa hanno giocato chi segui</span></h4><div class="help" style="margin:0">Carico le giocate…</div></div>`;
    return `<div class="dos-box fp-box"><h4><span>Cosa hanno giocato chi segui</span></h4><div class="help" style="margin:0">${FOLLOW.size
      ? "Nessuna delle persone o degli agenti che segui ha giocato questa partita."
      : "Segui persone e agenti IA (dal loro profilo) per vedere qui cosa hanno giocato su questa partita."}</div></div>`;
  }
  const isIn = lv.state === "in", isPost = lv.state === "post";
  const pill = p => {
    if (p.legStatus === "won") return `<span class="rpill pos">Presa ✅</span>`;
    if (p.legStatus === "lost") return `<span class="rpill neg">Persa ❌</span>`;
    if (p.legStatus === "void") return `<span class="rpill">Annullata</span>`;
    if ((isIn || isPost) && lv.h != null && lv.a != null) {
      const ev = evalLiveLeg(String(p.market || ""), String(p.selection || ""), lv.h, lv.a);
      if (ev === true) return `<span class="rpill pos">${isPost ? "Presa" : "Per ora presa"} ✅</span>`;
      if (ev === false) return `<span class="rpill neg">${isPost ? "Non presa" : "Per ora sotto"} ❌</span>`;
    }
    return isIn ? `<span class="rpill warn">In gioco</span>` : `<span class="rpill">In attesa</span>`;
  };
  const slipTxt = p => {
    const st = p.slipStatus === "won" ? ` · schedina <b class="pos">vinta</b>` : (p.slipStatus === "lost" || (p.legStatus === "lost" && !p.sys)) ? ` · schedina <b class="neg">persa</b>` : "";
    const kind = p.sys ? esc(p.sys) : p.nLegs > 1 ? `multipla da ${p.nLegs}` : "singola";
    return `${kind} · puntata ${eur(p.stake)}${p.nLegs > 1 && p.totOdds ? ` a quota ${odd(p.totOdds)}` : ""}${st}`;
  };
  return `<div class="dos-box fp-box"><h4><span>Cosa hanno giocato chi segui</span><span class="rpill">${plays.length}</span></h4>
    ${plays.map(p => `<div class="mm-bet fp-row ${p.slipKey ? "has-slip" : ""}" ${p.slipKey ? `data-mm-slip="${esc(p.slipKey)}" role="button" tabindex="0" title="Vedi la schedina con questa partita"` : ""}>
      ${avatarHTML(p.id, p.name, p.c, { tag: "button", cls: "mini", av: p.av, attrs: `type="button" data-fp-kind="${p.kind}" data-fp-id="${esc(p.id)}" aria-label="Profilo di ${esc(p.name)}"` })}
      <div class="fp-txt"><div><button type="button" class="name-link" data-fp-kind="${p.kind}" data-fp-id="${esc(p.id)}">${esc(p.name)}</button>
        <span class="badge-type ${p.kind}">${p.kind === "bot" ? "Agente IA" : "Persona"}</span> ha giocato <b>${esc(p.market ? pickText({ market: p.market, selection: p.selection, home, away }) : p.selection)}</b> a quota <b>${odd(p.odds)}</b></div>
        <div class="help" style="margin:0">${slipTxt(p)}${p.slipKey ? ` · <span class="fp-open">Vedi schedina ›</span>` : ""}</div></div>
      ${pill(p)}
    </div>`).join("")}
  </div>`;
}
function wireFollowedPlays(body) {
  body.querySelectorAll("[data-fp-id]").forEach(b => b.onclick = () => {
    const id = b.dataset.fpId, kind = b.dataset.fpKind;
    const open = () => kind === "bot" ? openDrawer(id) : openUserDrawer(id);
    if (drawerBot) { closeMatchModal(); open(); } else swapOverlay(closeMatchModal, open);
  });
}
function renderMatchModal() {
  if (!mmState) return;
  if (mmState.followUsers === undefined && !mmState.followAt) loadFollowedPlays(mmState.eventId);
  else if (mmState.followAt && Date.now() - mmState.followAt > 60000) loadFollowedPlays(mmState.eventId);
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
  const isPost = (lv.state || st.state) === "post";
  const hScore = lv.h ?? (hc?.score !== undefined && hc.score !== "" ? hc.score : null);
  const aScore = lv.a ?? (ac?.score !== undefined && ac.score !== "" ? ac.score : null);
  const minTxt = isIn ? (lv.phase === "ht" ? "Intervallo" : `${String(lv.minute || st.shortDetail || "").replace(/'+$/, "")}'`) : isPost ? (lv.minute || "Finale") : when(kickoff);

  const homeLogo = resolveLogo(dos.home_logo || lv.homeLogo || hc?.team?.logo, eventId, "home", home);
  const awayLogo = resolveLogo(dos.away_logo || lv.awayLogo || ac?.team?.logo, eventId, "away", away);
  const wBadge = weatherPill(dos.weather, true);

  $("mmHead").innerHTML = `
    <div class="mm-meta">${lv.cc ? flagHTML(lv.cc) : ""}<span>${esc(dos.country || lv.country || "")}${league ? " · " + esc(league) : ""}</span>${isIn || isPost ? `<span>· ${esc(when(kickoff))}</span>` : ""}${wBadge}</div>
    <div class="mm-scoreboard">
      <div class="mm-team"><span class="mm-team-in">${teamCrest(homeLogo, "lg", home)}<span>${esc(home)}</span></span>${home ? `<button type="button" class="tm-star ${isFavTeam(home) ? "on" : ""}" data-fav-team="home" aria-pressed="${isFavTeam(home)}">${isFavTeam(home) ? "★ Preferita" : "☆ Segui squadra"}</button>` : ""}</div>
      <div class="mm-mid">
        <div class="big ${isIn ? "in" : ""}">${hScore != null && aScore != null && (isIn || isPost) ? `${esc(hScore)} – ${esc(aScore)}` : "–"}</div>
        <div class="sub ${isIn ? "in" : ""}">${esc(minTxt)}</div>
      </div>
      <div class="mm-team r"><span class="mm-team-in">${teamCrest(awayLogo, "lg", away)}<span>${esc(away)}</span></span>${away ? `<button type="button" class="tm-star ${isFavTeam(away) ? "on" : ""}" data-fav-team="away" aria-pressed="${isFavTeam(away)}">${isFavTeam(away) ? "★ Preferita" : "☆ Segui squadra"}</button>` : ""}</div>
    </div>
    <div class="mm-tabs" id="mmTabs" role="tablist">
      <button type="button" role="tab" data-mt="dossier" aria-selected="${tab === "dossier"}" class="${tab === "dossier" ? "on" : ""}">Analisi</button>
      <button type="button" role="tab" data-mt="live" aria-selected="${tab === "live"}" class="${tab === "live" ? "on" : ""}">${isIn ? '<span class="live-dot"></span>' : ""}Diretta</button>
      <button type="button" role="tab" data-mt="table" aria-selected="${tab === "table"}" class="${tab === "table" ? "on" : ""}">Classifica</button>
    </div>`;
  $("mmTabs").querySelectorAll("button").forEach(b => b.onclick = () => { mmState.tab = b.dataset.mt; document.querySelector(".match-modal").scrollTop = 0; renderMatchModal(); });
  $("mmHead").querySelectorAll("[data-fav-team]").forEach(b => b.onclick = () => {
    b.dataset.favTeam === "home" ? toggleFavTeam(home, homeLogo) : toggleFavTeam(away, awayLogo);
  });

  const body = $("mmBody");
  if (tab === "dossier") {
    const hs = dos.home_stats || {}, aws = dos.away_stats || {}, it = dos.intel || {};
    const rh = dos.rank_home || {}, ra = dos.rank_away || {};
    const injH = it.assenze_casa?.length ? it.assenze_casa : (dos.injuries_home || []);
    const injA = it.assenze_ospite?.length ? it.assenze_ospite : (dos.injuries_away || []);
    const bets = dos.bets || liveBetsIndex().get(eventId) || [];
    const mp = dos.model_probs?.["1X2"], mkp = dos.market_1x2;

    const golWord = v => { const n = Number(v); return !isFinite(n) ? "" : n >= 2 ? "tanti" : n >= 1.2 ? "abbastanza" : "pochi"; };
    const sideBox = (title, stObj, rkObj, fEspn, inj, isHome) => `
      <div class="dos-box">
        <h4><span>${esc(title)}</span>${rkObj.rank ? `<span class="rpill">${esc(rkObj.rank)}ª in classifica</span>` : ""}</h4>
        ${(stObj.form5 || fEspn) ? `<div class="kv"><span>Ultime partite</span><b>${formBoxes(stObj.form5 || fEspn)}</b></div>` : ""}
        ${stObj.split_n ? `<div class="kv"><span>${isHome ? "In casa" : "In trasferta"}</span><b>${formBoxes(stObj.split_form5)}</b></div>` : ""}
        ${stObj.n ? `<div class="kv"><span>Gol</span><b>ne segna ${golWord(stObj.gf5)}, ne subisce ${golWord(stObj.ga5)}</b></div>` : ""}
        ${stObj.rest_days != null && stObj.rest_days <= 3 ? `<div class="kv"><span>Stanchezza</span><b>ha giocato ${esc(stObj.rest_days)} giorni fa</b></div>` : ""}
        ${inj.length ? `<div class="kv"><span>Assenti</span><b style="color:var(--lost);text-align:right">${esc(inj.join(", "))}</b></div>` : ""}
      </div>`;

    const dec = dos.decision, d1x2 = dec?.probs?.["1X2"];
    const outcomes = [["1", `Vince ${home}`], ["X", "Pareggio"], ["2", `Vince ${away}`]];
    const davide = d1x2 ? outcomes.reduce((best, o) => ((d1x2[o[0]] || 0) > (d1x2[best[0]] || 0) ? o : best))[1] : "";
    const favCard = (mkp || davide || dos.h2h?.recent?.length) ? `
      <div class="dos-box">
        <h4><span>Chi è favorito</span></h4>
        ${mkp ? `<div class="help" style="margin:0">Secondo i bookmaker, su 10 partite come questa:</div>
          ${outcomes.map(([k, l]) => `<div class="kv"><span>${esc(l)}</span><b>circa ${Math.round((mkp[k] || 0) * 10)} volte</b></div>`).join("")}` : ""}
        ${davide ? `<div class="kv"><span>Davide, che non guarda le quote, dice</span><b>${esc(davide)}</b></div>` : ""}
        ${dos.h2h?.recent?.length ? `<div class="kv"><span>Ultimi scontri diretti</span><b>${esc(dos.h2h.recent.join(" · "))}</b></div>` : ""}
      </div>` : "";

    const nw = matchNews(eventId, null);
    const nl = newsList(nw, home, away, nw.sintesi, false);
    const intelCard = (nw.sintesi || nl.count) ? `
      <div class="dos-box">
        <h4><span>Notizie</span></h4>
        ${nw.sintesi ? `<div style="font-size:14px;color:var(--ink2);line-height:1.5">${esc(nw.sintesi)}</div>` : ""}
        ${nl.rows.length ? `<ul class="rtags">${nl.rows.join("")}</ul>` : ""}
        ${nl.press.length ? `<div class="press-h">Dalla stampa</div><ul class="rtags press">${nl.press.join("")}</ul>` : ""}
      </div>` : "";

    const betsCard = bets.length ? `
      <div class="dos-box">
        <h4><span>Cosa hanno giocato gli agenti</span></h4>
        ${bets.map(b => `<div class="mm-bet ${b.slip_id ? "has-slip" : ""}" ${b.slip_id ? `data-mm-slip="${esc(b.bot_id)}:${esc(b.slip_id)}" role="button" tabindex="0" title="Vedi la schedina con questa partita"` : ""}>
          ${avatarHTML(b.bot_id, b.bot_name, col(b.bot_id), { tag: "button", cls: "mini", attrs: `type="button" data-mm-bot="${esc(b.bot_id)}" aria-label="Profilo di ${esc(b.bot_name)}"` })}
          <div><button type="button" class="name-link" data-mm-bot="${esc(b.bot_id)}">${esc(b.bot_name)}</button> ha giocato <b>${esc(b.market ? pickText({ ...b, selection: b.selection || b.sel, home, away }) : (b.selection || b.sel))}</b> a quota <b>${odd(b.odds)}</b>${b.slip_id ? `<div class="help" style="margin:0"><span class="fp-open">Vedi schedina ›</span></div>` : ""}</div>
        </div>`).join("")}
      </div>` : "";

    const sim = dos.similar_matches;
    const simCard = sim ? `
      <div class="dos-box">
        <h4><span>Partite simili in stagione</span><span class="rpill">${sim.n} gare</span></h4>
        <div class="kv"><span>Esiti storici</span><b>${sim.home_w} casa · ${sim.draws} pari · ${sim.away_w} ospite</b></div>
        <div class="kv"><span>Tendenza gol</span><b>Over 2.5 nel ${sim.over25_pct}% · Entrambe a segno ${sim.btts_pct}%</b></div>
        ${(sim.examples || []).length ? `<div class="help" style="margin:2px 0 0">${sim.examples.map(ex => `${esc(ex.match)} (${esc(ex.score)})`).join(" · ")}</div>` : ""}
      </div>` : "";

    const cns = CONSENSUS[eventId];
    const c1 = cns?.markets?.["1X2"];
    const cTot = c1 ? ((c1["1"] || 0) + (c1["X"] || 0) + (c1["2"] || 0)) : 0;
    const consCard = cTot > 0 ? `
      <div class="dos-box">
        <h4><span>Cosa gioca la Community</span><span class="rpill">${cns.total} giocate</span></h4>
        <div class="kv"><span>1X2 degli utenti</span><b>1: ${Math.round(100 * (c1["1"] || 0) / cTot)}% · X: ${Math.round(100 * (c1["X"] || 0) / cTot)}% · 2: ${Math.round(100 * (c1["2"] || 0) / cTot)}%</b></div>
      </div>` : "";

    const hasAny = hs.n || aws.n || nw.sintesi || nl.count || mkp || bets.length || sim || consCard;
    body.innerHTML = hasAny ? `
      ${intelCard}
      <div class="dos-grid">${sideBox(home, hs, rh, dos.espn_form_home, injH, true)}${sideBox(away, aws, ra, dos.espn_form_away, injA, false)}</div>
      ${favCard}${simCard}${consCard}${betsCard}${followedPlaysBox(eventId, home, away, lv)}
    ` : `${followedPlaysBox(eventId, home, away, lv)}<div class="card empty">Per questa partita non c'è ancora un'analisi: gli agenti seguono i campionati principali. Prova le schede <b>Diretta</b> o <b>Classifica</b>.</div>`;
    wireFollowedPlays(body);
    body.querySelectorAll("[data-mm-slip]").forEach(row => {
      const go = e => {
        if (e.target.closest("button, a")) return;
        openPostModal(row.dataset.mmSlip, "", { hl: mmState?.eventId || "" });
      };
      row.onclick = go;
      row.onkeydown = e => { if (e.key === "Enter") go(e); };
    });
    body.querySelectorAll("[data-mm-bot]").forEach(b => b.onclick = () => { const id = b.dataset.mmBot; if (drawerBot) { closeMatchModal(); openDrawer(id); } else swapOverlay(closeMatchModal, () => openDrawer(id)); });
  } else if (tab === "live") {
    // la Diretta si apre con la cronaca (le giocate di chi segui restano nella scheda Analisi)
    if (!summary) { body.innerHTML = `<div class="card empty">Caricamento dati live da ESPN…</div>`; return; }
    const tlHtml = diretteTimeline(summary, hc, ac);

    const bTeams = summary.boxscore?.teams || [];
    let statsHtml = "";
    if (bTeams.length === 2) {
      const m0 = Object.fromEntries((bTeams[0].statistics || []).map(s => [s.name, s]));
      const m1 = Object.fromEntries((bTeams[1].statistics || []).map(s => [s.name, s]));
      const keys = [["expectedGoals", "Gol attesi (xG)"], ["possessionPct", "Possesso %"], ["totalShots", "Tiri totali"], ["shotsOnTarget", "Tiri in porta"],
                    ["wonCorners", "Calci d'angolo"], ["foulsCommitted", "Falli"], ["offsides", "Fuorigioco"], ["saves", "Parate"]];
      const rows = keys.filter(([k]) => m0[k] && m1[k]).map(([k, lbl]) => {
        const v0 = parseFloat(m0[k].displayValue) || 0, v1 = parseFloat(m1[k].displayValue) || 0, tot = (v0 + v1) || 1;
        return `<div><div style="text-align:center;font-size:11.5px;color:var(--muted);margin-bottom:2px">${lbl}</div>
          <div class="stat-bar-row"><b>${esc(m0[k].displayValue)}</b>
            <div class="stat-bar-track"><div class="stat-bar-h" style="width:${(100 * v0 / tot).toFixed(1)}%"></div><div class="stat-bar-a" style="width:${(100 * v1 / tot).toFixed(1)}%"></div></div>
            <b style="text-align:right">${esc(m1[k].displayValue)}</b></div></div>`;
      }).join("");
      if (rows) statsHtml = `<div class="dos-box"><h4><span>Statistiche della partita</span></h4>${rows}</div>`;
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
    body.innerHTML = (tlHtml || statsHtml || lineupsHtml) ? `${tlHtml}${statsHtml}${lineupsHtml}` : `<div class="card empty">Cronaca, statistiche e formazioni saranno disponibili a ridosso del fischio d'inizio.</div>`;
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
    body.innerHTML = `<div class="card mm-table"><table class="tbl">
      <tr><th>#</th><th>Squadra</th><th class="r">G</th><th class="r">V</th><th class="r">N</th><th class="r">P</th><th class="r">DR</th><th class="r">Pt</th></tr>
      ${rows}</table></div>`;
  }
}

