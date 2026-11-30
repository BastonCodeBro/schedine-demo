import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, installApiLog, jsonFor } from "../_shared/http.ts";

installApiLog("chat-sofia");

const DATA_BASE = "https://bastoncodebro.github.io/schedine-demo/data";
const json = jsonFor();

type CatalogEvent = {
  id: string;
  home: string;
  away: string;
  league: string;
  country: string;
  kickoff: string;
  odds: Record<string, Record<string, { o: number; b: string; e?: boolean }>>;
};

type CtxData = {
  dossiers: Record<string, any>;
  intel: any[];
  slips: any[];
  events: CatalogEvent[];
  labels: Record<string, string>;
};

let cacheCtx: CtxData | null = null;
let cacheAt = 0;

async function loadContext(): Promise<CtxData> {
  if (cacheCtx && Date.now() - cacheAt < 5 * 60_000) return cacheCtx;
  const [dos, intl, slp, cat] = await Promise.all([
    fetch(`${DATA_BASE}/dossiers.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    fetch(`${DATA_BASE}/intel.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    fetch(`${DATA_BASE}/slips.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    fetch(`${DATA_BASE}/events.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  cacheCtx = {
    dossiers: dos && typeof dos === "object" ? dos : {},
    intel: Array.isArray(intl) ? intl : [],
    slips: Array.isArray(slp) ? slp : [],
    events: Array.isArray(cat?.events) ? cat.events : [],
    labels: cat?.labels && typeof cat.labels === "object" ? cat.labels : {},
  };
  cacheAt = Date.now();
  return cacheCtx;
}

function pickLabel(market: string, sel: string): string {
  const m = String(market || "");
  const s = String(sel || "");
  if (m === "1X2" || m === "DC" || m === "GGNG" || m === "PD") return s;
  if (m === "HT1X2") return `${s} 1°T`;
  if (m === "DNB") return `DNB ${s}`;
  let r = m.match(/^(HT)?OU(\d+(?:\.\d+)?)$/);
  if (r) return `${s} ${r[2]}${r[1] ? " 1°T" : ""}`;
  r = m.match(/^([HA])OU(\d+(?:\.\d+)?)$/);
  if (r) return `${r[1] === "H" ? "Casa" : "Ospite"} ${s} ${r[2]}`;
  if (m === "MG") return `Multigol ${s}`;
  if (m === "CS") return `Esatto ${s}`;
  r = m === "COMBO" ? s.match(/^([12X])\+(Over|Under)$/) : null;
  if (r) return `${r[1]} + ${r[2]} 2.5`;
  r = m.match(/^AH([+-]\d+(?:\.\d+)?)$/);
  if (r) {
    const line = parseFloat(r[1]) * (s === "2" ? -1 : 1);
    return `Handicap ${s} (${line > 0 ? `+${line}` : line})`;
  }
  return `${m} ${s}`.trim();
}

function playableEventsMap(ctx: CtxData): Map<string, CatalogEvent> {
  const cutoff = Date.now() + 120_000;
  const map = new Map<string, CatalogEvent>();
  for (const ev of ctx.events) {
    const ms = Date.parse(ev.kickoff);
    if (ev?.id && Number.isFinite(ms) && ms > cutoff && ev.odds) {
      map.set(ev.id, ev);
    }
  }
  return map;
}

function firstOdd(ev: CatalogEvent): { market: string; selection: string; odds: number } | null {
  for (const [m, sels] of [
    ["1X2", ["1", "2", "X"]],
    ["DC", ["1X", "X2"]],
    ["OU2.5", ["Over", "Under"]],
    ["GGNG", ["GG", "NG"]],
  ] as const) {
    for (const s of sels) {
      const o = ev.odds?.[m]?.[s]?.o;
      if (Number.isFinite(o) && o >= 1.15 && o <= 4.5) return { market: m, selection: s, odds: o };
    }
  }
  return null;
}

function validatePicks(rawPicks: any, ctx: CtxData) {
  if (!Array.isArray(rawPicks)) return [];
  const evMap = playableEventsMap(ctx);
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const item of rawPicks.slice(0, 10)) {
    const eid = String(item?.event_id || "").trim();
    const market = String(item?.market || "").trim();
    const selection = String(item?.selection || "").trim();
    if (!eid || seen.has(eid)) continue;
    const ev = evMap.get(eid);
    const pk = ev?.odds?.[market]?.[selection];
    if (!ev || !pk || !Number.isFinite(pk.o) || pk.o <= 1 || pk.o > 500) continue;
    seen.add(eid);
    out.push({
      event_id: ev.id,
      home: ev.home,
      away: ev.away,
      league: ev.league,
      kickoff: ev.kickoff,
      market,
      market_label: ctx.labels[market] || market,
      selection,
      pick_label: pickLabel(market, selection),
      odds: Math.round(pk.o * 100) / 100,
      bookmaker: pk.b,
      estimated: Boolean(pk.e),
      reason: String(item?.reason || "").trim().slice(0, 120),
    });
  }
  return out;
}

function extractInteractionText(resp: any): string {
  const chunks: string[] = [];
  for (const step of resp?.steps || []) {
    if (step?.type === "model_output") {
      for (const blk of step?.content || []) {
        if (blk?.type === "text" && blk?.text) chunks.push(blk.text);
      }
    }
  }
  if (chunks.length) return chunks.join("").trim();
  return resp?.output_text ? String(resp.output_text).trim() : "";
}

// --- Stato condiviso dei modelli (stessa quota Google del giro nel cloud) --------------------------
// Se un modello ha finito la quota del giorno, e' sovraccarico (503) o non risponde in tempo, lo si salta
// per un po' sia qui sia nel cloud, invece di sprecare chiamate e secondi a ogni messaggio.
let __coolClient: any = null;
function coolClient() {
  if (!__coolClient) {
    __coolClient = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  }
  return __coolClient;
}
const localCool = new Map<string, number>(); // memoria dell'istanza calda (ms epoch)

async function loadCooldowns(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const [m, t] of localCool) if (t > Date.now()) out.set(m, t);
  try {
    const { data } = await coolClient().rpc("gemini_cooldowns");
    for (const [m, v] of Object.entries((data || {}) as Record<string, any>)) {
      const t = Number(v?.until || 0) * 1000;
      if (t > Date.now()) out.set(m, Math.max(out.get(m) || 0, t));
    }
  } catch (_e) { /* se Supabase non risponde si prova comunque */ }
  return out;
}

function msToPacificMidnight(): number {
  const now = new Date();
  const la = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const next = new Date(la);
  next.setHours(24, 2, 0, 0);
  return Math.max(10 * 60_000, next.getTime() - la.getTime());
}

function isDailyQuota(errTxt: string): boolean {
  const low = errTxt.toLowerCase();
  return ["perday", "per_day", "per day", "rpd", "limit: 0", "free_tier", "free tier"].some((m) => low.includes(m)) ||
    /retry in \d+h/.test(low);
}

function pauseModel(model: string, ms: number, reason: string) {
  const until = Date.now() + ms;
  localCool.set(model, Math.max(localCool.get(model) || 0, until));
  try {
    const p = coolClient().rpc("report_gemini_cooldown", {
      p_model: model, p_until: new Date(until).toISOString(), p_reason: reason, p_source: "chat-sofia",
    }).then(() => {}, () => {});
    (globalThis as any).EdgeRuntime?.waitUntil?.(p);
  } catch (_e) { /* mai bloccare la risposta */ }
}

function pauseFor(model: string, status: number, errTxt: string) {
  if (status === 429) {
    if (isDailyQuota(errTxt)) pauseModel(model, msToPacificMidnight(), "quota del giorno");
    else pauseModel(model, 2 * 60_000, "troppe richieste al minuto");
  } else if (status === 500 || status === 503) {
    pauseModel(model, 10 * 60_000, "sovraccarico");
  } else if (status === 404) {
    pauseModel(model, 12 * 3600_000, "non disponibile");
  }
}

async function askInteractions(
  apiKey: string,
  model: string,
  prompt: string,
  timeoutMs: number,
): Promise<{ text: string | null; skipFallback: boolean }> {
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model,
        input: prompt,
        generation_config: { thinking_level: "low" },
      }),
    });
    if (!r.ok) {
      const errTxt = (await r.text()).slice(0, 400);
      console.error("chat gemini error (interactions):", model, r.status, errTxt.slice(0, 220));
      pauseFor(model, r.status, errTxt);
      return { text: null, skipFallback: r.status === 503 || r.status === 429 || r.status === 500 };
    }
    const d = await r.json();
    const txt = extractInteractionText(d);
    return { text: txt || null, skipFallback: false };
  } catch (e) {
    console.error("chat gemini exception (interactions):", model, String(e).slice(0, 200));
    if (/timeout|timed out|abort/i.test(String(e))) pauseModel(model, 10 * 60_000, "troppo lento");
    return { text: null, skipFallback: true };
  }
}

