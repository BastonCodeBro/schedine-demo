import { clientIp, corsHeaders, getAdminClient, installApiLog, jsonFor, verifyCronSecret } from "../_shared/http.ts";
import { confirmEmail, sendBrevoEmail, SITE_URL } from "../_shared/email.ts";

installApiLog("auth-signup");

const json = jsonFor();

// Protezione password trapelate (equivalente gratuito della funzione Pro di Supabase):
// k-anonymity su HaveIBeenPwned, inviamo solo i primi 5 caratteri dello SHA-1.
async function isLeakedPassword(password: string): Promise<boolean> {
  try {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const prefix = hex.slice(0, 5), suffix = hex.slice(5);
    const r = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "CombiBet-signup" },
      signal: AbortSignal.timeout(10_000),
    });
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

// Email di conferma tramite Brevo (piano gratuito, 300 email al giorno). Senza i secret BREVO_API_KEY e MAIL_FROM
// la registrazione resta senza conferma, come prima.
const BREVO_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const MAIL_FROM = Deno.env.get("MAIL_FROM") ?? "";
const MAILER_ON = BREVO_KEY.length > 10 && MAIL_FROM.includes("@");
const CONFIRM_URL = SITE_URL;

async function sendConfirmEmail(to: string, username: string, tokenHash: string, bonus: number): Promise<boolean> {
  const link = `${CONFIRM_URL}?conferma=${encodeURIComponent(tokenHash)}`;
  const mail = confirmEmail(username, link, bonus);
  return await sendBrevoEmail({ apiKey: BREVO_KEY, from: MAIL_FROM, to, tag: "signup-confirm", ...mail });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  try {
    const admin = getAdminClient();

    // Il cron settimanale (combibet-brevo-keepalive) tiene viva la chiave Brevo, che si disattiva dopo 90 giorni
    // senza chiamate: una lettura leggera delle statistiche delle email transazionali.
    const cronSecret = (req.headers.get("x-cron-secret") || "").trim();
    if (cronSecret) {
      const auth = await verifyCronSecret(req, admin, ["internal"], "auth_signup_cron");
      if (!auth.ok) return json(req, { error: "Non autorizzato" }, auth.status);
      if (!MAILER_ON) return json(req, { ok: true, keepalive: "email non configurate" });
      const r = await fetch("https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1", {
        headers: { "api-key": BREVO_KEY, "Accept": "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) console.error("auth-signup keepalive brevo:", r.status, (await r.text()).slice(0, 200));
      else await r.body?.cancel();
      return json(req, { ok: r.ok, keepalive: r.status }, r.ok ? 200 : 502);
    }

    const ip = clientIp(req);

    const { data: allowed, error: rlErr } = await admin.rpc("check_rate_limit", {
      p_bucket: `signup:${ip}`,
      p_limit: 5,
      p_window_sec: 3600,
    });
    if (rlErr) {
      console.error("auth-signup rate_limit error:", rlErr.message);
      return json(req, { error: "Registrazione momentaneamente non disponibile, riprova tra poco" }, 503);
    }
    if (allowed === false) {
      return json(req, { error: "Troppi tentativi di registrazione. Riprova tra un'ora." }, 429);
    }

    const { data: settingRows, error: setErr } = await admin.from("app_settings").select("key,value").in("key", ["signups_enabled", "signup_bonus", "maintenance"]);
    if (setErr) {
      console.error("auth-signup settings error:", setErr.message);
      return json(req, { error: "Registrazione momentaneamente non disponibile, riprova tra poco" }, 503);
    }
    const cfg: Record<string, any> = Object.fromEntries((settingRows || []).map((r: any) => [r.key, r.value]));
    if (cfg.signups_enabled === false || cfg.maintenance === true) {
      return json(req, { error: "Le nuove iscrizioni sono momentaneamente chiuse, riprova più tardi" }, 503);
    }
    const bonus = Number.isFinite(Number(cfg.signup_bonus)) && Number(cfg.signup_bonus) >= 0 ? Number(cfg.signup_bonus) : 1000;

    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === "object" ? rawBody : {};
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

    const { data: emailAllowed, error: rlEmailErr } = await admin.rpc("check_rate_limit", {
      p_bucket: `signup_email:${email}`,
      p_limit: 3,
      p_window_sec: 3600,
    });
    if (rlEmailErr) {
      console.error("auth-signup email rate_limit error:", rlEmailErr.message);
      return json(req, { error: "Registrazione momentaneamente non disponibile, riprova tra poco" }, 503);
    }
    if (emailAllowed === false) {
      return json(req, { error: "Troppi tentativi con questa email. Controlla la casella o riprova tra un'ora." }, 429);
    }

    if (await isLeakedPassword(password)) {
      return json(req, {
        error: "Questa password compare in archivi di password rubate: scegline una diversa (o usa Accedi con Google)",
      }, 400);
    }

    // Verifica disponibilita' nickname PRIMA di toccare eventuali account pendenti o emettere il biglietto (anti-DoS).
    const { data: uStatus, error: uStatErr } = await admin.rpc("username_status", { p_name: username });
    if (uStatErr) {
      console.error("auth-signup username_status error:", uStatErr.message);
      return json(req, { error: "Registrazione momentaneamente non disponibile, riprova tra poco" }, 503);
    }
    if (uStatus === "non_valido") {
      return json(req, { error: "Il nickname deve avere tra 2 e 24 caratteri validi" }, 400);
    }
    if (uStatus === "agente") {
      return json(req, { error: "Questo nickname è il nome di un agente IA, scegline un altro" }, 409);
    }

    let pendingId: string | null = null;
    if (uStatus !== "ok") {
      // Se il nickname e' preso, consenti il reinvio solo se appartiene allo stesso account pendente (non confermato).
      if (MAILER_ON) {
        const { data: pid } = await admin.rpc("pending_signup_user", { p_email: email });
        if (pid) {
          const { data: prof } = await admin.from("profiles").select("username").eq("id", String(pid)).maybeSingle();
          const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
          if (prof?.username && norm(prof.username) === norm(username)) {
            pendingId = String(pid);
          }
        }
      }
      if (!pendingId) {
        return json(req, { error: "Questo nickname è già in uso, scegline un altro" }, 409);
      }
    }

    // Account email mai confermato: si puo' sostituire solo se creato da >= 15 min (anti-hijack)
    if (MAILER_ON) {
      if (!pendingId) {
        const { data: pid } = await admin.rpc("pending_signup_user", { p_email: email });
        if (pid) pendingId = String(pid);
      }
      if (pendingId) {
        const { data: pUser } = await admin.auth.admin.getUserById(pendingId);
        const createdMs = Date.parse(pUser?.user?.created_at || "");
        if (Number.isFinite(createdMs) && Date.now() - createdMs < 15 * 60_000) {
          return json(req, { error: "Un'email di conferma è già stata inviata di recente: controlla la casella o riprova tra 15 minuti." }, 429);
        }
        const { error: delErr } = await admin.auth.admin.deleteUser(pendingId);
        if (delErr) {
          console.error("auth-signup delete pending error:", delErr.message);
          return json(req, { error: "Registrazione momentaneamente non disponibile, riprova tra poco" }, 503);
        }
      }
      const { data: brevoAllowed, error: rlBrevoErr } = await admin.rpc("check_rate_limit", {
        p_bucket: "brevo:global_hour",
        p_limit: 50,
        p_window_sec: 3600,
      });
      if (rlBrevoErr) {
        console.error("auth-signup brevo rate_limit error:", rlBrevoErr.message);
        return json(req, { error: "Servizio email temporaneamente non disponibile, riprova tra poco" }, 503);
      }
      if (brevoAllowed === false) {
        return json(req, { error: "Servizio email temporaneamente saturo, riprova tra qualche minuto" }, 503);
      }
    }

    // Biglietto monouso: il database accetta registrazioni email solo se passano da qui (trigger guard_email_signup).
    const { error: ticketErr } = await admin.rpc("issue_signup_ticket", { p_email: email });
    if (ticketErr) {
      console.error("auth-signup ticket error:", ticketErr.message);
      return json(req, { error: "Registrazione momentaneamente non disponibile, riprova tra poco" }, 503);
    }

    // Con il servizio email: account da confermare con il link. Senza: account subito attivo (come prima).
    let created: any = null, authErr: any = null, tokenHash = "";
    if (MAILER_ON) {
      const r = await admin.auth.admin.generateLink({
        type: "signup", email, password, options: { data: { username } },
      });
      created = r.data; authErr = r.error; tokenHash = r.data?.properties?.hashed_token || "";
    } else {
      const r = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { username } });
      created = r.data; authErr = r.error;
    }

    if (authErr || !created?.user || (MAILER_ON && !tokenHash)) {
      await admin.rpc("revoke_signup_ticket", { p_email: email }).catch(() => {});
      const msg = (authErr?.message || "").toLowerCase();
      if (msg.includes("already") || msg.includes("registered")) {
        return json(req, { error: "Questa email è già registrata: prova ad accedere" }, 409);
      }
      console.error("auth-signup create error:", authErr?.message);
      if (created?.user?.id) await admin.auth.admin.deleteUser(created.user.id);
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

    const { error: histErr } = await admin.from("user_history").insert({ user_id: userId, equity: bonus });
    if (histErr) console.error("auth-signup history insert error:", histErr.message);

    if (MAILER_ON) {
      if (!(await sendConfirmEmail(email, username, tokenHash, bonus))) {
        await admin.auth.admin.deleteUser(userId);
        return json(req, { error: "Non riesco a inviare l'email di conferma: riprova tra qualche minuto" }, 503);
      }
      return json(req, { ok: true, confirm: true, username });
    }
    return json(req, { ok: true, confirm: false, user_id: userId, username });
  } catch (e) {
    console.error("auth-signup internal error:", e);
    return json(req, { error: "Errore interno" }, 500);
  }
});
