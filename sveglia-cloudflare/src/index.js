// Sveglia oraria di CombiBet: ogni ora chiede a GitHub di avviare il workflow "CombiBet"
// (schedine.yml), perché il programmatore orario di GitHub salta spesso i giri.
// Il token GitHub sta nel segreto GH_TOKEN del Worker, mai nel codice.

const GITHUB_API = "https://api.github.com";
const DEFAULT_GAP_MIN = 40;

export default {
  // Nessuna pagina: il Worker lavora solo con l'orario.
  async fetch() {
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
