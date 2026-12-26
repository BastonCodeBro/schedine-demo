/* ---------- CHECK IA ("COPILOTA SCHEDINA") ----------
   Analizza la bozza in tempo reale usando tutti i dati gia' presenti sul client:
   - Modello statistico (Dixon-Coles / Poisson da model_lh, model_la, model_probs)
   - Analisi di Davide (decision.probs, checks, views)
   - Quote no-vig di mercato e movimento quote (move_1x2)
   - Dossier & notizie (assenze orientate al lato, forma, fatica, meteo, trend gol, sconsigliato_su)
   - Consenso degli Agenti IA e della Community
   - Calcolo probabilita' reale anche per i Sistemi e controllo puntata vs saldo
   - Suggerimenti pratici 1-click sull'anello debole + ponte diretto con Leo. */

let aiCheckExpanded = false;
let aiCheckFocusEid = "";
let _aiLastSig = "";
let _aiLastCheck = null;
function _aiCartSignature() {
  return `${sysCode || ""}|${CART.map(x => `${x.event_id}:${x.market}:${x.selection}:${x.odds}`).join(",")}`;
}

function _aiClamp(v, lo = 0.01, hi = 0.99) {
  return Math.max(lo, Math.min(hi, v));
}

function _aiPoissonPmf(lam, maxG = 8) {
  const l = Math.max(0.05, Number(lam) || 1.2);
  const out = new Array(maxG + 1);
  let p = Math.exp(-l), sum = 0;
  for (let k = 0; k <= maxG; k++) {
    out[k] = p;
    sum += p;
    p = (p * l) / (k + 1);
  }
  out[maxG] += Math.max(0, 1 - sum);
  return out;
}

/* Probabilita' del modello Poisson/Dixon-Coles per qualunque mercato principale */
function _aiModelProb(dos, market, sel) {
  if (!dos) return null;
  const mp = dos.model_probs || {};
  const m1 = mp["1X2"];
  const s = String(sel || "");
  if (market === "1X2" && m1 && Number.isFinite(m1[s])) return m1[s];
  if (market === "DC" && m1) {
    if (s === "1X") return (m1["1"] || 0) + (m1["X"] || 0);
    if (s === "X2") return (m1["X"] || 0) + (m1["2"] || 0);
    if (s === "12") return (m1["1"] || 0) + (m1["2"] || 0);
  }
  if (market === "DNB" && m1) {
    const den = (m1["1"] || 0) + (m1["2"] || 0);
    if (den > 0.05 && (s === "1" || s === "2")) return (m1[s] || 0) / den;
  }
  if (market === "OU2.5" && mp["OU2.5"] && Number.isFinite(mp["OU2.5"][s])) return mp["OU2.5"][s];
  if (market === "GGNG" && mp["GGNG"] && Number.isFinite(mp["GGNG"][s])) return mp["GGNG"][s];

  const lh = Number(dos.model_lh), la = Number(dos.model_la);
  if (!Number.isFinite(lh) || !Number.isFinite(la) || lh <= 0 || la <= 0) return null;

  let m;
  const isHT = market === "HT1X2" || market.startsWith("HTOU");
  const ph = _aiPoissonPmf(isHT ? lh * 0.45 : lh, 8);
  const pa = _aiPoissonPmf(isHT ? la * 0.45 : la, 8);

  if (market === "HT1X2") {
    let p1 = 0, px = 0, p2 = 0;
    for (let h = 0; h <= 8; h++) for (let a = 0; a <= 8; a++) {
      const p = ph[h] * pa[a];
      if (h > a) p1 += p; else if (h === a) px += p; else p2 += p;
    }
    return s === "1" ? p1 : s === "X" ? px : s === "2" ? p2 : null;
  }
  if ((m = market.match(/^(?:HT)?OU(\d+(?:\.\d+)?)$/))) {
    const line = parseFloat(m[1]);
    let ov = 0;
    for (let h = 0; h <= 8; h++) for (let a = 0; a <= 8; a++) if (h + a > line) ov += ph[h] * pa[a];
    return s === "Over" ? ov : s === "Under" ? 1 - ov : null;
  }
  if ((m = market.match(/^([HA])OU(\d+(?:\.\d+)?)$/))) {
    const line = parseFloat(m[2]), arr = m[1] === "H" ? ph : pa;
    let ov = 0;
    for (let g = 0; g <= 8; g++) if (g > line) ov += arr[g];
    return s === "Over" ? ov : s === "Under" ? 1 - ov : null;
  }
  if (market === "MG" && (m = s.match(/^(\d+)-(\d+)$/))) {
    const lo = +m[1], hi = +m[2];
    let pr = 0;
    for (let h = 0; h <= 8; h++) for (let a = 0; a <= 8; a++) if (h + a >= lo && h + a <= hi) pr += ph[h] * pa[a];
    return pr;
  }
  if (market === "COMBO" && (m = s.match(/^([12X])\+(Over|Under)$/))) {
    const side = m[1], dir = m[2];
    let pr = 0;
    for (let h = 0; h <= 8; h++) for (let a = 0; a <= 8; a++) {
      const okS = (side === "1" && h > a) || (side === "X" && h === a) || (side === "2" && h < a);
      const okG = dir === "Over" ? (h + a > 2.5) : (h + a < 2.5);
      if (okS && okG) pr += ph[h] * pa[a];
    }
    return pr;
  }
  if (market === "CS" && (m = s.match(/^(\d+)-(\d+)$/))) {
    const hg = +m[1], ag = +m[2];
    return (hg <= 8 && ag <= 8) ? ph[hg] * pa[ag] : null;
  }
  if ((m = market.match(/^AH([+-]\d+(?:\.\d+)?)$/))) {
    const line = parseFloat(m[1]) * (s === "2" ? -1 : 1);
    let win = 0, push = 0;
    for (let h = 0; h <= 8; h++) for (let a = 0; a <= 8; a++) {
      const diff = (s === "2" ? (a - h) : (h - a)) + line;
      if (diff > 0.01) win += ph[h] * pa[a];
      else if (Math.abs(diff) <= 0.01) push += ph[h] * pa[a];
    }
    return push > 0.001 && (1 - push) > 0.05 ? win / (1 - push) : win;
  }
  return null;
}

