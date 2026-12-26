// Manda una notifica push (Web Push, gratis) a tutti i dispositivi di chi riceve la notifica.
// La chiama il database appena nasce una riga in user_notifications (trigger push_on_notification).
import { getAdminClient, installApiLog, verifyCronSecret } from "../_shared/http.ts";
import webpush from "npm:web-push@3.6.7";

installApiLog("send-push");

const SITE = "https://bastoncodebro.github.io/schedine-demo/";

const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
let WEBPUSH_READY = Boolean(VAPID_PUBLIC && VAPID_PRIVATE);
if (WEBPUSH_READY) {
  try {
    webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE);
  } catch (e) {
    console.error("VAPID non valido (FCM resta attivo):", String(e).slice(0, 120));
    WEBPUSH_READY = false;
  }
}

// App Android: avvisi nativi con Firebase Cloud Messaging (HTTP v1). Il secret FCM_SERVICE_ACCOUNT_B64 (JSON in base64) contiene
// {project_id, client_email, private_key, private_key_id}; il token OAuth dura un'ora e si riusa fra le chiamate.
const FCM_SA: any = (() => {
  try {
    const b64 = Deno.env.get("FCM_SERVICE_ACCOUNT_B64") ?? "";
    return b64 ? JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))) : null;
  } catch (e) {
    console.error("FCM_SERVICE_ACCOUNT_B64 non valido:", String(e).slice(0, 120));
    return null;
  }
})();

let fcmCache: { token: string; exp: number } | null = null;
let fcmInFlight: Promise<string> | null = null;
const b64url = (b: Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b;
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function fcmAccess(sa: any): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (fcmCache && fcmCache.exp - 120 > now) return fcmCache.token;
  if (fcmInFlight) return await fcmInFlight;
  fcmInFlight = (async () => {
    const pem = String(sa.private_key || "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: sa.private_key_id }));
    const claim = b64url(JSON.stringify({
      iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
    }));
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${claim}`)));
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64url(sig)}` }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error(`token FCM non ottenuto: ${r.status}`);
    fcmCache = { token: d.access_token, exp: now + Number(d.expires_in || 3600) };
    return fcmCache.token;
  })();
  try {
    return await fcmInFlight;
  } finally {
    fcmInFlight = null;
  }
}
// 200 = inviata, "gone" = token non piu' valido (app disinstallata), altrimenti errore
async function sendFcm(sa: any, token: string, data: Record<string, string>, ttlSec: number): Promise<"ok" | "gone"> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const access = await fcmAccess(sa);
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { token, data, android: { priority: "HIGH", ttl: `${ttlSec}s` } } }),
    });
    if (r.ok) {
      await r.body?.cancel();
      return "ok";
    }
    const t = await r.text();
    if (r.status === 401 && attempt === 0) {
      fcmCache = null;
      continue;
    }
    if (/UNREGISTERED|registration token is not a valid|Requested entity was not found/i.test(t)
        || (r.status === 404 && /NOT_FOUND|UNREGISTERED/i.test(t))) return "gone";
    throw new Error(`FCM ${r.status}: ${t.slice(0, 200)}`);
  }
  throw new Error("FCM 401 persistente");
}

const EMOJI: Record<string, string> = { like: "👍", love: "❤️", haha: "😂", wow: "😮", sad: "😢", angry: "😡",
  fire: "🔥", clap: "👏", clown: "🤡" };
