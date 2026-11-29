import { createClient } from "npm:@supabase/supabase-js@2";

// --- Registro chiamate API per la dashboard admin (conteggi per servizio e modello Gemini)
const __origFetch = globalThis.fetch;
const __SRC = "auth-signup";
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

// Protezione password trapelate (equivalente gratuito della funzione Pro di Supabase):
// k-anonymity su HaveIBeenPwned, inviamo solo i primi 5 caratteri dello SHA-1.
async function isLeakedPassword(password: string): Promise<boolean> {
  try {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const prefix = hex.slice(0, 5), suffix = hex.slice(5);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const r = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "CombiBet-signup" },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!r.ok) return false;
    const text = await r.text();
    for (const line of text.split("\n")) {
      const [suf, count] = line.trim().split(":");
      if (suf === suffix && Number(count) > 0) return true;
    }
    return false;
  } catch (_e) {
    return false; // se il servizio non risponde non blocchiamo la registrazione
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const ip =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";

    const { data: allowed, error: rlErr } = await admin.rpc("check_rate_limit", {
      p_bucket: `signup:${ip.slice(0, 64)}`,
      p_limit: 5,
      p_window_sec: 3600,
    });
    if (!rlErr && allowed === false) {
      return json(req, { error: "Troppi tentativi di registrazione. Riprova tra un'ora." }, 429);
    }

    const { data: settingRows } = await admin.from("app_settings").select("key,value").in("key", ["signups_enabled", "signup_bonus", "maintenance"]);
    const cfg: Record<string, any> = Object.fromEntries((settingRows || []).map((r: any) => [r.key, r.value]));
    if (cfg.signups_enabled === false || cfg.maintenance === true) {
      return json(req, { error: "Le nuove iscrizioni sono momentaneamente chiuse, riprova più tardi" }, 503);
    }
    const bonus = Number.isFinite(Number(cfg.signup_bonus)) && Number(cfg.signup_bonus) >= 0 ? Number(cfg.signup_bonus) : 1000;

    const body = await req.json().catch(() => ({}));
    const username = String(body.username || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color || "")) ? String(body.color) : "#6366f1";

    if (!/^[\p{L}\p{N} _.-]{2,24}$/u.test(username)) {
      return json(req, { error: "Il nickname deve avere tra 2 e 24 caratteri validi" }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return json(req, { error: "Indirizzo email non valido" }, 400);
    }
    if (password.length < 8 || password.length > 72) {
      return json(req, { error: "La password deve avere almeno 8 caratteri" }, 400);
    }
    if (await isLeakedPassword(password)) {
      return json(req, {
        error: "Questa password compare in archivi di password rubate: scegline una diversa (o usa Accedi con Google)",
      }, 400);
    }

    const { data: created, error: authErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { username },
    });

    if (authErr || !created?.user) {
      const msg = (authErr?.message || "").toLowerCase();
      if (msg.includes("already") || msg.includes("registered")) {
        return json(req, { error: "Questa email è già registrata: prova ad accedere" }, 409);
      }
      console.error("auth-signup createUser error:", authErr?.message);
      return json(req, { error: "Impossibile creare l'account con i dati inseriti" }, 400);
    }

    const userId = created.user.id;
    const { error: profErr } = await admin.from("profiles").insert({
      id: userId,
      username,
      color,
      bankroll: bonus,
      start_bankroll: bonus,
    });

    if (profErr) {
      await admin.auth.admin.deleteUser(userId);
      if (profErr.code === "23505") {
        const reserved = (profErr.message || "").startsWith("Questo nickname");
        return json(req, { error: reserved ? profErr.message : "Questo nickname è già in uso, scegline un altro" }, 409);
      }
      console.error("auth-signup profile error:", profErr.message);
      return json(req, { error: "Errore nel salvataggio profilo" }, 400);
    }

    await admin.from("user_history").insert({ user_id: userId, equity: bonus });
    return json(req, { ok: true, user_id: userId, username });
  } catch (e) {
    console.error("auth-signup internal error:", e);
    return json(req, { error: "Errore interno" }, 500);
  }
});