/* Probabilita' di Davide (calibrata) per il mercato scelto */
function _aiDavideProb(dec, market, sel) {
  const dp = dec?.probs;
  if (!dp) return null;
  const s = String(sel || "");
  if (dp[market] && Number.isFinite(dp[market][s])) return dp[market][s];
  const d1 = dp["1X2"];
  if (market === "DC" && d1) {
    if (s === "1X") return (d1["1"] || 0) + (d1["X"] || 0);
    if (s === "X2") return (d1["X"] || 0) + (d1["2"] || 0);
    if (s === "12") return (d1["1"] || 0) + (d1["2"] || 0);
  }
  if (market === "DNB" && d1) {
    const den = (d1["1"] || 0) + (d1["2"] || 0);
    if (den > 0.05 && (s === "1" || s === "2")) return (d1[s] || 0) / den;
  }
  return null;
}

/* Probabilita' di mercato depurata dall'aggio usando le quote del catalogo o il dossier */
function _aiMarketProb(ev, dos, market, sel, odds) {
  const s = String(sel || "");
  if (market === "1X2" && dos?.market_1x2 && Number.isFinite(dos.market_1x2[s])) return dos.market_1x2[s];
  if (market === "ML" && dos?.market_ml && Number.isFinite(dos.market_ml[s])) return dos.market_ml[s];
  if (market === "OU2.5" && dos?.market_ou25 && Number.isFinite(dos.market_ou25[s])) return dos.market_ou25[s];
  if (market === "DC" && dos?.market_1x2) {
    const m1 = dos.market_1x2;
    if (s === "1X") return (m1["1"] || 0) + (m1["X"] || 0);
    if (s === "X2") return (m1["X"] || 0) + (m1["2"] || 0);
    if (s === "12") return (m1["1"] || 0) + (m1["2"] || 0);
  }
  if (market === "DNB" && dos?.market_1x2) {
    const m1 = dos.market_1x2, den = (m1["1"] || 0) + (m1["2"] || 0);
    if (den > 0.05 && (s === "1" || s === "2")) return (m1[s] || 0) / den;
  }
  const mObj = ev?.odds?.[market];
  if (mObj && mObj[s]?.o > 1.01) {
    const entries = Object.entries(mObj).filter(([, pk]) => pk && pk.o > 1.01);
    const exclusive = market === "1X2" || market === "ML" || market === "GGNG" || market === "PD" || market === "DNB" || market === "HT1X2"
      || /^(?:HT|[HA])?OU/.test(market) || /^AH/.test(market);
    if (exclusive && entries.length >= 2) {
      const invSum = entries.reduce((acc, [, pk]) => acc + 1 / pk.o, 0);
      if (invSum > 0.9) return (1 / mObj[s].o) / invSum;
    }
  }
  return _aiClamp(0.94 / Math.max(1.02, Number(odds) || 2), 0.02, 0.95);
}

/* Intento della giocata: su che lato o direzione gol sta puntando l'utente */
function _aiLegIntent(market, sel) {
  const m = String(market || ""), s = String(sel || "");
  let side = null, goalDir = null;
  if (m === "1X2" || m === "HT1X2") {
    if (s === "1" || s === "2" || s === "X") side = s;
  } else if (m === "ML" || m === "DNB" || m.startsWith("AH")) {
    if (s === "1" || s === "2") side = s;
  } else if (m === "DC") {
    if (s === "1X") side = "1";
    else if (s === "X2") side = "2";
    else if (s === "12") side = "12";
  } else if (m === "COMBO") {
    const cm = s.match(/^([12X])\+(Over|Under)$/);
    if (cm) { side = cm[1]; goalDir = cm[2].toLowerCase(); }
  }
  if (/^(?:HT|[HA])?OU/.test(m)) {
    if (s === "Over") goalDir = "over";
    else if (s === "Under") goalDir = "under";
  } else if (m === "GGNG") {
    if (s === "GG") goalDir = "over";
    else if (s === "NG") goalDir = "under";
  } else if (m === "MG") {
    if (["3-5", "4-6", "3-6", "3-4"].includes(s)) goalDir = "over";
    else if (["0-1", "0-2", "1-2"].includes(s)) goalDir = "under";
  }
  return { side, goalDir, isScorer: m === "SCORER" };
}

/* Confronta la giocata dell'utente con quella di un agente IA sulla stessa partita */
function _aiCompareBets(m1, s1, m2, s2) {
  if (m1 === m2 && s1 === s2) return "agree";
  const a = _aiLegIntent(m1, s1), b = _aiLegIntent(m2, s2);
  if (a.side && b.side) {
    if (a.side === b.side) return "agree";
    if ((a.side === "1" && b.side === "2") || (a.side === "2" && b.side === "1")) return "oppose";
    if ((a.side === "X" && (b.side === "1" || b.side === "2" || b.side === "12"))
      || (b.side === "X" && (a.side === "1" || a.side === "2" || a.side === "12"))) return "oppose";
  }
  if (a.goalDir && b.goalDir) {
    if (a.goalDir === b.goalDir) return "agree";
    return "oppose";
  }
  return "other";
}

/* Raccoglie le giocate degli agenti IA sulla partita (deduplicate per agente) */
function _aiAgentConsensus(eventId, market, sel, dos) {
  const byBot = new Map();
  const push = b => {
    if (!b || !b.bot_id) return;
    if (b.status && b.status !== "pending") return;
    const key = `${b.bot_id}:${b.market}:${b.selection}`;
    if (!byBot.has(key)) {
      byBot.set(key, { bot_id: b.bot_id, bot_name: b.bot_name || authorName(b.bot_id), market: b.market, selection: b.selection });
    }
  };
  for (const b of (dos?.bets || [])) push(b);
  for (const s of (ALLSLIPS || [])) {
    if (s.status !== "pending") continue;
    for (const l of (s.legs || [])) {
      if (l.event_id === eventId) push({ bot_id: s.bot_id, bot_name: s.bot_name, market: l.market, selection: l.selection, status: l.status });
    }
  }
  const agree = [], oppose = [];
  const seenAgree = new Set(), seenOppose = new Set();
  for (const b of byBot.values()) {
    const rel = _aiCompareBets(market, sel, b.market, b.selection);
    if (rel === "agree" && !seenAgree.has(b.bot_id)) { seenAgree.add(b.bot_id); agree.push(b); }
    else if (rel === "oppose" && !seenOppose.has(b.bot_id)) { seenOppose.add(b.bot_id); oppose.push(b); }
  }
  return { agree, oppose, total: byBot.size };
}