async function askGemini(apiKey: string, prompt: string): Promise<{ text: string; model: string } | null> {
  // riserva della chat: i Gemini Flash veloci (Hydrogen resta alle schedine di Sofia; i Gemma sono lenti)
  const models = [
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
  ];
  const cool = await loadCooldowns();
  const started = Date.now();
  const BUDGET = 16_000; // la risposta deve arrivare in tempo utile per chi scrive
  for (const model of models) {
    if ((cool.get(model) || 0) > Date.now()) continue; // in pausa: lo si salta senza chiamarlo
    const left = BUDGET - (Date.now() - started);
    if (left < 4_000) break;
    // i modelli che "pensano" hanno bisogno di qualche secondo in piu'; i piccoli rispondono in fretta
    const timeoutMs = Math.min(left, /3\.8|3\.6/.test(model) ? 8_000 : 6_000);
    if (model.startsWith("gemini-4-")) {
      const inter = await askInteractions(apiKey, model, prompt, timeoutMs);
      if (inter.text) return { text: inter.text, model };
      if (inter.skipFallback) continue;
    }
    try {
      const genCfg: Record<string, unknown> = { maxOutputTokens: 1000 };
      if (!model.startsWith("gemini-4-")) genCfg.temperature = 0.4;
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(Math.min(timeoutMs, BUDGET - (Date.now() - started))),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: genCfg,
          }),
        },
      );
      if (!r.ok) {
        const errTxt = (await r.text()).slice(0, 400);
        console.error("chat gemini error:", model, r.status, errTxt.slice(0, 220));
        pauseFor(model, r.status, errTxt);
        continue;
      }
      const d = await r.json();
      const parts = d?.candidates?.[0]?.content?.parts || [];
      const txt = parts.filter((p: any) => !p.thought).map((p: any) => p.text || "").join("").trim();
      if (txt) return { text: txt, model };
    } catch (e) {
      console.error("chat gemini exception:", model, String(e).slice(0, 200));
      if (/timeout|timed out|abort/i.test(String(e))) pauseModel(model, 10 * 60_000, "troppo lento");
      continue;
    }
  }
  return null;
}

// --- Capire cosa chiede la persona: squadre, campionati, giocatori, mercati, giorno ---------------
const norm = (t: string) =>
  String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();

const STOP = new Set(("che per una uno con del della delle dei degli nel nella sul sulla tra fra come cosa quale quali " +
  "partita partite gioco giocare gioca giocata giocate oggi domani dopodomani stasera stanotte settimana weekend quota " +
  "quote consiglio consigli consigliami schedina schedine multipla singola doppia tripla sofia ciao grazie favore vorrei " +
  "voglio fammi dammi puoi potresti migliore migliori sicura sicure marcatore marcatori segna segnano segnera gol goal " +
  "over under primo tempo risultato esatto handicap multigol campionato lega coppa squadra squadre vince vincente " +
  "vittoria pareggio sono tutte tutti anche solo piu meno alta bassa bassi alti mia mio tua tuo chi contro casa " +
  "trasferta ospite partenza secondo sopra oltre almeno minimo minima totale circa intorno selezioni selezione eventi " +
  "pronostici pronostico giocate esiti league premier liga serie").split(" "));

// nomi italiani o abbreviati -> come li scrive ESPN
const ALIAS: Record<string, string> = {
  juve: "juventus", inter: "internazionale", psg: "paris saint germain", barca: "barcelona", siviglia: "sevilla",
  atletico: "atletico madrid", bayern: "bayern munich", lipsia: "leipzig", colonia: "cologne", francoforte: "frankfurt",
  spurs: "tottenham", lisbona: "sporting", gladbach: "monchengladbach", stoccarda: "stuttgart", friburgo: "freiburg",
  magonza: "mainz", brema: "werder bremen", amburgo: "hamburg", maiorca: "mallorca", betis: "real betis",
  city: "manchester city", united: "manchester united", wolfsburgo: "wolfsburg", leverkusen: "leverkusen",
};
const LEAGUE_WORDS: Record<string, string[]> = {
  "serie a": ["italian serie a"], "serie b": ["italian serie b"], "coppa italia": ["coppa italia"],
  "premier": ["english premier league"], "championship": ["english league championship"],
  "liga": ["spanish laliga"], "laliga": ["spanish laliga"], "bundesliga": ["german bundesliga"],
  "ligue 1": ["french ligue 1"], "eredivisie": ["dutch eredivisie"], "champions": ["uefa champions league"],
  "europa league": ["uefa europa league"], "conference": ["uefa europa conference league"],
  "brasile": ["brazil"], "brasiliano": ["brazil"], "argentina": ["argentin"], "mls": ["mls"], "messico": ["mexican"],
  "portogallo": ["portuguese"], "olanda": ["dutch"], "turchia": ["turkish"], "scozia": ["scottish"],
  "spagna": ["spanish"], "inghilterra": ["english"], "germania": ["german"], "francia": ["french"], "italia": ["italian"],
  "belgio": ["belgian"], "austria": ["austrian"], "svizzera": ["swiss"], "grecia": ["greek"], "giappone": ["japanese"],
  "saudita": ["saudi"], "femminile": ["women"], "donne": ["women"], "nazionali": ["fifa", "uefa nations", "friendly"],
};

const MARKET_HINTS: Array<[RegExp, string[]]> = [
  [/marcator|segna|segnera|goleador|bomber|rete di|in gol/, ["SCORER"]],
  [/esatt/, ["CS"]],
  [/primo tempo|\b1 ?t\b|intervallo|\bht\b|parziale/, ["HT1X2", "HTOU0.5", "HTOU1.5"]],
  [/handicap|\bah\b/, ["AH-0.5", "AH+0.5", "AH-1.5", "AH+1.5", "AH-2.5", "AH+2.5"]],
  [/multigol|multi gol/, ["MG"]],
  [/\bpari\b|dispari/, ["PD"]],
  [/combo/, ["COMBO"]],
  [/draw no bet|\bdnb\b|rimborso/, ["DNB"]],
  [/doppia chance|\b1x\b|\bx2\b/, ["DC"]],
  [/gol (della )?casa|gol (dell )?ospite|segna (la )?(squadra|casa|ospite)/, ["HOU0.5", "HOU1.5", "AOU0.5", "AOU1.5"]],
  [/over|under|gol totali|tanti gol|pochi gol/, ["OU1.5", "OU2.5", "OU3.5", "OU4.5"]],
  [/\bgoal\b|\bgg\b|\bng\b|entrambe|no goal/, ["GGNG"]],
];
const BASE_MKTS = ["1X2", "DC", "OU2.5", "GGNG", "MG", "COMBO"];

type Wish = {
  tokens: string[]; leagues: string[]; markets: string[]; day: number | null;
  target: number | null;   // quota totale chiesta ("quota 100")
  count: number | null;    // numero di selezioni chiesto ("5 partite", "singola", "tripla")
  minLeg: number | null;   // quota minima di ogni selezione ("quote sopra 1.5")
  strict: boolean;         // "solo marcatori", "solo over": niente altri mercati
  wantsSlip: boolean;      // chiede davvero una schedina
};

const NUM_WORDS: Record<string, number> = {
  una: 1, uno: 1, un: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10,
  undici: 11, dodici: 12,
};
const numOf = (t: string) => (NUM_WORDS[t] ?? Number(t));

