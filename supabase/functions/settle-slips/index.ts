// Controllo di ogni minuto (pg_cron) e di ogni giro su GitHub:
// 1) gol in diretta nelle partite delle schedine delle persone -> notifica "gol"
// 2) refertazione delle partite finite (inclusi Marcatori SCORER) -> vincite accreditate subito sul saldo
import { corsHeaders, getAdminClient, installApiLog, jsonFor, verifyCronSecret } from "../_shared/http.ts";

installApiLog("settle-slips");

const json = jsonFor("x-cron-secret");

const FINAL = new Set(["STATUS_FULL_TIME", "STATUS_FINAL", "STATUS_FINAL_OT"]);
const EXTRA = new Set(["STATUS_FINAL_AET", "STATUS_FINAL_PEN", "STATUS_END_OF_EXTRATIME"]);
// nel calcio "FINAL_OT" e' una partita finita ai supplementari: le giocate valgono sui 90', come per AET
const SOCCER_FINAL = new Set(["STATUS_FULL_TIME", "STATUS_FINAL"]);
const SOCCER_EXTRA = new Set([...EXTRA, "STATUS_FINAL_OT"]);
const DEAD = new Set(["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_CANCELLED", "STATUS_ABANDONED", "STATUS_FORFEIT", "STATUS_SUSPENDED", "STATUS_WALKOVER", "STATUS_RETIRED"]);
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/all";
const ESPN_BASKET_SLUGS: Record<string, string> = {
  nba: "nba",
  ncaab: "mens-college-basketball",
  wnba: "wnba",
  ncaaw: "womens-college-basketball",
  gleague: "nba-development",
  nbl: "nbl",
  fiba: "fiba",
};
const EUROLEAGUE_API = "https://api-live.euroleague.net/v2/competitions";
const ESPN_ATP = "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard";
const ESPN_WTA = "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard";
const ESPN_HEADERS = { "User-Agent": "Mozilla/5.0 CombiBet/2.0", "Accept": "application/json" };

type Score = { h: number; a: number; hth: number | null; hta: number | null; scorers?: string[]; winner_only?: boolean };

