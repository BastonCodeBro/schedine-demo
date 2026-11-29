// Manda una notifica push (Web Push, gratis) a tutti i dispositivi di chi riceve la notifica.
// La chiama il database appena nasce una riga in user_notifications (trigger push_on_notification).
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SITE = "https://bastoncodebro.github.io/schedine-demo/";

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const EMOJI: Record<string, string> = { fire: "🔥", clap: "👏", clown: "🤡" };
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
    case "reaction": return { title: `${who} ha reagito ${EMOJI[n.emoji] || "🔥"}`, body: "Sul tuo post su CombiBet" };
    case "share": return { title: `🔁 ${who} ha ricondiviso il tuo post`, body: cut(n.preview, 160) || "Apri per vedere" };
    case "follow": return { title: `👋 ${who} ha iniziato a seguirti`, body: "Guarda le sue schedine su CombiBet" };
    case "system": return { title: n.actor_name || "📣 CombiBet", body: cut(n.preview, 180) || "Novità per te" };
    default: return { title: "CombiBet", body: cut(n.preview, 160) || "Novità per te" };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Metodo non consentito", { status: 405 });
  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");

  const raw = (req.headers.get("x-cron-secret") || "").trim();
  if (!raw || raw.length > 256) return new Response("Non autorizzato", { status: 401 });
  const { data: okSecret } = await admin.rpc("verify_cron_secret", { p_key: "internal", p_sha256_hex: await sha256Hex(raw) });
  if (okSecret !== true) return new Response("Non autorizzato", { status: 401 });

  const pub = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
  const priv = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  if (!pub || !priv) return Response.json({ error: "Chiavi VAPID mancanti" }, { status: 500 });
  webpush.setVapidDetails(SITE, pub, priv);

  const body = await req.json().catch(() => ({}));
  const id = Number(body?.id);
  if (!Number.isFinite(id)) return Response.json({ error: "id mancante" }, { status: 400 });

  const { data: n } = await admin.from("user_notifications").select("*").eq("id", id).maybeSingle();
  if (!n) return Response.json({ ok: true, sent: 0 });
  // Impostazioni → Avvisi: i tipi spenti restano nell'elenco notifiche ma non suonano sul telefono
  const GROUP: Record<string, string> = { goal: "goal", won: "result", lost: "result", comment: "comment", reply: "comment",
    reaction: "reaction", share: "reaction", follow: "follow", system: "system" };
  const { data: prof } = await admin.from("profiles").select("notif_prefs").eq("id", n.user_id).maybeSingle();
  if (prof?.notif_prefs?.[GROUP[n.kind] || ""] === false) return Response.json({ ok: true, sent: 0, muted: true });
  const { data: subs } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", n.user_id);
  if (!subs?.length) return Response.json({ ok: true, sent: 0 });

  const { title, body: text } = message(n);
  const tag = n.kind === "goal" ? String(n.post_key || `n${n.id}`) : `n${n.id}`;
  const payload = JSON.stringify({ title, body: text, tag, url: `${SITE}?notif=1`, kind: n.kind });

  let sent = 0, gone = 0;
  await Promise.all(subs.map(async (s: any) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: n.kind === "goal" ? 900 : 86400, urgency: "high" },
      );
      sent++;
    } catch (e: any) {
      const code = Number(e?.statusCode || 0);
      if (code === 404 || code === 410) {
        await admin.from("push_subscriptions").delete().eq("id", s.id);
        gone++;
      } else {
        console.error("push non riuscita:", code, String(e?.body || e?.message || e).slice(0, 200));
      }
    }
  }));
  return Response.json({ ok: true, sent, gone });
});
