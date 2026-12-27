// «Password dimenticata»: due azioni.
//   request {email}               manda per email il link per scegliere una nuova password
//   reset   {token_hash,password} cambia la password, chiude gli altri accessi e fa entrare
// La risposta a "request" e' sempre la stessa, che l'account esista o no: non si puo' usare per scoprire chi e' iscritto.
import { clientIp, corsHeaders, getAdminClient, installApiLog, jsonFor } from "../_shared/http.ts";
import { type EmailContent, passwordChangedEmail, recoveryEmail, sendBrevoEmail, SITE_URL, socialLoginEmail } from "../_shared/email.ts";
import { isLeakedPassword, passwordError } from "../_shared/password.ts";

installApiLog("auth-password");

const json = jsonFor();
const BREVO_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const MAIL_FROM = Deno.env.get("MAIL_FROM") ?? "";
const MAILER_ON = BREVO_KEY.length > 10 && MAIL_FROM.includes("@");
const AUTH_URL = `${Deno.env.get("SUPABASE_URL") ?? ""}/auth/v1`;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,200}$/;
const UNAVAILABLE = "Servizio momentaneamente non disponibile, riprova tra poco";
const LINK_KO = "Il link è scaduto o è già stato usato: chiedine uno nuovo";

/** true = si puo' procedere, false = troppi tentativi, null = database non raggiungibile. */
async function allow(admin: any, bucket: string, limit: number): Promise<boolean | null> {
  const { data, error } = await admin.rpc("check_rate_limit", { p_bucket: bucket, p_limit: limit, p_window_sec: 3600 });
  if (error) {
    console.error("auth-password rate_limit error:", error.message);
    return null;
  }
  return data !== false;
}

/** Il lavoro prosegue dopo la risposta: cosi' il tempo di risposta non dice se l'account esiste. */
function inBackground(work: Promise<unknown>): void {
  const safe = work.catch((e) => console.error("auth-password background error:", e));
  (globalThis as any).EdgeRuntime?.waitUntil?.(safe);
}

async function sendMail(admin: any, to: string, tag: string, mail: EmailContent): Promise<void> {
  if (!MAILER_ON) return;
  // stesso tetto orario della registrazione: il piano gratuito di Brevo e' uno solo
  if (await allow(admin, "brevo:global_hour", 50) !== true) {
    console.error("auth-password: email non inviata, tetto orario raggiunto:", tag);
    return;
  }
  if (!(await sendBrevoEmail({ apiKey: BREVO_KEY, from: MAIL_FROM, to, tag, ...mail }))) {
    console.error("auth-password: email non inviata:", tag);
  }
}

async function sendRecovery(admin: any, email: string): Promise<void> {
  const { data, error } = await admin.rpc("password_recovery_target", { p_email: email });
  if (error) throw new Error(error.message);
  const who = Array.isArray(data) ? data[0] : data;
  if (!who?.metodo) return; // nessun account con questa email, oppure account sospeso
  const username = String(who.username || "");
  if (who.metodo !== "password") {
    await sendMail(admin, email, "password-social", socialLoginEmail(username, who.metodo === "facebook" ? "Facebook" : "Google"));
    return;
  }
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "recovery", email });
  const token = link?.properties?.hashed_token || "";
  if (linkErr || !token) throw new Error(linkErr?.message || "link di recupero mancante");
  await sendMail(admin, email, "password-recovery", recoveryEmail(username, `${SITE_URL}?recupero=${encodeURIComponent(token)}`));
}