/* Calcolo esatto con programmazione dinamica della distribuzione di successi su N selezioni */
function _aiHitsDistribution(probs) {
  let dp = [1];
  for (const rawP of probs) {
    const p = _aiClamp(rawP, 0.005, 0.995);
    const next = new Array(dp.length + 1).fill(0);
    for (let k = 0; k < dp.length; k++) {
      next[k] += dp[k] * (1 - p);
      next[k + 1] += dp[k] * p;
    }
    dp = next;
  }
  return dp;
}

function _aiSystemProbs(probs, preset) {
  if (!preset || !probs.length) return null;
  const dist = _aiHitsDistribution(probs);
  const minK = Math.min(...preset.ks);
  let pAny = 0;
  for (let k = minK; k < dist.length; k++) pAny += dist[k];
  return { pAny: _aiClamp(pAny, 0.005, 0.995), pFull: _aiClamp(dist[probs.length] || 0, 0.001, 0.995), minK };
}

/* Trova una mossa di copertura/alternativa reale (quote presenti in CATALOG) per una singola gamba */
function _aiFindSaferAlt(x, ev, dos, intent, pReal) {
  if (!ev?.odds) return null;
  const mk = x.market, sel = x.selection;
  const pickOf = (m, s) => {
    const pk = ev.odds?.[m]?.[s];
    if (!pk || !(pk.o > 1.03)) return null;
    return { market: m, selection: s, odds: pk.o, bookmaker: pk.b, estimated: !!pk.e, label: pickText({ market: m, selection: s }) };
  };
  const flags = new Set(dos?.flags || []);
  const mOu = dos?.model_probs?.["OU2.5"] || dos?.decision?.probs?.["OU2.5"];

  if (mk === "1X2" && (sel === "1" || sel === "2")) {
    const dcSel = sel === "1" ? "1X" : "X2";
    const dnb = pickOf("DNB", sel);
    const dc = pickOf("DC", dcSel);
    // Preferisce DNB se paga bene e il rischio non e' estremo, altrimenti Doppia Chance
    if (dc && (pReal < 0.44 || !dnb || dnb.odds < 1.18)) {
      return { ...dc, verb: `Copri con ${dc.label}`, kind: "cover" };
    }
    if (dnb) return { ...dnb, verb: `Proteggi con ${dnb.label}`, kind: "cover" };
    if (dc) return { ...dc, verb: `Copri con ${dc.label}`, kind: "cover" };
  }
  if (mk === "HT1X2" && (sel === "1" || sel === "2")) {
    const ft = pickOf("1X2", sel) || pickOf("DC", sel === "1" ? "1X" : "X2");
    if (ft) return { ...ft, verb: `Passa a ${ft.label} finale`, kind: "cover" };
  }
  if (mk === "COMBO") {
    const cm = String(sel).match(/^([12X])\+(Over|Under)$/);
    if (cm) {
      const dc = cm[1] === "1" ? pickOf("DC", "1X") : cm[1] === "2" ? pickOf("DC", "X2") : null;
      const simple = pickOf("1X2", cm[1]);
      const chosen = (pReal < 0.30 && dc) ? dc : (simple || dc);
      if (chosen) return { ...chosen, verb: `Semplifica in ${chosen.label}`, kind: "cover" };
    }
  }
  if (mk === "OU2.5" && sel === "Over") {
    if ((flags.has("low_scoring_env") || (mOu && mOu.Under >= 0.58)) && pickOf("OU2.5", "Under")) {
      const u = pickOf("OU2.5", "Under");
      return { ...u, verb: `Passa a ${u.label}`, kind: "flip" };
    }
    const o15 = pickOf("OU1.5", "Over");
    if (o15 && o15.odds >= 1.16) return { ...o15, verb: `Scendi a ${o15.label}`, kind: "cover" };
  }
  if (mk === "OU3.5" && sel === "Over") {
    const o25 = pickOf("OU2.5", "Over");
    if (o25) return { ...o25, verb: `Scendi a ${o25.label}`, kind: "cover" };
  }
  if (mk === "OU2.5" && sel === "Under") {
    if ((flags.has("high_scoring_env") || (mOu && mOu.Over >= 0.58)) && pickOf("OU2.5", "Over")) {
      const o = pickOf("OU2.5", "Over");
      return { ...o, verb: `Passa a ${o.label}`, kind: "flip" };
    }
    const u35 = pickOf("OU3.5", "Under");
    if (u35 && u35.odds >= 1.16) return { ...u35, verb: `Alza margine a ${u35.label}`, kind: "cover" };
  }
  if (mk === "GGNG" && sel === "GG" && (flags.has("low_scoring_env") || dos?.weather?.adverse)) {
    const o15 = pickOf("OU1.5", "Over");
    if (o15 && o15.odds >= 1.16) return { ...o15, verb: `Più prudente: ${o15.label}`, kind: "cover" };
  }
  return null;
}

/* Consigli su importo in base al saldo e alla probabilita' effettiva della schedina */
function _aiStakeAdvice(stake, bankroll, pEff, totOdds) {
  if (!Number.isFinite(bankroll) || bankroll <= 0) return null;
  const pct = stake > 0 ? (stake / bankroll) * 100 : 0;
  let maxPct = 10;
  if (pEff < 0.18 || totOdds >= 12) maxPct = 2.5;
  else if (pEff < 0.34 || totOdds >= 5.5) maxPct = 5;
  else if (pEff < 0.50 || totOdds >= 2.8) maxPct = 8;

  const rawRec = Math.max(2, Math.min(bankroll * (maxPct / 100), 100));
  const rec = rawRec >= 10 ? Math.max(5, Math.round(rawRec / 5) * 5) : Math.max(2, Math.round(rawRec));
  const tooHigh = stake >= 10 && pct > maxPct * 1.45 && stake > rec + 3;
  return {
    bankroll,
    stake,
    pct: Math.round(pct * 10) / 10,
    maxPct,
    rec,
    tooHigh,
    text: tooHigh
      ? `Stai giocando il ${Math.round(pct)}% del saldo su una quota ${odd(totOdds)}: per questo rischio è più sensato stare intorno a ${rec} €.`
      : stake > 0
        ? `Puntata pari al ${pct < 1 ? "<1" : Math.round(pct)}% del tuo saldo: gestione equilibrata.`
        : "",
  };
}

