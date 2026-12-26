// Codice comune delle funzioni Supabase di CombiBet: CORS, risposte JSON, hash e registro delle chiamate API.
import { createClient } from "npm:@supabase/supabase-js@2";

export const SITE_ORIGIN = "https://bastoncodebro.github.io";
const ALLOWED_ORIGINS = new Set([
  SITE_ORIGIN,
  "http://127.0.0.1:8000",
  "http://localhost:8000",
  "http://127.0.0.1:8765",
  "http://localhost:8765",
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

let _adminClient: any = null;
export function getAdminClient() {
  if (!_adminClient) {
    _adminClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
  }
  return _adminClient;
}

export function clientIp(req: Request): string {
  const cfIp = (req.headers.get("cf-connecting-ip") || "").trim();
  if (cfIp) return cfIp.slice(0, 64);
  const realIp = (req.headers.get("x-real-ip") || "").trim();
  if (realIp) return realIp.slice(0, 64);
  const xff = (req.headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  return (xff[xff.length - 1] || "unknown").slice(0, 64);
}

/** Verifica x-cron-secret contro una o piu' chiavi con pre-check rate-limit per IP sui soli tentativi falliti. */
export async function verifyCronSecret(
  req: Request,
  admin: any,
  keys: string[],
  bucketPrefix: string,
): Promise<{ ok: boolean; status: number }> {
  const bucket = `cron_fail:${bucketPrefix}:${clientIp(req)}`;
  try {
    const { data: limited, error: rlErr } = await admin.rpc("is_rate_limited", {
      p_bucket: bucket,
      p_limit: 20,
      p_window_sec: 3600,
    });
    if (!rlErr && limited === true) return { ok: false, status: 429 };
  } catch (_e) { /* prosegui */ }
  const raw = (req.headers.get("x-cron-secret") || "").trim();
  if (!raw || raw.length > 256) return { ok: false, status: 401 };
  const hex = await sha256Hex(raw);
  for (const key of keys) {
    const { data, error } = await admin.rpc("verify_cron_secret", { p_key: key, p_sha256_hex: hex });
    if (error) return { ok: false, status: 503 };
    if (data === true) return { ok: true, status: 200 };
  }
  try {
    const { data: allowed } = await admin.rpc("check_rate_limit", {
      p_bucket: bucket,
      p_limit: 20,
      p_window_sec: 3600,
    });
    if (allowed === false) return { ok: false, status: 429 };
  } catch (_e) { /* non blocca */ }
  return { ok: false, status: 401 };
}

const service = (u: string) =>
  u.includes("generativelanguage.googleapis.com") ? "gemini"
  : u.includes("openrouter.ai/api/v1/chat") ? "openrouter"
  : u.includes("api.groq.com/openai/v1/chat") ? "groq"
  : u.includes("integrate.api.nvidia.com") ? "nvidia"
  : u.includes("api.brevo.com") ? "brevo"
  : (u.includes("fcm.googleapis.com") || u.includes("oauth2.googleapis.com")) ? "fcm"
  : u.includes("espn.com") ? "espn"
  : u.includes("euroleague.net") ? "euroleague"
  : u.includes("github.io") ? "github-pages"
  : u.includes("pwnedpasswords.com") ? "hibp" : "";

/** Registro delle chiamate API per la dashboard admin (conteggi per servizio e modello). Non blocca mai la funzione. */
export function installApiLog(source: string) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : (input?.url ?? String(input));
    const svc = service(url);
    if (!svc) return origFetch(input, init);
    const t0 = Date.now();
    let model: string | null = null;
    const m = /\/models\/([\w.\-]+?):/.exec(url);
    if (m) model = m[1];
    else if ((svc === "gemini" || svc === "openrouter" || svc === "groq" || svc === "nvidia") && typeof init?.body === "string") {
      const mm = /"model"\s*:\s*"([\w.\-/:]+)"/.exec(init.body);
      if (mm) model = mm[1];
    }
    const log = (status: number, ok: boolean) => {
      try {
        const logClient = getAdminClient();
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
    } catch (e: any) {
      // Non loggare come falso errore gli abort intenzionali (es. hedging in chat-sofia), ma logga i timeout
      const isCancelledAbort = e?.name === "AbortError" && init?.signal?.aborted && !/timeout/i.test(String(init?.signal?.reason || e?.message || ""));
      if (!isCancelledAbort) log(0, false);
      throw e;
    }
  };
}
