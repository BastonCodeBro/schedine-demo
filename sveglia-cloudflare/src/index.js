// Sveglia di CombiBet: ogni 15 minuti chiede a GitHub di avviare il workflow "CombiBet"
// (schedine.yml), perché il programmatore orario di GitHub salta spesso i giri.
// Il token GitHub sta nel segreto GH_TOKEN del Worker, mai nel codice.

const GITHUB_API = "https://api.github.com";
const DEFAULT_GAP_MIN = 10;

const SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S"; // chiave pubblica (la stessa dell'app)
const ADMIN_ORIGINS = new Set(["https://bastoncodebro.github.io", "http://127.0.0.1:8000", "http://localhost:8000", "http://localhost:8765", "http://127.0.0.1:8765"]);

const cors = (req, any) => {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": any ? "*" : (ADMIN_ORIGINS.has(o) ? o : "https://bastoncodebro.github.io"),
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
};
const reply = (req, body, status = 200, any = false, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req, any), "Content-Type": "application/json", ...extra } });

// Verifica che il token Supabase sia di un amministratore (rpc is_admin)
async function isAdmin(req) {
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer \S{20,}$/.test(auth)) return false;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/is_admin`, {
    method: "POST", headers: { apikey: SB_KEY, Authorization: auth, "Content-Type": "application/json" }, body: "{}",
  });
  return r.ok && (await r.json()) === true;
}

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
    const url = new URL(req.url);
    const anyOrigin = url.pathname === "/geo";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req, anyOrigin) });
    if (url.pathname === "/geo") {
      const cf = req.cf || {};
      return reply(req, {
        country: cf.country || null, region: cf.region || null, city: cf.city || null,
        tz: cf.timezone || null, isp: cf.asOrganization || null, colo: cf.colo || null,
      }, 200, true, { "Cache-Control": "no-store" });
    }
    if (url.pathname.startsWith("/admin/")) {
      if (!(await isAdmin(req))) return reply(req, { error: "Solo per l'amministratore" }, 403);
      const base = `${GITHUB_API}/repos/${env.GH_REPO}/actions/workflows/${env.GH_WORKFLOW}`;
      if (url.pathname === "/admin/runs" && req.method === "GET") {
        const r = await fetch(`${base}/runs?per_page=40`, { headers: ghHeaders(env) });
        const d = await r.json();
        const runs = (d.workflow_runs || []).map(x => ({
          id: x.id, event: x.event, status: x.status, conclusion: x.conclusion, created_at: x.created_at,
          updated_at: x.updated_at, run_started_at: x.run_started_at, url: x.html_url, number: x.run_number,
        }));
        return reply(req, { total: d.total_count, runs, rate: r.headers.get("x-ratelimit-remaining") });
      }
      if (url.pathname === "/admin/run" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const inputs = {};
        if (body.forza_ia) inputs.forza_ia = "true";
        const res = await fetch(`${base}/dispatches`, {
          method: "POST", headers: { ...ghHeaders(env), "Content-Type": "application/json" },
          body: JSON.stringify({ ref: env.GH_REF, inputs }),
        });
        if (res.status === 204) return reply(req, { ok: true });
        return reply(req, { error: `GitHub ha risposto ${res.status}`, detail: (await res.text()).slice(0, 300) }, 502);
      }
      return reply(req, { error: "Not found" }, 404);
    }
    return new Response("Not found", { status: 404 });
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
  const headers = {
    Authorization: `Bearer ${env.GH_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "combibet-sveglia",
  };

  // Se un giro è già partito da poco (da GitHub o a mano), non ne aggiungo un altro.
  // MIN_GAP_MINUTES=0 (solo per le prove) avvia comunque.
  const gap = Number(env.MIN_GAP_MINUTES ?? DEFAULT_GAP_MIN);
  const RECENT_MS = (Number.isFinite(gap) ? gap : DEFAULT_GAP_MIN) * 60 * 1000;
  if (RECENT_MS > 0) try {
    const r = await fetch(`${base}/runs?per_page=1`, { headers });
    if (r.ok) {
      const run = (await r.json()).workflow_runs?.[0];
      if (run && Date.now() - Date.parse(run.created_at) < RECENT_MS) {
        console.log(`Giro già avviato alle ${run.created_at} (${run.event}, ${run.status}): non serve.`);
        return;
      }
    } else {
      console.warn(`Controllo dei giri recenti non riuscito (${r.status}): avvio comunque.`);
    }
  } catch (err) {
    console.warn(`Controllo dei giri recenti non riuscito: ${err}`);
  }

  const res = await fetch(`${base}/dispatches`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: env.GH_REF }),
  });
  if (res.status === 204) {
    console.log("Giro orario avviato su GitHub.");
  } else {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`GitHub ha rifiutato l'avvio (${res.status}): ${body}`);
  }
}
