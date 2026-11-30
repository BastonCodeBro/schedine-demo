// Codice comune delle funzioni Supabase di CombiBet: CORS, risposte JSON, hash e registro delle chiamate API.
import { createClient } from "npm:@supabase/supabase-js@2";

export const SITE_ORIGIN = "https://bastoncodebro.github.io";
const ALLOWED_ORIGINS = new Set([
  SITE_ORIGIN,
  "http://127.0.0.1:8000",
  "http://localhost:8000",
]);

/** Intestazioni CORS: solo il sito (e la versione locale) possono chiamare le funzioni dal browser. */
export function corsHeaders(req: Request, extraHeaders = ""): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : SITE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allow,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" + (extraHeaders ? `, ${extraHeaders}` : ""),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/** Risposta JSON con le intestazioni CORS. */
export function jsonFor(extraHeaders = "") {
  return (req: Request, body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders(req, extraHeaders), "Content-Type": "application/json" },
    });
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const service = (u: string) =>
  u.includes("generativelanguage.googleapis.com") ? "gemini"
  : u.includes("openrouter.ai/api/v1/chat") ? "openrouter"
  : u.includes("integrate.api.nvidia.com/v1/chat") ? "nvidia"
  : u.includes("api.groq.com/openai/v1/chat") ? "groq"
  : u.includes("espn.com") ? "espn"
  : u.includes("github.io") ? "github-pages"
  : u.includes("pwnedpasswords.com") ? "hibp" : "";

/** Registro delle chiamate API per la dashboard admin (conteggi per servizio e modello). Non blocca mai la funzione. */
export function installApiLog(source: string) {
  const origFetch = globalThis.fetch;
  let logClient: any = null;
  globalThis.fetch = async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : (input?.url ?? String(input));
    const svc = service(url);
    if (!svc) return origFetch(input, init);
    const t0 = Date.now();
    let model: string | null = null;
    const m = /\/models\/([\w.\-]+?):/.exec(url);
    if (m) model = m[1];
    else if ((svc === "gemini" || svc === "openrouter" || svc === "nvidia" || svc === "groq") && typeof init?.body === "string") {
      const mm = /"model"\s*:\s*"([\w.\-/:]+)"/.exec(init.body);
      if (mm) model = mm[1];
    }
    const log = (status: number, ok: boolean) => {
      try {
        if (!logClient) {
          logClient = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
        }
        const p = logClient.rpc("log_api_event", {
          p_source: source, p_service: svc, p_model: model, p_status: status, p_ok: ok, p_ms: Date.now() - t0, p_user: null,
        }).then(() => {}, () => {});
        (globalThis as any).EdgeRuntime?.waitUntil?.(p);
      } catch (_e) { /* il registro non deve mai bloccare la funzione */ }
    };
    try {
      const r = await origFetch(input, init);
      log(r.status, r.ok);
      return r;
    } catch (e) {
      log(0, false);
      throw e;
    }
  };
}