function readTarget(message: string): number | null {
  const s = String(message || "").toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  const pats = [
    /\bquot(?:a|ata|ona)\b\s*(?:totale|complessiva|finale)?\s*(?:di|da|a|del|sui|sul|sugli|attorno a|intorno a|intorno al|vicin[ao] a|circa|sopra|oltre|almeno|minim[ao]|tipo|pari a|~|≈|=|:|x)?\s*(?:~|circa\s*)?(\d+(?:\.\d+)?)/,
    /(\d+(?:\.\d+)?)\s*(?:di\s+)?quota\b/,
    /\bquote\s+total[ei]\s*(?:di|da|a)?\s*(\d+(?:\.\d+)?)/,
    /(?:^|\s)@\s?(\d+(?:\.\d+)?)\b/,
    /\b(?:vincere|moltiplicare|far diventare)\s+(?:x|per)\s?(\d+(?:\.\d+)?)/,
  ];
  for (const re of pats) {
    const m = s.match(re);
    if (m) {
      const v = Number(m[1]);
      if (Number.isFinite(v) && v >= 1.2 && v <= 100000) return v;
    }
  }
  return null;
}

const COUNT_WORD = "(\\d{1,2}|una|uno|un|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici)";
const COUNT_RE_1 = new RegExp(`\\b${COUNT_WORD}\\s+(?:partit[ae]|selezion[ei]|event[oi]|match|gar[ae]|pronostic[oi]|giocat[ae]|esit[oi]|marcator[ei]|squadr[ae]|leg)\\b`);
const COUNT_RE_2 = new RegExp(`\\b(?:multipla|schedina|bolletta|combinata)\\s+(?:da|di|con)\\s+${COUNT_WORD}\\b(?!\\s*(?:€|euro|eur\\b|di quota))`);

function readCount(message: string): number | null {
  const t = String(message || "").toLowerCase();
  if (/\bsingol[ae]\b/.test(t)) return 1;
  const m = t.match(COUNT_RE_1) || t.match(COUNT_RE_2);
  if (m) {
    const n = numOf(m[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 12) return n;
  }
  if (/\bdoppia\b(?!\s*chance)/.test(t)) return 2;
  if (/\btripla\b/.test(t)) return 3;
  return null;
}

function readMinLeg(message: string): number | null {
  const s = String(message || "").toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  const m = s.match(/\bquote\s+(?:singole\s+)?(?:sopra|oltre|almeno|minim[ae]|da|superiori a|maggiori di)\s*(?:a\s*|di\s*)?(\d+(?:\.\d+)?)/);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v >= 1.01 && v <= 20 ? v : null;
}

function readWish(message: string): Wish {
  const raw = norm(message);
  const markets: string[] = [];
  for (const [re, ms] of MARKET_HINTS) if (re.test(raw)) for (const m of ms) if (!markets.includes(m)) markets.push(m);
  for (const m of [...raw.matchAll(/(over|under) ?(\d)[ .,]?5/g)].reverse()) {
    const k = `OU${m[2]}.5`;
    if (markets.includes(k)) markets.splice(markets.indexOf(k), 1);
    markets.unshift(k); // la linea chiesta per prima
  }
  const leagues: string[] = [];
  for (const [w, ls] of Object.entries(LEAGUE_WORDS)) if (new RegExp(`\\b${w}\\b`).test(raw)) leagues.push(...ls);
  const tokens = raw.split(" ").filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d/.test(w)).map((w) => ALIAS[w] || w);
  const day = /dopodomani/.test(raw) ? 2 : /\boggi\b|stasera|stanotte/.test(raw) ? 0 : /\bdomani\b/.test(raw) ? 1 : null;
  const target = readTarget(message);
  const count = readCount(message);
  const minLeg = readMinLeg(message);
  const strict = /\bsolo\b|\bsoltanto\b|\bunicamente\b/.test(raw) && markets.length > 0;
  const wantsSlip = target !== null || count !== null ||
    /schedin|multipl|bollett|consigli|propon|cosa gioc|da giocare|pronostic|singol|tripla|\bdoppia\b(?! chance)|combinat|marcator/.test(raw);
  return { tokens, leagues, markets, day, target, count, minLeg, strict, wantsSlip };
}

