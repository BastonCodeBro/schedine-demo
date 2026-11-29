import { createClient } from "npm:@supabase/supabase-js@2";

// --- Registro chiamate API per la dashboard admin (conteggi per servizio e modello Gemini)
const __origFetch = globalThis.fetch;
const __SRC = "chat-sofia";
let __logClient: any = null;
const __svc = (u: string) =>
  u.includes("generativelanguage.googleapis.com") ? "gemini"
  : u.includes("espn.com") ? "espn"
  : u.includes("github.io") ? "github-pages"
  : u.includes("pwnedpasswords.com") ? "hibp" : "";
globalThis.fetch = async (input: any, init?: any) => {
  const url = typeof input === "string" ? input : (input?.url ?? String(input));
  const svc = __svc(url);
  if (!svc) return __origFetch(input, init);
  const t0 = Date.now();
  let model: string | null = null;
  const m = /\/models\/([\w.\-]+?):/.exec(url);
  if (m) model = m[1];
  else if (svc === "gemini" && typeof init?.body === "string") {
    const mm = /"model"\s*:\s*"([\w.\-]+)"/.exec(init.body);
    if (mm) model = mm[1];
  }
  const log = (status: number, ok: boolean) => {
    try {
      if (!__logClient) {
        __logClient = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
      }
      const p = __logClient.rpc("log_api_event", {
        p_source: __SRC, p_service: svc, p_model: model, p_status: status, p_ok: ok, p_ms: Date.now() - t0, p_user: null,
      }).then(() => {}, () => {});
      (globalThis as any).EdgeRuntime?.waitUntil?.(p);
    } catch (_e) { /* il registro non deve mai bloccare la funzione */ }
  };
  try {
    const r = await __origFetch(input, init);
    log(r.status, r.ok);
    return r;
  } catch (e) {
    log(0, false);
    throw e;
  }
};

const DATA_BASE = "https://bastoncodebro.github.io/schedine-demo/data";
const ALLOWED_ORIGINS = new Set([
  "https://bastoncodebro.github.io",
  "http://127.0.0.1:8000",
  "http://localhost:8000",
]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : "https://bastoncodebro.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });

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

function localFallbackReply(message: string, ctx: CtxData, cart: any[]): { reply: string; picks: any[] } {
  const q = message.toLowerCase();
  if (cart.length && (q.includes("bozza") || q.includes("pensi") || q.includes("analiz") || q.includes("mia schedina"))) {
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
    return {
      reply: `Ho controllato la tua bozza (${cart.length} selezioni):\n${notes.join("\n")}\n\nRicorda: qui si gioca solo con euro virtuali!`,
      picks: [],
    };
  }

  const evMap = playableEventsMap(ctx);
  const w = readWish(message);
  const asked = askedEvents(ctx, w);
  const intelIds = new Set(ctx.intel.map((r) => r.event_id));
  const dayOk = (ev: CatalogEvent) => w.day === null || romeDayOffset(ev.kickoff) === w.day;
  const realOdds = (ev: CatalogEvent) => Object.values(ev.odds?.["1X2"] || {}).some((v) => v && !v.e);
  // senza richieste precise: prima le partite con notizie analizzate, poi quelle con quote vere, poi le altre
  const ordered = asked.length ? asked : [...evMap.values()].filter(dayOk).sort((a, b) =>
    Number(intelIds.has(b.id)) - Number(intelIds.has(a.id)) || Number(realOdds(b)) - Number(realOdds(a)) ||
    Date.parse(a.kickoff) - Date.parse(b.kickoff));
  const picks: any[] = [];
  const lines: string[] = [];
  let tot = 1;
  for (const ev of ordered.slice(0, 3)) {
    let pk: { market: string; selection: string; odds: number } | null = null;
    for (const m of w.markets) {
      const sels = Object.entries(ev.odds?.[m] || {}).filter(([s, v]) => v && v.o >= 1.3 && v.o <= (m === "CS" ? 12 : 6) && s !== "Altro")
        .sort((a, b) => a[1].o - b[1].o);
      if (sels.length) { pk = { market: m, selection: sels[0][0], odds: sels[0][1].o }; break; }
    }
    pk = pk || firstOdd(ev);
    if (!pk) continue;
    const r = ctx.intel.find((x) => x.event_id === ev.id) || {};
    const lbl = pickLabel(pk.market, pk.selection);
    const o = Math.round(pk.odds * 100) / 100;
    const info = ev.odds[pk.market][pk.selection];
    tot *= o;
    picks.push({
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, kickoff: ev.kickoff,
      market: pk.market, market_label: ctx.labels[pk.market] || pk.market, selection: pk.selection,
      pick_label: lbl, odds: o, bookmaker: info.b, estimated: Boolean(info.e),
      reason: String(r.sintesi || "scelta coerente con i numeri della partita").slice(0, 120),
    });
    lines.push(`• **${ev.home} – ${ev.away}** → Giocata **${lbl}** (@${o.toFixed(2)}${info.e ? ", quota stimata" : ""}): ${r.sintesi || "buon equilibrio nei numeri."}`);
    if (!asked.length && picks.length >= 2) break;
  }
  if (!picks.length) {
    return { reply: "Al momento non ho abbastanza quote aperte in palinsesto per comporre una schedina: riprova dopo il prossimo aggiornamento orario!", picks: [] };
  }
  return {
    reply: `${!asked.length && (w.tokens.length || w.leagues.length || w.day !== null)
      ? "Non trovo in palinsesto partite che corrispondono alla tua richiesta: ecco l'alternativa più vicina."
      : "Ecco una proposta a formato schedina:"}\n${lines.join("\n")}\nQuota totale: **${tot.toFixed(2)}** (solo euro virtuali).`,
    picks,
  };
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
      console.error("chat-sofia gemini error (interactions):", model, r.status, errTxt.slice(0, 220));
      pauseFor(model, r.status, errTxt);
      return { text: null, skipFallback: r.status === 503 || r.status === 429 || r.status === 500 };
    }
    const d = await r.json();
    const txt = extractInteractionText(d);
    return { text: txt || null, skipFallback: false };
  } catch (e) {
    console.error("chat-sofia gemini exception (interactions):", model, String(e).slice(0, 200));
    if (/timeout|timed out|abort/i.test(String(e))) pauseModel(model, 10 * 60_000, "troppo lento");
    return { text: null, skipFallback: true };
  }
}