function normPlayer(name: string): string {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseMinute(disp: unknown): number | null {
  const m = /^\s*(\d+)/.exec(String(disp ?? ""));
  return m ? Number(m[1]) : null;
}

function parseEspnSummary(d: any, kickMs = NaN): { dead?: boolean; score?: Score | null } | null {
  const comp = d?.header?.competitions?.[0];
  const st = comp?.status?.type;
  if (!st) return null;
  const stName = String(st.name || "");
  if (DEAD.has(stName)) return { dead: true };
  if (!st.completed || (!SOCCER_FINAL.has(stName) && !SOCCER_EXTRA.has(stName))) return null;

  const comps = comp.competitors || [];
  const hc = comps.find((c: any) => c.homeAway === "home");
  const ac = comps.find((c: any) => c.homeAway === "away");
  if (!hc || !ac) return null;

  const teams: Record<string, "home" | "away"> = {
    [String(hc.team?.id)]: "home",
    [String(ac.team?.id)]: "away",
  };
  const hRaw = hc.score;
  const aRaw = ac.score;
  if (hRaw == null || aRaw == null || String(hRaw).trim() === "" || String(aRaw).trim() === "") return null;
  const hNum = Number(hRaw);
  const aNum = Number(aRaw);
  if (!Number.isInteger(hNum) || !Number.isInteger(aNum) || hNum < 0 || aNum < 0) return null;
  const finalScore = { home: hNum, away: aNum };
  const details = [d?.keyEvents, d?.scoringPlays, comp?.details].find((a) => Array.isArray(a) && a.length > 0) || [];
  // 0-0 finale senza gol ne' statistiche appena finita: spesso e' un segnaposto che ESPN corregge ore dopo
  // (Montedio-Vegalta del 29/11 data 0-0, finita 0-3): si aspetta 8 ore prima di refertarla
  if (SOCCER_FINAL.has(stName) && hNum === 0 && aNum === 0 && !details.length
      && !(d?.boxscore?.teams || []).some((t: any) => (t?.statistics || []).length)
      && Number.isFinite(kickMs) && Date.now() - kickMs < 8 * 3600_000) return null;
  const goals: Array<{ side: "home" | "away"; min: number; own: boolean; scorer: string }> = [];

  for (const item of details) {
    if (!item?.scoringPlay || item?.shootout) continue;
    const side = teams[String(item?.team?.id)];
    const min = parseMinute(item?.clock?.displayValue);
    if (!side || min === null) continue;
    const typeTxt = String(item?.type?.text || "").toLowerCase();
    const own = Boolean(item.ownGoal) || typeTxt.includes("own goal");
    const scorer = own
      ? ""
      : String(
          item?.participants?.[0]?.athlete?.displayName
            || item?.athletesInvolved?.[0]?.displayName
            || item?.athletesInvolved?.[0]?.shortName
            || "",
        ).trim();
    goals.push({ side, min, own, scorer });
  }

  const count = (flipOwn: boolean, upto: number) => {
    const c = { home: 0, away: 0 };
    for (const g of goals) {
      if (g.min > upto) continue;
      const side = g.own && flipOwn ? (g.side === "home" ? "away" : "home") : g.side;
      c[side] += 1;
    }
    return c;
  };
  const scorersUpto = (upto: number): string[] => {
    const out: string[] = [];
    for (const g of goals) {
      if (g.min <= upto && !g.own && g.scorer && !out.includes(g.scorer)) out.push(g.scorer);
    }
    return out;
  };
  const consistent = (flip: boolean) => {
    const c = count(flip, 999);
    return c.home === finalScore.home && c.away === finalScore.away;
  };

  let flip: boolean | null = null;
  if (consistent(false)) flip = false;
  else if (consistent(true)) flip = true;

  if (SOCCER_FINAL.has(stName)) {
    const ht = flip !== null ? count(flip, 45) : null;
    return {
      score: {
        h: finalScore.home,
        a: finalScore.away,
        hth: ht ? ht.home : null,
        hta: ht ? ht.away : null,
        scorers: (flip !== null || (finalScore.home === 0 && finalScore.away === 0)) ? scorersUpto(999) : undefined,
      },
    };
  }
  if (flip === null) return null;
  const ft = count(flip, 90);
  const ht = count(flip, 45);
  return { score: { h: ft.home, a: ft.away, hth: ht.home, hta: ht.away, scorers: scorersUpto(90) } };
}

function parseBasketSummary(d: any): { dead?: boolean; score?: Score | null } | null {
  const comp = d?.header?.competitions?.[0];
  const st = comp?.status?.type;
  if (!st) return null;
  const stName = String(st.name || "");
  if (DEAD.has(stName)) return { dead: true };
  if (!st.completed || (!FINAL.has(stName) && !stName.includes("FINAL"))) return null;
  const comps = comp.competitors || [];
  const hc = comps.find((c: any) => c.homeAway === "home");
  const ac = comps.find((c: any) => c.homeAway === "away");
  if (!hc || !ac || hc.score == null || ac.score == null
      || String(hc.score).trim() === "" || String(ac.score).trim() === "") return null;
  const hNum = Number(hc.score), aNum = Number(ac.score);
  if (!Number.isInteger(hNum) || !Number.isInteger(aNum) || hNum <= 0 || aNum <= 0 || hNum === aNum) return null;
  return { score: { h: hNum, a: aNum, hth: null, hta: null } };
}

function parseTennisComp(comp: any, allowWinnerOnly = false): { dead?: boolean; score?: Score | null } | null {
  const st = comp?.status?.type;
  if (!st) return null;
  const stName = String(st.name || "");
  const detail = String(st.shortDetail || "").toLowerCase();
  if (DEAD.has(stName) || detail.includes("ret") || detail.includes("w/o") || detail.includes("walkover")) {
    return { dead: true };
  }
  if (!st.completed) return null;
  const comps = [...(comp.competitors || [])].sort((a: any, b: any) => Number(a?.order ?? 9) - Number(b?.order ?? 9));
  if (comps.length !== 2) return null;
  const ls1 = comps[0]?.linescores || [];
  const ls2 = comps[1]?.linescores || [];
  if (!ls1.length || !ls2.length) {
    // Mai fabbricare 2-0 se mancano i linescores: attendi entro 4h, poi winner_only (chiude ML, voida AH)
    if (allowWinnerOnly) {
      if (comps[0]?.winner === true) return { score: { h: 1, a: 0, hth: null, hta: null, winner_only: true } };
      if (comps[1]?.winner === true) return { score: { h: 0, a: 1, hth: null, hta: null, winner_only: true } };
    }
    return null;
  }
  let s1 = 0, s2 = 0;
  for (let i = 0; i < Math.min(ls1.length, ls2.length); i++) {
    const v1 = Number(ls1[i]?.value ?? 0), v2 = Number(ls2[i]?.value ?? 0);
    if (Math.max(v1, v2) < 6) return null;
    if (v1 > v2) s1++;
    else if (v2 > v1) s2++;
  }
  if ((s1 === 0 && s2 === 0) || (comps[0]?.winner === true && s1 <= s2) || (comps[1]?.winner === true && s2 <= s1)) {
    return null;
  }
  return { score: { h: s1, a: s2, hth: null, hta: null } };
}

function settleOutcome(market: string, sel: string, sc: Score | null): "won" | "lost" | "void" {
  if (!sc) return "void";
  if (sc.winner_only && market !== "ML") return "void";
  if (market === "SCORER") {
    if (!Array.isArray(sc.scorers)) return "void";
    const target = normPlayer(sel);
    if (!target) return "void";
    const tParts = target.split(" ");
    const tLast = tParts[tParts.length - 1] || "";
    for (const raw of sc.scorers) {
      const ns = normPlayer(raw);
      if (!ns) continue;
      if (ns === target) return "won";
      const sParts = ns.split(" ");
      if (tLast.length >= 4 && sParts[sParts.length - 1] === tLast) {
        if (tParts.length === 1 || sParts.length === 1 || tParts[0][0] === sParts[0][0]) return "won";
      }
    }
    return "lost";
  }
  let h = sc.h, a = sc.a;
  if (market.startsWith("HT")) {
    if (sc.hth === null || sc.hta === null) return "void";
    h = sc.hth; a = sc.hta;
  }
  let res: boolean | null = null;
  if (market === "1X2" || market === "HT1X2") {
    res = sel === "1" ? h > a : sel === "X" ? h === a : sel === "2" ? h < a : null;
  } else if (market === "ML") {
    if (h === a) return "void";
    res = sel === "1" ? h > a : sel === "2" ? a > h : null;
  } else if (market === "DC") {
    res = sel === "1X" ? h >= a : sel === "12" ? h !== a : sel === "X2" ? h <= a : null;
  } else if (market === "DNB") {
    if (h === a) return "void";
    res = sel === "1" ? h > a : sel === "2" ? a > h : null;
  } else if (/^(?:HT)?OU\d+(?:\.\d+)?$/.test(market)) {
    const line = Number(market.replace(/^H?T?OU/, ""));
    if (Number.isFinite(line)) {
      if (h + a === line) return "void";
      res = sel === "Over" ? h + a > line : sel === "Under" ? h + a < line : null;
    }
  } else if (market === "GGNG") {
    const gg = h > 0 && a > 0;
    res = sel === "GG" ? gg : sel === "NG" ? !gg : null;
  } else if (market === "PD") {
    res = sel === "Pari" ? (h + a) % 2 === 0 : sel === "Dispari" ? (h + a) % 2 === 1 : null;
  } else if (/^[HA]OU\d+(?:\.\d+)?$/.test(market)) {
    const line = Number(market.slice(3));
    const val = market.startsWith("H") ? h : a;
    if (Number.isFinite(line)) {
      if (val === line) return "void";
      res = sel === "Over" ? val > line : sel === "Under" ? val < line : null;
    }
  } else if (market === "MG") {
    const m = /^(\d+)-(\d+)$/.exec(sel);
    if (m) res = h + a >= Number(m[1]) && h + a <= Number(m[2]);
  } else if (market === "CS") {
    if (sel === "Altro") res = h > 3 || a > 3;
    else {
      const m = /^(\d+)-(\d+)$/.exec(sel);
      if (m) res = h === Number(m[1]) && a === Number(m[2]);
    }
  } else if (market === "COMBO") {
    const m = /^([1X2])\+(Over|Under)$/.exec(sel);
    if (m) {
      const [, r, ou] = m;
      const rOk = r === "1" ? h > a : r === "X" ? h === a : h < a;
      const oOk = ou === "Over" ? h + a > 2.5 : h + a < 2.5;
      res = rOk && oOk;
    }
  } else if (/^AH[+-]?\d+(?:\.\d+)?$/.test(market)) {
    const line = Number(market.slice(2));
    if (Number.isFinite(line)) {
      if (h + line === a) return "void";
      res = sel === "1" ? h + line > a : sel === "2" ? h + line < a : null;
    }
  }
  if (res === null) return "void";
  return res ? "won" : "lost";
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

/** Gol in diretta: punteggi ESPN delle partite con giocate delle persone ancora aperte. */
async function liveGoals(admin: any): Promise<number> {
  const now = Date.now();
  const { data: legs, error: legErr } = await admin.rpc("live_pending_soccer_events", {
    p_from: new Date(now - 150 * 60_000).toISOString(),
    p_to: new Date(now + 2 * 60_000).toISOString(),
  });
  let legRows = legs || [];
  if (legErr) {
    // fallback nel caso la migration v3 non sia ancora stata applicata
    const { data: fb } = await admin
      .from("user_legs")
      .select("event_id")
      .eq("status", "pending")
      .gt("kickoff", new Date(now - 150 * 60_000).toISOString())
      .lt("kickoff", new Date(now + 2 * 60_000).toISOString())
      .order("kickoff", { ascending: true })
      .limit(500);
    legRows = fb || [];
  }
  const fullId = new Map<string, string>();
  for (const l of legRows) {
    const eid = String(l.event_id || "");
    // liveGoals interroga lo scoreboard calcio: salta gli eventi basket/tennis per evitare chiamate inutili
    if (!/^espn-\d+$/.test(eid)) continue;
    fullId.set(eid.replace(/^espn-/, ""), eid);
  }
  const wanted = new Set<string>(fullId.keys());
  if (!wanted.size) return 0;
  let notified = 0;
  const days = new Set([ymd(now), ymd(now - 6 * 3600_000)]);
  const liveUpdates: Array<{ eventId: string; h: number; a: number }> = [];
  for (const day of days) {
    let data: any = null;
    try {
      const r = await fetch(`${ESPN}/scoreboard?dates=${day}&limit=1000`, {
        headers: ESPN_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) data = await r.json();
    } catch { continue; }
    for (const ev of data?.events || []) {
      const id = String(ev?.id || "");
      if (!wanted.has(id)) continue;
      wanted.delete(id);
      const comp = ev?.competitions?.[0];
      const state = comp?.status?.type?.state;
      if (state !== "in" && state !== "post") continue;
      const hc = (comp?.competitors || []).find((c: any) => c.homeAway === "home");
      const ac = (comp?.competitors || []).find((c: any) => c.homeAway === "away");
      if (hc?.score == null || ac?.score == null || String(hc.score).trim() === "" || String(ac.score).trim() === "") continue;
      const h = Number(hc.score), a = Number(ac.score);
      if (!Number.isFinite(h) || !Number.isFinite(a)) continue;
      liveUpdates.push({ eventId: fullId.get(id) || id, h, a });
    }
  }
  for (let i = 0; i < liveUpdates.length; i += 6) {
    const batch = liveUpdates.slice(i, i + 6);
    const res = await Promise.all(batch.map(async (u) => {
      const { data: n, error: recErr } = await admin.rpc("record_live_score", { p_event_id: u.eventId, p_h: u.h, p_a: u.a });
      if (recErr) console.error("record_live_score error:", u.eventId, recErr.message);
      return Number(n || 0);
    }));
    for (const n of res) notified += n;
  }
  return notified;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req, "x-cron-secret") });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  const admin = getAdminClient();

  const auth = await verifyCronSecret(req, admin, ["internal", "settle_slips"], "settle_slips");
  if (!auth.ok) return json(req, { error: "Non autorizzato" }, auth.status);

  let goals = 0;
  try { goals = await liveGoals(admin); } catch (e) { console.error("live goals:", e); }

  const cutoff = new Date(Date.now() - 95 * 60_000).toISOString();
  const { data: pending, error: qErr } = await admin
    .from("user_legs")
    .select("id, event_id, kickoff, market, selection")
    .eq("status", "pending")
    .lt("kickoff", cutoff)
    .order("kickoff", { ascending: false })
    .limit(1000);

  if (qErr) {
    console.error("settle-slips query error:", qErr.message);
    return json(req, { error: "Errore interno" }, 500);
  }

  const byEvent = new Map<string, NonNullable<typeof pending>>();
  for (const leg of pending || []) {
    const arr = byEvent.get(leg.event_id) || [];
    arr.push(leg);
    byEvent.set(leg.event_id, arr);
  }

  const diag: string[] = [];
  let eventsChecked = 0;
  let legsSettled = 0;
  const staleCutoff = Date.now() - 4 * 86_400_000;
  // nei giorni pieni si referta il piu' possibile entro ~45 secondi (il resto al controllo del minuto dopo)
  const deadline = Date.now() + 45_000;
  // Prima gli eventi finiti di recente (ultime 12h), ordinati dal piu' vecchio finito al piu' recente
  const recentCutoff = Date.now() - 12 * 3600_000;
  const allEntries = Array.from(byEvent.entries());
  allEntries.sort((a, b) => {
    const ka = Date.parse(a[1][0]?.kickoff || "") || 0;
    const kb = Date.parse(b[1][0]?.kickoff || "") || 0;
    const ra = ka >= recentCutoff ? 0 : 1;
    const rb = kb >= recentCutoff ? 0 : 1;
    return ra - rb || ka - kb;
  });
  const entries = allEntries.slice(0, 150);
  const CONCURRENCY = 6;
  const tennisSbCache = new Map<string, Promise<any>>();
  const fetchTennisBoard = (url: string) => {
    let p = tennisSbCache.get(url);
    if (!p) {
      p = fetch(url, { headers: ESPN_HEADERS, signal: AbortSignal.timeout(8000) })
        .then((r) => (r.ok ? r.json() : { _http: r.status }))
        .catch(() => null);
      tennisSbCache.set(url, p);
    }
    return p;
  };

  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    if (Date.now() > deadline) break;
    const batch = entries.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async ([eventId, legs]) => {
      if (Date.now() > deadline) return;
      eventsChecked += 1;
      const kickMs = Date.parse(legs[0].kickoff);
      const stale = Number.isFinite(kickMs) && kickMs < staleCutoff;
      const isSlowSport = /^(?:el|ec)-|^espn-(?:nba|ncaab|wnba|ncaaw|gleague|nbl|fiba|atp|wta)-/.test(eventId);
      if (isSlowSport && Number.isFinite(kickMs) && Date.now() - kickMs < 130 * 60_000) return;
      let parsed: { dead?: boolean; score?: Score | null } | null = null;
      let upstreamOk = false;
      try {
        const bMatch = /^espn-(nba|ncaab|wnba|ncaaw|gleague|nbl|fiba)-(.+)$/.exec(eventId);
        const elMatch = /^(el|ec)-([EU]\d{4})-(\d+)$/.exec(eventId);
        if (elMatch) {
          const comp = elMatch[1] === "el" ? "E" : "U";
          const r = await fetch(`${EUROLEAGUE_API}/${comp}/seasons/${encodeURIComponent(elMatch[2])}/games/${encodeURIComponent(elMatch[3])}`, {
            headers: ESPN_HEADERS,
            signal: AbortSignal.timeout(8000),
          });
          if (r.ok) {
            upstreamOk = true;
            const g = await r.json();
            const lhRaw = g?.local?.score, raRaw = g?.road?.score;
            if (g?.played && lhRaw != null && raRaw != null && String(lhRaw).trim() !== "" && String(raRaw).trim() !== "") {
              const hNum = Number(lhRaw), aNum = Number(raRaw);
              if (Number.isInteger(hNum) && Number.isInteger(aNum) && hNum > 0 && aNum > 0 && hNum !== aNum) {
                parsed = { score: { h: hNum, a: aNum, hth: null, hta: null } };
              }
            }
          } else if (diag.length < 5) diag.push(`${eventId}:http${r.status}`);
        } else if (bMatch) {
          const slug = ESPN_BASKET_SLUGS[bMatch[1]];
          const rawId = bMatch[2];
          const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/${slug}/summary?event=${encodeURIComponent(rawId)}`, {
            headers: ESPN_HEADERS,
            signal: AbortSignal.timeout(8000),
          });
          if (r.ok) {
            upstreamOk = true;
            parsed = parseBasketSummary(await r.json());
          } else if (diag.length < 5) diag.push(`${eventId}:http${r.status}`);
        } else if (eventId.startsWith("espn-atp-") || eventId.startsWith("espn-wta-")) {
          const isAtp = eventId.startsWith("espn-atp-");
          const compId = eventId.replace(/^espn-(atp|wta)-/, "");
          const base = isAtp ? ESPN_ATP : ESPN_WTA;
          const urls: string[] = [];
          if (Number.isFinite(kickMs)) {
            for (const d of [ymd(kickMs), ymd(kickMs - 86_400_000), ymd(kickMs + 86_400_000)]) {
              urls.push(`${base}?dates=${d}`);
            }
          }
          urls.push(base);
          let lastHttp = 0;
          const allowWinnerOnly = Number.isFinite(kickMs) && Date.now() - kickMs >= 4 * 3600_000;
          for (const url of urls) {
            const d = await fetchTennisBoard(url);
            if (!d) continue;
            if (typeof d._http === "number") {
              lastHttp = d._http;
              continue;
            }
            upstreamOk = true;
            outer: for (const evT of d?.events || []) {
              for (const grp of evT?.groupings || []) {
                for (const comp of grp?.competitions || []) {
                  if (String(comp?.id || "") === compId) {
                    parsed = parseTennisComp(comp, allowWinnerOnly);
                    break outer;
                  }
                }
              }
            }
            if (parsed) break;
          }
          if (!parsed && lastHttp && diag.length < 5) diag.push(`${eventId}:http${lastHttp}`);
        } else {
          const espnId = eventId.replace(/^espn-/, "");
          const r = await fetch(`${ESPN}/summary?event=${encodeURIComponent(espnId)}`, {
            headers: ESPN_HEADERS,
            signal: AbortSignal.timeout(8000),
          });
          if (r.ok) {
            upstreamOk = true;
            const d = await r.json();
            parsed = parseEspnSummary(d, kickMs);
            if (!parsed && diag.length < 5) diag.push(`${espnId}:${d?.header?.competitions?.[0]?.status?.type?.name || "?"}`);
          } else if (diag.length < 5) diag.push(`${espnId}:http${r.status}`);
        }
      } catch (e) {
        if (diag.length < 5) diag.push(`${eventId}:err ${String(e).slice(0, 60)}`);
        return;
      }
      // dopo 4 giorni senza un risultato valido si rimborsa SOLO se la fonte ha risposto (mai su 5xx/timeout transitorio)
      if (!parsed && stale && upstreamOk) parsed = { dead: true };
      if (!parsed) return;

      // Raggruppa gli aggiornamenti per stato (won/lost/void): al massimo 3 query per evento invece di N
      // Se ESPN ha pubblicato il finale prima dei keyEvents (hth/scorers mancanti) su partita recente (< 4h),
      // rimanda le sole leg HT* e SCORER al giro successivo invece di chiuderle subito void.
      const detailsPendingGrace = !parsed.dead && parsed.score && (parsed.score.h + parsed.score.a > 0)
        && Number.isFinite(kickMs) && (Date.now() - kickMs < 4 * 3600_000);
      const grouped: Record<"won" | "lost" | "void", number[]> = { won: [], lost: [], void: [] };
      for (const leg of legs) {
        if (detailsPendingGrace) {
          if (leg.market.startsWith("HT") && (parsed.score!.hth === null || parsed.score!.hta === null)) continue;
          if (leg.market === "SCORER" && !Array.isArray(parsed.score!.scorers)) continue;
        }
        const status = parsed.dead ? "void" : settleOutcome(leg.market, leg.selection, parsed.score ?? null);
        grouped[status].push(leg.id);
      }
      for (const st of ["won", "lost", "void"] as const) {
        const ids = grouped[st];
        if (!ids.length) continue;
        const { error: uErr } = await admin.from("user_legs")
          .update({ status: st, score_json: parsed.score ?? null })
          .in("id", ids)
          .eq("status", "pending");
        if (uErr) console.error("settle-slips update error:", eventId, st, uErr.message);
        else legsSettled += ids.length;
      }
    }));
  }

  const { data: slipsSettled, error: settleErr } = await admin.rpc("settle_ready_slips");
  if (settleErr) {
    console.error("settle-slips settle_ready_slips error:", settleErr.message);
    return json(req, {
      ok: false, error: "Errore refertazione schedine", goals,
      events_checked: eventsChecked, legs_settled: legsSettled, slips_settled: 0, diag,
    }, 500);
  }
  return json(req, { ok: true, goals, events_checked: eventsChecked, legs_settled: legsSettled, slips_settled: slipsSettled || 0, diag });
});