function analyzeCartAI() {
  if (!CART.length) return null;
  const evMap = new Map((CATALOG?.events || []).map(e => [e.id, e]));
  const legs = [];
  let blindCount = 0, valueCount = 0, dangerCount = 0, warnCount = 0;

  for (let i = 0; i < CART.length; i++) {
    const x = CART[i];
    const ev = evMap.get(x.event_id) || null;
    const dos = DOSSIERS[x.event_id] || null;
    const it = dos?.intel || INTEL.find(r => r.event_id === x.event_id) || null;
    const dec = dos?.decision || null;
    const hasData = Boolean(dos || it || dec);
    if (!hasData) blindCount += 1;

    const intent = _aiLegIntent(x.market, x.selection);
    const pMkt = _aiMarketProb(ev, dos, x.market, x.selection, x.odds);
    const pMod = _aiModelProb(dos, x.market, x.selection);
    const pDav = _aiDavideProb(dec, x.market, x.selection);

    // Media pesata delle fonti disponibili
    let wSum = 0.45, pSum = 0.45 * pMkt;
    let indepW = 0, indepSum = 0;
    if (pMod != null && Number.isFinite(pMod)) { wSum += 0.30; pSum += 0.30 * pMod; indepW += 0.55; indepSum += 0.55 * pMod; }
    if (pDav != null && Number.isFinite(pDav)) { wSum += 0.25; pSum += 0.25 * pDav; indepW += 0.45; indepSum += 0.45 * pDav; }
    const pReal = _aiClamp(pSum / wSum, 0.02, 0.96);
    const pIndep = indepW > 0 ? _aiClamp(indepSum / indepW, 0.02, 0.96) : null;
    const odds = Math.max(1.01, Number(x.odds || 2));
    const edge = pReal * odds - 1;

    const pros = [];
    const cons = []; // { text, sev: 1|2|3 }
    const addPro = text => { if (text) pros.push(text); };
    const addCon = (text, sev = 1) => { if (text) cons.push({ text, sev }); };

    const flags = new Set(dos?.flags || []);
    const avoid = new Set((it?.sconsigliato_su || []).map(s => String(s).trim().toLowerCase()));
    const selLow = String(x.selection || "").trim().toLowerCase();
    const mktSelLow = `${x.market}:${x.selection}`.toLowerCase();

    // 1. Veto notizie esplicito
    if (avoid.has(selLow) || avoid.has(mktSelLow)
      || (intent.side === "1" && (avoid.has("home") || avoid.has("1")))
      || (intent.side === "2" && (avoid.has("away") || avoid.has("2")))) {
      addCon(`Esito ${pickText(x)} sconsigliato dalle ultime notizie`, 3);
    }

    // 2. Assenze orientate al lato o marcatore assente
    const injH = (it?.assenze_casa?.length ? it.assenze_casa : dos?.injuries_home) || [];
    const injA = (it?.assenze_ospite?.length ? it.assenze_ospite : dos?.injuries_away) || [];
    if (intent.isScorer) {
      const injEntries = [...injH, ...injA].map(s => String(s || "").toLowerCase()).filter(Boolean);
      const allInj = injEntries.join(" | ");
      const selParts = selLow.split(/\s+/).filter(p => p.length >= 4);
      const stopWords = new Set(["infortunio", "infortunato", "squalifica", "squalificato", "dubbio", "assente", "out", "indisponibile"]);
      const matched = allInj && (
        allInj.includes(selLow)
        || (selParts.length && allInj.includes(selParts[selParts.length - 1]))
        || injEntries.some(entry => {
          const toks = entry.replace(/[^a-zà-ÿ\s]/gi, " ").split(/\s+/).filter(t => t.length >= 5 && !stopWords.has(t));
          return toks.some(t => selParts.includes(t));
        })
      );
      if (matched) {
        addCon(`${x.selection} risulta tra gli assenti/infortunati!`, 3);
      }
    } else if (intent.side === "1") {
      if (injH.length >= 2) addCon(`${x.home} con ${injH.length} assenze (${injH.slice(0, 2).join(", ")})`, injH.length >= 3 ? 2 : 1);
      if (injA.length >= 2) addPro(`${x.away} rimaneggiata (${injA.length} assenze)`);
    } else if (intent.side === "2") {
      if (injA.length >= 2) addCon(`${x.away} con ${injA.length} assenze (${injA.slice(0, 2).join(", ")})`, injA.length >= 3 ? 2 : 1);
      if (injH.length >= 2) addPro(`${x.home} rimaneggiata (${injH.length} assenze)`);
    } else if (injH.length + injA.length >= 4) {
      addCon(`${injH.length + injA.length} assenze complessive: partita più imprevedibile`, 1);
    }

    // 3. Impatto notizie (casa / gol)
    const ic = Number(it?.impatto_casa || 0);
    const ig = Number(it?.impatto_gol || 0);
    const fid = Number(it?.fiducia || 0);
    if (fid >= 0.45) {
      if (intent.side === "1") {
        if (ic <= -2.5) addCon(`Notizie recenti sfavorevoli per ${x.home}`, 2);
        else if (ic >= 2.5) addPro(`Notizie favorevoli per ${x.home}`);
      } else if (intent.side === "2") {
        if (ic >= 2.5) addCon(`Notizie recenti favorevoli a ${x.home} (contro la tua scelta)`, 2);
        else if (ic <= -2.5) addPro(`Notizie favorevoli per ${x.away}`);
      }
      if (intent.goalDir === "over") {
        if (ig <= -0.18) addCon("Le notizie indicano una gara più chiusa", 1);
        else if (ig >= 0.18) addPro("Le notizie spingono verso una gara da gol");
      } else if (intent.goalDir === "under") {
        if (ig >= 0.18) addCon("Le notizie indicano ritmi alti e possibili gol", 1);
        else if (ig <= -0.18) addPro("Contesto favorevole a pochi gol");
      }
    }

    // 4. Forma, crisi, fatica calendario e tendenza gol
    if (intent.side === "1") {
      if (flags.has("home_crisis") && !flags.has("away_crisis")) addCon(`${x.home} in crisi di forma recente`, 2);
      if (flags.has("home_hot")) addPro(`${x.home} in grande forma`);
      if (flags.has("away_crisis")) addPro(`${x.away} in striscia negativa`);
      if (flags.has("away_hot") && !flags.has("home_hot")) addCon(`${x.away} arriva in ottimo momento`, 1);
      if (flags.has("home_fatigue")) addCon(`${x.home} affaticata dal calendario fitto`, 1);
      if (flags.has("away_fatigue")) addPro(`${x.away} con meno giorni di riposo`);
    } else if (intent.side === "2") {
      if (flags.has("away_crisis") && !flags.has("home_crisis")) addCon(`${x.away} in crisi di forma recente`, 2);
      if (flags.has("away_hot")) addPro(`${x.away} in grande forma`);
      if (flags.has("home_crisis")) addPro(`${x.home} in striscia negativa`);
      if (flags.has("home_hot") && !flags.has("away_hot")) addCon(`${x.home} arriva in ottimo momento`, 1);
      if (flags.has("away_fatigue")) addCon(`${x.away} affaticata dal calendario fitto`, 1);
      if (flags.has("home_fatigue")) addPro(`${x.home} con meno giorni di riposo`);
    }
    if (intent.goalDir === "over") {
      if (flags.has("low_scoring_env") || (flags.has("home_scoring_drought") && flags.has("away_scoring_drought"))) {
        addCon("Entrambe arrivano da partite con pochissimi gol", 2);
      } else if (flags.has("home_scoring_drought") || flags.has("away_scoring_drought")) {
        addCon("Una delle due squadre fatica a trovare il gol", 1);
      }
      if (flags.has("high_scoring_env")) addPro("Entrambe segnano e subiscono molto");
    } else if (intent.goalDir === "under") {
      if (flags.has("high_scoring_env")) addCon("Squadre abituate a partite ricche di gol", 2);
      if (flags.has("low_scoring_env")) addPro("Ritmo gol basso nelle ultime gare");
    }

    // 5. Meteo intelligente
    if (dos?.weather?.adverse) {
      const wTxt = `${dos.weather.icon || "🌧️"} ${dos.weather.label || "Meteo avverso"}`;
      if (intent.goalDir === "under") addPro(`${wTxt}: può favorire pochi gol`);
      else if (intent.goalDir === "over" || intent.isScorer) addCon(`${wTxt} allo stadio: può frenare i gol`, 2);
      else addCon(`${wTxt} allo stadio: partita più imprevedibile`, 1);
    }

    // 6. Analisi di Davide (trappole, rischi, unanimita')
    const chk = dec?.checks;
    if (chk?.trap_prob >= 0.58) {
      addCon('Davide la segnala come "partita trappola"', 2);
    }
    if (intent.side === "1" && chk?.home_risk >= 2.2) addCon(`Davide vede rischi su ${x.home}`, 1);
    if (intent.side === "2" && chk?.away_risk >= 2.2) addCon(`Davide vede rischi su ${x.away}`, 1);
    if (dec?.views && Object.keys(dec.views).length >= 2) {
      const vProbs = Object.values(dec.views).map(v => _aiDavideProb({ probs: v?.probs }, x.market, x.selection)).filter(v => v != null);
      if (vProbs.length >= 2 && vProbs.every(p => p >= 0.55)) {
        addPro("Tutte le analisi di Davide concordano sulla scelta");
      }
    }

    // 7. Movimento quote 1X2
    const mv = dos?.move_1x2;
    if (mv && (intent.side === "1" || intent.side === "2" || intent.side === "X")) {
      const dMove = Number(mv[intent.side] || 0);
      if (dMove >= 3.0) addPro("Quote in discesa a favore della tua giocata");
      else if (dMove <= -3.0) addCon("Le quote si stanno muovendo contro questa scelta", 1);
    }

    // 8. Valore quota vs modelli (solo su quote reali di bookmaker, non stimate)
    const maxSev = cons.reduce((m, c) => Math.max(m, c.sev), 0);
    let isValue = false;
    if (pIndep != null && !x.estimated) {
      if (edge >= 0.06 && maxSev < 3 && pReal >= 0.32) {
        isValue = true;
        addPro(`Quota vantaggiosa rispetto ai modelli (+${Math.round(edge * 100)}% valore)`);
      } else if (pIndep < pMkt - 0.08 && x.market !== "DC") {
        addCon("I modelli la giudicano più rischiosa di quanto dice la quota", 2);
      }
    }
    if (x.estimated) addCon("Quota stimata (non offerta dai bookmaker principali)", 1);

    // 9. Consenso Agenti IA & Community
    const agents = _aiAgentConsensus(x.event_id, x.market, x.selection, dos);
    if (agents.agree.length >= 2) {
      const names = agents.agree.slice(0, 2).map(a => a.bot_name).join(", ");
      addPro(`${agents.agree.length} agenti IA con te (${names}${agents.agree.length > 2 ? "…" : ""})`);
    } else if (agents.agree.length === 1) {
      addPro(`${agents.agree[0].bot_name} ha giocato in questa direzione`);
    }
    if (agents.oppose.length >= 2 && agents.oppose.length > agents.agree.length) {
      const names = agents.oppose.slice(0, 2).map(a => a.bot_name).join(", ");
      addCon(`${agents.oppose.length} agenti IA vanno contro (${names}${agents.oppose.length > 2 ? "…" : ""})`, 1);
    }

    const cns = CONSENSUS[x.event_id];
    let commPct = null;
    if (cns?.total >= 3 && cns.markets?.[x.market]) {
      const mMap = cns.markets[x.market];
      const totM = Object.values(mMap).reduce((a, v) => a + (Number(v) || 0), 0);
      if (totM >= 3 && mMap[x.selection]) commPct = Math.round((100 * mMap[x.selection]) / totM);
    }

    // 10. Classificazione della singola gamba
    const riskPts = cons.reduce((acc, c) => acc + c.sev, 0);
    let status = "solid", icon = "✅", label = "Supportata", cls = "won";
    if (!hasData) {
      status = "blind"; icon = "🔍"; label = "Pochi dati"; cls = "neutral";
    } else if (maxSev >= 3 || riskPts >= 4 || pReal < 0.28) {
      status = "danger"; icon = "🚨"; label = "Rischiosa"; cls = "lost";
      dangerCount += 1;
    } else if (riskPts >= 2 || pReal < 0.45) {
      status = "warn"; icon = "⚠️"; label = "Insidiosa"; cls = "pending";
      warnCount += 1;
    } else if (isValue) {
      status = "value"; icon = "💎"; label = "Buona quota"; cls = "value";
      valueCount += 1;
    }

    const saferAlt = (status === "danger" || status === "warn" || pReal < 0.48)
      ? _aiFindSaferAlt(x, ev, dos, intent, pReal)
      : null;

    legs.push({
      idx: i,
      event_id: x.event_id,
      home: x.home,
      away: x.away,
      league: x.league,
      market: x.market,
      selection: x.selection,
      pick: pickText(x),
      odds,
      hasData,
      pReal,
      pPct: Math.max(1, Math.round(pReal * 100)),
      edge,
      isValue,
      riskPts,
      maxSev,
      status,
      icon,
      label,
      cls,
      pros,
      cons: cons.sort((a, b) => b.sev - a.sev),
      agents,
      commPct,
      saferAlt,
      espn_id: ev?.espn_id || dos?.espn_id || "",
    });
  }

  const probs = legs.map(l => l.pReal);
  const pFull = _aiClamp(probs.reduce((a, p) => a * p, 1), 0.005, 0.96);
  const sysPreset = sysCode && typeof SYS_PRESETS !== "undefined" ? SYS_PRESETS[sysCode] : null;
  const sysProbs = sysPreset && legs.length >= 3 ? _aiSystemProbs(probs, sysPreset) : null;
  const pEff = sysProbs ? sysProbs.pAny : pFull;
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);

  // Individua l'anello debole (quando ci sono 2+ partite, oppure l'unica partita se problematica)
  const sortedWeak = [...legs].sort((a, b) => (b.maxSev - a.maxSev) || (b.riskPts - a.riskPts) || (a.pReal - b.pReal));
  const weakest = sortedWeak[0] || null;

  // Genera suggerimenti pratici 1-click (max 3)
  const actions = [];
  if (weakest && (weakest.status === "danger" || weakest.status === "warn" || (legs.length >= 2 && weakest.pReal < 0.48))) {
    if (weakest.saferAlt) {
      const altEv = evMap.get(weakest.event_id);
      const altDos = DOSSIERS[weakest.event_id] || null;
      const altP = _aiMarketProb(altEv, altDos, weakest.saferAlt.market, weakest.saferAlt.selection, weakest.saferAlt.odds);
      const newFull = pFull / Math.max(0.02, weakest.pReal) * _aiClamp(altP, 0.05, 0.95);
      const gain = Math.round((newFull - pFull) * 100);
      actions.push({
        type: "replace",
        idx: weakest.idx,
        event_id: weakest.event_id,
        market: weakest.saferAlt.market,
        selection: weakest.saferAlt.selection,
        odds: weakest.saferAlt.odds,
        bookmaker: weakest.saferAlt.bookmaker,
        estimated: weakest.saferAlt.estimated,
        label: `${weakest.saferAlt.kind === "flip" ? "⇄" : "🛡️"} ${weakest.home}–${weakest.away}: ${weakest.saferAlt.verb} (@${odd(weakest.saferAlt.odds)})`,
        sub: gain >= 3 && !sysProbs ? `chance → ~${Math.min(95, Math.round(newFull * 100))}%` : "",
      });
    }
    if (legs.length >= 2 && (weakest.maxSev >= 3 || (legs.length >= 3 && weakest.pReal < 0.42))) {
      const withoutP = _aiClamp(pFull / Math.max(0.02, weakest.pReal), 0.01, 0.96);
      const gain = Math.round((withoutP - pFull) * 100);
      if (weakest.maxSev >= 3 || gain >= 8) {
        actions.push({
          type: "remove",
          idx: weakest.idx,
          label: `✂️ Togli ${weakest.home}–${weakest.away}`,
          sub: !sysProbs ? `chance → ~${Math.round(withoutP * 100)}%` : "riduce il rischio",
        });
      }
    }
  }

  // Suggerimento Sistema automatico se multipla da 3..6 con rischio/trappole
  const oneErrSys = { 3: "2/3", 4: "3/4", 5: "4/5", 6: "5/6" }[legs.length];
  if (!sysCode && oneErrSys && typeof SYS_PRESETS !== "undefined" && SYS_PRESETS[oneErrSys]
    && (dangerCount >= 1 || warnCount >= 2 || pFull < 0.28)) {
    const sp = _aiSystemProbs(probs, SYS_PRESETS[oneErrSys]);
    if (sp && sp.pAny - pFull >= 0.14) {
      actions.push({
        type: "system",
        code: oneErrSys,
        label: `📐 Passa a Sistema ${oneErrSys} (1 errore)`,
        sub: `a premio ~${Math.round(sp.pAny * 100)}%`,
      });
    }
  }

  // Controllo puntata vs saldo (mostrato nel blocco dedicato aiStakeHint per evitare bottoni duplicati)
  const stakeNum = Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0);
  const stakeAdvice = ME ? _aiStakeAdvice(stakeNum, Number(ME.bankroll), pEff, totOdds) : null;

  // Verdetto complessivo
  const totalRisk = legs.reduce((a, l) => a + l.riskPts, 0);
  const hasVeto = legs.some(l => l.maxSev >= 3);
  let badge = "Solida", cls = "won";
  if (hasVeto || dangerCount >= 2 || pEff < 0.14 || (!sysProbs && totOdds >= 20)) {
    badge = "Alto rischio"; cls = "lost";
  } else if (dangerCount >= 1 || totalRisk >= 4 || pEff < 0.30 || (!sysProbs && totOdds >= 8)) {
    badge = "Ambiziosa"; cls = "pending";
  } else if (warnCount >= 1 || totalRisk >= 2 || pEff < 0.48 || (!sysProbs && totOdds >= 4)) {
    badge = "Equilibrata"; cls = "pending";
  } else if (blindCount === legs.length) {
    badge = "Al buio"; cls = "neutral";
  }

  // Sintesi compatta di 1 riga
  let summary = "";
  if (hasVeto && weakest) {
    summary = `Allarme su ${weakest.home}–${weakest.away}: ${weakest.cons[0]?.text || "segnale molto negativo"}.`;
  } else if (weakest && legs.length >= 2 && (weakest.status === "danger" || weakest.status === "warn")) {
    const why = weakest.cons[0]?.text || `probabilità stimata ~${weakest.pPct}%`;
    summary = `Anello debole: ${weakest.home}–${weakest.away} (${why}).`;
  } else if (weakest && legs.length === 1 && weakest.cons.length) {
    summary = `${weakest.cons[0].text}.`;
  } else if (blindCount > 0 && blindCount === legs.length) {
    summary = "Nessun dossier IA su queste partite: copertura dati assente.";
  } else if (blindCount > 0) {
    summary = `${blindCount === 1 ? "1 partita" : `${blindCount} partite`} senza dossier IA · il resto è ben supportato.`;
  } else if (valueCount > 0) {
    summary = `Schedina ben bilanciata con ${valueCount === 1 ? "1 quota conveniente" : `${valueCount} quote convenienti`} secondo i modelli.`;
  } else {
    summary = "Tutte le selezioni sono coerenti con modelli, forma e notizie.";
  }

  // Retrocompatibilita' con `warns` (usato anche altrove)
  const warns = legs.flatMap(l => l.cons.slice(0, 2).map(c => `${l.home}–${l.away}: ${c.text}`)).slice(0, 5);

  const res = {
    badge,
    cls,
    probPct: Math.max(1, Math.round(pFull * 100)),
    anyCashPct: sysProbs ? Math.max(1, Math.round(sysProbs.pAny * 100)) : null,
    pEff,
    totOdds,
    summary,
    legs,
    weakest,
    actions: actions.slice(0, 3),
    stakeAdvice,
    blindCount,
    valueCount,
    dangerCount,
    warnCount,
    warns,
  };
  _aiLastSig = _aiCartSignature();
  _aiLastCheck = res;
  return res;
}

