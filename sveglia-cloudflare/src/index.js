// Sveglia di CombiBet: ogni 15 minuti chiede a GitHub di avviare il workflow "CombiBet"
// (schedine.yml), perché il programmatore orario di GitHub salta spesso i giri.
// Il token GitHub sta nel segreto GH_TOKEN del Worker, mai nel codice.

const GITHUB_API = "https://api.github.com";
const DEFAULT_GAP_MIN = 10;
const ACTIVE_RUN_WINDOW_MS = 45 * 60 * 1000;
const MANUAL_COOLDOWN_MS = 15 * 1000;

const DEFAULT_SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const DEFAULT_SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S"; // chiave pubblica (fallback se manca in wrangler.toml)
const ADMIN_ORIGINS = new Set([
  "https://bastoncodebro.github.io",
  "http://127.0.0.1:8000",
  "http://localhost:8000",
  "http://localhost:8765",
  "http://127.0.0.1:8765",
]);
const GEO_ORIGINS = new Set([
  ...ADMIN_ORIGINS,
  "https://localhost",
  "capacitor://localhost",
]);

let lastManualRunAt = 0;

const cors = (req, isGeo = false) => {
  const o = req.headers.get("origin") || "";
  const allowed = isGeo ? GEO_ORIGINS : ADMIN_ORIGINS;
  return {
    "Access-Control-Allow-Origin": allowed.has(o) ? o : "https://bastoncodebro.github.io",
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
};
const reply = (req, body, status = 200, isGeo = false, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req, isGeo), "Content-Type": "application/json", ...extra } });

