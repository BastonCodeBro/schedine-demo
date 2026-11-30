import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, installApiLog, jsonFor, sha256Hex, SITE_ORIGIN } from "../_shared/http.ts";

installApiLog("auth-signup");

const json = jsonFor();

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

// Email di conferma tramite Brevo (piano gratuito, 300 email al giorno). Senza i secret BREVO_API_KEY e MAIL_FROM
// la registrazione resta senza conferma, come prima.
const BREVO_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const MAIL_FROM = Deno.env.get("MAIL_FROM") ?? "";
const MAILER_ON = BREVO_KEY.length > 10 && MAIL_FROM.includes("@");
const CONFIRM_URL = `${SITE_ORIGIN}/schedine-demo/`;

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

async function sendConfirmEmail(to: string, username: string, tokenHash: string): Promise<boolean> {
  const link = `${CONFIRM_URL}?conferma=${encodeURIComponent(tokenHash)}`;
  const name = escHtml(username);
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<div style="max-width:480px;margin:24px auto;background:#fff;border-radius:14px;padding:28px">
<h1 style="font-size:20px;margin:0 0 12px">Ciao ${name}, conferma la tua email</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 20px">Manca un passo per attivare il tuo account CombiBet con 1.000 € virtuali.</p>
<p style="text-align:center;margin:0 0 20px"><a href="${link}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">Conferma email</a></p>
<p style="font-size:13px;line-height:1.5;color:#6b7280;margin:0 0 8px">Se il pulsante non funziona copia questo indirizzo nel browser:<br><span style="word-break:break-all">${link}</span></p>
<p style="font-size:13px;line-height:1.5;color:#6b7280;margin:0">Il link vale per poco tempo: se è scaduto registrati di nuovo con la stessa email. Se non sei stato tu, ignora questa email: senza conferma l'account viene cancellato in 2 giorni.</p>
<p style="font-size:12px;color:#9ca3af;margin:20px 0 0">CombiBet · gioco dimostrativo con denaro virtuale, vietato ai minori di 18 anni</p>
</div></body></html>`;
  const text = `Ciao ${username}, conferma la tua email per attivare l'account CombiBet: ${link}\n` +
    `Se il link e' scaduto registrati di nuovo con la stessa email. Se non sei stato tu, ignora questa email.`;
  try {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": BREVO_KEY, "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        sender: { name: "CombiBet", email: MAIL_FROM },
        to: [{ email: to }],
        subject: "Conferma la tua email su CombiBet",
        htmlContent: html,
        textContent: text,
        tags: ["signup-confirm"],
      }),
    });
    if (!r.ok) console.error("auth-signup brevo error:", r.status, (await r.text()).slice(0, 300));
    return r.ok;
  } catch (e) {
    console.error("auth-signup brevo fetch error:", e);
    return false;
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

    // Il cron settimanale (combibet-brevo-keepalive) tiene viva la chiave Brevo, che si disattiva dopo 90 giorni
    // senza chiamate: una lettura leggera delle statistiche delle email transazionali.
    const cronSecret = (req.headers.get("x-cron-secret") || "").trim();
    if (cronSecret) {
      const { data: okSecret } = await admin.rpc("verify_cron_secret", {
        p_key: "internal", p_sha256_hex: await sha256Hex(cronSecret),
      });
      if (okSecret !== true) return json(req, { error: "Non autorizzato" }, 401);
      if (!MAILER_ON) return json(req, { ok: true, keepalive: "email non configurate" });
      const r = await fetch("https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1", {
        headers: { "api-key": BREVO_KEY, "Accept": "application/json" },
      });
      if (!r.ok) console.error("auth-signup keepalive brevo:", r.status, (await r.text()).slice(0, 200));
      return json(req, { ok: r.ok, keepalive: r.status }, r.ok ? 200 : 502);
    }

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

    // Un account email mai confermato con questo indirizzo (link scaduto o registrazione fatta da altri): si
    // cancella e si ricomincia, cosi' chi ha davvero l'accesso alla casella puo' sempre registrarsi.
    if (MAILER_ON) {
      const { data: pendingId } = await admin.rpc("pending_signup_user", { p_email: email });
      if (pendingId) await admin.auth.admin.deleteUser(String(pendingId));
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

    await admin.from("user_history").insert({ user_id: userId, equity: bonus });

    if (MAILER_ON) {
      if (!(await sendConfirmEmail(email, username, tokenHash))) {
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