const auth = (path: string, method: string, body: unknown, bearer?: string) =>
  fetch(`${AUTH_URL}${path}`, {
    method,
    signal: AbortSignal.timeout(15_000),
    headers: { apikey: SERVICE_KEY, "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const admin = getAdminClient();
    const ip = clientIp(req);
    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === "object" ? rawBody : {};

    if (body.action === "request") {
      const email = String(body.email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 160) return json(req, { error: "Indirizzo email non valido" }, 400);
      if (!MAILER_ON) return json(req, { error: UNAVAILABLE }, 503);
      const byIp = await allow(admin, `recupero:${ip}`, 5);
      if (byIp === null) return json(req, { error: UNAVAILABLE }, 503);
      if (!byIp) return json(req, { error: "Troppe richieste. Riprova tra un'ora." }, 429);
      const byEmail = await allow(admin, `recupero_email:${email}`, 3);
      if (byEmail === null) return json(req, { error: UNAVAILABLE }, 503);
      if (!byEmail) return json(req, { error: "Troppe richieste per questa email. Controlla la casella o riprova tra un'ora." }, 429);
      inBackground(sendRecovery(admin, email));
      return json(req, { ok: true });
    }

    if (body.action === "reset") {
      const token = String(body.token_hash || ""), password = String(body.password || "");
      // tutti i controlli possibili PRIMA di usare il link, che vale una volta sola
      if (!TOKEN_RE.test(token)) return json(req, { error: LINK_KO, code: "link" }, 400);
      const bad = passwordError(password);
      if (bad) return json(req, { error: bad }, 400);
      const ok = await allow(admin, `recupero_nuova:${ip}`, 20);
      if (ok === null) return json(req, { error: UNAVAILABLE }, 503);
      if (!ok) return json(req, { error: "Troppi tentativi. Riprova tra un'ora." }, 429);
      if (await isLeakedPassword(password)) {
        return json(req, { error: "Questa password compare in archivi di password rubate: scegline una diversa" }, 400);
      }

      const vr = await auth("/verify", "POST", { type: "recovery", token_hash: token });
      const s = await vr.json().catch(() => ({}));
      if (!vr.ok || !s?.access_token || !s?.user?.id) {
        if (vr.status >= 500 || vr.status === 429) return json(req, { error: UNAVAILABLE }, 503);
        return json(req, { error: LINK_KO, code: "link" }, 400);
      }

      let session: any = s;
      let usedAdmin = false;
      const ur = await auth("/user", "PUT", { password }, s.access_token);
      const ud = await ur.json().catch(() => ({}));
      // "same_password": e' gia' quella giusta, la persona vuole solo entrare
      if (!ur.ok && ud?.error_code !== "same_password") {
        const { error } = await admin.auth.admin.updateUserById(s.user.id, { password });
        if (error) {
          console.error("auth-password update error:", ur.status, ud?.error_code, error.message);
          await auth("/logout?scope=local", "POST", undefined, s.access_token).catch(() => {});
          return json(req, { error: "Non riesco a salvare la nuova password: chiedi un nuovo link e riprova", code: "link" }, 502);
        }
        usedAdmin = true;
        // admin.updateUserById chiude tutte le sessioni (compresa quella di /verify): apriamo una sessione nuova
        session = null;
        if (s.user.email) {
          const tr = await auth("/token?grant_type=password", "POST", { email: s.user.email, password }).catch(() => null);
          const td = tr ? await tr.json().catch(() => ({})) : {};
          if (tr?.ok && td?.access_token) session = td;
          else console.error("auth-password re-login after admin update:", tr?.status ?? "rete");
        }
      }
      // chi era entrato con la vecchia password resta fuori, su ogni dispositivo (admin update li ha gia' chiusi tutti)
      if (!usedAdmin) {
        const lr = await auth("/logout?scope=others", "POST", undefined, session.access_token).catch(() => null);
        if (!lr?.ok) console.error("auth-password logout others:", lr?.status ?? "rete");
        await lr?.body?.cancel();
      }

      if (s.user.email) {
        inBackground((async () => {
          const { data: prof } = await admin.from("profiles").select("username").eq("id", s.user.id).maybeSingle();
          await sendMail(admin, s.user.email, "password-changed", passwordChangedEmail(String(prof?.username || "")));
        })());
      }
      return json(req, session
        ? { ok: true, session: { access_token: session.access_token, refresh_token: session.refresh_token, expires_in: session.expires_in, user: session.user } }
        : { ok: true, relogin: true, email: s.user.email || "" });
    }

    return json(req, { error: "Richiesta non valida" }, 400);
  } catch (e) {
    console.error("auth-password internal error:", e);
    return json(req, { error: "Errore interno" }, 500);
  }
});
