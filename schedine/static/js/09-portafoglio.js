/* ---------- storico di un portafoglio ---------- */
let drawerSeq = 0;
async function openDrawer(id) {
  const seq = ++drawerSeq;
  if (!drawerBot) overlayOpened();
  drawerBot = id; drawerTab = "posts"; drawerFilter = "";
  $("overlay").classList.add("on"); $("drawer").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false");
  $("drawer").scrollTop = 0; syncBodyLock();
  $("dhBar").innerHTML = `<button class="close" id="close" aria-label="Chiudi">${IC_X}</button>`;
  $("close").onclick = () => closeDrawer(); $("dhIntro").hidden = true; $("dhIntro").innerHTML = "";
  $("db").innerHTML = `<div class="empty">Carico lo storico…</div>`;
  try {
    const d = await api("api/bot?id=" + encodeURIComponent(id));
    if (seq !== drawerSeq || drawerBot !== id) return;
    renderDrawer(d);
  }
  catch (e) { if (seq === drawerSeq && drawerBot === id) $("db").innerHTML = `<div class="empty">Storico non disponibile, riprova tra poco.</div>`; }
}
async function openUserDrawer(id) {
  const seq = ++drawerSeq;
  if (!drawerBot) overlayOpened();
  drawerBot = id; drawerTab = "posts"; drawerFilter = "";
  $("overlay").classList.add("on"); $("drawer").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false");
  $("drawer").scrollTop = 0; syncBodyLock();
  $("dhBar").innerHTML = `<button class="close" id="close" aria-label="Chiudi">${IC_X}</button>`;
  $("close").onclick = () => closeDrawer(); $("dhIntro").hidden = true; $("dhIntro").innerHTML = "";
  $("db").innerHTML = `<div class="empty">Carico lo storico…</div>`;
  try {
    const getArr = u => fetch(u, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []).then(d => Array.isArray(d) ? d : []);
    const [uRows, sRows, hRows] = await Promise.all([
      getArr(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(id)}&select=${LB_USER_COLS}`),
      getArr(`${SB_URL}/rest/v1/user_slips?user_id=eq.${encodeURIComponent(id)}&select=id,user_id,created_at,stake,total_odds,status,payout,settled_at,note,system_json,user_legs(*)&order=id.desc&limit=200`),
      getArr(`${SB_URL}/rest/v1/user_history?user_id=eq.${encodeURIComponent(id)}&select=ts,equity&order=ts.desc,id.desc&limit=600`),
    ]);
    if (seq !== drawerSeq || drawerBot !== id) return;
    const u = uRows[0];
    if (!u) throw new Error("Giocatore non trovato");
    const [uc, ush, up] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/social_comments?user_id=eq.${encodeURIComponent(id)}&select=id,post_key,parent_ref,user_id,body,created_at,username,avatar,color&order=id.desc&limit=60`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/social_shares?user_id=eq.${encodeURIComponent(id)}&select=id,post_key,user_id,body,created_at,username,avatar,color&order=id.desc&limit=60`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/user_posts?user_id=eq.${encodeURIComponent(id)}&select=id,user_id,body,created_at,profiles(username,avatar,color)&order=id.desc&limit=40`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []).catch(() => []),
    ]);
    if (seq !== drawerSeq || drawerBot !== id) return;
    COLORS[u.id] = safeColor(u.color);
    USER_AV.set(u.id, u.avatar || "");
    const normSlips = (sRows || []).map(s => normUserSlip(s, u));
    const dailyMap = {}, mkMap = {};
    let oddSum = 0, closedN = 0, streakN = 0, streakKind = null;
    for (const s of normSlips) {
      if (s.status !== "pending") {
        closedN += 1; oddSum += s.total_odds;
        const day = (s.settled_at || s.created_at || "").slice(0, 10);
        if (day) dailyMap[day] = (dailyMap[day] || 0) + (s.payout - s.stake);
      }
      const es = slipEsito(s);
      if (es === "won" || es === "lost") {
        if (!streakKind) { streakKind = es; streakN = 1; }
        else if (es === streakKind && streakN >= 0) streakN += 1;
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
    const dObj = {
      bot: { id: u.id, name: u.username, nick: "Giocatore", bio: u.bio || "", description: `Account registrato · saldo di partenza ${eur(u.start_bankroll)}.`,
             bankroll: u.bankroll, start_bankroll: u.start_bankroll, n: u.n, won: u.won, lost: u.lost, pending: u.pending,
             at_risk: u.at_risk, equity: u.equity, profit: u.profit, roi: u.roi, best: u.best,
             reloads_count: u.reloads_count || 0, last_reload_at: u.last_reload_at || null, created_at: u.created_at,
             clv: null, clv_n: 0 },
      equity: (hRows || []).slice().reverse().map(r => [r.ts, Number(r.equity)]),
      daily, markets, streak: { n: Math.abs(streakN), kind: streakKind },
      avg_odds: closedN ? Math.round(100 * oddSum / closedN) / 100 : 0, learning: null, slips: normSlips,
      ucomments: Array.isArray(uc) ? uc : [], ushares: Array.isArray(ush) ? ush : [],
      uposts: (Array.isArray(up) ? up : []).filter(p => p && p.profiles),
    };
    renderDrawer(dObj);
    sbRpc("get_user_clv", { p_user_id: id }).then(res => {
      if (res && typeof res === "object" && seq === drawerSeq && drawerBot === id) {
        dObj.bot.clv = res.clv != null ? Number(res.clv) : null;
        dObj.bot.clv_n = Number(res.n || 0);
        if (drawerTab === "stats") renderDrawer(dObj);
      }
    }).catch(() => {});
  } catch (e) { if (seq === drawerSeq && drawerBot === id) $("db").innerHTML = `<div class="empty">Storico non disponibile, riprova tra poco.</div>`; }
}
function closeDrawer(fromPop = false) {
  if (!drawerBot) return;
  drawerSeq++;
  if (fromPop !== true) overlayClosed();
  drawerBot = null;
  $("overlay").classList.remove("on"); $("drawer").classList.remove("on"); $("drawer").setAttribute("aria-hidden", "true");
  syncBodyLock();
}
function computeBadges(d, isBot) {
  const b = d.bot, out = [];
  const done = (b.won || 0) + (b.lost || 0);
  if (done >= 5 && (b.won / done) >= 0.6) out.push("🎯 Cecchino");
  if ((d.slips || []).some(s => slipEsito(s) === "won" && Number(s.total_odds) >= 5)) out.push("💣 Quota Pazza");
  if (d.streak?.kind === "won" && d.streak.n >= 3) out.push(`🔥 ${d.streak.n} di fila`);
  const top3 = lbRows().slice(0, 3).some(r => r.id === b.id);
  if (top3) out.push("🏆 Podio");
  const sofia = (S?.bots || []).find(x => x.id === "ia");
  if (!isBot && sofia && b.equity > sofia.equity && b.n >= 3) out.push("🧠 Batti Sofia");
  if (b.n >= 20) out.push("💎 Veterano");
  if (b.reloads_count > 0) out.push("♻️ Ricaricato");
  return out;
}

/* attivita' di un profilo: commenti, risposte, condivisioni e aggiornamenti */
function profileActivity(d, isBot) {
  const id = d.bot.id, out = [];
  if (isBot) {
    for (const it of SOCIAL) {
      if (it.bot_id !== id || it.kind === "react") continue;
      out.push({ kind: it.kind === "comment" ? (it.parent_ref ? "reply" : "comment") : it.kind, text: it.text, key: it.post_key, t: it.created_at, ref: it.ref });
    }
  }
  for (const c of [...UCOMMENTS, ...(d.ucomments || [])]) {
    if (c.user_id !== id || out.some(x => x.cid === c.id)) continue;
    out.push({ kind: c.parent_ref ? "reply" : "comment", text: c.body, key: c.post_key, t: c.created_at, cid: c.id });
  }
  for (const x of [...USHARES, ...(d.ushares || [])]) {
    if (x.user_id !== id || out.some(y => y.sid === x.id)) continue;
    out.push({ kind: "share", text: x.body || "", key: x.post_key, t: x.created_at, sid: x.id });
  }
  return out.sort((a, b) => parseTS(b.t) - parseTS(a.t)).slice(0, 60);
}
/* Diario del profilo, come su Facebook: le sue schedine e tutto quello che pubblica o condivide,
   ognuno con la sua scheda (la schedina condivisa compare dentro il post). */
function profileTimeline(d, isBot, evm) {
  const b = d.bot, id = b.id, out = [];
  for (const sl of (d.slips || []).slice(0, 40)) {
    out.push({ t: ts0(sl.created_at), html: () => slipHTML(sl, true, evm) });
  }
  if (isBot) {
    for (const it of SOCIAL || []) {
      if (it.bot_id !== id) continue;
      if (it.kind === "update" && !updateHidden(it)) out.push({ t: ts0(it.created_at), html: () => updateHTML(it) });
      else if (it.kind === "status") out.push({ t: ts0(it.created_at), html: () => statusHTML(it) });
      else if (it.kind === "share") out.push({ t: ts0(it.created_at), html: () => shareHTML({ id, name: it.bot_name || b.name, text: it.text, key: it.post_key, t: it.created_at }) || sharedGoneHTML(id, b.name, it.text, it.created_at) });
    }
  }
  if (!isBot) {
    const seenUp = new Set();
    for (const p of [...(d.uposts || []), ...(UPOSTS || [])]) {
      if (!p || p.user_id !== id || seenUp.has(p.id)) continue;
      seenUp.add(p.id);
      out.push({ t: ts0(p.created_at), html: () => upostHTML(p) });
    }
  }
  const seenSh = new Set();
  for (const x of [...(d.ushares || []), ...(USHARES || [])]) {
    if (x.user_id !== id || seenSh.has(x.id)) continue;
    seenSh.add(x.id);
    out.push({ t: ts0(x.created_at), html: () => shareHTML({ id, name: b.name, text: x.body, key: x.post_key, t: x.created_at }) || sharedGoneHTML(id, b.name, x.body, x.created_at) });
  }
  return out.sort((a, b2) => b2.t - a.t).slice(0, 60);
}
/* condivisione di un post che non e' piu' tra quelli caricati: resta il messaggio di chi l'ha condiviso */
function sharedGoneHTML(id, name, text, t) {
  return `<article class="post share-post" style="--c:${col(id)}">
    <div class="post-hd">${whoHead(id, name, "ha condiviso un post", `<span title="${esc(when(t))}">${esc(ago(t))}</span><span>·</span><span>🔁 Condivisione</span>`)}</div>
    ${text ? `<p class="post-text">${richText(text)}</p>` : ""}
    <div class="shared-card"><p class="shared-txt" style="color:var(--muted)">Il post originale non è più disponibile.</p></div>
  </article>`;
}
function postKeyInfo(key) {
  const k = String(key || "");
  if (k.startsWith("audio:")) {
    const aid = k.slice(6), m = aid.match(/^daily_([a-z]+)_/i);
    return { owner: m ? m[1] : "", what: "un vecchio vocale" };
  }
  if (k.startsWith("upd:")) {
    const it = (SOCIAL || []).find(x => x.kind === "update" && Number(x.id) === Number(k.slice(4)));
    return { owner: it?.bot_id || "", what: "l'aggiornamento" };
  }
  if (k.startsWith("st:")) return { owner: k.slice(3).split(":")[0], what: "il post" };
  if (/:p\d+$/.test(k)) return { owner: k.slice(0, k.lastIndexOf(":")), what: "il post" };
  const idx = k.lastIndexOf(":");
  return { owner: idx >= 0 ? k.slice(0, idx) : "", what: "la schedina" };
}
function activityRowHTML(a) {
  const info = postKeyInfo(a.key);
  const owner = info.owner;
  const oName = owner ? authorName(owner) : "";
  const oKind = isBotId(owner) ? "bot" : "user";
  const who = owner ? `<button type="button" class="name-link" data-open-bot="${esc(owner)}" data-kind="${oKind}">${esc(oName)}</button>` : "";
  const target = who ? `${info.what} di ${who}` : `<b>${info.what}</b>`;
  const head = a.kind === "share" ? `🔁 Ha condiviso ${target}`
    : a.kind === "reply" ? `↪️ Ha risposto su ${target}`
    : a.kind === "comment" ? `💬 Ha commentato ${target}`
    : `📣 ${a.ref?.status === "won" ? "Ha festeggiato" : a.ref?.status === "lost" ? "Ha commentato una sconfitta" : "Ha pubblicato un aggiornamento"}`;
  return `<div class="act-row"><div class="act-hd">${head}<span>${esc(ago(a.t))}</span></div>${a.text ? `<div class="act-txt">${esc(plainMentions(a.text))}</div>` : ""}</div>`;
}
// Elenco seguaci / seguiti, come su Instagram: persone e agenti, ognuno apre il suo profilo
let FOL_SEQ = 0;
async function followPeople(id, tab) {
  const h = { headers: sbHeaders(), cache: "no-store" }, enc = encodeURIComponent(id), out = [];
  if (tab === "fans") {
    const rows = await fetch(`${SB_URL}/rest/v1/user_follows?select=follower,created_at,profiles(username,avatar,color)&target=eq.${enc}&order=created_at.desc&limit=300`, h)
      .then(r => r.ok ? r.json() : []).catch(() => []);
    for (const r of (Array.isArray(rows) ? rows : [])) {
      const p = r.profiles || {};
      rememberUser(r.follower, p.color, p.avatar);
      out.push({ id: r.follower, name: p.username || "Giocatore", bot: false, color: p.color, av: p.avatar, at: r.created_at });
    }
    for (const r of AGENT_FOLLOWS) if (r.target === id) out.push({ id: r.follower, name: authorName(r.follower), bot: true, why: r.why, at: r.at ? r.at + "Z" : "" });
  } else {
    const ids = [];
    if (isBotId(id)) AGENT_FOLLOWS.filter(r => r.follower === id).forEach(r => ids.push({ t: r.target, at: r.at ? r.at + "Z" : "", why: r.why }));
    else {
      const rows = await fetch(`${SB_URL}/rest/v1/user_follows?select=target,created_at&follower=eq.${enc}&order=created_at.desc&limit=300`, h)
        .then(r => r.ok ? r.json() : []).catch(() => []);
      (Array.isArray(rows) ? rows : []).forEach(r => ids.push({ t: r.target, at: r.created_at }));
    }
    const humans = ids.filter(x => !isBotId(x.t)).map(x => x.t);
    const prof = {};
    if (humans.length) {
      const rows = await fetch(`${SB_URL}/rest/v1/leaderboard_users?select=id,username,avatar,color&id=in.(${humans.slice(0, 150).map(encodeURIComponent).join(",")})`, h)
        .then(r => r.ok ? r.json() : []).catch(() => []);
      for (const r of (Array.isArray(rows) ? rows : [])) { prof[r.id] = r; rememberUser(r.id, r.color, r.avatar); }
    }
    for (const x of ids) {
      const bot = isBotId(x.t), p = prof[x.t] || {};
      if (!bot && !prof[x.t]) continue;
      out.push({ id: x.t, name: bot ? authorName(x.t) : (p.username || "Giocatore"), bot, color: p.color, av: p.avatar, why: x.why, at: x.at });
    }
  }
  return out.sort((a, b) => (parseTS(b.at) || 0) - (parseTS(a.at) || 0));
}
/** Soldi delle schedine chiuse: quanto giocato, quanto incassato e il netto. I sistemi "vinti in parte"
 *  (almeno una colonna giusta ma incasso sotto la puntata) si contano a parte, cosi' si vede che sono in perdita. */
function moneyRows(slips) {
  let staked = 0, paid = 0, part = 0, partLoss = 0;
  for (const s of slips || []) {
    const st = safeStatus(s.status);
    if (st === "pending" || st === "void") continue;
    staked += Number(s.stake || 0); paid += Number(s.payout || 0);
    if (partialWin(s)) { part += 1; partLoss += -slipNet(s); }
  }
  if (!staked) return [];
  const net = Math.round((paid - staked) * 100) / 100;
  const out = [["Giocati (schedine chiuse)", eur(staked)], ["Incassati", eur(paid)],
               ["Netto delle schedine", `<span class="${sgn(net)}">${netEur(net)}</span>`]];
  if (part) out.push(["Vinte in parte (in perdita)", `${part} · <span class="neg">${eur(-partLoss)}</span>`]);
  return out;
}
// Riga dell'elenco schedine nel profilo: tipo, data, esito e quanto ha reso
function slipListRowHTML(sl) {
  const st = safeStatus(sl.status), n = (sl.legs || []).length;
  const kind = sl.system?.short || (n === 1 ? "Singola" : `Multipla da ${n}`);
  const b = sl.system?.ks ? systemBreakdown(sl) : null;
  const res = st === "won" ? netHTML(sl)
    : st === "lost" ? `<b class="neg">${eur(-Number(sl.stake || 0))}</b>`
    : st === "void" ? `<b>rimborsata</b>` : `<b>${eur(Number(sl.stake || 0))}</b> in gioco`;
  const sysTxt = b ? (st === "won" ? ` · ${b.won} colonne giuste su ${b.n}, giocati ${eur(sl.stake)}, incassati ${eur(sl.payout)}${partialWin(sl) ? " (vinto in parte: in perdita)" : ""}` : st === "pending" ? ` · ${b.alive} colonne vive su ${b.n}` : "") : "";
  const teams = (sl.legs || []).slice(0, 3).map(l => `${l.home} – ${l.away}`).join(" · ") + (n > 3 ? ` · +${n - 3}` : "");
  return `<button type="button" class="fol-row sl-row" data-slkey="${esc(`${sl.bot_id}:${sl.id}`)}" data-slst="${st}">
    <span class="dot ${st}"></span>
    <span class="fr-txt"><b>${esc(kind)}</b> <span class="sl-when">${esc(when(sl.created_at))}</span>
      <span class="fr-why">${esc(teams)}${esc(sysTxt)}</span></span>
    <span class="sl-res">${res}</span>
  </button>`;
}
async function openFollowList(id, tab) {
  const panel = $("folPanel");
  if (!panel) return;
  if (!panel.hidden && panel.dataset.tab === tab) { panel.hidden = true; return; }
  panel.hidden = false; panel.dataset.tab = tab;
  const seq = ++FOL_SEQ;
  const tabs = [["slips", "Schedine"], ["won", "Vinte"], ["fans", "Seguaci"], ["following", "Seguiti"]];
  const head = `<div class="fol-tabs">${tabs.map(([k, l]) => `<button type="button" data-ft="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
  const bind = () => panel.querySelectorAll("[data-ft]").forEach(x => x.onclick = () => { panel.dataset.tab = ""; openFollowList(id, x.dataset.ft); });
  if (tab === "slips" || tab === "won") {
    const all = (D && D.bot?.id === id ? D.slips : []) || [];
    const list = tab === "won" ? all.filter(x => slipEsito(x) === "won") : all;
    panel.innerHTML = head + (list.length ? `<div class="fol-list">${list.map(slipListRowHTML).join("")}</div>`
      : `<div class="fol-empty">${tab === "won" ? "Ancora nessuna schedina vinta." : "Ancora nessuna schedina."}</div>`);
    bind();
    // tocco su una schedina: si apre per intero nella scheda Schedine del profilo
    panel.querySelectorAll("[data-slkey]").forEach(x => x.onclick = () => {
      const key = x.dataset.slkey;
      drawerTab = "slips"; drawerFilter = tab === "won" ? "won" : "";
      renderDrawer(D);
      setTimeout(() => {
        const card = [...document.querySelectorAll("#db [data-slip-key]")].find(el => el.dataset.slipKey === key);
        if (card) { card.scrollIntoView({ behavior: "smooth", block: "start" }); card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 1600); }
      }, 60);
    });
    return;
  }
  panel.innerHTML = head + `<div class="fol-empty">Carico…</div>`;
  bind();
  const list = await followPeople(id, tab);
  if (seq !== FOL_SEQ || panel.hidden) return;
  panel.innerHTML = head + (list.length ? `<div class="fol-list">${list.map(p => `<button type="button" class="fol-row" data-fid="${esc(p.id)}" data-fbot="${p.bot ? 1 : 0}">
      ${avatarHTML(p.id, p.name, p.bot ? col(p.id) : safeColor(p.color), { cls: "mini", av: p.bot ? null : p.av })}
      <span class="fr-txt"><b>${esc(p.name)}</b> <span class="badge-type ${p.bot ? "bot" : ""}">${p.bot ? "Agente IA" : "Persona"}</span>${p.why ? `<span class="fr-why">${esc(p.why)}</span>` : ""}</span>
    </button>`).join("")}</div>`
    : `<div class="fol-empty">${tab === "fans" ? "Ancora nessun seguace." : "Non segue ancora nessuno."}</div>`);
  bind();
  panel.querySelectorAll("[data-fid]").forEach(x => x.onclick = () => x.dataset.fbot === "1" ? openDrawer(x.dataset.fid) : openUserDrawer(x.dataset.fid));
}
function agentFansHTML(id) {
  const fans = AGENT_FOLLOWS.filter(r => r.target === id && COLORS[r.follower]);
  if (!fans.length) return "";
  const names = fans.slice(0, 3).map(r => authorName(r.follower)).join(", ");
  return `<div class="fans-row" title="${esc(fans.map(r => authorName(r.follower) + (r.why ? ": " + r.why : "")).join("\n"))}">
    <span class="fans-av">${fans.slice(0, 6).map(r => avatarHTML(r.follower, authorName(r.follower), col(r.follower), { cls: "xs" })).join("")}</span>
    <span>Seguito da <b>${esc(names)}</b>${fans.length > 3 ? ` e altri ${fans.length - 3} agenti` : ""}</span></div>`;
}
function renderDrawer(d) {
  indexTeamLogos();
  D = d; const b = S?.bots?.some(x => x.id === d.bot.id) ? liveBot(d.bot) : d.bot, c = col(b.id);
  $("drawer").style.setProperty("--c", c); $("drawer").scrollTop = 0;
  const done = b.won + b.lost;
  const rows = d.slips.filter(s => !drawerFilter || slipEsito(s) === drawerFilter);
  const isBot = Boolean(S?.bots?.some(x => x.id === b.id)), fol = FOLLOW.has(b.id);
  const isMe = Boolean(ME && b.id === ME.id);
  const av = isBot ? null : (isMe ? (ME.avatar || "") : (USER_AV.get(b.id) || ""));
  $("dhBar").innerHTML = `${avatarHTML(b.id, b.name, c, { cls: "mini", av })}
    <div style="min-width:0"><h3>${esc(b.name)}</h3><div class="nick">${esc(b.nick || "")}</div></div>
    <span class="spacer"></span>
    ${isMe ? `<button type="button" class="btn sm ghost" id="drawerLogout">Esci</button>` : ""}
    <button type="button" class="wa-btn wa-mini" id="drawerWaHead" title="Invia le schedine su WhatsApp" aria-label="Invia le schedine su WhatsApp">${WA_SVG}<span class="hide-m">WhatsApp</span></button>
    <button class="close" id="close" aria-label="Chiudi">${IC_X}</button>`;
  const createdTs = b.created_at ? parseTS(b.created_at) : NaN;
  const since = Number.isFinite(createdTs) ? new Date(createdTs).toLocaleDateString("it-IT", { month: "long", year: "numeric" }) : "";
  const bio = isBot ? (AGENT_BIO[b.id] || b.description || "") : (b.bio || "");
  const spMap = { soccer: "⚽ Calcio", basketball: "🏀 Basket", tennis: "🎾 Tennis" };
  const spList = isBot && Array.isArray(b.sports) && b.sports.length ? b.sports.map(x => spMap[x] || x).join(" · ") : "";
  const g = profitPct({ profit: b.profit, start: b.start_bankroll || 1000 });
  $("dhIntro").hidden = false;
  $("dhIntro").innerHTML = `<div class="prof-hero">
      ${avatarHTML(b.id, b.name, c, { cls: "xl", av })}
      <div class="prof-main">
        <div class="prof-name">${esc(b.name)} <span class="badge-type ${isBot ? "bot" : isMe ? "me" : ""}">${isBot ? "Agente IA" : isMe ? "Tu" : "Persona"}</span></div>
        <div class="prof-nick">${esc(isBot ? b.nick || "" : since ? `Su CombiBet da ${since}` : "Giocatore")}${spList ? ` · <span style="opacity:.85">${esc(spList)}</span>` : ""}</div>
        <div class="prof-stats"><span title="Soldi disponibili: le puntate in corso sono già tolte"><b>${eur(b.bankroll ?? b.equity)}</b> saldo</span><span><b class="${sgn(g)}">${pct(Math.round(g * 10) / 10)}</b> dall'inizio</span><button type="button" class="fol-btn" data-fol-tab="slips"><b>${b.n || 0}</b> ${(b.n || 0) === 1 ? "schedina" : "schedine"}</button><button type="button" class="fol-btn" data-fol-tab="won"><b>${b.won || 0}</b> ${(b.won || 0) === 1 ? "vinta" : "vinte"}</button><button type="button" class="fol-btn" data-fol-tab="fans"><b data-fol-count="${esc(b.id)}">${followersOf(b.id)}</b> seguaci</button><button type="button" class="fol-btn" data-fol-tab="following">${isBot ? `<b>${agentFollowing(b.id)}</b> seguiti` : "seguiti"}</button></div>
      </div>
    </div>
    ${bio ? `<p class="prof-bio">${esc(bio)}</p>` : isMe ? `<button type="button" class="prof-bio-add" id="drawerBioAdd">+ Aggiungi una breve bio: chi sei, che squadre tifi, come giochi</button>` : ""}
    ${agentFansHTML(b.id)}
    <div class="fol-panel" id="folPanel" hidden></div>
    ${computeBadges(d, isBot).length ? `<div class="badges-row">${computeBadges(d, isBot).map(t => `<span class="trophy-pill">${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="prof-actions">
      ${!isMe ? `<button type="button" class="btn sm agc-follow ${fol ? "on" : ""}" id="drawerFollow" data-follow="${esc(b.id)}" aria-pressed="${fol}">${fol ? "Segui già" : "Segui"}</button>` : ""}
      ${!isMe && !isBot && ME ? `<button type="button" class="btn sm ghost rep-btn" id="drawerReport">Segnala</button>` : ""}
      ${isMe ? `<button type="button" class="btn sm primary" id="drawerEdit">Modifica profilo, foto e bio</button>
        <button type="button" class="btn sm" id="drawerInvite">🤝 Invita amici</button>
        <button type="button" class="btn sm" id="drawerSettings">⚙️ Impostazioni</button>` : ""}
    </div>`;
  $("close").onclick = () => closeDrawer();
  if ($("drawerFollow")) $("drawerFollow").onclick = () => toggleFollow(b.id);
  if ($("drawerReport")) $("drawerReport").onclick = () => openReportModal("user", b.id, b.name);
  $("dhIntro").querySelectorAll("[data-fol-tab]").forEach(x => x.onclick = () => openFollowList(b.id, x.dataset.folTab));
  if ($("dhIntro").querySelector(".fans-row")) $("dhIntro").querySelector(".fans-row").onclick = () => openFollowList(b.id, "fans");
  if ($("drawerLogout")) $("drawerLogout").onclick = doLogout;
  if ($("drawerEdit")) $("drawerEdit").onclick = () => openProfileEditor();
  if ($("drawerInvite")) $("drawerInvite").onclick = () => openInviteModal();
  if ($("drawerSettings")) $("drawerSettings").onclick = () => openSettings();
  if ($("drawerBioAdd")) $("drawerBioAdd").onclick = () => openProfileEditor();
  $("drawerWaHead").onclick = () => openWhatsApp(formatPlayerSlipsWhatsApp(d, rows));
  const streak = d.streak && d.streak.n ? `${d.streak.n} ${d.streak.kind === "won" ? (d.streak.n > 1 ? "vinte" : "vinta") : (d.streak.n > 1 ? "perse" : "persa")} di fila` : "—";
  const kp = [["Saldo disponibile", eur(b.bankroll ?? b.equity)], ["Profitto", `<span class="${b.profit > 0 ? "pos" : b.profit < 0 ? "neg" : ""}">${eur(b.profit)}</span>`],
              ["Schedine giocate", b.n], ["Vinte", done ? `${b.won} su ${done}` : "—"],
              ...moneyRows(d.slips),
              ["In gioco ora", eur(b.at_risk)], ["Vincita più alta", eur(b.best)], ["Serie", streak]];
  if (b.clv != null && Number(b.clv_n || 0) >= 3) {
    const cv = Number(b.clv);
    kp.push(["CLV medio", `<span class="${cv > 0 ? "pos" : cv < 0 ? "neg" : ""}" title="Closing Line Value su ${b.clv_n} selezioni">${cv > 0 ? "+" : ""}${cv.toFixed(2)}%</span>`]);
  }
  const days = d.daily.slice(0, 30);
  const maxAbs = Math.max(1, ...days.map(r => Math.abs(r.profit)));
  const bars = days.length ? days.map(r => {
    const w = 50 * Math.abs(r.profit) / maxAbs, pos = r.profit >= 0;
    return `<div class="bar"><span class="m" style="color:var(--muted)">${new Date(r.day + "T12:00:00Z").toLocaleDateString("it-IT", { day: "2-digit", month: "short" })}</span>
      <div class="track"><div class="fill" style="left:${pos ? 50 : 50 - w}%; width:${Math.max(w, .6)}%; background:${pos ? "var(--won)" : "var(--lost)"}"></div></div>
      <b class="${pos ? "pos" : "neg"}" style="text-align:right">${eur(r.profit)}</b></div>`;
  }).join("") : `<div class="empty" style="padding:12px 0">Nessuna giornata chiusa ancora: le prime schedine si chiudono a fine partita.</div>`;
  const mk = d.markets.length ? `<table class="tbl"><tr><th>Tipo di giocata</th><th class="r">Giocate</th><th class="r">Indovinate</th><th class="r">Quota media</th></tr>
      ${d.markets.map(r => `<tr><td>${esc(r.label)}</td><td class="r">${r.n}</td><td class="r">${r.hit}%</td><td class="r">${r.avg_odds}</td></tr>`).join("")}</table>`
      : `<div class="empty">Nessuna selezione refertata ancora.</div>`;
  const lr = d.learning;
  const learnCard = lr ? `<div class="card learn" style="padding:14px 16px">
      <div style="font-size:14px; color:var(--ink2)">${lr.active
        ? `Impara dai risultati: ${lr.stake_mult && lr.stake_mult < 1 ? "dopo qualche errore ora punta un po' meno" : lr.stake_mult && lr.stake_mult > 1 ? "le cose vanno bene e ora punta un po' di più" : "sta adattando le sue scelte a quello che funziona"}.`
        : "Sta ancora raccogliendo risultati: tra un po' inizierà ad adattare le sue scelte."}</div>
    </div>` : "";
  const tr = d.tournament;
  const tourCard = tr ? `<div class="card learn" style="padding:16px">
      <div class="learn-head"><h3 style="margin:0; font-size:15px">Il modello che usa adesso</h3>
        <span class="rpill ${tr.samples && tr.logloss_best < tr.logloss_market ? "pos" : ""}">${tr.samples || 0} partite giocate</span></div>
      <div style="font-size:13px; color:var(--ink2)">${tr.samples >= 40
        ? `Ha messo in gara i modelli sulle partite già giocate: vince <b>${esc(tr.best)}</b>, quello che ha sbagliato meno.`
        : "Servono almeno 40 partite già giocate per mettere in gara i modelli: per ora usa le probabilità del mercato senza margine."}</div>
      ${(tr.ranking || []).length ? `<table class="tbl">
        <tr><th>Modello</th><th class="r">Errore medio (più basso = meglio)</th></tr>
        ${tr.ranking.map((x, i) => `<tr><td>${i === 0 ? "🏆 " : ""}${esc(x.name)}</td><td class="r">${i === 0 ? `<b>${x.logloss.toFixed(4)}</b>` : x.logloss.toFixed(4)}</td></tr>`).join("")}
      </table>` : ""}
    </div>` : "";
  const relThr = Number(RELOAD_CFG?.threshold ?? 50);
  const relAmt = Number(RELOAD_CFG?.amount ?? 250);
  const relCd = Number(RELOAD_CFG?.cooldown_days ?? 7);
  const lastRelTs = b.last_reload_at ? parseTS(b.last_reload_at) : NaN;
  const canUserReload = !isBot && ME && b.id === ME.id && b.equity < relThr && (!Number.isFinite(lastRelTs) || (Date.now() - lastRelTs) > relCd * 86400_000);
  if (!["posts", "slips", "activity", "stats"].includes(drawerTab)) drawerTab = "posts";
  const acts = profileActivity(d, isBot);
  const evmD = playableEvents();
  const timeline = profileTimeline(d, isBot, evmD);
  const tabs = `<div class="prof-tabs" role="tablist">
      <button role="tab" data-t="posts" class="${drawerTab === "posts" ? "on" : ""}" aria-selected="${drawerTab === "posts"}">Post <span>${timeline.length}</span></button>
      <button role="tab" data-t="slips" class="${drawerTab === "slips" ? "on" : ""}" aria-selected="${drawerTab === "slips"}">Schedine <span>${d.slips.length}</span></button>
      <button role="tab" data-t="activity" class="${drawerTab === "activity" ? "on" : ""}" aria-selected="${drawerTab === "activity"}">Attività <span>${acts.length}</span></button>
      <button role="tab" data-t="stats" class="${drawerTab === "stats" ? "on" : ""}" aria-selected="${drawerTab === "stats"}">Statistiche</button>
    </div>`;
  let body;
  if (drawerTab === "stats") {
    body = `<div class="dkpis">${kp.map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("")}</div>
    ${tourCard}${learnCard}
    <div class="card" style="padding:16px 16px 10px"><h3 style="margin:0 0 6px; font-size:15px">Saldo nel tempo</h3>
      <div class="chart-box" id="dChartBox"><svg id="dChart" viewBox="0 0 1000 240" preserveAspectRatio="none" style="width:100%;height:200px;display:block"></svg><div class="chart-tip" id="dChartTip" hidden></div></div></div>
    <div class="card" style="padding:16px"><h3 style="margin:0 0 10px; font-size:15px">Giorno per giorno</h3><div class="bars">${bars}</div></div>
    <div class="card"><h3 style="margin:0 0 10px; font-size:15px">Per tipo di giocata</h3>${mk}</div>`;
  } else if (drawerTab === "posts") {
    body = timeline.length ? `<div class="prof-posts">${timeline.map(x => x.html()).filter(Boolean).join("")}</div>`
      : `<div class="card empty">${isMe ? "Qui compariranno le tue schedine e i post che condividi." : "Ancora nessun post: schedine e condivisioni compariranno qui."}</div>`;
  } else if (drawerTab === "activity") {
    body = acts.length ? `<div class="card act-list">${acts.map(a => activityRowHTML(a)).join("")}</div>`
      : `<div class="card empty">${isMe ? "Qui compariranno i tuoi commenti e le schedine che condividi." : "Nessuna attività recente: commenti e condivisioni compariranno qui."}</div>`;
  } else {
    body = `<div class="prof-filters">
        <div class="filters" style="margin:0">${[["", "Tutte"], ["pending", "In corso"], ["won", "Vinte"], ["lost", "Perse"], ["void", "Rimborsate"]]
          .map(([v, l]) => `<button class="seg ${drawerFilter === v ? "on" : ""}" data-f="${v}">${l}</button>`).join("")}</div>
        ${rows.length ? `<button type="button" class="wa-btn" id="drawerWaBtn">${WA_SVG}<span>WhatsApp (${rows.length})</span></button>` : ""}
      </div>
      <div>${rows.length ? (evm => rows.map(s => slipHTML(s, true, evm)).join(""))(playableEvents())
        : `<div class="card empty">${isMe && !d.slips.length ? "Non hai ancora giocato schedine: vai su <b>Gioca</b>, scegli le partite e pubblica la tua prima schedina." : "Nessuna schedina."}</div>`}</div>`;
  }
  $("db").innerHTML = `
    ${canUserReload ? `<div class="notice reload-notice" style="margin:0"><span>Saldo sotto ${relThr} €: ottieni la ricarica gratuita.</span><button type="button" class="btn primary sm" id="drawerReloadBtn">♻️ +${relAmt} € gratis</button></div>` : ""}
    ${tabs}${body}`;
  if (drawerTab === "stats") drawChart($("dChart"), $("dChartBox"), $("dChartTip"), [{ id: "d" + b.id, name: b.name, c, pts: d.equity || [] }], { Hh: 240, start: b.start_bankroll });
  $("db").querySelectorAll(".prof-tabs button").forEach(x => x.onclick = () => { drawerTab = x.dataset.t; renderDrawer(D); });
  $("db").querySelectorAll("[data-f]").forEach(x => x.onclick = () => { drawerFilter = x.dataset.f; renderDrawer(D); });
  if ($("drawerWaBtn")) $("drawerWaBtn").onclick = () => openWhatsApp(formatPlayerSlipsWhatsApp(d, rows));
  if ($("drawerReloadBtn")) $("drawerReloadBtn").onclick = () => claimReload($("drawerReloadBtn"));
  wireDossierButtons($("db"));
}
$("overlay").onclick = () => closeDrawer();
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if ($("onbModal") && !$("onbModal").hidden) closeOnboarding();
    else if ($("settingsModal") && !$("settingsModal").hidden) closeSettings();
    else if ($("appModal") && !$("appModal").hidden) closeAppModal();
    else if ($("shareCardModal") && !$("shareCardModal").hidden) closeShareCardModal();
    else if ($("reportModal") && !$("reportModal").hidden) closeReportModal();
    else if ($("pushLinkModal") && !$("pushLinkModal").hidden) closePushLinkModal();
    else if ($("notifModal") && !$("notifModal").hidden) closeNotifModal();
    else if ($("peopleModal") && !$("peopleModal").hidden) closePeopleModal();
    else if ($("postModal") && !$("postModal").hidden) closePostModal();
    else if (!$("authModal").hidden) closeAuthModal();
    else if (mmState) closeMatchModal();
    else if (drawerBot) closeDrawer();
  }
});