const cut = (s: unknown, n: number) => {
  const t = String(s ?? "").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

function message(n: any): { title: string; body: string } {
  const who = n.actor_name || "Qualcuno";
  switch (n.kind) {
    case "goal": return { title: n.actor_name || "⚽ Gol!", body: cut(n.preview, 180) };
    case "won": return { title: n.actor_name || "🏆 Schedina vinta!", body: cut(n.preview, 180) };
    case "lost": return { title: n.actor_name || "Schedina persa", body: cut(n.preview, 180) };
    case "comment": return { title: `💬 ${who} ha commentato`, body: cut(n.preview, 160) || "Nuovo commento sul tuo post" };
    case "reply": return { title: `↪️ ${who} ti ha risposto`, body: cut(n.preview, 160) || "Nuova risposta al tuo commento" };
    case "mention": return { title: `🏷️ ${who} ti ha menzionato`, body: cut(n.preview, 160) || "Ti ha taggato su CombiBet" };
    case "reaction": return { title: `${who} ha reagito ${EMOJI[n.emoji] || "👍"}`,
      body: n.ref ? (cut(n.preview, 120) ? `Al tuo commento: «${cut(n.preview, 120)}»` : "Al tuo commento") : "Sul tuo post su CombiBet" };
    case "share": return { title: `🔁 ${who} ha ricondiviso il tuo post`, body: cut(n.preview, 160) || "Apri per vedere" };
    case "follow": return { title: `👋 ${who} ha iniziato a seguirti`, body: "Guarda le sue schedine su CombiBet" };
    case "system": return { title: n.actor_name || "📣 CombiBet", body: cut(n.preview, 180) || "Novità per te" };
    default: return { title: "CombiBet", body: cut(n.preview, 160) || "Novità per te" };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Metodo non consentito", { status: 405 });
  try {
    const admin = getAdminClient();

    const auth = await verifyCronSecret(req, admin, ["internal"], "send_push");
    if (!auth.ok) return new Response("Non autorizzato", { status: auth.status });

    const body = await req.json().catch(() => ({}));
    const id = Number(body?.id);
    if (!Number.isFinite(id)) return Response.json({ error: "id mancante" }, { status: 400 });

    const { data: n, error: nErr } = await admin.from("user_notifications").select("*").eq("id", id).maybeSingle();
    if (nErr) {
      console.error("send-push notif query error:", nErr.message);
      return Response.json({ error: "Errore interno" }, { status: 500 });
    }
    if (!n) return Response.json({ ok: true, sent: 0 });
    // Impostazioni → Avvisi: i tipi spenti restano nell'elenco notifiche ma non suonano sul telefono
    const GROUP: Record<string, string> = { goal: "goal", won: "result", lost: "result", comment: "comment", reply: "comment",
      mention: "comment", reaction: "reaction", share: "reaction", follow: "follow", system: "system" };
    const { data: prof } = await admin.from("profiles").select("notif_prefs").eq("id", n.user_id).maybeSingle();
    if (prof?.notif_prefs?.[GROUP[n.kind] || ""] === false) return Response.json({ ok: true, sent: 0, muted: true });
    const { data: subs, error: sErr } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", n.user_id);
    if (sErr) {
      console.error("send-push subs query error:", sErr.message);
      return Response.json({ error: "Errore interno" }, { status: 500 });
    }
    if (!subs?.length) return Response.json({ ok: true, sent: 0 });

    const { title, body: text } = message(n);
    const tag = n.kind === "goal"
      ? String(n.post_key || `n${n.id}`).replace(/^(goal:[^:]+):\d+-\d+$/, "$1")
      : `n${n.id}`;
    const payload = JSON.stringify({ title, body: text, tag, url: `${SITE}?notif=${n.id}`, nid: String(n.id), kind: n.kind });

    let sent = 0, gone = 0;
    const ttl = n.kind === "goal" ? 900 : 86400;
    await Promise.all(subs.map(async (s: any) => {
      // dispositivo con l'app Android: notifica nativa
      if (String(s.endpoint).startsWith("fcm:")) {
        if (!FCM_SA) return;
        try {
          const res = await sendFcm(FCM_SA, String(s.endpoint).slice(4), { title, body: text, tag, nid: String(n.id), kind: String(n.kind || "") }, ttl);
          if (res === "gone") {
            const { error: dErr } = await admin.from("push_subscriptions").delete().eq("id", s.id);
            if (dErr) console.error("fcm delete sub error:", dErr.message);
            gone++;
          } else sent++;
        } catch (e: any) {
          console.error("fcm non riuscita:", String(e?.message || e).slice(0, 200));
        }
        return;
      }
      if (!WEBPUSH_READY) return;
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { TTL: ttl, urgency: "high", timeout: 8000 },
        );
        sent++;
      } catch (e: any) {
        const code = Number(e?.statusCode || 0);
        if (code === 404 || code === 410) {
          const { error: dErr } = await admin.from("push_subscriptions").delete().eq("id", s.id);
          if (dErr) console.error("push delete sub error:", dErr.message);
          gone++;
        } else {
          console.error("push non riuscita:", code, String(e?.body || e?.message || e).slice(0, 200));
        }
      }
    }));
    return Response.json({ ok: true, sent, gone });
  } catch (e) {
    console.error("send-push internal error:", e);
    return Response.json({ error: "Errore interno" }, { status: 500 });
  }
});