function romeDayOffset(iso: string): number {
  const fmt = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/Rome" });
  return Math.round((Date.parse(fmt(new Date(iso))) - Date.parse(fmt(new Date()))) / 86400_000);
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function wishScore(ev: CatalogEvent, w: Wish): number {
  if (w.day !== null && romeDayOffset(ev.kickoff) !== w.day) return 0;
  const teams = ` ${norm(ev.home)} ${norm(ev.away)} `;
  const lg = norm(`${ev.league} ${ev.country}`);
  const players = Object.keys(ev.odds?.SCORER || {}).map(norm);
  let sc = 0;
  for (const t of w.tokens) {
    if (t.includes(" ") ? teams.includes(` ${t}`) : new RegExp(`\\b${esc(t)}`).test(teams)) sc += 3;
    else if (players.some((p) => p.split(" ").some((x) => x.length >= 4 && x === t))) sc += 3;
    else if (t.length >= 4 && new RegExp(`\\b${esc(t)}`).test(lg)) sc += 1;
  }
  // nomi di piu' parole scritti per intero ("real madrid", "manchester city") contano molto di piu'
  for (let k = 0; k + 1 < w.tokens.length; k++) {
    if (teams.includes(` ${w.tokens[k]} ${w.tokens[k + 1]}`)) sc += 5;
  }
  for (const l of w.leagues) if (lg.includes(l)) sc += 1.5;
  return sc;
}

function optionsFor(ev: CatalogEvent, markets: string[], max: number, wantPlayer: string[] = []): string[] {
  const opts: string[] = [];
  for (const m of markets) {
    const mOdds = ev.odds?.[m];
    if (!mOdds) continue;
    let entries = Object.entries(mOdds).filter(([, v]) => v && Number.isFinite(v.o) && v.o >= 1.05 && v.o <= 26);
    if (m === "SCORER") {
      const hit = (n: string) => (wantPlayer.some((t) => norm(n).split(" ").includes(t)) ? 0 : 1);
      entries.sort((a, b) => hit(a[0]) - hit(b[0]) || a[1].o - b[1].o);
      entries = entries.slice(0, 8);
    }
    for (const [sel, v] of entries) opts.push(`${m}:${sel}@${v.o.toFixed(2)}${v.e ? "~" : ""}`);
  }
  return opts.slice(0, max);
}

function askedEvents(ctx: CtxData, w: Wish, limit = 12): CatalogEvent[] {
  const evMap = playableEventsMap(ctx);
  const scored = [...evMap.values()].map((ev) => ({ ev, s: wishScore(ev, w) })).filter((x) => x.s > 0);
  if (!scored.length) return [];
  const best = Math.max(...scored.map((x) => x.s));
  // una squadra o un giocatore nominati valgono piu' di un campionato: si tengono le partite piu' vicine al meglio
  return scored.filter((x) => x.s >= Math.max(1, best * 0.6))
    .sort((a, b) => b.s - a.s || Date.parse(a.ev.kickoff) - Date.parse(b.ev.kickoff)).slice(0, limit).map((x) => x.ev);
}

function buildMatchMenu(ctx: CtxData, w: Wish, cart: any[], activeId: string, extraIds: string[] = []): { text: string; asked: number } {
  const evMap = playableEventsMap(ctx);
  const intelByEv = new Map<string, any>();
  for (const r of ctx.intel) if (r?.event_id) intelByEv.set(r.event_id, r);
  const asked = askedEvents(ctx, w);
  const askedIds = new Set(asked.map((e) => e.id));
  const pinned = [...new Set([...cart.map((c: any) => String(c.event_id || "")), activeId, ...extraIds])]
    .filter((id) => id && evMap.has(id) && !askedIds.has(id)).map((id) => evMap.get(id)!);
  const pinnedIds = new Set(pinned.map((e) => e.id));
  const dayOk = (ev: CatalogEvent) => w.day === null || romeDayOffset(ev.kickoff) === w.day;
  const rest = [...evMap.values()].filter((ev) => !askedIds.has(ev.id) && !pinnedIds.has(ev.id) && dayOk(ev)).sort((a, b) => {
    const ai = (intelByEv.has(a.id) ? 2 : 0) + (ctx.dossiers[a.id] ? 1 : 0);
    const bi = (intelByEv.has(b.id) ? 2 : 0) + (ctx.dossiers[b.id] ? 1 : 0);
    return bi - ai || Date.parse(a.kickoff) - Date.parse(b.kickoff);
  }).slice(0, Math.max(6, 20 - asked.length - pinned.length));
  const wantMk = w.markets.length ? [...w.markets, ...BASE_MKTS.filter((m) => !w.markets.includes(m))] : BASE_MKTS;
  const row = (ev: CatalogEvent, tag: string, rich: boolean) => {
    const it = intelByEv.get(ev.id) || ctx.dossiers[ev.id]?.intel;
    const ass = [...(it?.assenze_casa || []), ...(it?.assenze_ospite || [])].slice(0, 3).join(", ");
    const sint = it?.sintesi ? ` | ${String(it.sintesi).slice(0, rich ? 180 : 110)}` : "";
    const when = new Date(ev.kickoff).toLocaleString("it-IT", {
      timeZone: "Europe/Rome", weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    const opts = optionsFor(ev, rich ? wantMk : BASE_MKTS, rich ? 40 : 10, w.tokens);
    return `${tag}id=${ev.id} | ${ev.home} - ${ev.away} (${ev.league}, ${when})${sint}${ass ? ` | assenti: ${ass}` : ""} | quote: ${opts.join(", ")}`;
  };
  const lines = [
    ...asked.map((ev) => row(ev, "RICHIESTA ", true)),
    ...pinned.map((ev) => row(ev, "BOZZA/APERTA ", true)),
    ...rest.map((ev) => row(ev, "", false)),
  ];
  return { text: lines.join("\n"), asked: asked.length };
}

// --- Costruire una schedina che rispetta QUOTA TOTALE e NUMERO di selezioni chiesti ---------------
// Il modello IA a volte "dimentica" di moltiplicare le quote: qui si calcola (e si corregge) in modo esatto.
const SOLVER_MKTS = ["1X2", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG", "DNB", "MG", "COMBO", "HT1X2", "HTOU0.5", "HTOU1.5",
  "HOU0.5", "AOU0.5", "HOU1.5", "AOU1.5"];
type Opt = { market: string; selection: string; odds: number; est: boolean };
type Leg = { ev: CatalogEvent; opt: Opt };

function eventOptions(ev: CatalogEvent, markets: string[], minO: number, maxO: number): Opt[] {
  const out: Opt[] = [];
  for (const m of markets) {
    for (const [sel, v] of Object.entries(ev.odds?.[m] || {})) {
      if (!v || !Number.isFinite(v.o) || v.o < minO || v.o > maxO || sel === "Altro") continue;
      out.push({ market: m, selection: sel, odds: v.o, est: Boolean(v.e) });
    }
  }
  return out;
}

function defaultCount(target: number): number {
  if (target <= 1.9) return 1;
  return Math.max(1, Math.min(10, Math.round(Math.log(target) / Math.log(1.9))));
}

const withinTarget = (tot: number, target: number) => Math.abs(Math.log(tot / target)) <= Math.log(target >= 20 ? 1.12 : 1.08);

function solveSlip(pool: CatalogEvent[], must: Set<string>, target: number, n: number, markets: string[],
  preferMk: string[], minLeg: number | null, fixed: Map<string, Opt> = new Map()): Leg[] {
  const g = Math.pow(target, 1 / n);
  const lnT = Math.log(target), lnG = Math.log(g);
  const minO = Math.max(1.08, minLeg || 0);
  const maxO = Math.max(3.2, Math.min(60, g * 3.5));
  const prefer = new Set(preferMk);
  const CORE = new Set(["1X2", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG", "DNB", "SCORER"]);
  const pen = (o: Opt) => (o.est ? 0.06 : 0) + (prefer.size && !prefer.has(o.market) ? 0.25 : 0) +
    (!prefer.has(o.market) && !CORE.has(o.market) ? 0.1 : 0);
  type Cand = { ev: CatalogEvent; opts: Opt[]; score: number; must: boolean };
  const cands: Cand[] = [];
  pool.forEach((ev, rank) => {
    const opts = fixed.has(ev.id) ? [fixed.get(ev.id)!] : eventOptions(ev, markets, minO, maxO);
    if (!opts.length) return;
    const near = Math.min(...opts.map((o) => Math.abs(Math.log(o.odds) - lnG) + pen(o)));
    cands.push({ ev, opts, score: near + rank * 0.015, must: must.has(ev.id) });
  });
  const chosen = [...cands.filter((c) => c.must), ...cands.filter((c) => !c.must).sort((a, b) => a.score - b.score)].slice(0, n);
  if (!chosen.length) return [];
  const pick = chosen.map((c) => c.opts.reduce((best, o) =>
    Math.abs(Math.log(o.odds) - lnG) + pen(o) < Math.abs(Math.log(best.odds) - lnG) + pen(best) ? o : best));
  const lnTot = () => pick.reduce((a, o) => a + Math.log(o.odds), 0);
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let i = 0; i < chosen.length; i++) {
      const rest = lnTot() - Math.log(pick[i].odds);
      let best = pick[i], bestCost = Infinity;
      for (const o of chosen[i].opts) {
        const cost = Math.abs(rest + Math.log(o.odds) - lnT) + 0.1 * Math.abs(Math.log(o.odds) - lnG) + pen(o) * 0.5;
        if (cost < bestCost - 1e-9) { bestCost = cost; best = o; }
      }
      if (best !== pick[i]) { pick[i] = best; changed = true; }
    }
    if (!changed) break;
  }
  return chosen.map((c, i) => ({ ev: c.ev, opt: pick[i] }));
}

function legsToPicks(legs: Leg[], ctx: CtxData, reasons: Map<string, string>) {
  const intelByEv = new Map<string, any>();
  for (const r of ctx.intel) if (r?.event_id) intelByEv.set(r.event_id, r);
  return legs.map(({ ev, opt }) => {
    const info = ev.odds[opt.market][opt.selection];
    const it = intelByEv.get(ev.id) || ctx.dossiers[ev.id]?.intel;
    return {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, kickoff: ev.kickoff,
      market: opt.market, market_label: ctx.labels[opt.market] || opt.market, selection: opt.selection,
      pick_label: pickLabel(opt.market, opt.selection), odds: Math.round(info.o * 100) / 100,
      bookmaker: info.b, estimated: Boolean(info.e),
      reason: String(reasons.get(ev.id) || it?.sintesi || "quota in linea con i numeri della partita").slice(0, 120),
    };
  });
}

const totalOf = (picks: any[]) => picks.reduce((a, p) => a * (Number(p.odds) || 1), 1);

function slipText(intro: string, picks: any[]): string {
  const lines = picks.map((p) =>
    `• **${p.home} – ${p.away}** → **${p.pick_label}** @${Number(p.odds).toFixed(2)}${p.estimated ? " (quota stimata)" : ""}: ${p.reason}`);
  return `${intro}\n${lines.join("\n")}\nQuota totale: **${totalOf(picks).toFixed(2)}** (solo euro virtuali).`;
}

/** Partite candidate per la richiesta, nell'ordine in cui conviene usarle. */
function candidatePool(ctx: CtxData, w: Wish, anchorIds: string[]): { pool: CatalogEvent[]; must: Set<string>; matched: boolean } {
  const evMap = playableEventsMap(ctx);
  const intelIds = new Set(ctx.intel.map((r) => r.event_id));
  const dayOk = (ev: CatalogEvent) => w.day === null || romeDayOffset(ev.kickoff) === w.day;
  const realOdds = (ev: CatalogEvent) => Object.values(ev.odds?.["1X2"] || {}).some((v) => v && !v.e);
  const named = w.tokens.length > 0 || w.leagues.length > 0;
  const asked = named ? askedEvents(ctx, w, 40) : [];
  const anchors = anchorIds.map((id) => evMap.get(id)).filter(Boolean) as CatalogEvent[];
  const seen = new Set<string>();
  const pool: CatalogEvent[] = [];
  const push = (ev: CatalogEvent) => { if (!seen.has(ev.id)) { seen.add(ev.id); pool.push(ev); } };
  anchors.forEach(push);
  asked.forEach(push);
  const soon = Date.now() + 72 * 3600_000;
  [...evMap.values()].filter(dayOk).sort((a, b) =>
    Number(Date.parse(b.kickoff) < soon) - Number(Date.parse(a.kickoff) < soon) ||
    Number(intelIds.has(b.id)) - Number(intelIds.has(a.id)) || Number(realOdds(b)) - Number(realOdds(a)) ||
    Date.parse(a.kickoff) - Date.parse(b.kickoff)).forEach(push);
  // le squadre nominate entrano per forza; un campionato nominato restringe il campo ma non obbliga ogni partita
  const noLg = { ...w, leagues: [] };
  const teamAsked = w.tokens.length ? askedEvents(ctx, noLg, 12).filter((ev) => wishScore(ev, noLg) >= 3) : [];
  const must = new Set<string>([...anchors.map((e) => e.id), ...teamAsked.map((e) => e.id)]);
  if (w.leagues.length && !teamAsked.length) {
    const inLeague = pool.filter((ev) => w.leagues.some((l) => norm(`${ev.league} ${ev.country}`).includes(l)));
    if (inLeague.length) return { pool: inLeague, must, matched: true };
  }
  return { pool, must, matched: !named || asked.length > 0 };
}

function buildTargetSlip(ctx: CtxData, w: Wish, anchorIds: string[], reasons: Map<string, string>, fixed = new Map<string, Opt>()) {
  const target = w.target || 3;
  const n = w.count || defaultCount(target);
  const { pool, must, matched } = candidatePool(ctx, w, anchorIds);
  // prima solo con i mercati chiesti (es. "2 marcatori"); se non bastano le partite, si allarga agli altri
  let legs = w.markets.length ? solveSlip(pool, must, target, n, w.markets, w.markets, w.minLeg, fixed) : [];
  if (legs.length < n && !w.strict) {
    legs = solveSlip(pool, must, target, n, [...new Set([...w.markets, ...SOLVER_MKTS])], w.markets, w.minLeg, fixed);
  }
  return { picks: legsToPicks(legs, ctx, reasons), matched, n };
}

function localFallbackReply(message: string, ctx: CtxData, cart: any[], w: Wish): { reply: string; picks: any[] } {
  const q = message.toLowerCase();
  if (cart.length && /bozza|pensi|analiz|mia schedina|valuta/.test(q)) {
    const notes: string[] = [];
    for (const c of cart.slice(0, 6)) {
      const dos = ctx.dossiers[c.event_id];
      const it = dos?.intel || ctx.intel.find((x) => x.event_id === c.event_id);
      const warns: string[] = [];
      if (dos?.decision?.checks?.trap_prob >= 0.58) warns.push("possibile partita trappola");
      if ((it?.assenze_casa?.length || 0) + (it?.assenze_ospite?.length || 0) >= 2) warns.push("diverse assenze");
      if (dos?.weather?.adverse) warns.push(`meteo avverso (${dos.weather.label})`);
      notes.push(`• ${c.home} – ${c.away} (${pickLabel(c.market, c.selection)} @${c.odds}): ${warns.length ? "attenzione a " + warns.join(", ") : "scelta coerente con il dossier"}.`);
    }
    return { reply: `Ho controllato la tua bozza (${cart.length} selezioni):\n${notes.join("\n")}\n\nRicorda: qui si gioca solo con euro virtuali!`, picks: [] };
  }
  const wish = { ...w, target: w.target || (w.count ? Math.pow(1.8, w.count) : 3.2) };
  const res = buildTargetSlip(ctx, wish, [], new Map());
  if (!res.picks.length) {
    return { reply: "Al momento non ci sono abbastanza quote aperte in palinsesto per comporre una schedina: riprova dopo il prossimo aggiornamento!", picks: [] };
  }
  const intro = !res.matched
    ? "Non trovo in palinsesto partite che corrispondono alla tua richiesta: ecco l'alternativa più vicina."
    : w.target ? `Ecco una schedina a quota ~${w.target} con ${res.picks.length} ${res.picks.length === 1 ? "selezione" : "selezioni"}:` : "Ecco una proposta:";
  return { reply: slipText(intro, res.picks), picks: res.picks };
}

// --- OpenRouter: il miglior modello gratuito del momento, solo per la chat --------------------------
const OR_PREFERRED = ["ernie-5.5", "nemotron-3.5-super", "deepseek-v4", "deepseek-r2", "deepseek-r1", "deepseek-v3", "kimi-k2", "qwen3.5", "qwen3-235b",
  "gpt-oss-120b", "ernie-5.5", "glm-5", "glm-4", "llama-4-maverick", "nemotron-3.5-super", "gemma-4-31b", "mistral-medium",
  "llama-3.3-70b", "gemma-4-26b"];
const OR_SKIP = ["coder", "particle", "flint", "lfm", "nano", "lightning", "tiny", "mini", "1.7b", "3b", "guard", "vl:free-only"];
const OR_FALLBACK = ["nvidia/nemotron-3-ultra-550b-a55b:free", "baidu/ernie-5.5-flash-preview:free", "google/gemma-4-31b-it:free"];
let orModelsCache: { at: number; list: string[] } | null = null;

async function openRouterModels(): Promise<string[]> {
  if (orModelsCache && Date.now() - orModelsCache.at < 6 * 3600_000) return orModelsCache.list;
  let list: string[] = [];
  try {
    const r = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const rows = ((await r.json())?.data || []) as any[];
      const ranked: Array<[number, number, string]> = [];
      for (const m of rows) {
        const id = String(m?.id || "");
        const low = id.toLowerCase();
        if (!low.endsWith(":free") || OR_SKIP.some((k) => low.includes(k))) continue;
        if (!((m?.architecture?.output_modalities || ["text"]) as string[]).includes("text")) continue;
        const pref = OR_PREFERRED.findIndex((k) => low.includes(k));
        if (pref < 0) continue; // modelli sconosciuti: meglio restare su quelli affidabili
        ranked.push([pref, -Number(m?.created || 0), id]);
      }
      list = ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]).slice(0, 4);
    }
  } catch (_e) { /* elenco non raggiungibile: si usano i nomi noti */ }
  if (!list.length) list = OR_FALLBACK;
  orModelsCache = { at: Date.now(), list };
  return list;
}