/* Applica un suggerimento 1-click dal Check IA */
function applyAiCheckAction(act) {
  if (!act) return;
  if (act.type === "replace") {
    const ev = (CATALOG?.events || []).find(e => e.id === act.event_id);
    const pk = ev?.odds?.[act.market]?.[act.selection];
    if (!ev || !pk) return;
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market: act.market, market_label: (CATALOG.labels || {})[act.market] || act.market, selection: act.selection,
      odds: pk.o, bookmaker: pk.b, estimated: !!pk.e,
    };
    if (act.idx >= 0 && act.idx < CART.length) CART[act.idx] = item;
    slipMsg = { err: false, text: `Aggiornata ${ev.home}–${ev.away} → ${pickText(item)} (@${odd(pk.o)}).` };
    saveCart(); renderEvents(); renderSlipBox();
  } else if (act.type === "remove") {
    if (act.idx >= 0 && act.idx < CART.length) {
      const rem = CART.splice(act.idx, 1)[0];
      slipMsg = { err: false, text: `Rimossa ${rem.home}–${rem.away} dalla schedina.` };
      saveCart(); renderEvents(); renderSlipBox();
    }
  } else if (act.type === "system") {
    sysCode = act.code;
    slipMsg = { err: false, text: `Impostato ${SYS_PRESETS[act.code]?.label || act.code}.` };
    renderSlipBox();
  } else if (act.type === "stake") {
    stakeVal = String(act.amount);
    slipMsg = { err: false, text: `Puntata aggiornata a ${act.amount} €.` };
    renderSlipBox();
  }
}

