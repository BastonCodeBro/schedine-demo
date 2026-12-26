/* ---------- MODALE DETTAGLIO PARTITA (DOSSIER + CRONACA/STATS + CLASSIFICA) ---------- */
const SCORERS_CACHE = new Map();
function sportPathForEvent(eventId, meta) {
  if (meta?.sportPath) return meta.sportPath;
  const id = String(eventId || "");
  if (id.startsWith("espn-nba-")) return "basketball/nba";
  if (id.startsWith("espn-ncaab-")) return "basketball/mens-college-basketball";
  if (id.startsWith("espn-wnba-")) return "basketball/wnba";
  if (id.startsWith("espn-ncaaw-")) return "basketball/womens-college-basketball";
  if (id.startsWith("espn-gleague-")) return "basketball/nba-development";
  if (id.startsWith("espn-nbl-")) return "basketball/nbl";
  if (id.startsWith("espn-fiba-")) return "basketball/fiba";
  if (id.startsWith("espn-atp-") || id.startsWith("espn-wta-") || id.startsWith("el-") || id.startsWith("ec-")) return "";
  return "soccer/all";
}
async function fetchEspnSummary(espnId, eventId = "", meta = null) {
  if (!espnId) return null;
  const path = sportPathForEvent(eventId, meta);
  if (!path) return null;
  const cKey = `${path}:${espnId}`;
  const hit = SUMMARY_CACHE.get(cKey);
  if (hit && Date.now() - hit.t < 25000) return hit.data;
  try {
    const base = path === "soccer/all" ? ESPN_SUM : `https://site.api.espn.com/apis/site/v2/sports/${path}/summary`;
    const r = await fetch(`${base}?event=${encodeURIComponent(espnId)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    lruSet(SUMMARY_CACHE, cKey, { t: Date.now(), data: d }, 200);
    return d;
  } catch (e) { return null; }
}
async function fetchLeagueScorers(slug) {
  if (!slug) return null;
  const hit = SCORERS_CACHE.get(slug);
  if (hit && Date.now() - hit.t < 5 * 60_000) return hit.data;
  try {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/statistics`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    const parseGrp = name => {
      const grp = (d?.stats || []).find(s => s.name === name);
      return (grp?.leaders || []).slice(0, 25).map((l, idx) => {
        const ath = l.athlete || {};
        const tm = ath.team || {};
        const mApps = /Matches:\s*(\d+)/i.exec(String(l.displayValue || ""));
        return {
          rank: idx + 1,
          name: ath.displayName || ath.shortName || "—",
          team: tm.displayName || tm.shortDisplayName || "",
          logo: tm.logos?.[0]?.href || "",
          apps: mApps ? mApps[1] : "—",
          val: Math.round(Number(l.value || 0)),
        };
      });
    };
    const data = { goals: parseGrp("goalsLeaders"), assists: parseGrp("assistsLeaders") };
    lruSet(SCORERS_CACHE, slug, { t: Date.now(), data }, 60);
    return data;
  } catch (e) { return null; }
}
function closeMatchModal(fromPop = false) {
  if (!mmState && $("matchModal").hidden) return;
  mmState = null; $("matchModal").hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
}
$("mmClose").onclick = () => closeMatchModal();
$("matchModal").onclick = e => { if (e.target === $("matchModal")) closeMatchModal(); };

async function openMatchModal(eventId, espnId, fallbackMeta = null, tab = null) {
  const cleanEspn = espnId || (String(eventId || "").startsWith("espn-") ? String(eventId).replace(/^espn-(?:(?:nba|ncaab|wnba|ncaaw|gleague|nbl|fiba|atp|wta)-)?/, "") : "");
  const lv0 = LIVE_BY_ID[eventId] || fallbackMeta || {};
  const startTab = tab || (DOSSIERS[eventId] && lv0.state !== "in" ? "dossier" : (lv0.state === "in" || lv0.state === "post") ? "live" : "dossier");
  if (!mmState) overlayOpened();
  mmState = { eventId, espnId: cleanEspn, tab: startTab, tableSub: "standings", meta: fallbackMeta, summary: null, summaryLoading: Boolean(cleanEspn && sportPathForEvent(eventId, lv0)), summaryError: false, scorers: null, scorersLoading: false };
  $("mmBody").scrollTop = 0; document.querySelector(".match-modal").scrollTop = 0;
  $("matchModal").hidden = false; syncBodyLock();
  renderMatchModal();
  if (typeof ensureDossiers === "function") {
    ensureDossiers().then(changed => { if (changed && mmState && mmState.eventId === eventId) renderMatchModal(); });
  }
  if (cleanEspn && sportPathForEvent(eventId, lv0)) {
    const sum = await fetchEspnSummary(cleanEspn, eventId, lv0);
    if (mmState && mmState.eventId === eventId) {
      mmState.summary = sum;
      mmState.summaryLoading = false;
      mmState.summaryError = !sum;
      renderMatchModal();
    }
  }
}

const TL_ICON = {
  goal: "⚽", "own-goal": "⚽", "penalty---scored": "⚽", "yellow-card": '<span class="card-ic y"></span>', "red-card": '<span class="card-ic r"></span>',
  "yellow-red-card": '<span class="card-ic r"></span>', substitution: '<span class="sub-ic">⇄</span>', "penalty---missed": "❌", "var": "📺",
};
/* ---------- Formazioni in campo (come nelle app di risultati) ----------
   ESPN da' il modulo ("4-2-3-1") e il ruolo di ogni titolare (G, CD-L, LB, LM, AM-R, CF-L, F...).
   Ogni ruolo ha una profondita' (dalla porta verso l'attacco) e un lato (sinistra/destra della squadra):
   si ordinano i 10 di movimento per profondita', si tagliano nei reparti del modulo e dentro ogni reparto
   si dispongono da sinistra a destra. Cosi' funziona con tutti i moduli (3-5-2, 4-4-1-1, 3-1-4-2...). */
const POS_DEPTH = { G: 0, GK: 0, SW: 2, CD: 1, "CD-L": 1, "CD-R": 1, CB: 1, LB: 1, RB: 1, D: 1, LWB: 2.5, RWB: 2.5, WB: 2.5,
  DM: 2, CDM: 2, "DM-L": 2, "DM-R": 2, CM: 3, "CM-L": 3, "CM-R": 3, LM: 3, RM: 3, M: 3,
  AM: 4, "AM-L": 4, "AM-R": 4, CAM: 4, LW: 4.4, RW: 4.4, "CF-L": 4.8, "CF-R": 4.8, RCF: 4.8, LCF: 4.8, SS: 4.8,
  CF: 5, F: 5, ST: 5, LF: 5, RF: 5, S: 5 };
function posDepth(ab) {
  const a = String(ab || "").toUpperCase();
  if (a in POS_DEPTH) return POS_DEPTH[a];
  if (/^G/.test(a)) return 0;
  if (/D|B$/.test(a)) return 1;
  if (/M/.test(a)) return 3;
  return 5;
}
function posSide(ab) {
  const a = String(ab || "").toUpperCase();
  if (/^L(B|M|F|W|WB)$/.test(a)) return -2;   // esterni sinistri
  if (/^R(B|M|F|W|WB)$/.test(a)) return 2;    // esterni destri
  if (/-L$|^LC/.test(a)) return -1;           // centrali spostati a sinistra
  if (/-R$|^RC/.test(a)) return 1;
  return 0;
}
/* Reparti del modulo: [[portiere], [difesa...], ..., [attacco...]], ognuno da sinistra a destra. */
function formationLines(xi, formation) {
  const gk = xi.filter(p => posDepth(p.position?.abbreviation) === 0).slice(0, 1);
  const rest = xi.filter(p => !gk.includes(p))
    .map(p => ({ p, d: posDepth(p.position?.abbreviation), s: posSide(p.position?.abbreviation), f: +p.formationPlace || 0 }))
    .sort((a, b) => a.d - b.d || a.f - b.f);
  let sizes = String(formation || "").split("-").map(n => parseInt(n, 10)).filter(n => n > 0);
  if (sizes.reduce((a, b) => a + b, 0) !== rest.length) {
    // modulo assente o che non torna: reparti dalle profondita' dei ruoli
    sizes = [];
    let last = null;
    for (const r of rest) { if (last === null || r.d - last > 0.5) sizes.push(0); sizes[sizes.length - 1]++; last = r.d; }
  }
  const lines = [gk.length ? gk : []];
  let i = 0;
  for (const n of sizes) {
    lines.push(rest.slice(i, i + n).sort((a, b) => a.s - b.s || a.f - b.f).map(r => r.p));
    i += n;
  }
  return lines.filter(l => l.length);
}
function hexLum(hex) {
  const h = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(h)) return 0.5;
  const c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const kitHex = c => (/^[0-9a-f]{6}$/i.test(String(c || "")) ? `#${c}` : "");
function playerBadges(p) {
  const plays = p.plays || [];
  // ESPN segna come azione da gol anche l'assist (didAssist): conta solo chi ha segnato (didScore)
  const goals = plays.filter(x => x.scoringPlay && !x.ownGoal && x.didScore !== false && !x.didAssist).length;
  const own = plays.filter(x => x.ownGoal && !x.didAssist).length;
  const red = plays.some(x => x.redCard), yellow = plays.some(x => x.yellowCard);
  const out = plays.find(x => x.substitution && p.subbedOut);
  let b = "";
  if (goals) b += `<span class="pl-b goal" title="Gol">⚽${goals > 1 ? `<i>${goals}</i>` : ""}</span>`;
  if (own) b += `<span class="pl-b goal" title="Autogol">⚽<i>AG</i></span>`;
  if (red) b += `<span class="pl-b card red" title="Espulso"></span>`;
  else if (yellow) b += `<span class="pl-b card" title="Ammonito"></span>`;
  const sub = p.subbedOut ? `<span class="pl-b sub" title="Sostituito">▼${out?.clock?.displayValue ? `<i>${esc(String(out.clock.displayValue).replace(/'+$/, ""))}'</i>` : ""}</span>` : "";
  // gol e cartellini a sinistra della maglia, il cambio a destra: occupano meta' spazio ai bordi del campo
  return (b ? `<span class="pl-badges l">${b}</span>` : "") + (sub ? `<span class="pl-badges r">${sub}</span>` : "");
}
const surname = a => {
  const s = String(a?.shortName || a?.displayName || "").trim();
  return s.replace(/^[A-ZÀ-Ý]\.\s+/u, "") || s;
};
function lineupPitch(summary) {
  const rosters = summary?.rosters || [];
  const home = rosters.find(r => r.homeAway === "home") || rosters[0];
  const away = rosters.find(r => r.homeAway === "away") || rosters[1];
  if (!home || !away) return "";
  const xiH = (home.roster || []).filter(p => p.starter), xiA = (away.roster || []).filter(p => p.starter);
  if (xiH.length < 7 || xiA.length < 7) return "";
  // colori delle maglie: quello di gara, e se le due squadre si somigliano la seconda usa il colore alternativo
  const kit = r => kitHex(r.uniform?.color) || kitHex(r.team?.color) || "#64748b";
  const cH = kit(home);
  let cA = kit(away);
  if (Math.abs(hexLum(cH) - hexLum(cA)) < 0.08 && cH.toLowerCase() !== "#ffffff") cA = kitHex(away.uniform?.alternateColor) || kitHex(away.team?.alternateColor) || "#f8fafc";
  if (cH.toLowerCase() === cA.toLowerCase()) cA = hexLum(cH) > 0.5 ? "#1e293b" : "#f8fafc";
  const side = (r, color, isHome) => {
    const lines = formationLines((r.roster || []).filter(p => p.starter), r.formation);
    const n = lines.length;
    const fg = hexLum(color) > 0.45 ? "#0f172a" : "#ffffff";
    return lines.map((line, li) => {
      // lunghezza: portiere vicino alla porta, ultimo reparto vicino a meta' campo
      const along = li === 0 ? 5 : 15 + (li - 1) * (28 / Math.max(1, n - 2));
      const x = isHome ? along : 100 - along;
      return line.map((p, i) => {
        const lat = (i + 0.5) / line.length * 100;           // da sinistra a destra della squadra
        const y = isHome ? lat : 100 - lat;                   // la sinistra di chi attacca verso destra e' in alto
        const ab = p.position?.abbreviation || "";
        return `<div class="pl" style="--x:${x.toFixed(1)};--y:${y.toFixed(1)}" title="${esc((p.athlete?.displayName || "") + (ab ? ` · ${ab}` : ""))}">
          <span class="pl-shirt" style="background:${color};color:${fg}">${esc(p.jersey || "")}${playerBadges(p)}</span>
          <span class="pl-name">${esc(surname(p.athlete))}</span>
        </div>`;
      }).join("");
    }).join("");
  };
  const head = (r, color) => `<div class="pitch-team"><span class="pitch-kit" style="background:${color}"></span>${teamCrest(r.team?.logos?.[0]?.href || r.team?.logo, "", r.team?.displayName)}<b>${esc(r.team?.shortDisplayName || r.team?.displayName || "")}</b>${r.formation ? `<span class="rpill">${esc(r.formation)}</span>` : ""}</div>`;
  const bench = r => {
    const subs = (r.roster || []).filter(p => !p.starter);
    if (!subs.length) return "";
    const rows = subs.map(p => {
      const inPlay = p.subbedIn ? (p.plays || []).find(x => x.substitution) : null;
      return `<span class="bench-p${p.subbedIn ? " in" : ""}"><b>${esc(p.jersey || "")}</b> ${esc(surname(p.athlete))}${p.subbedIn ? ` <i>▲${inPlay?.clock?.displayValue ? esc(String(inPlay.clock.displayValue)) : ""}</i>` : ""}</span>`;
    }).join("");
    return `<div class="bench"><div class="bench-h">${esc(r.team?.shortDisplayName || r.team?.displayName || "")} · panchina</div><div class="bench-l">${rows}</div></div>`;
  };
  return `<div class="dos-box lineup-box">
    <h4><span>Formazioni</span></h4>
    <div class="pitch-head">${head(home, cH)}${head(away, cA)}</div>
    <div class="pitch" role="img" aria-label="Formazioni in campo: ${esc(home.team?.displayName || "")} ${esc(home.formation || "")}, ${esc(away.team?.displayName || "")} ${esc(away.formation || "")}">
      <div class="pitch-lines" aria-hidden="true"><i class="half"></i><i class="circle"></i><i class="spot"></i><i class="box l"></i><i class="box r"></i><i class="six l"></i><i class="six r"></i></div>
      ${side(home, cH, true)}${side(away, cA, false)}
    </div>
    <div class="bench-grid">${bench(home)}${bench(away)}</div>
  </div>`;
}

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
  const isSocHdr = (lv.sport || dos.sport || (sportPathForEvent(eventId, lv).startsWith("soccer") ? "soccer" : "other")) === "soccer";
  const minTxt = isIn ? (lv.phase === "ht" ? "Intervallo" : isSocHdr ? `${String(lv.minute || st.shortDetail || "").replace(/'+$/, "")}'` : String(lv.minute || st.shortDetail || "Live")) : isPost ? (lv.minute || "Finale") : when(kickoff);

  const homeLogo = resolveLogo(dos.home_logo || lv.homeLogo || hc?.team?.logo, eventId, "home", home);
  const awayLogo = resolveLogo(dos.away_logo || lv.awayLogo || ac?.team?.logo, eventId, "away", away);
  const wBadge = weatherPill(dos.weather, true);

  $("mmHead").innerHTML = `
    <div class="mm-meta">${lv.cc ? flagHTML(lv.cc) : ""}<span>${esc(dos.country || lv.country || "")}${league ? " · " + esc(league) : ""}</span>${isIn || isPost ? `<span>· ${esc(when(kickoff))}</span>` : ""}${wBadge}<button type="button" class="btn sm ghost" id="mmCopyLink" style="margin-left:auto" title="Copia link diretto alla partita">🔗 Condividi</button></div>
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
  if ($("mmCopyLink")) $("mmCopyLink").onclick = () => copyDeepLink(`${PUBLIC_URL}?match=${encodeURIComponent(eventId)}`, $("mmCopyLink"));

  const body = $("mmBody");
  if (tab === "dossier") {
    const hs = dos.home_stats || {}, aws = dos.away_stats || {}, it = dos.intel || {};
    const rh = dos.rank_home || {}, ra = dos.rank_away || {};
    const injH = it.assenze_casa?.length ? it.assenze_casa : (dos.injuries_home || []);
    const injA = it.assenze_ospite?.length ? it.assenze_ospite : (dos.injuries_away || []);
    const msH = Array.isArray(dos.missing_scorers_home) ? dos.missing_scorers_home : [];
    const msA = Array.isArray(dos.missing_scorers_away) ? dos.missing_scorers_away : [];
    const bets = dos.bets || liveBetsIndex().get(eventId) || [];
    const mp = dos.model_probs?.["1X2"], mkp = dos.market_1x2;

    const golWord = v => { const n = Number(v); return !isFinite(n) ? "" : n >= 2 ? "tanti" : n >= 1.2 ? "abbastanza" : "pochi"; };
    const fmtBombers = list => list.map(x => `${x.name} (${Math.round(Number(x.share || 0) * 100)}% gol)`).join(", ");
    const sideBox = (title, stObj, rkObj, fEspn, inj, bombers, isHome) => `
      <div class="dos-box">
        <h4><span>${esc(title)}</span>${rkObj.rank ? `<span class="rpill">${esc(rkObj.rank)}ª in classifica</span>` : ""}</h4>
        ${(stObj.form5 || fEspn) ? `<div class="kv"><span>Ultime partite</span><b>${formBoxes(stObj.form5 || fEspn)}</b></div>` : ""}
        ${stObj.split_n ? `<div class="kv"><span>${isHome ? "In casa" : "In trasferta"}</span><b>${formBoxes(stObj.split_form5)}</b></div>` : ""}
        ${stObj.n ? `<div class="kv"><span>Gol</span><b>ne segna ${golWord(stObj.gf5)}, ne subisce ${golWord(stObj.ga5)}</b></div>` : ""}
        ${stObj.xgf5 != null && stObj.xga5 != null ? `<div class="kv"><span>xG medi (ultime 5)</span><b>${Number(stObj.xgf5).toFixed(2)} fatti · ${Number(stObj.xga5).toFixed(2)} subiti</b></div>` : ""}
        ${stObj.sot5 != null ? `<div class="kv"><span>Tiri in porta (ultime 5)</span><b>${Number(stObj.sot5).toFixed(1)} / gara</b></div>` : ""}
        ${stObj.rest_days != null && stObj.rest_days <= 3 ? `<div class="kv"><span>Stanchezza</span><b>ha giocato ${esc(stObj.rest_days)} giorni fa</b></div>` : ""}
        ${bombers.length ? `<div class="kv"><span>Bomber assenti</span><b style="color:var(--lost);text-align:right">${esc(fmtBombers(bombers))}</b></div>` : ""}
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

    const buildBotDebateCard = () => {
      if (!bets.length) return "";
      const sideOf = b => {
        const m = String(b.market || ""), s = String(b.selection || b.sel || "");
        if ((m === "1X2" || m === "ML" || m === "DNB" || m === "HT1X2") && (s === "1" || s === "2")) return s === "1" ? "home" : "away";
        if (m === "DC") return s === "1X" ? "home" : (s === "X2" ? "away" : "");
        if (m.startsWith("OU")) return s === "Over" ? "over" : (s === "Under" ? "under" : "");
        if (m === "GGNG") return s === "GG" ? "gg" : (s === "NG" ? "ng" : "");
        return "";
      };
      const groups = { home: [], away: [], over: [], under: [], gg: [], ng: [] };
      for (const b of bets) { const g = sideOf(b); if (g) groups[g].push(b); }
      const pairs = [
        ["home", "away", `Pro ${home}`, `Pro ${away}`],
        ["over", "under", "Partita da Over", "Partita da Under"],
        ["gg", "ng", "Entrambe a segno (GG)", "Almeno una a secco (NG)"],
      ].filter(([a, b]) => groups[a].length > 0 && groups[b].length > 0);
      if (!pairs.length) return "";
      const [gA, gB, lblA, lblB] = pairs[0];
      const fmtSide = list => list.slice(0, 4).map(b => `${esc(b.bot_name)} (${esc(pickText({ ...b, selection: b.selection || b.sel, home, away }))} @ ${odd(b.odds)})`).join(" · ");
      const flagsTxt = (dos.flags || []).slice(0, 3).map(f => esc(String(f).replace(/_/g, " "))).join(" · ");
      return `<div class="dos-box debate-box">
        <h4><span>⚔️ Perché i bot sono divisi</span><span class="rpill">${groups[gA].length} vs ${groups[gB].length}</span></h4>
        <div class="kv"><span>${esc(lblA)}</span><b style="text-align:right">${fmtSide(groups[gA])}</b></div>
        <div class="kv"><span>${esc(lblB)}</span><b style="text-align:right">${fmtSide(groups[gB])}</b></div>
        ${flagsTxt ? `<div class="help" style="margin:4px 0 0">Segnali chiave dal dossier: ${flagsTxt}</div>` : ""}
      </div>`;
    };
    const debateCard = buildBotDebateCard();
    const lu = dos.lineups;
    const lineupsCard = (lu && lu.home?.xi?.length && lu.away?.xi?.length) ? `
      <div class="dos-box">
        <h4><span>📋 Formazioni ufficiali</span><span class="rpill">Pre-match</span></h4>
        <div class="kv"><span>${esc(home)}${lu.home.formation ? ` (${esc(lu.home.formation)})` : ""}</span><b style="text-align:right;font-weight:500">${esc(lu.home.xi.join(", "))}</b></div>
        <div class="kv"><span>${esc(away)}${lu.away.formation ? ` (${esc(lu.away.formation)})` : ""}</span><b style="text-align:right;font-weight:500">${esc(lu.away.xi.join(", "))}</b></div>
      </div>` : "";
    const leoCta = `<div class="dos-box" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div style="font-size:13.5px;color:var(--ink2)">Vuoi un parere rapido o una giocata su misura per <b>${esc(home)} – ${esc(away)}</b>?</div>
      <button type="button" class="btn primary sm" id="mmAskLeo">💬 Chiedi a Leo di questa partita</button>
    </div>`;

    const hasAny = hs.n || aws.n || nw.sintesi || nl.count || mkp || bets.length || sim || consCard || lineupsCard;
    body.innerHTML = hasAny ? `
      ${leoCta}${intelCard}${lineupsCard}
      <div class="dos-grid">${sideBox(home, hs, rh, dos.espn_form_home, injH, msH, true)}${sideBox(away, aws, ra, dos.espn_form_away, injA, msA, false)}</div>
      ${debateCard}${favCard}${simCard}${consCard}${betsCard}${followedPlaysBox(eventId, home, away, lv)}
    ` : `${leoCta}${followedPlaysBox(eventId, home, away, lv)}<div class="card empty">Per questa partita non c'è ancora un'analisi: gli agenti seguono i campionati principali. Prova le schede <b>Diretta</b> o <b>Classifica</b>.</div>`;
    if ($("mmAskLeo")) $("mmAskLeo").onclick = () => { if (typeof askLeoAboutMatch === "function") askLeoAboutMatch(eventId, home, away); };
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
    if (!summary) {
      body.innerHTML = mmState.summaryLoading
        ? `<div class="card empty">Caricamento dati live da ESPN…</div>`
        : `<div class="card empty">Dati live non disponibili per questa partita al momento.</div>`;
      return;
    }
    const tlHtml = diretteTimeline(summary, hc, ac);

    const bTeams = summary.boxscore?.teams || [];
    let statsHtml = "";
    if (bTeams.length === 2) {
      const bHome = bTeams.find(t => t.homeAway === "home" || (hc?.team?.id && t.team?.id === hc.team.id)) || bTeams[0];
      const bAway = bTeams.find(t => t !== bHome) || bTeams[1];
      const m0 = Object.fromEntries((bHome.statistics || []).map(s => [s.name, s]));
      const m1 = Object.fromEntries((bAway.statistics || []).map(s => [s.name, s]));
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
    const pitchHtml = lineupPitch(summary);
    const lineupsHtml = pitchHtml || (rosters.some(r => (r.roster || []).length) ? `<div class="lineup-grid">${rosters.map(r => {
      const xi = (r.roster || []).filter(p => p.starter);
      const sub = (r.roster || []).filter(p => !p.starter);
      return `<div class="dos-box"><h4><span>${esc(r.team?.displayName || "")}</span>${r.formation ? `<span class="rpill">${esc(r.formation)}</span>` : ""}</h4>
        <div style="font-size:12.5px;display:grid;gap:3px">${xi.map(p => `<div><b>${esc(p.jersey || "")}</b> ${esc(p.athlete?.shortName || p.athlete?.displayName || "")} <span style="color:var(--muted)">${esc(p.position?.abbreviation || "")}</span></div>`).join("") || "In attesa formazioni"}</div>
        ${sub.length ? `<div class="help" style="margin:4px 0 0">Panchina: ${esc(sub.slice(0, 9).map(p => p.athlete?.shortName || "").join(", "))}</div>` : ""}
      </div>`;
    }).join("")}</div>` : "");
    body.innerHTML = (tlHtml || statsHtml || lineupsHtml) ? `${tlHtml}${statsHtml}${lineupsHtml}` : `<div class="card empty">Cronaca, statistiche e formazioni saranno disponibili a ridosso del fischio d'inizio.</div>`;
  } else if (tab === "table") {
    const isSoccer = (lv.sport || dos.sport || (sportPathForEvent(eventId, lv).startsWith("soccer") ? "soccer" : "other")) === "soccer";
    const leagueSlug = summary?.header?.league?.slug || lv.leagueSlug || (LEAGUE_META[lv.league_key]?.s) || "";
    const sub = isSoccer ? (mmState.tableSub || "standings") : "standings";
    const subTabsHTML = isSoccer && leagueSlug ? `<div class="tabs" id="mmTableSub" role="tablist" style="margin-bottom:10px">
        <button type="button" role="tab" class="${sub === "standings" ? "on" : ""}" aria-selected="${sub === "standings"}" data-tsub="standings">🏆 Classifica</button>
        <button type="button" role="tab" class="${sub === "scorers" ? "on" : ""}" aria-selected="${sub === "scorers"}" data-tsub="scorers">⚽ Marcatori</button>
        <button type="button" role="tab" class="${sub === "assists" ? "on" : ""}" aria-selected="${sub === "assists"}" data-tsub="assists">🎯 Assist</button>
      </div>` : "";
    const wireSubTabs = () => {
      if (!$("mmTableSub")) return;
      $("mmTableSub").querySelectorAll("[data-tsub]").forEach(b => b.onclick = async () => {
        mmState.tableSub = b.dataset.tsub;
        if ((mmState.tableSub === "scorers" || mmState.tableSub === "assists") && !mmState.scorers && !mmState.scorersLoading && leagueSlug) {
          mmState.scorersLoading = true;
          renderMatchModal();
          const scData = await fetchLeagueScorers(leagueSlug);
          if (mmState && mmState.eventId === eventId) {
            mmState.scorers = scData || { goals: [], assists: [] };
            mmState.scorersLoading = false;
            renderMatchModal();
          }
          return;
        }
        renderMatchModal();
      });
    };
    if (isSoccer && (sub === "scorers" || sub === "assists")) {
      if (mmState.scorersLoading) {
        body.innerHTML = `${subTabsHTML}<div class="card empty">Caricamento classifica ${sub === "scorers" ? "marcatori" : "assist"}…</div>`;
        wireSubTabs();
        return;
      }
      const list = (sub === "scorers" ? mmState.scorers?.goals : mmState.scorers?.assists) || [];
      if (!list.length) {
        body.innerHTML = `${subTabsHTML}<div class="card empty">Classifica ${sub === "scorers" ? "marcatori" : "assist"} non disponibile per questa competizione.</div>`;
        wireSubTabs();
        return;
      }
      const valLbl = sub === "scorers" ? "Gol" : "Assist";
      const rows = list.map(p => {
        const tl = String(p.team || "").toLowerCase();
        const hl = tl && (tl === home.toLowerCase() || tl === away.toLowerCase());
        return `<tr class="${hl ? "tr-hl" : ""}"><td>${p.rank}</td><td><b>${esc(p.name)}</b></td>
          <td>${p.logo ? `<img class="crest xs" src="${esc(p.logo)}" alt="" loading="lazy" style="vertical-align:-3px;margin-right:5px">` : ""}${esc(p.team)}</td>
          <td class="r">${esc(p.apps)}</td><td class="r"><b>${p.val}</b></td></tr>`;
      }).join("");
      body.innerHTML = `${subTabsHTML}<div class="card mm-table"><table class="tbl">
        <tr><th>#</th><th>Giocatore</th><th>Squadra</th><th class="r">G</th><th class="r">${valLbl}</th></tr>
        ${rows}</table></div>`;
      wireSubTabs();
      return;
    }
    const groups = summary?.standings?.groups || [];
    const nonEmpty = groups.filter(g => (g?.standings?.entries || []).length > 0);
    if (!nonEmpty.length) {
      body.innerHTML = `${subTabsHTML}${mmState.summaryLoading
        ? `<div class="card empty">Caricamento classifica…</div>`
        : `<div class="card empty">Classifica non disponibile per questa competizione.</div>`}`;
      wireSubTabs();
      return;
    }
    const tablesHtml = nonEmpty.map(g => {
      const entries = g.standings.entries || [];
      const hasTies = entries.some(ent => (ent.stats || []).some(s => s.name === "ties"));
      const rows = entries.map(ent => {
        const st = Object.fromEntries((ent.stats || []).map(s => [s.name, s.displayValue]));
        const tname = String(ent.team || "");
        const hl = tname.toLowerCase() === home.toLowerCase() || tname.toLowerCase() === away.toLowerCase();
        if (hasTies) {
          return `<tr class="${hl ? "tr-hl" : ""}"><td>${esc(st.rank || "")}</td><td>${esc(tname)}</td>
            <td class="r">${esc(st.gamesPlayed || "")}</td><td class="r">${esc(st.wins || "")}</td>
            <td class="r">${esc(st.ties || "")}</td><td class="r">${esc(st.losses || "")}</td>
            <td class="r">${esc(st.pointDifferential || "")}</td><td class="r"><b>${esc(st.points || "")}</b></td></tr>`;
        }
        return `<tr class="${hl ? "tr-hl" : ""}"><td>${esc(st.rank || st.playoffSeed || "")}</td><td>${esc(tname)}</td>
          <td class="r">${esc(st.wins || "")}</td><td class="r">${esc(st.losses || "")}</td>
          <td class="r"><b>${esc(st.winPercent || "")}</b></td></tr>`;
      }).join("");
      const head = hasTies
        ? `<tr><th>#</th><th>Squadra</th><th class="r">G</th><th class="r">V</th><th class="r">N</th><th class="r">P</th><th class="r">DR</th><th class="r">Pt</th></tr>`
        : `<tr><th>#</th><th>Squadra</th><th class="r">V</th><th class="r">P</th><th class="r">%V</th></tr>`;
      return `${nonEmpty.length > 1 && g.header ? `<h4 style="margin:8px 0 4px">${esc(g.header)}</h4>` : ""}<div class="card mm-table"><table class="tbl">${head}${rows}</table></div>`;
    }).join("");
    body.innerHTML = `${subTabsHTML}${tablesHtml}`;
    wireSubTabs();
  }
}