// Verifica che il token Supabase sia di un amministratore (rpc is_admin)
async function isAdmin(req, env) {
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S{20,}$/i.test(auth)) return false;
  const sbUrl = env.SB_URL || DEFAULT_SB_URL;
  const sbKey = env.SB_KEY || DEFAULT_SB_KEY;
  try {
    const r = await fetch(`${sbUrl}/rest/v1/rpc/is_admin`, {
      method: "POST",
      signal: AbortSignal.timeout(5000),
      headers: { apikey: sbKey, Authorization: auth, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!r.ok) {
      await r.body?.cancel();
      return false;
    }
    return (await r.json()) === true;
  } catch (e) {
    console.error("isAdmin check failed:", String(e).slice(0, 160));
    return false;
  }
}

const ACTIVE_GH_STATUSES = new Set(["in_progress", "queued", "waiting", "pending", "requested"]);

const ghHeaders = env => ({
  Authorization: `Bearer ${env.GH_TOKEN}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "combibet-sveglia",
});

export default {
  // /geo: paese e citta' di chi apre l'app (per le statistiche della dashboard admin)
  // /admin/runs e /admin/run: giri nel cloud, solo per l'amministratore
  async fetch(req, env) {
    try {
      const url = new URL(req.url);
      const isGeo = url.pathname === "/geo";
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req, isGeo) });
      if (isGeo) {
        if (req.method !== "GET" && req.method !== "HEAD") return reply(req, { error: "Metodo non consentito" }, 405, true);
        const cf = req.cf || {};
        return reply(req, {
          country: cf.country || null, region: cf.region || null, city: cf.city || null,
          tz: cf.timezone || null, isp: cf.asOrganization || null, colo: cf.colo || null,
        }, 200, true, { "Cache-Control": "no-store" });
      }
      if (url.pathname.startsWith("/admin/")) {
        if (!(await isAdmin(req, env))) return reply(req, { error: "Solo per l'amministratore" }, 403);
        if (!env.GH_TOKEN) return reply(req, { error: "Configurazione GitHub mancante" }, 503);
        const base = `${GITHUB_API}/repos/${env.GH_REPO}/actions/workflows/${env.GH_WORKFLOW}`;
        if (url.pathname === "/admin/runs") {
          if (req.method !== "GET") return reply(req, { error: "Metodo non consentito" }, 405);
          try {
            const r = await fetch(`${base}/runs?per_page=40`, {
              headers: ghHeaders(env),
              signal: AbortSignal.timeout(8000),
            });
            if (!r.ok) {
              await r.body?.cancel();
              console.error("admin/runs github error:", r.status);
              return reply(req, { error: "Impossibile leggere i giri da GitHub" }, 502);
            }
            const d = await r.json();
            const runs = (d.workflow_runs || []).map(x => ({
              id: x.id, event: x.event, status: x.status, conclusion: x.conclusion, created_at: x.created_at,
              updated_at: x.updated_at, run_started_at: x.run_started_at, url: x.html_url, number: x.run_number,
            }));
            return reply(req, { total: d.total_count, runs, rate: r.headers.get("x-ratelimit-remaining") });
          } catch (e) {
            console.error("admin/runs fetch error:", String(e).slice(0, 160));
            return reply(req, { error: "Errore di collegamento con GitHub" }, 502);
          }
        }
        if (url.pathname === "/admin/run") {
          if (req.method !== "POST") return reply(req, { error: "Metodo non consentito" }, 405);
          const now = Date.now();
          if (now - lastManualRunAt < MANUAL_COOLDOWN_MS) {
            return reply(req, { error: "Un giro è appena stato avviato, attendi qualche secondo." }, 429);
          }
          const prevManual = lastManualRunAt;
          lastManualRunAt = now;
          try {
            const chk = await fetch(`${base}/runs?per_page=3`, { headers: ghHeaders(env), signal: AbortSignal.timeout(5000) });
            if (chk.ok) {
              const runs = (await chk.json()).workflow_runs || [];
              const recent = runs.find(x => Date.now() - Date.parse(x.created_at) < MANUAL_COOLDOWN_MS);
              if (recent) return reply(req, { error: "Un giro è appena stato avviato, attendi qualche secondo." }, 429);
            } else {
              await chk.body?.cancel();
            }
          } catch (_e) { /* prosegui */ }
          const rawBody = await req.json().catch(() => null);
          const body = rawBody && typeof rawBody === "object" ? rawBody : {};
          const inputs = {};
          if (body.forza_ia === true) inputs.forza_ia = "true";
          try {
            const res = await fetch(`${base}/dispatches`, {
              method: "POST",
              signal: AbortSignal.timeout(8000),
              headers: { ...ghHeaders(env), "Content-Type": "application/json" },
              body: JSON.stringify({ ref: env.GH_REF, inputs }),
            });
            if (res.status === 204) return reply(req, { ok: true });
            lastManualRunAt = prevManual;
            console.error("admin/run github error:", res.status, (await res.text()).slice(0, 300));
            return reply(req, { error: "GitHub non ha accettato l'avvio del giro" }, 502);
          } catch (e) {
            lastManualRunAt = prevManual;
            console.error("admin/run fetch error:", String(e).slice(0, 160));
            return reply(req, { error: "Errore di collegamento con GitHub" }, 502);
          }
        }
        return reply(req, { error: "Not found" }, 404);
      }
      return new Response("Not found", { status: 404 });
    } catch (e) {
      console.error("worker unhandled error:", String(e).slice(0, 200));
      return reply(req, { error: "Errore interno" }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sveglia(env));
  },
};

async function sveglia(env) {
  if (!env.GH_TOKEN) {
    console.error("Manca il segreto GH_TOKEN: esegui `npx wrangler secret put GH_TOKEN`.");
    return;
  }
  const base = `${GITHUB_API}/repos/${env.GH_REPO}/actions/workflows/${env.GH_WORKFLOW}`;
  const headers = ghHeaders(env);

  // Se un giro è già in corso/in coda (entro 45 min) o appena partito (da GitHub o a mano), non ne aggiungo un altro.
  // MIN_GAP_MINUTES=0 (solo per le prove) salta il solo controllo sul gap recente.
  const gap = Number(env.MIN_GAP_MINUTES ?? DEFAULT_GAP_MIN);
  const RECENT_MS = (Number.isFinite(gap) ? gap : DEFAULT_GAP_MIN) * 60 * 1000;
  try {
    const r = await fetch(`${base}/runs?per_page=5`, { headers, signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const runs = (await r.json()).workflow_runs || [];
      const active = runs.find(
        x => ACTIVE_GH_STATUSES.has(x.status)
          && (Date.now() - Date.parse(x.created_at) < ACTIVE_RUN_WINDOW_MS),
      );
      if (active) {
        console.log(`Giro già attivo (${active.status}, avviato alle ${active.created_at}): non serve.`);
        return;
      }
      const latest = runs[0];
      if (RECENT_MS > 0 && latest && Date.now() - Date.parse(latest.created_at) < RECENT_MS) {
        console.log(`Giro già avviato alle ${latest.created_at} (${latest.event}, ${latest.status}): non serve.`);
        return;
      }
    } else {
      await r.body?.cancel();
      if (r.status === 403 || r.status === 429) {
        console.warn(`Rate limit GitHub (${r.status}): salto questo giro.`);
        return;
      }
      console.warn(`Controllo dei giri recenti non riuscito (${r.status}): avvio comunque.`);
    }
  } catch (err) {
    console.warn(`Controllo dei giri recenti non riuscito: ${err}`);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${base}/dispatches`, {
        method: "POST",
        signal: AbortSignal.timeout(8000),
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ref: env.GH_REF }),
      });
      if (res.status === 204) {
        console.log("Giro avviato su GitHub.");
        return;
      }
      const body = (await res.text()).slice(0, 300);
      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      throw new Error(`GitHub ha rifiutato l'avvio (${res.status}): ${body}`);
    } catch (err) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      throw err;
    }
  }
}
