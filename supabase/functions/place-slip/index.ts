import { corsHeaders, getAdminClient, installApiLog, jsonFor } from "../_shared/http.ts";

installApiLog("place-slip");

const EVENTS_URL = "https://bastoncodebro.github.io/schedine-demo/data/events.json";
const json = jsonFor();

type Catalog = {
  labels: Record<string, string>;
  events: Array<{
    id: string;
    home: string;
    away: string;
    league: string;
    country: string;
    kickoff: string;
    odds: Record<string, Record<string, { o: number; b: string; e?: boolean }>>;
  }>;
};

let cacheData: Catalog | null = null;
let cacheAt = 0;

class UpstreamError extends Error {}

async function loadCatalog(): Promise<Catalog> {
  if (cacheData && Date.now() - cacheAt < 45_000) return cacheData;
  let r: Response;
  try {
    r = await fetch(`${EVENTS_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(10_000) });
  } catch (_e) {
    throw new UpstreamError("Palinsesto temporaneamente non disponibile");
  }
  if (!r.ok) throw new UpstreamError("Palinsesto temporaneamente non disponibile");
  const d = await r.json().catch(() => null);
  if (!d || !Array.isArray(d.events)) throw new UpstreamError("Palinsesto temporaneamente non disponibile");
  cacheData = d;
  cacheAt = Date.now();
  return cacheData!;
}

const SYSTEM_PRESETS: Record<string, { legs: number; ks: number[]; short: string; name: string }> = {
  "2/3": { legs: 3, ks: [2], short: "Sistema 2/3", name: "Sistema 2/3 (correzione d'errore)" },
  "3/4": { legs: 4, ks: [3], short: "Sistema 3/4", name: "Sistema 3/4 (correzione d'errore)" },
  "4/5": { legs: 5, ks: [4], short: "Sistema 4/5", name: "Sistema 4/5 (correzione d'errore)" },
  "3/5": { legs: 5, ks: [3], short: "Sistema 3/5", name: "Sistema 3/5 (correzione 2 errori)" },
  "2/4": { legs: 4, ks: [2], short: "Sistema 2/4", name: "Sistema 2/4 (correzione 2 errori)" },
  "4/6": { legs: 6, ks: [4], short: "Sistema 4/6", name: "Sistema 4/6 (correzione 2 errori)" },
  "5/6": { legs: 6, ks: [5], short: "Sistema 5/6", name: "Sistema 5/6 (correzione d'errore)" },
  "trixie": { legs: 3, ks: [2, 3], short: "Trixie", name: "Sistema Trixie (3 doppie + 1 tripla)" },
  "yankee": { legs: 4, ks: [2, 3, 4], short: "Yankee", name: "Sistema Yankee (6 doppie + 4 triple + 1 quadrupla)" },
};

function combinations(n: number, k: number, start = 0, cur: number[] = [], out: number[][] = []): number[][] {
  if (cur.length === k) {
    out.push([...cur]);
    return out;
  }
  for (let i = start; i <= n - (k - cur.length); i++) {
    cur.push(i);
    combinations(n, k, i + 1, cur, out);
    cur.pop();
  }
  return out;
}

function buildSystemSpec(code: string, oddsList: number[], totalStake: number): { spec?: any; error?: string } {
  const preset = SYSTEM_PRESETS[code];
  if (!preset) return { error: "Sistema sconosciuto" };
  const n = oddsList.length;
  if (n !== preset.legs || preset.ks.some((k) => k > n)) {
    return { error: `Il sistema ${preset.short} richiede esattamente ${preset.legs} partite` };
  }
  const cols: number[][] = [];
  for (const k of preset.ks) {
    combinations(n, k, 0, [], cols);
  }
  if (!cols.length || cols.length > 60) return { error: "Sistema non valido" };
  const unitStake = totalStake / cols.length;
  if (unitStake < 0.1) {
    const minStake = Math.ceil(cols.length * 0.1 * 100) / 100;
    return { error: `Puntata minima per colonna: 0,10 € (minimo ${minStake.toFixed(2).replace(".", ",")} € per ${cols.length} colonne)` };
  }
  let sumMult = 0;
  for (const col of cols) {
    let p = 1;
    for (const idx of col) p *= oddsList[idx];
    sumMult += p;
  }
  const effectiveOdds = Math.round((sumMult / cols.length) * 100) / 100;
  const maxPayout = Math.round(unitStake * sumMult * 100) / 100;
  return {
    spec: {
      kind: "system",
      code,
      short: preset.short,
      name: preset.name,
      ks: preset.ks,
      legs: n,
      columns: cols.length,
      unit_stake: Math.round(unitStake * 10000) / 10000,
      effective_odds: effectiveOdds,
      max_payout: maxPayout,
      min_hits: Math.min(...preset.ks),
      cols,
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json(req, { error: "Devi accedere per giocare una schedina" }, 401);

    const admin = getAdminClient();

    const { data: authData, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !authData?.user) {
      return json(req, { error: "Sessione scaduta: accedi di nuovo" }, 401);
    }

    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === "object" ? rawBody : {};
    const stake = Math.round(Number(body.stake) * 100) / 100;
    const rawLegs = Array.isArray(body.legs) ? body.legs : [];
    const note = body.note ? String(body.note).trim().slice(0, 300) : null;
    const sysCode = body.system_code ? String(body.system_code).trim().toLowerCase() : "";

    if (!Number.isFinite(stake) || stake < 1 || stake > 1_000_000) {
      return json(req, { error: "Importo non valido (min 1,00 €)" }, 400);
    }
    if (rawLegs.length < 1 || rawLegs.length > 12) {
      return json(req, { error: "Seleziona da 1 a 12 partite" }, 400);
    }

    const { data: allowed, error: rlErr } = await admin.rpc("check_rate_limit", {
      p_bucket: `slip:${authData.user.id}`,
      p_limit: 30,
      p_window_sec: 3600,
    });
    if (rlErr) {
      console.error("place-slip rate_limit error:", rlErr.message);
      return json(req, { error: "Servizio momentaneamente non disponibile, riprova tra poco" }, 503);
    }
    if (allowed === false) {
      return json(req, { error: "Hai raggiunto il limite orario di schedine (30/ora)." }, 429);
    }

    const catalog = await loadCatalog();
    const byId = new Map(catalog.events.map((e) => [e.id, e]));
    const labels = catalog.labels || {};
    const seen = new Set<string>();
    const verified = [];

    for (const item of rawLegs) {
      const eventId = String(item?.event_id || "");
      const market = String(item?.market || "");
      const selection = String(item?.selection || "");
      if (!eventId || seen.has(eventId)) {
        return json(req, { error: "Non puoi inserire due selezioni sulla stessa partita" }, 400);
      }
      seen.add(eventId);
      const ev = byId.get(eventId);
      if (!ev) {
        return json(req, { error: "Una delle partite scelte non è più disponibile" }, 400);
      }
      const kickMs = Date.parse(ev.kickoff);
      if (!Number.isFinite(kickMs) || kickMs <= Date.now() + 60_000) {
        return json(req, { error: `La partita ${ev.home} – ${ev.away} è già iniziata o sta per iniziare` }, 400);
      }
      const pick = ev.odds?.[market]?.[selection];
      const oRounded = pick && Number.isFinite(pick.o) ? Math.round(pick.o * 100) / 100 : NaN;
      if (!pick || !Number.isFinite(oRounded) || oRounded <= 1 || oRounded > 500) {
        return json(req, { error: `Quota non più disponibile per ${ev.home} – ${ev.away}` }, 400);
      }
      verified.push({
        event_id: ev.id,
        home: ev.home,
        away: ev.away,
        league: ev.league,
        country: ev.country || "",
        kickoff: ev.kickoff,
        market,
        market_label: labels[market] || market,
        selection,
        odds: oRounded,
        bookmaker: pick.b || "",
        estimated: Boolean(pick.e),
      });
    }

    let systemJson = null;
    if (sysCode) {
      const built = buildSystemSpec(sysCode, verified.map((v) => v.odds), stake);
      if (!built.spec) {
        return json(req, { error: built.error || "Sistema non compatibile con il numero di partite selezionate" }, 400);
      }
      systemJson = built.spec;
    }

    const rawProd = verified.reduce((acc, v) => acc * v.odds, 1);
    const totalOdds = systemJson ? systemJson.effective_odds : Math.round(rawProd * 100) / 100;
    const potMax = systemJson ? Number(systemJson.max_payout || 0) : stake * rawProd;
    if (!Number.isFinite(totalOdds) || totalOdds <= 1 || totalOdds > 100_000) {
      return json(req, { error: "Quota totale non valida (max 100.000)" }, 400);
    }
    if (Math.round(potMax * 100) / 100 > 50_000_000) {
      return json(req, { error: "Vincita potenziale massima superata (max 50.000.000 €)" }, 400);
    }

    const { data: res, error: rpcErr } = await admin.rpc("place_user_slip", {
      p_user_id: authData.user.id,
      p_stake: stake,
      p_legs: verified,
      p_note: note,
      p_system_json: systemJson,
    });

    if (rpcErr) {
      // i messaggi scritti da noi nel database (RAISE EXCEPTION, codice P0001 o simili) sono gia' per l'utente;
      // gli altri errori di Postgres no
      const ours = /^(P0001|42501|55000|22023|54000)$/.test(String(rpcErr.code || ""));
      if (!ours) console.error("place-slip rpc error:", rpcErr.code, rpcErr.message);
      return json(req, { error: ours ? rpcErr.message : "Impossibile registrare la schedina, riprova" }, 400);
    }
    return json(req, { ok: true, ...res, system: systemJson });
  } catch (e) {
    if (e instanceof UpstreamError) {
      return json(req, { error: e.message }, 503);
    }
    console.error("place-slip internal error:", e);
    return json(req, { error: "Errore interno" }, 500);
  }
});