async function askGemini(apiKey: string, prompt: string): Promise<{ text: string; model: string } | null> {
  // dal piu' capace in giu': Hydrogen finche' ha quota, poi gli altri
  const models = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemma-4-31b-it",
    "gemma-4-26b-a4b-it",
  ];
  const cool = await loadCooldowns();
  const started = Date.now();
  const BUDGET = 32_000; // la risposta deve arrivare in tempo utile per chi scrive
  for (const model of models) {
    if ((cool.get(model) || 0) > Date.now()) continue; // in pausa: lo si salta senza chiamarlo
    const left = BUDGET - (Date.now() - started);
    if (left < 4_000) break;
    // i modelli che "pensano" hanno bisogno di qualche secondo in piu'; i piccoli rispondono in fretta
    const timeoutMs = Math.min(left, /hydrogen|3\.8|3\.6|31b/.test(model) ? 16_000 : 10_000);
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
        console.error("chat-sofia gemini error:", model, r.status, errTxt.slice(0, 220));
        pauseFor(model, r.status, errTxt);
        continue;
      }
      const d = await r.json();
      const parts = d?.candidates?.[0]?.content?.parts || [];
      const txt = parts.filter((p: any) => !p.thought).map((p: any) => p.text || "").join("").trim();
      if (txt) return { text: txt, model };
    } catch (e) {
      console.error("chat-sofia gemini exception:", model, String(e).slice(0, 200));
      if (/timeout|timed out|abort/i.test(String(e))) pauseModel(model, 10 * 60_000, "troppo lento");
      continue;
    }
  }
  return null;
}

const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];

function cleanTtsText(raw: string): string {
  return String(raw || "")
    .replace(/\*\*/g, "")
    .replace(/[#`_*~]/g, " ")
    .replace(/@(\d+(?:[.,]\d+)?)/g, "a quota $1")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 650);
}

async function synthesizeSofiaSpeech(apiKey: string, text: string): Promise<{ audio_b64: string; mime: string } | null> {
  const clean = cleanTtsText(text);
  if (!clean) return null;
  for (const model of TTS_MODELS) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        signal: AbortSignal.timeout(25_000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          model,
          input: [{
            type: "user_input",
            content: [{
              type: "text",
              text: clean,
              annotations: [{ type: "speech_metadata", style: "warm, enthusiastic and natural Italian" }],
            }],
          }],
          response_format: { type: "audio" },
          generation_config: { speech_config: [{ voice: "Kore" }] },
        }),
      });
      if (!r.ok) {
        const errTxt = (await r.text()).slice(0, 220);
        console.error("chat-sofia tts error:", model, r.status, errTxt);
        continue;
      }
      const d = await r.json();
      for (const step of d?.steps || []) {
        if (step?.type === "model_output") {
          for (const blk of step?.content || []) {
            if (blk?.type === "audio" && blk?.data) {
              return { audio_b64: String(blk.data), mime: String(blk.mime_type || "audio/wav") };
            }
          }
        }
      }
      if (d?.output_audio?.data) {
        return { audio_b64: String(d.output_audio.data), mime: String(d.output_audio.mime_type || "audio/wav") };
      }
    } catch (e) {
      console.error("chat-sofia tts exception:", model, String(e).slice(0, 200));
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
  "trasferta ospite partenza secondo").split(" "));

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