/* Ponte diretto con Leo: apre la chat e gli chiede una revisione della bozza con i rilievi del Check IA */
function askLeoAboutCart(chk) {
  if (!CART.length) return;
  if (isGuest()) { askSignup("chiedere a Leo di rivedere la tua schedina"); return; }
  const c = chk || analyzeCartAI();
  const kindTxt = sysCode && SYS_PRESETS[sysCode] ? SYS_PRESETS[sysCode].label : CART.length === 1 ? "singola" : `multipla da ${CART.length}`;
  const issues = [];
  if (c?.weakest && (c.weakest.status === "danger" || c.weakest.status === "warn")) {
    const why = c.weakest.cons[0]?.text || `probabilità ~${c.weakest.pPct}%`;
    issues.push(`${c.weakest.home}–${c.weakest.away} (${c.weakest.pick}: ${why})`);
  }
  if (c?.blindCount) issues.push(`${c.blindCount} senza dossier`);
  const prompt = issues.length
    ? `Controlla la mia bozza (${kindTxt}, quota ${odd(c.totOdds)}): il Check IA segnala attenzione su ${issues.join(" e ")}. Cosa ne pensi? Se serve, proponimi una versione migliorata da ricaricare.`
    : `Controlla la mia bozza (${kindTxt}, quota ${odd(c?.totOdds || 1)}): il Check IA la giudica "${c?.badge || "OK"}" (~${c?.anyCashPct ?? c?.probPct ?? "?"}%). Cosa ne pensi e la giocheresti così o cambieresti qualcosa?`;
  switchView("chat");
  if (typeof sendSofiaMsg === "function") sendSofiaMsg(prompt);
}

