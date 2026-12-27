// Eliminazione definitiva self-service dell'account utente autenticato.
// Richiede Authorization: Bearer <jwt> e body { confirm: "ELIMINA" }.
import { clientIp, corsHeaders, getAdminClient, installApiLog, jsonFor } from "../_shared/http.ts";

installApiLog("delete-account");
const json = jsonFor();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Metodo non consentito" }, 405);

  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return json(req, { error: "Accesso richiesto" }, 401);

  const admin = getAdminClient();
  const ip = clientIp(req);
  const { data: allowed, error: rlErr } = await admin.rpc("check_rate_limit", {
    p_bucket: `delete_account:${ip}`,
    p_limit: 5,
    p_window_sec: 3600,
  });
  if (rlErr) return json(req, { error: "Servizio temporaneamente non disponibile, riprova tra poco" }, 503);
  if (allowed === false) return json(req, { error: "Troppi tentativi: riprova tra un'ora" }, 429);

  let body: any = {};
  try {
    body = await req.json();
  } catch (_e) {
    return json(req, { error: "Richiesta non valida" }, 400);
  }
  if (String(body?.confirm || "").trim().toUpperCase() !== "ELIMINA") {
    return json(req, { error: "Scrivi ELIMINA per confermare la cancellazione" }, 400);
  }

  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (userErr || !user?.id) {
    return json(req, { error: "Sessione scaduta o non valida: accedi di nuovo" }, 401);
  }

  // Rimuove eventuali foto profilo dal bucket avatars (best-effort)
  try {
    const { data: files } = await admin.storage.from("avatars").list(user.id, { limit: 100 });
    if (Array.isArray(files) && files.length > 0) {
      const paths = files.map((f: any) => `${user.id}/${f.name}`);
      await admin.storage.from("avatars").remove(paths);
    }
  } catch (e) {
    console.error("delete-account avatars cleanup:", e);
  }

  // Pulizia completa tabelle collegate + profilo (blocca gli admin lato DB)
  const { error: cleanErr } = await admin.rpc("cleanup_user_data", { p_uid: user.id });
  if (cleanErr) {
    const msg = String(cleanErr.message || "");
    if (cleanErr.code === "42501" || /amministratore/i.test(msg)) {
      return json(req, { error: "Un account amministratore non può essere eliminato da qui" }, 403);
    }
    console.error("delete-account cleanup_user_data error:", cleanErr);
    return json(req, { error: "Impossibile cancellare i dati dell'account, riprova tra poco" }, 500);
  }

  // Eliminazione definitiva da auth.users
  const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
  if (delErr) {
    console.error("delete-account deleteUser error:", delErr);
    return json(req, { error: "Dati rimossi, ma chiusura dell'accesso non riuscita: contattaci" }, 500);
  }

  return json(req, { ok: true });
});