type Wish = { tokens: string[]; leagues: string[]; markets: string[]; day: number | null };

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
  return { tokens, leagues, markets, day };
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

function askedEvents(ctx: CtxData, w: Wish): CatalogEvent[] {
  const evMap = playableEventsMap(ctx);
  const scored = [...evMap.values()].map((ev) => ({ ev, s: wishScore(ev, w) })).filter((x) => x.s > 0);
  if (!scored.length) return [];
  const best = Math.max(...scored.map((x) => x.s));
  // una squadra o un giocatore nominati valgono piu' di un campionato: si tengono le partite piu' vicine al meglio
  return scored.filter((x) => x.s >= Math.max(1, best * 0.6))
    .sort((a, b) => b.s - a.s || Date.parse(a.ev.kickoff) - Date.parse(b.ev.kickoff)).slice(0, 12).map((x) => x.ev);
}

function buildMatchMenu(ctx: CtxData, w: Wish, cart: any[], activeId: string): { text: string; asked: number } {
  const evMap = playableEventsMap(ctx);
  const intelByEv = new Map<string, any>();
  for (const r of ctx.intel) if (r?.event_id) intelByEv.set(r.event_id, r);
  const asked = askedEvents(ctx, w);
  const askedIds = new Set(asked.map((e) => e.id));
  const pinned = [...new Set([...cart.map((c: any) => String(c.event_id || "")), activeId])]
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

function parseSofiaJson(raw: string): { reply: string; picks: any[] } {
  const clean = String(raw || "").trim();
  const unfenced = clean.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const lo = unfenced.indexOf("{");
  const hi = unfenced.lastIndexOf("}") + 1;
  if (lo >= 0 && hi > lo) {
    try {
      const parsed = JSON.parse(unfenced.slice(lo, hi));
      if (parsed && typeof parsed.reply === "string" && parsed.reply.trim()) {
        return { reply: parsed.reply.trim(), picks: Array.isArray(parsed.picks) ? parsed.picks : [] };
      }
    } catch {
      // fallback below
    }
  }
  return { reply: clean, picks: [] };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    // La chat (e la voce di Sofia) e' solo per gli iscritti: serve il token di una sessione valida
    const userTok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const who = userTok && !userTok.startsWith("sb_") ? (await admin.auth.getUser(userTok)).data?.user : null;
    if (!who) return json(req, { error: "Registrati o accedi per chattare con Sofia." }, 401);
    const ip = (req.headers.get("x-forwarded-for") || "anon").split(",")[0].trim().slice(0, 48);
    const body = await req.json().catch(() => ({}));
    const gemKey = (Deno.env.get("GEMINI_API_KEY") || "").trim().replace(/^["']|["']$/g, "");

    if (body.action === "tts") {
      const { data: allowedTts } = await admin.rpc("check_rate_limit", {
        p_bucket: `chat-tts:${ip}`,
        p_limit: 30,
        p_window_sec: 3600,
      });
      if (allowedTts === false) {
        return json(req, { error: "Hai chiesto troppi vocali in un'ora, riprova tra poco." }, 429);
      }
      if (!gemKey) return json(req, { error: "Voce di Sofia non configurata." }, 503);
      const speech = await synthesizeSofiaSpeech(gemKey, String(body.text || ""));
      if (!speech) {
        return json(req, { error: "Voce di Sofia temporaneamente occupata, riprova tra poco." }, 503);
      }
      return json(req, speech);
    }

    const { data: allowed } = await admin.rpc("check_rate_limit", {
      p_bucket: `chat:${ip}`,
      p_limit: 25,
      p_window_sec: 3600,
    });
    if (allowed === false) {
      return json(req, { error: "Troppe domande in un'ora, riprova tra poco." }, 429);
    }

    const message = String(body.message || "").trim().slice(0, 400);
    const cart = Array.isArray(body.cart) ? body.cart.slice(0, 12) : [];
    const activeEventId = String(body.active_event_id || "");
    if (!message) return json(req, { error: "Scrivi una domanda per Sofia." }, 400);

    const ctx = await loadContext();
    if (!gemKey) {
      console.error("chat-sofia missing GEMINI_API_KEY secret");
      return json(req, { ...localFallbackReply(message, ctx, cart), model: "dossier-local" });
    }

    const wish = readWish(message);
    const menu = buildMatchMenu(ctx, wish, cart, activeEventId);
    const topIntel = menu.text || ctx.intel.slice(0, 12).map((r) =>
      `${r.home} - ${r.away} (${r.league}): ${r.sintesi || ""} | assenze: ${[...(r.assenze_casa || []), ...(r.assenze_ospite || [])].join(", ")}`
    ).join("\n");
    const askedNote = menu.asked
      ? `Le righe che iniziano con RICHIESTA sono le partite che corrispondono a cio' che chiede l'utente${wish.markets.length ? ` (mercati richiesti: ${wish.markets.join(", ")})` : ""}.`
      : (wish.tokens.length || wish.leagues.length
        ? "Nel palinsesto non c'e' nessuna partita che corrisponde a squadre, campionati o giocatori nominati: dillo chiaramente e proponi l'alternativa piu' vicina."
        : "");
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

    const prompt = `Sei Sofia, l'analista calcistica di CombiBet (gioco DEMO con soli euro virtuali).
Rispondi in italiano semplice, chiaro e pratico (max 160 parole, massimo 2 emoji), senza gergo tecnico inutile.

REGOLA N.1 - SEGUI ESATTAMENTE LA RICHIESTA (altrimenti l'utente perde fiducia):
- Se l'utente nomina squadre, partite, campionati, giocatori, un giorno, un mercato (marcatore, risultato esatto, primo tempo, handicap, multigol, over/under...) o un numero di selezioni o una quota, rispondi PROPRIO su quelli. Non sostituirli con altre partite o altri mercati.
- Le quote con ~ sono stimate dal modello statistico (vicine a quelle dei bookmaker): se per la richiesta ci sono solo quelle, usale comunque e dillo in breve ("quota stimata").
- Se una cosa richiesta davvero non c'e' nel palinsesto, dillo chiaramente e proponi l'alternativa piu' vicina.

REGOLE PER I CONSIGLI:
- Quando l'utente chiede un consiglio, cosa giocare o una schedina, proponi una schedina concreta con selezioni reali prese ESCLUSIVAMENTE dal palinsesto qui sotto (usa esatti id, market e selection come scritti: SCORER:Nome Cognome -> market "SCORER", selection "Nome Cognome"). Di base 2-3 selezioni; se l'utente chiede un numero preciso o una singola, rispetta quel numero.
- Nel testo ("reply"), per ogni partita scelta indica in elenco a punti: Partita, Giocata esatta, Quota e Motivo breve in 1 riga; chiudi con la Quota totale e ricorda che sono euro virtuali.
- Se invece l'utente chiede di valutare la sua bozza, analizzala in chiaro e suggerisci eventuali correzioni concrete.
- Rispondi SOLO con JSON valido nel formato:
{"reply": "testo in italiano", "picks": [{"event_id": "id_partita", "market": "1X2", "selection": "1", "reason": "motivo breve"}]}
(usa "picks": [] solo se la domanda non riguarda partite o giocate da mettere in schedina).

Mercati: 1X2, DC doppia chance, DNB, OU<linea> under/over, GGNG goal/no goal, MG multigol, COMBO esito+U/O 2.5, HT1X2 e HTOU primo tempo, HOU/AOU gol squadra casa/ospite, AH handicap, CS risultato esatto, PD pari/dispari, SCORER marcatore nei 90'.
Bozza utente: ${cartTxt}
${activeTxt ? `Partita aperta: ${activeTxt}` : ""}
${askedNote}
Palinsesto giocabile e dossier:
${topIntel}

Domanda utente: ${message}`;

    const ai = await askGemini(gemKey, prompt);
    if (ai) {
      const parsed = parseSofiaJson(ai.text);
      const validPicks = validatePicks(parsed.picks, ctx);
      return json(req, { reply: parsed.reply, picks: validPicks, model: ai.model });
    }
    return json(req, { ...localFallbackReply(message, ctx, cart), model: "dossier-local" });
  } catch (e) {
    console.error("chat-sofia error:", e);
    return json(req, { error: "Errore temporaneo" }, 500);
  }
});