/* Aggiorna in tempo reale solo l'avviso bankroll/puntata mentre l'utente digita in #bsStake */
function updateAiStakeHint(stakeNum) {
  const box = $("aiStakeHint");
  if (!box || !CART.length || !ME) return;
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  const sig = _aiCartSignature();
  const chk = (_aiLastCheck && _aiLastSig === sig) ? _aiLastCheck : analyzeCartAI();
  if (!chk) return;
  const adv = _aiStakeAdvice(stakeNum, Number(ME.bankroll), chk.pEff, totOdds);
  if (!adv || !adv.text || (!aiCheckExpanded && !adv.tooHigh)) { box.hidden = true; return; }
  box.hidden = false;
  box.className = `ai-stake-hint${adv.tooHigh ? " warn" : ""}`;
  box.innerHTML = `<span>${adv.tooHigh ? "⚠️" : "💶"} ${esc(adv.text)}</span>${adv.tooHigh ? `<button type="button" class="ai-mini-btn" id="aiApplyRecStake">Imposta ${adv.rec} €</button>` : ""}`;
  if ($("aiApplyRecStake")) $("aiApplyRecStake").onclick = () => applyAiCheckAction({ type: "stake", amount: adv.rec });
}

/* Render completo del box Check IA dentro la schedina */
function renderAiCheckHTML(aiCheck) {
  if (!aiCheck) return "";
  const isSys = aiCheck.anyCashPct != null;
  const mainPct = isSys ? aiCheck.anyCashPct : aiCheck.probPct;
  const barCls = aiCheck.cls === "won" ? "won" : aiCheck.cls === "lost" ? "lost" : aiCheck.cls === "neutral" ? "neutral" : "pending";
  const topActions = aiCheck.actions.slice(0, 2);
  const legRows = aiCheck.legs.map(l => {
    const isFocus = aiCheckFocusEid && aiCheckFocusEid === l.event_id;
    const isWeak = aiCheck.legs.length >= 2 && aiCheck.weakest?.event_id === l.event_id && (l.status === "danger" || l.status === "warn");
    const commBit = l.commPct != null ? `<span class="ai-chip">👥 Community ${l.commPct}%</span>` : "";
    const dosBtn = l.hasData ? `<button type="button" class="ai-link-btn" data-ai-dos="${esc(l.event_id)}" data-espn="${esc(l.espn_id)}">Dossier ›</button>` : "";
    return `<div class="ai-leg-card ${l.cls}${isFocus ? " focus" : ""}">
      <div class="ai-leg-top">
        <div class="ai-leg-title">
          <span class="ai-leg-ic" aria-hidden="true">${l.icon}</span>
          <span class="ai-leg-name">${esc(l.home)} – ${esc(l.away)}</span>
          ${isWeak ? `<span class="ai-weak-tag">Anello debole</span>` : ""}
        </div>
        <span class="ai-leg-st ${l.cls}">${esc(l.label)} · ~${l.pPct}%</span>
      </div>
      <div class="ai-leg-pick">
        <span><b>${esc(l.pick)}</b> @ ${odd(l.odds)}</span>
        <span class="ai-leg-meta">${commBit}${dosBtn}</span>
      </div>
      ${l.cons.length ? `<ul class="ai-pts cons">${l.cons.slice(0, 3).map(c => `<li class="sev-${c.sev}">${esc(c.text)}</li>`).join("")}</ul>` : ""}
      ${l.pros.length ? `<ul class="ai-pts pros">${l.pros.slice(0, 3).map(p => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      ${!l.hasData && !l.cons.length && !l.pros.length ? `<div class="help" style="margin:0">Nessun dossier disponibile: campionato non coperto dall'analisi IA.</div>` : ""}
    </div>`;
  }).join("");

  const adv = aiCheck.stakeAdvice;
  const stakeBox = adv && adv.text
    ? `<div id="aiStakeHint" class="ai-stake-hint${adv.tooHigh ? " warn" : ""}">
        <span>${adv.tooHigh ? "⚠️" : "💶"} ${esc(adv.text)}</span>
        ${adv.tooHigh ? `<button type="button" class="ai-mini-btn" id="aiApplyRecStake">Imposta ${adv.rec} €</button>` : ""}
      </div>`
    : `<div id="aiStakeHint" class="ai-stake-hint" hidden></div>`;

  return `<div class="ai-check-box" id="aiCheckBox">
    <div class="ai-check-hd">
      <div class="ai-check-title">
        <span>🚦 Check IA</span>
        <span class="st ${aiCheck.cls}">${esc(aiCheck.badge)}</span>
      </div>
      <button type="button" class="ai-toggle-btn" id="aiCheckToggle" aria-expanded="${aiCheckExpanded}">
        ${aiCheckExpanded ? "Chiudi ▴" : "Dettagli ▾"}
      </button>
    </div>
    <div class="ai-meter-row">
      <div class="ai-meter-labels">
        <span>${isSys ? `A premio <b>~${aiCheck.anyCashPct}%</b> · Pieno ~${aiCheck.probPct}%` : `Probabilità stimata <b>~${aiCheck.probPct}%</b>`}</span>
        <span class="ai-meter-tags">
          ${aiCheck.valueCount ? `<span class="ai-mini-tag val">💎 ${aiCheck.valueCount}</span>` : ""}
          ${aiCheck.blindCount ? `<span class="ai-mini-tag blind">🔍 ${aiCheck.blindCount} al buio</span>` : ""}
        </span>
      </div>
      <div class="ai-meter-track"><div class="ai-meter-fill ${barCls}" style="width:${Math.min(100, Math.max(4, mainPct))}%"></div></div>
    </div>
    <div class="ai-summary">${esc(aiCheck.summary)}</div>
    ${topActions.length ? `<div class="ai-actions">${topActions.map((a, idx) => `<button type="button" class="ai-act-btn" data-ai-act="${idx}">
      <span>${esc(a.label)}</span>${a.sub ? `<small>${esc(a.sub)}</small>` : ""}
    </button>`).join("")}</div>` : ""}
    ${!aiCheckExpanded ? (adv?.tooHigh ? stakeBox : `<div id="aiStakeHint" class="ai-stake-hint" hidden></div>`) : ""}
    ${aiCheckExpanded ? `<div class="ai-details">
      <div class="ai-legs-list">${legRows}</div>
      ${stakeBox}
      <button type="button" class="ai-leo-btn" id="aiAskLeo">💬 Chiedi a Leo di migliorarla</button>
    </div>` : `<button type="button" class="ai-leo-link" id="aiAskLeo">💬 Chiedi un parere a Leo</button>`}
  </div>`;
}

function wireAiCheckBox(aiCheck) {
  if (!aiCheck) return;
  const tog = $("aiCheckToggle");
  if (tog) tog.onclick = () => { aiCheckExpanded = !aiCheckExpanded; aiCheckFocusEid = ""; renderSlipBox(); };
  document.querySelectorAll("[data-ai-act]").forEach(b => {
    b.onclick = () => applyAiCheckAction(aiCheck.actions[+b.dataset.aiAct]);
  });
  document.querySelectorAll("[data-ai-dos]").forEach(b => {
    b.onclick = () => {
      const eid = b.dataset.aiDos;
      const ev = (CATALOG?.events || []).find(e => e.id === eid) || null;
      openMatchModal(eid, b.dataset.espn || "", ev);
    };
  });
  if ($("aiApplyRecStake") && aiCheck.stakeAdvice?.rec) {
    $("aiApplyRecStake").onclick = () => applyAiCheckAction({ type: "stake", amount: aiCheck.stakeAdvice.rec });
  }
  if ($("aiAskLeo")) $("aiAskLeo").onclick = () => askLeoAboutCart(aiCheck);
}