let orKeyCache: { at: number; key: string } | null = null;
async function openRouterKey(): Promise<string> {
  const env = (Deno.env.get("OPENROUTER_API_KEY") || "").trim().replace(/^["']|["']$/g, "");
  if (env) return env;
  if (orKeyCache && Date.now() - orKeyCache.at < 10 * 60_000) return orKeyCache.key;
  let key = "";
  try {
    const { data } = await coolClient().rpc("get_llm_key", { p_provider: "openrouter" });
    key = typeof data === "string" ? data.trim() : "";
  } catch (_e) { /* niente chiave: si passa a Gemini */ }
  orKeyCache = { at: Date.now(), key };
  return key;
}

function msToUtcMidnight(): number {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 2);
  return Math.max(10 * 60_000, next - now.getTime());
}

type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

async function askOpenRouter(messages: ChatMsg[], budgetMs: number): Promise<{ text: string; model: string } | null> {
  const key = await openRouterKey();
  if (!key) return null;
  const cool = await loadCooldowns();
  if ((cool.get("openrouter") || 0) > Date.now()) return null; // quota gratuita del giorno finita
  const started = Date.now();
  const models = await openRouterModels();
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const tag = `or:${model}`.slice(0, 80);
    if ((cool.get(tag) || 0) > Date.now()) continue;
    const left = budgetMs - (Date.now() - started);
    if (left < 5000) break;
    try {
      const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal: AbortSignal.timeout(Math.min(left, 10_000)),
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`,
          "HTTP-Referer": "https://bastoncodebro.github.io/schedine-demo/",
          "X-Title": "CombiBet",
        },
        body: JSON.stringify({
          model, messages, max_tokens: 2000, temperature: 0.3,
          reasoning: { effort: "low", exclude: true },
        }),
      });
      if (!r.ok) {
        const errTxt = (await r.text()).slice(0, 400);
        console.error("chat openrouter error:", model, r.status, errTxt.slice(0, 220));
        if (r.status === 429 && /per-day|per day|daily|free-models-per-day/i.test(errTxt)) {
          pauseModel("openrouter", msToUtcMidnight(), "quota gratuita del giorno");
          return null;
        }
        if (r.status === 429) pauseModel(tag, 2 * 60_000, "troppe richieste al minuto");
        else if (r.status >= 500) pauseModel(tag, 10 * 60_000, "sovraccarico");
        else if (r.status === 404 || r.status === 400) pauseModel(tag, 6 * 3600_000, "non disponibile");
        else if (r.status === 401 || r.status === 402) { orKeyCache = null; return null; }
        continue;
      }
      const d = await r.json();
      const txt = d?.choices?.[0]?.message?.content;
      const text = typeof txt === "string" ? txt.trim() : Array.isArray(txt) ? txt.map((p: any) => p?.text || "").join("").trim() : "";
      if (text) return { text, model: `openrouter:${model}` };
    } catch (e) {
      console.error("chat openrouter exception:", model, String(e).slice(0, 200));
      if (/timeout|timed out|abort/i.test(String(e))) pauseModel(tag, 10 * 60_000, "troppo lento");
    }
  }
  return null;
}

// --- Chat veloce: il modello piu' intelligente tra quelli che rispondono in pochi secondi -----------------------
// Misurati il 30/11/2026 con una domanda grande come quella vera (~2300 token, scripts/check_chat_speed.py):
// ERNIE 5.5 Flash su OpenRouter (intelligenza 31, 5 s) e Qwen 3.8 27B su Groq (20, 1,3 s). Partono insieme:
// se ERNIE risponde entro FAST_SMART_MS vince lui, altrimenti la risposta di Qwen e' gia' pronta.
// I modelli NVIDIA (30-40 s) e Nemotron 3 Ultra (30 s) sono troppo lenti per una chat.
const FAST_SMART_RE = /ernie-5\.5-flash/;
const FAST_SMART_DEFAULT = "baidu/ernie-5.5-flash-preview:free";
const FAST_QUICK = "qwen/qwen3.8-27b";
const FAST_SMART_MS = 9_000;
const FAST_QUICK_MS = 8_000;

let gqKeyCache: { at: number; key: string } | null = null;
async function groqKey(): Promise<string> {
  const env = (Deno.env.get("GROQ_API_KEY") || "").trim().replace(/^["']|["']$/g, "");
  if (env) return env;
  if (gqKeyCache && Date.now() - gqKeyCache.at < 10 * 60_000) return gqKeyCache.key;
  let key = "";
  try {
    const { data } = await coolClient().rpc("get_llm_key", { p_provider: "groq" });
    key = typeof data === "string" ? data.trim() : "";
  } catch (_e) { /* niente chiave Groq */ }
  gqKeyCache = { at: Date.now(), key };
  return key;
}

let orFreeCache: { at: number; ids: string[] } | null = null;
async function fastSmartModel(): Promise<string> {
  if (!orFreeCache || Date.now() - orFreeCache.at > 6 * 3600_000) {
    let ids: string[] = [];
    try {
      const r = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(4000) });
      if (r.ok) ids = (((await r.json())?.data || []) as any[]).map((m) => String(m?.id || "")).filter((id) => id.endsWith(":free"));
    } catch (_e) { /* si usa il nome noto */ }
    orFreeCache = { at: Date.now(), ids };
  }
  return orFreeCache.ids.find((id) => FAST_SMART_RE.test(id.toLowerCase())) || FAST_SMART_DEFAULT;
}

function compatText(d: any): string {
  const txt = d?.choices?.[0]?.message?.content;
  return typeof txt === "string" ? txt.trim() : Array.isArray(txt) ? txt.map((p: any) => p?.text || "").join("").trim() : "";
}

/** Una chiamata a un'API compatibile OpenAI, con pausa condivisa se il modello fallisce. */
async function askCompat(
  provider: "openrouter" | "groq", key: string, model: string, messages: ChatMsg[], timeoutMs: number,
): Promise<{ text: string; model: string } | null> {
  const tag = (provider === "openrouter" ? `or:${model}` : `groq:${model}`).slice(0, 80);
  const url = provider === "openrouter" ? "https://openrouter.ai/api/v1/chat/completions" : "https://api.groq.com/openai/v1/chat/completions";
  const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  const body: Record<string, unknown> = { model, messages, max_tokens: 1500, temperature: 0.3 };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "https://bastoncodebro.github.io/schedine-demo/";
    headers["X-Title"] = "CombiBet";
    body.reasoning = { effort: "low", exclude: true };
  } else {
    body.reasoning_format = "hidden"; // Qwen su Groq: solo la risposta, senza il ragionamento nel testo
  }
  const started = Date.now();
  try {
    let r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(timeoutMs), headers, body: JSON.stringify(body) });
    if (!r.ok && r.status === 400 && provider === "groq") {
      delete body.reasoning_format; // modello senza questa opzione: si riprova una volta senza
      r = await fetch(url, {
        method: "POST", signal: AbortSignal.timeout(Math.max(2000, timeoutMs - (Date.now() - started))), headers, body: JSON.stringify(body),
      });
    }
    if (!r.ok) {
      const errTxt = (await r.text()).slice(0, 400);
      console.error(`chat ${provider} error:`, model, r.status, errTxt.slice(0, 220));
      if (r.status === 429 && /per-day|per day|daily|free-models-per-day|tokens per day/i.test(errTxt)) {
        pauseModel(tag, msToUtcMidnight(), "quota gratuita del giorno");
      } else if (r.status === 429) pauseModel(tag, 2 * 60_000, "troppe richieste al minuto");
      else if (r.status >= 500) pauseModel(tag, 10 * 60_000, "sovraccarico");
      else if (r.status === 404) pauseModel(tag, 6 * 3600_000, "non disponibile");
      else if (r.status === 401 || r.status === 402) {
        if (provider === "openrouter") orKeyCache = null;
        else gqKeyCache = null;
      }
      return null;
    }
    const text = compatText(await r.json());
    return text ? { text, model: `${provider}:${model}` } : null;
  } catch (e) {
    console.error(`chat ${provider} exception:`, model, String(e).slice(0, 200));
    if (/timeout|timed out|abort/i.test(String(e))) pauseModel(tag, 5 * 60_000, "troppo lento");
    return null;
  }
}

/** ERNIE e Qwen in parallelo: il piu' intelligente se arriva in tempo con una risposta valida, se no il piu' veloce. */
async function askFast(messages: ChatMsg[]): Promise<{ text: string; model: string } | null> {
  const [orKey, gqKey, cool, smartModel] = await Promise.all([openRouterKey(), groqKey(), loadCooldowns(), fastSmartModel()]);
  const free = (tag: string) => (cool.get(tag.slice(0, 80)) || 0) <= Date.now();
  const smart = orKey && free("openrouter") && free(`or:${smartModel}`)
    ? askCompat("openrouter", orKey, smartModel, messages, FAST_SMART_MS) : Promise.resolve(null);
  const quick = gqKey && free(`groq:${FAST_QUICK}`)
    ? askCompat("groq", gqKey, FAST_QUICK, messages, FAST_QUICK_MS) : Promise.resolve(null);
  const best = await smart;
  if (best && parseChatJson(best.text).ok) return best;
  return (await quick) || best;
}

// --- NVIDIA (build.nvidia.com): modelli gratuiti piu' intelligenti, scelti per la chat anche per velocita' -----
// Ordine dall'Artificial Analysis Intelligence Index (30/11/2026); per la chat contano anche i secondi di attesa:
// Kimi K3.1 Pro (47) e' escluso perche' impiega oltre un minuto anche per risposte brevi.
const NV_CHAT: RegExp[] = [/step-5/, /deepseek-v4\.1-flash$/, /glm-5\.3$/, /minimax-m3\.1-flash$/, /deepseek-v4-pro$/];
let nvModelsCache: { at: number; list: string[] } | null = null;
let nvKeyCache: { at: number; key: string } | null = null;

async function nvidiaKey(): Promise<string> {
  const env = (Deno.env.get("NVIDIA_API_KEY") || "").trim().replace(/^["']|["']$/g, "");
  if (env) return env;
  if (nvKeyCache && Date.now() - nvKeyCache.at < 10 * 60_000) return nvKeyCache.key;
  let key = "";
  try {
    const { data } = await coolClient().rpc("get_llm_key", { p_provider: "nvidia" });
    key = typeof data === "string" ? data.trim() : "";
  } catch (_e) { /* niente chiave: si passa a OpenRouter */ }
  nvKeyCache = { at: Date.now(), key };
  return key;
}

async function nvidiaModels(key: string): Promise<string[]> {
  if (nvModelsCache && Date.now() - nvModelsCache.at < 6 * 3600_000) return nvModelsCache.list;
  let ids: string[] = [];
  try {
    const r = await fetch("https://integrate.api.nvidia.com/v1/models", {
      headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(6000),
    });
    if (r.ok) ids = (((await r.json())?.data || []) as any[]).map((m) => String(m?.id || "")).filter(Boolean);
  } catch (_e) { /* elenco non raggiungibile */ }
  const list: string[] = [];
  for (const re of NV_CHAT) {
    const hit = ids.find((id) => re.test(id.toLowerCase()));
    if (hit && !list.includes(hit)) list.push(hit);
  }
  nvModelsCache = { at: Date.now(), list: list.slice(0, 3) };
  return nvModelsCache.list;
}

async function askNvidia(messages: ChatMsg[], budgetMs: number): Promise<{ text: string; model: string } | null> {
  const key = await nvidiaKey();
  if (!key) return null;
  const cool = await loadCooldowns();
  const started = Date.now();
  const models = await nvidiaModels(key);
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const tag = `nvidia:${model}`.slice(0, 80); // stessa pausa condivisa del giro nel cloud
    if ((cool.get(tag) || 0) > Date.now()) continue;
    const left = budgetMs - (Date.now() - started);
    if (left < 6000) break;
    try {
      const r = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
        method: "POST",
        signal: AbortSignal.timeout(Math.min(left, i === 0 ? 30_000 : 16_000)),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, max_tokens: 4096, temperature: 0.3 }),
      });
      if (!r.ok) {
        const errTxt = (await r.text()).slice(0, 300);
        console.error("chat nvidia error:", model, r.status, errTxt.slice(0, 200));
        if (r.status === 429) pauseModel(tag, /day|daily|quota/i.test(errTxt) ? msToUtcMidnight() : 3 * 60_000, "troppe richieste");
        else if (r.status >= 500) pauseModel(tag, 10 * 60_000, "sovraccarico");
        else if (r.status === 401 || r.status === 403) { nvKeyCache = null; return null; }
        else pauseModel(tag, 6 * 3600_000, "non disponibile");
        continue;
      }
      const d = await r.json();
      const txt = d?.choices?.[0]?.message?.content;
      const text = typeof txt === "string" ? txt.trim() : "";
      if (text) return { text, model: `nvidia:${model}` };
    } catch (e) {
      console.error("chat nvidia exception:", model, String(e).slice(0, 200));
      if (/timeout|timed out|abort/i.test(String(e))) pauseModel(tag, 15 * 60_000, "troppo lento");
    }
  }
  return null;
}

function parseChatJson(raw: string): { reply: string; picks: any[]; ok: boolean } {
  const clean = String(raw || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const unfenced = clean.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const lo = unfenced.indexOf("{");
  const hi = unfenced.lastIndexOf("}") + 1;
  if (lo >= 0 && hi > lo) {
    try {
      const parsed = JSON.parse(unfenced.slice(lo, hi));
      if (parsed && typeof parsed.reply === "string" && parsed.reply.trim()) {
        return { reply: parsed.reply.trim(), picks: Array.isArray(parsed.picks) ? parsed.picks : [], ok: true };
      }
    } catch {
      // sotto
    }
  }
  return { reply: clean, picks: [], ok: false };
}

/** Toglie dal testo dell'IA le quote totali (spesso sbagliate) e scrive quella vera. */
function fixTotals(reply: string, picks: any[]): string {
  const kept = reply.split("\n").filter((l) => !/quota\s+(?:totale|complessiva|finale)/i.test(l)).join("\n").trim();
  if (!picks.length) return kept;
  return `${kept}\nQuota totale: **${totalOf(picks).toFixed(2)}** (solo euro virtuali).`;
}

function sanitizeHistory(raw: any): Array<{ role: "user" | "bot"; text: string; picks: any[] }> {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-8).map((m: any) => ({
    role: m?.role === "user" ? "user" as const : "bot" as const,
    text: String(m?.text || "").slice(0, 600),
    picks: Array.isArray(m?.picks) ? m.picks.slice(0, 12).map((p: any) => ({
      event_id: String(p?.event_id || "").slice(0, 80), market: String(p?.market || "").slice(0, 20), selection: String(p?.selection || "").slice(0, 60),
    })) : [],
  })).filter((m) => m.text);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    // La chat e' solo per gli iscritti: serve il token di una sessione valida
    const userTok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const who = userTok && !userTok.startsWith("sb_") ? (await admin.auth.getUser(userTok)).data?.user : null;
    if (!who) return json(req, { error: "Registrati o accedi per usare la chat IA." }, 401);
    const ip = (req.headers.get("x-forwarded-for") || "anon").split(",")[0].trim().slice(0, 48);
    const body = await req.json().catch(() => ({}));
    const gemKey = (Deno.env.get("GEMINI_API_KEY") || "").trim().replace(/^["']|["']$/g, "");

    const { data: allowed } = await admin.rpc("check_rate_limit", {
      p_bucket: `chat:${who.id || ip}`,
      p_limit: 30,
      p_window_sec: 3600,
    });
    if (allowed === false) {
      return json(req, { error: "Troppe domande in un'ora, riprova tra poco." }, 429);
    }

    const message = String(body.message || "").trim().slice(0, 500);
    const cart = Array.isArray(body.cart) ? body.cart.slice(0, 12) : [];
    const activeEventId = String(body.active_event_id || "");
    const history = sanitizeHistory(body.history);
    if (!message) return json(req, { error: "Scrivi una domanda." }, 400);

    const ctx = await loadContext();
    const evMap = playableEventsMap(ctx);
    // Richiesta capita anche dal contesto: "alzala a quota 50" vale per la schedina appena proposta
    const lastBotPicks = [...history].reverse().find((m) => m.role === "bot" && m.picks.length)?.picks || [];
    const wish = readWish(message);
    const followUp = lastBotPicks.length > 0 && !wish.tokens.length && !wish.leagues.length &&
      /\b(?:alza|abbassa|cambia|sostituisc|togli|leva|aggiung|rifai|modific|stessa|quella|questa|invece)\w*/i.test(message);
    if (followUp && !/\b(?:aggiung|togli|leva)/i.test(message)) {
      // "cambia la terza partita" dopo "quota 100 con 6 partite": quota e numero restano quelli chiesti prima
      const prev = [...history].reverse().find((m) => m.role === "user" && (readTarget(m.text) !== null || readCount(m.text) !== null));
      if (prev) {
        if (wish.target === null) wish.target = readTarget(prev.text);
        if (wish.count === null && wish.target === readTarget(prev.text)) wish.count = readCount(prev.text) ?? (lastBotPicks.length || null);
        wish.wantsSlip = true;
      }
    }
    const anchorIds = followUp ? lastBotPicks.map((p) => p.event_id).filter((id) => evMap.has(id)) : [];

    const histIds = history.flatMap((m) => m.picks.map((p) => p.event_id));
    const menu = buildMatchMenu(ctx, wish, cart, activeEventId, histIds);
    const askedNote = menu.asked
      ? `Le righe che iniziano con RICHIESTA sono le partite che corrispondono a cio' che chiede l'utente${wish.markets.length ? ` (mercati richiesti: ${wish.markets.join(", ")})` : ""}.`
      : (wish.tokens.length || wish.leagues.length
        ? "Nel palinsesto non c'e' nessuna partita che corrisponde a squadre, campionati o giocatori nominati: dillo chiaramente e proponi l'alternativa piu' vicina."
        : "");

    // Con una quota o un numero di selezioni precisi si prepara gia' una schedina che li rispetta
    const reasons = new Map<string, string>();
    const needsExact = wish.target !== null || (wish.count !== null && wish.wantsSlip);
    const base = needsExact
      ? buildTargetSlip(ctx, { ...wish, target: wish.target || Math.pow(1.85, wish.count || 2) }, anchorIds, reasons)
      : null;
    const baseTxt = base?.picks.length
      ? base.picks.map((p) => `id=${p.event_id} | ${p.home} - ${p.away} | ${p.market}:${p.selection} @${p.odds}`).join("\n")
      : "";
    const reqLines: string[] = [];
    if (wish.target !== null) reqLines.push(`QUOTA TOTALE richiesta: ${wish.target} (il prodotto delle quote deve stare entro ±10% di ${wish.target}).`);
    if (wish.count !== null) reqLines.push(`NUMERO DI SELEZIONI richiesto: esattamente ${wish.count}.`);
    else if (wish.target !== null && base) reqLines.push(`Numero di selezioni consigliato per arrivare a quella quota: ${base.n}.`);
    if (wish.minLeg !== null) reqLines.push(`Ogni selezione deve avere quota almeno ${wish.minLeg}.`);
    if (wish.day !== null) reqLines.push(`Solo partite di ${["oggi", "domani", "dopodomani"][wish.day]}.`);
    if (wish.strict) reqLines.push(`Solo questi mercati: ${wish.markets.join(", ")}.`);

    const cartTxt = cart.length
      ? cart.map((c: any) => `${c.home}-${c.away}: ${pickLabel(c.market, c.selection)} @${c.odds}`).join("; ")
      : "vuota";
    const activeTxt = activeEventId && ctx.dossiers[activeEventId]
      ? JSON.stringify({
          id: activeEventId,
          home: ctx.dossiers[activeEventId].home,
          away: ctx.dossiers[activeEventId].away,
          intel: ctx.dossiers[activeEventId].intel?.sintesi,
          weather: ctx.dossiers[activeEventId].weather,
        })
      : "";

    const system = `Sei l'assistente IA di CombiBet, un gioco DEMO di schedine calcistiche con soli euro virtuali.
Rispondi in italiano semplice e pratico (max 170 parole, al massimo 2 emoji). Non dare un nome a te stesso.

REGOLA N.1 - FAI ESATTAMENTE QUELLO CHE CHIEDE L'UTENTE:
- Rispetta alla lettera squadre, campionati, giocatori, giorno, mercati, NUMERO di selezioni e QUOTA TOTALE richiesti.
- La quota totale e' il PRODOTTO delle quote delle selezioni (es. 2.00 x 1.50 x 3.00 = 9.00). Se l'utente chiede "quota 100" il prodotto deve essere circa 100, non 10 ne' 30.
- Se c'e' una SCHEDINA DI PARTENZA gia' calcolata, usala: puoi sostituire una selezione solo se la quota totale resta entro ±10% del richiesto e il numero di selezioni non cambia.
- Tieni conto della conversazione precedente: "cambiala", "alzala", "togli la seconda" si riferiscono all'ultima schedina proposta.
- Le quote con ~ sono stimate dal modello statistico: se servono usale e dillo in breve.
- Se qualcosa di richiesto non c'e' nel palinsesto, dillo chiaramente e proponi l'alternativa piu' vicina.

COME RISPONDERE:
- Per una schedina usa SOLO partite del palinsesto qui sotto, con id, market e selection scritti esattamente come li vedi (SCORER:Nome Cognome -> market "SCORER", selection "Nome Cognome").
- Nel testo elenca a punti ogni selezione: partita, giocata, quota e un motivo di una riga. NON scrivere la quota totale: la calcola l'app.
- Per valutare la bozza dell'utente analizzala e suggerisci correzioni concrete.
- Rispondi SOLO con JSON valido: {"reply": "testo", "picks": [{"event_id": "id", "market": "1X2", "selection": "1", "reason": "motivo breve"}]}
  ("picks": [] se la domanda non riguarda giocate da mettere in schedina).

Mercati: 1X2, DC doppia chance, DNB, OU<linea> under/over, GGNG goal/no goal, MG multigol, COMBO esito+U/O 2.5, HT1X2 e HTOU primo tempo, HOU/AOU gol squadra casa/ospite, AH handicap, CS risultato esatto, PD pari/dispari, SCORER marcatore nei 90'.`;

    const contextMsg = `Bozza dell'utente: ${cartTxt}
${activeTxt ? `Partita aperta: ${activeTxt}\n` : ""}${askedNote}
${reqLines.length ? `VINCOLI DELLA RICHIESTA:\n${reqLines.join("\n")}\n` : ""}${baseTxt ? `SCHEDINA DI PARTENZA (rispetta gia' i vincoli):\n${baseTxt}\n` : ""}
Palinsesto giocabile e dossier:
${menu.text}

Messaggio dell'utente: ${message}`;

    const messages: ChatMsg[] = [{ role: "system", content: system }];
    for (const m of history) {
      const ps = m.picks.map((p) => {
        const ev = evMap.get(p.event_id);
        return ev ? `${ev.home}-${ev.away} ${p.market}:${p.selection}@${ev.odds?.[p.market]?.[p.selection]?.o ?? "?"} (id=${p.event_id})` : "";
      }).filter(Boolean);
      messages.push({ role: m.role === "user" ? "user" : "assistant", content: m.text + (ps.length ? `\n[selezioni proposte: ${ps.join("; ")}]` : "") });
    }
    messages.push({ role: "user", content: contextMsg });

    // risposta in pochi secondi: ERNIE 5.5 Flash e Qwen 3.8 in parallelo, poi i Gemini Flash, poi gli altri gratuiti
    let ai = await askFast(messages);
    if (!ai && gemKey) {
      const flat = `${system}\n\nCONVERSAZIONE PRECEDENTE:\n${history.map((m) => `${m.role === "user" ? "Utente" : "Assistente"}: ${m.text}`).join("\n") || "(nessuna)"}\n\n${contextMsg}`;
      ai = await askGemini(gemKey, flat);
    }
    if (!ai) ai = await askOpenRouter(messages, 15_000);
    if (!ai) {
      return json(req, { ...localFallbackReply(message, ctx, cart, wish), model: "dossier-local" });
    }

    const parsed = parseChatJson(ai.text);
    let picks = validatePicks(parsed.picks, ctx);
    for (const p of parsed.picks) if (p?.event_id && p?.reason) reasons.set(String(p.event_id), String(p.reason).slice(0, 120));
    let reply = parsed.reply;
    const lost = parsed.picks.length > picks.length; // l'IA ha inventato selezioni che non esistono
    const okCount = wish.count === null || picks.length === wish.count;
    const okTarget = wish.target === null || (picks.length > 0 && withinTarget(totalOf(picks), wish.target));
    const missing = wish.wantsSlip && needsExact && !picks.length;

    if (needsExact && (!okCount || !okTarget || lost || missing)) {
      // si corregge la schedina dell'IA tenendo le sue partite, finche' quota e numero tornano
      const keepIds = picks.map((p) => String(p.event_id));
      const fixedWish = { ...wish, target: wish.target || Math.pow(1.85, wish.count || keepIds.length || 2) };
      const repaired = keepIds.length ? buildTargetSlip(ctx, fixedWish, keepIds.slice(0, wish.count || keepIds.length), reasons) : base;
      const best = repaired && repaired.picks.length && (wish.target === null || withinTarget(totalOf(repaired.picks), wish.target))
        ? repaired : (base && base.picks.length ? base : repaired);
      if (best && best.picks.length) {
        picks = best.picks;
        const tot = totalOf(picks);
        const intro = wish.target !== null && !withinTarget(tot, wish.target)
          ? `Con le quote aperte adesso la combinazione più vicina a quota ${wish.target} è questa:`
          : `Ecco la schedina${wish.target !== null ? ` a quota ~${wish.target}` : ""} con ${picks.length} ${picks.length === 1 ? "selezione" : "selezioni"}:`;
        reply = slipText(intro, picks);
      }
    } else if (!parsed.ok && picks.length === 0 && wish.wantsSlip) {
      return json(req, { ...localFallbackReply(message, ctx, cart, wish), model: `${ai.model}+dossier` });
    } else {
      reply = fixTotals(reply, picks);
    }
    return json(req, { reply, picks, model: ai.model });
  } catch (e) {
    console.error("chat error:", e);
    return json(req, { error: "Errore temporaneo" }, 500);
  }
});
