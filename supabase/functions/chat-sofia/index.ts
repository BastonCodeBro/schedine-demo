import { createClient } from "npm:@supabase/supabase-js@2";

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

let cacheCtx: { dossiers: Record<string, any>; intel: any[]; slips: any[] } | null = null;
let cacheAt = 0;

async function loadContext() {
  if (cacheCtx && Date.now() - cacheAt < 5 * 60_000) return cacheCtx;
  const [dos, intl, slp] = await Promise.all([
    fetch(`${DATA_BASE}/dossiers.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    fetch(`${DATA_BASE}/intel.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    fetch(`${DATA_BASE}/slips.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
  ]);
  cacheCtx = {
    dossiers: dos && typeof dos === "object" ? dos : {},
    intel: Array.isArray(intl) ? intl : [],
    slips: Array.isArray(slp) ? slp : [],
  };
  cacheAt = Date.now();
  return cacheCtx;
}

function localFallbackReply(message: string, ctx: { dossiers: Record<string, any>; intel: any[] }, cart: any[]): string {
  const q = message.toLowerCase();
  if (cart.length && (q.includes("schedina") || q.includes("bozza") || q.includes("pensi") || q.includes("analiz"))) {
    const notes: string[] = [];
    for (const c of cart.slice(0, 6)) {
      const dos = ctx.dossiers[c.event_id];
      const it = dos?.intel || ctx.intel.find((x) => x.event_id === c.event_id);
      const warns: string[] = [];
      if (dos?.decision?.checks?.trap_prob >= 0.58) warns.push("possibile partita trappola");
      if ((it?.assenze_casa?.length || 0) + (it?.assenze_ospite?.length || 0) >= 2) warns.push("diverse assenze");
      if (dos?.weather?.adverse) warns.push(`meteo avverso (${dos.weather.label})`);
      notes.push(`• ${c.home}–${c.away} (${c.selection} @${c.odds}): ${warns.length ? "attenzione a " + warns.join(", ") : "nessun allarme particolare dal dossier"}.`);
    }
    return `Ho controllato la tua bozza (${cart.length} selezioni):\n${notes.join("\n")}\n\nRicorda: qui si gioca solo con euro virtuali!`;
  }

  const hits = ctx.intel.filter((r) => {
    const hay = `${r.home} ${r.away} ${r.league} ${r.country}`.toLowerCase();
    return q.split(/\s+/).some((w) => w.length >= 4 && hay.includes(w));
  }).slice(0, 3);

  const list = hits.length ? hits : ctx.intel.slice(0, 3);
  if (!list.length) {
    return "Al momento non ho ancora dossier freschi caricati: riprova tra qualche minuto dopo il prossimo giro orario!";
  }
  const lines = list.map((r) => {
    const ass = [...(r.assenze_casa || []), ...(r.assenze_ospite || [])].slice(0, 3);
    const w = r.weather?.adverse ? ` Meteo: ${r.weather.label}.` : "";
    return `• ${r.home} – ${r.away} (${r.league}): ${r.sintesi || "gara equilibrata."}${ass.length ? ` Assenti: ${ass.join(", ")}.` : ""}${w}`;
  });
  return `${hits.length ? "Ecco cosa dicono i dossier sulle gare cercate" : "Ecco le partite più calde dai nostri dossier di oggi"}:\n${lines.join("\n")}`;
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

async function askInteractions(
  apiKey: string,
  model: string,
  prompt: string,
): Promise<{ text: string | null; skipFallback: boolean }> {
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model,
        input: prompt,
        generation_config: { thinking_level: "low" },
      }),
    });
    if (!r.ok) {
      const errTxt = (await r.text()).slice(0, 220);
      console.error("chat-sofia gemini error (interactions):", model, r.status, errTxt);
      return { text: null, skipFallback: r.status === 503 || r.status === 429 };
    }
    const d = await r.json();
    const txt = extractInteractionText(d);
    return { text: txt || null, skipFallback: false };
  } catch (e) {
    console.error("chat-sofia gemini exception (interactions):", model, String(e).slice(0, 200));
    return { text: null, skipFallback: false };
  }
}

async function askGemini(apiKey: string, prompt: string): Promise<{ text: string; model: string } | null> {
  const models = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemma-4-31b-it",
    "gemma-4-26b-a4b-it",
  ];
  for (const model of models) {
    if (model.startsWith("gemini-4-")) {
      const inter = await askInteractions(apiKey, model, prompt);
      if (inter.text) return { text: inter.text, model };
      if (inter.skipFallback) continue;
    }
    try {
      const genCfg: Record<string, unknown> = { maxOutputTokens: 350 };
      if (!model.startsWith("gemini-4-")) genCfg.temperature = 0.4;
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: genCfg,
          }),
        },
      );
      if (!r.ok) {
        const errTxt = (await r.text()).slice(0, 220);
        console.error("chat-sofia gemini error:", model, r.status, errTxt);
        continue;
      }
      const d = await r.json();
      const parts = d?.candidates?.[0]?.content?.parts || [];
      const txt = parts.filter((p: any) => !p.thought).map((p: any) => p.text || "").join("").trim();
      if (txt) return { text: txt, model };
    } catch (e) {
      console.error("chat-sofia gemini exception:", model, String(e).slice(0, 200));
      continue;
    }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    const ip = (req.headers.get("x-forwarded-for") || "anon").split(",")[0].trim().slice(0, 48);
    const { data: allowed } = await admin.rpc("check_rate_limit", {
      p_bucket: `chat:${ip}`,
      p_limit: 25,
      p_window_sec: 3600,
    });
    if (allowed === false) {
      return json(req, { error: "Troppe domande in un'ora, riprova tra poco." }, 429);
    }

    const body = await req.json().catch(() => ({}));
    const message = String(body.message || "").trim().slice(0, 400);
    const cart = Array.isArray(body.cart) ? body.cart.slice(0, 12) : [];
    const activeEventId = String(body.active_event_id || "");
    if (!message) return json(req, { error: "Scrivi una domanda per Sofia." }, 400);

    const ctx = await loadContext();
    const gemKey = (Deno.env.get("GEMINI_API_KEY") || "").trim().replace(/^["']|["']$/g, "");
    if (!gemKey) {
      console.error("chat-sofia missing GEMINI_API_KEY secret");
      return json(req, { reply: localFallbackReply(message, ctx, cart), model: "dossier-local" });
    }

    const topIntel = ctx.intel.slice(0, 12).map((r) =>
      `${r.home} - ${r.away} (${r.league}): ${r.sintesi || ""} | assenze: ${[...(r.assenze_casa || []), ...(r.assenze_ospite || [])].join(", ")}`
    ).join("\n");
    const cartTxt = cart.length
      ? cart.map((c: any) => `${c.home}-${c.away}: ${c.market} ${c.selection} @${c.odds}`).join("; ")
      : "vuota";
    const activeTxt = activeEventId && ctx.dossiers[activeEventId]
      ? JSON.stringify({
          home: ctx.dossiers[activeEventId].home,
          away: ctx.dossiers[activeEventId].away,
          intel: ctx.dossiers[activeEventId].intel?.sintesi,
          weather: ctx.dossiers[activeEventId].weather,
        })
      : "";

    const prompt = `Sei Sofia, l'analista calcistica di CombiBet (gioco DEMO con soli euro virtuali).
Rispondi in italiano semplice, amichevole e conciso (max 110 parole), senza gergo tecnico inutile.
Bozza utente: ${cartTxt}
${activeTxt ? `Partita aperta: ${activeTxt}` : ""}
Dossier principali di oggi:
${topIntel}

Domanda utente: ${message}`;

    const ai = await askGemini(gemKey, prompt);
    if (ai) return json(req, { reply: ai.text, model: ai.model });
    return json(req, { reply: localFallbackReply(message, ctx, cart), model: "dossier-local" });
  } catch (e) {
    console.error("chat-sofia error:", e);
    return json(req, { error: "Errore temporaneo" }, 500);
  }
});
