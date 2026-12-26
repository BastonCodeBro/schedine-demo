/* ---------- Avvisi push (Web Push gratuito) su Android, iPhone e PC: arrivano anche ad app chiusa ---------- */
const VAPID_PUBLIC = "BPBND0rghMS_hJXklUZuCDWlXkx0tPTujjdotK5l92VAwdiLkO0Ye9z6i7J1vecRriuspVLonJMCJg-cNbumVOI";
function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
}
function pushPlatform() {
  return isAppleMobile() ? "ios" : /Android/i.test(navigator.userAgent || "") ? "android" : "desktop";
}
function b64urlBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
async function sbRpc(name, body = {}, token = null) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || "Operazione non riuscita");
  return d;
}
async function pushSubscription(create) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlBytes(VAPID_PUBLIC) });
  return sub;
}
async function savePushSub(sub, code = null) {
  const j = sub.toJSON();
  const args = { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_platform: pushPlatform() };
  if (code) return sbRpc("save_push_subscription_with_code", { p_code: code, ...args });
  const tok = await ensureSession();
  if (!tok) throw new Error("Accedi per attivare gli avvisi");
  return sbRpc("save_push_subscription", args, tok);
}
/* App Android 1.5+: avvisi nativi (Firebase Cloud Messaging) con l'icona di CombiBet, anche ad app chiusa.
   Le versioni vecchie dell'app restano sul giro via Chrome. */
const NATIVE_PUSH = IS_NATIVE_APP && typeof window.CombiBetNative?.enablePush === "function";
const NATIVE_PUSH_KEY = "combibet_native_push";
let nativePushWaiter = null;
window.__cbNativePush = r => {
  const w = nativePushWaiter;
  nativePushWaiter = null;
  if (w) { w(r || {}); return; }
  if (r?.ok && r?.token && ME) saveNativeToken(r.token).catch(() => {});
};
function nativePushCall(fn) {
  return new Promise(res => {
    if (nativePushWaiter) nativePushWaiter({ ok: false, state: "busy" });
    nativePushWaiter = res;
    try { window.CombiBetNative[fn](); } catch (e) { nativePushWaiter = null; res({ ok: false, state: "error" }); return; }
    setTimeout(() => { if (nativePushWaiter === res) { nativePushWaiter = null; res({ ok: false, state: "timeout" }); } }, 25000);
  });
}
function nativePushPerm() {
  try { return window.CombiBetNative.pushStatus() || "default"; } catch (e) { return "default"; }
}
function readNativePushStore() {
  try {
    const raw = localStorage.getItem(NATIVE_PUSH_KEY) || "";
    if (!raw) return { token: "", uid: "" };
    if (raw.startsWith("{")) {
      const o = JSON.parse(raw);
      return { token: String(o?.token || ""), uid: String(o?.uid || "") };
    }
    return { token: raw, uid: "" };
  } catch (e) { return { token: "", uid: "" }; }
}
async function saveNativeToken(token) {
  const tok = await ensureSession();
  if (!tok) throw new Error("Accedi per attivare gli avvisi");
  await sbRpc("save_app_push_token", { p_token: token }, tok);
  try {
    localStorage.setItem(NATIVE_PUSH_KEY, JSON.stringify({ token, uid: ME?.id || "" }));
    localStorage.removeItem("combibet_app_push");
  } catch (e) {}
}
async function syncNativePush() {
  const stored = readNativePushStore();
  // chi aveva gia' attivato gli avvisi tramite Chrome passa da solo a quelli dell'app
  let legacy = false;
  try { legacy = localStorage.getItem("combibet_app_push") === "1"; } catch (e) {}
  if ((!stored.token && !legacy) || nativePushPerm() !== "granted") return false;
  const r = await nativePushCall("refreshPushToken");
  if (!r.ok || !r.token) return false;
  if (r.token !== stored.token || stored.uid !== (ME?.id || "") || legacy) await saveNativeToken(r.token);
  return true;
}
async function unlinkPushOnLogout(tok) {
  if (!tok) return;
  try {
    if (NATIVE_PUSH) {
      const stored = readNativePushStore();
      if (stored.token) await sbRpc("delete_app_push_token", { p_token: stored.token }, tok).catch(() => {});
      try { localStorage.removeItem(NATIVE_PUSH_KEY); } catch (e) {}
    } else if (pushSupported()) {
      const sub = await pushSubscription(false).catch(() => null);
      if (sub?.endpoint) await sbRpc("delete_push_subscription", { p_endpoint: sub.endpoint }, tok).catch(() => {});
    }
  } catch (e) {}
}
/* Questo dispositivo riceve gia' gli avvisi? (e li ricollega all'account con cui sei entrato) */
async function syncPushState() {
  try {
    if (!ME) PUSH_ON = false;
    else if (NATIVE_PUSH) PUSH_ON = await syncNativePush();
    else if (IS_NATIVE_APP) {
      let asked = false;
      try { asked = localStorage.getItem("combibet_app_push") === "1"; } catch (e) {}
      const tok = asked ? await ensureSession() : null;
      PUSH_ON = tok ? Number(await sbRpc("my_push_devices", {}, tok)) > 0 : false;
    } else if (pushSupported() && Notification.permission === "granted") {
      const sub = await pushSubscription(false);
      PUSH_ON = !!sub;
      if (sub) savePushSub(sub).catch(() => {});
    } else PUSH_ON = false;
  } catch (e) {}
  updateNotifyBtn();
}
async function toggleDeviceNotify() {
  if (!ME) { openAuthModal("login"); return; }
  if (NATIVE_PUSH) {
    try {
      if (PUSH_ON) {
        const t = readNativePushStore().token;
        try { localStorage.removeItem(NATIVE_PUSH_KEY); } catch (e) {}
        const tok = await ensureSession();
        if (t && tok) await sbRpc("delete_app_push_token", { p_token: t }, tok).catch(() => {});
        PUSH_ON = false;
      } else {
        const r = await nativePushCall("enablePush");
        if (r.ok && r.token) {
          await saveNativeToken(r.token);
          PUSH_ON = true;
        } else if (r.state === "denied") {
          if (confirm("Le notifiche di CombiBet sono bloccate sul telefono. Apro le impostazioni per consentirle?")) window.CombiBetNative.openNotifSettings?.();
        } else if (r.state !== "default") {
          alert("Non riesco ad attivare gli avvisi in questo momento, riprova tra poco.");
        }
      }
    } catch (err) { alert(err.message || "Non riesco ad attivare gli avvisi, riprova."); }
    updateNotifyBtn();
    return;
  }
  if (IS_NATIVE_APP && PUSH_ON) {
    // spegnere dall'app: l'iscrizione vive in Chrome su questo telefono, si toglie lato server
    try {
      const tok = await ensureSession();
      await sbRpc("delete_my_push_devices", { p_platform: "android" }, tok);
      try { localStorage.removeItem("combibet_app_push"); } catch (e) {}
      PUSH_ON = false;
    } catch (err) { alert(err.message || "Non riesco a spegnere gli avvisi, riprova."); }
    updateNotifyBtn();
    return;
  }
  if (IS_NATIVE_APP) {
    // Le finestre dell'app Android non hanno le notifiche web: l'iscrizione si fa una volta in Chrome
    if (!window.CombiBetNative?.openExternal) {
      alert("Per attivare gli avvisi aggiorna l'app CombiBet: scarica l'ultima versione dal menu Installa l'app.");
      return;
    }
    try {
      const tok = await ensureSession();
      const code = await sbRpc("create_push_link_code", {}, tok);
      try { localStorage.setItem("combibet_app_push", "1"); } catch (e) {}
      window.CombiBetNative.openExternal(`${PUBLIC_URL}?pushlink=${encodeURIComponent(code)}`);
    } catch (err) { alert(err.message || "Non riesco ad attivare gli avvisi, riprova."); }
    return;
  }
  if (!pushSupported()) { alert(iosNotifyHint() || "Questo browser non supporta le notifiche: prova con Chrome, Edge, Firefox o Safari aggiornati."); return; }
  try {
    if (PUSH_ON) {
      const sub = await pushSubscription(false);
      if (sub) {
        const tok = await ensureSession();
        await sbRpc("delete_push_subscription", { p_endpoint: sub.endpoint }, tok).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      PUSH_ON = false;
    } else {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        alert(isAppleMobile() ? "Notifiche bloccate: abilitale da Impostazioni → Notifiche → CombiBet."
                              : "Notifiche bloccate: consenti le notifiche per questo sito dalle impostazioni del browser (icona accanto all'indirizzo).");
        updateNotifyBtn();
        return;
      }
      await savePushSub(await pushSubscription(true));
      PUSH_ON = true;
    }
  } catch (err) {
    alert(err.message || "Non riesco ad attivare gli avvisi, riprova.");
  }
  updateNotifyBtn();
}
/* Dall'app Android: Chrome si apre con ?pushlink=CODICE, qui si attivano gli avvisi per quell'account */
const PUSH_LINK_CODE = new URLSearchParams(location.search).get("pushlink");
if (PUSH_LINK_CODE) {
  const u = new URL(location.href); u.searchParams.delete("pushlink");
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}
function closePushLinkModal(fromPop = false) {
  const m = $("pushLinkModal");
  if (!m || m.hidden) return;
  m.hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
}
function renderPushLink(state = "ask", err = "") {
  const m = $("pushLinkModal"), body = $("pushLinkBody");
  if (!m || !body) return;
  if (m.hidden) overlayOpened();
  m.hidden = false; syncBodyLock();
  if (state === "done") {
    body.innerHTML = `<p class="pl-txt">✅ Fatto! Gli avvisi di CombiBet arriveranno su questo telefono anche ad app chiusa.</p>
      <div class="app-actions"><a class="btn primary" id="pushLinkBack" href="${esc(openAppIntentUrl())}">Torna all'app</a></div>`;
    return;
  }
  if (!pushSupported()) {
    body.innerHTML = `<p class="pl-txt">Questo browser non può ricevere le notifiche. Apri il link con <b>Google Chrome</b> e riprova dall'app.</p>`;
    return;
  }
  body.innerHTML = `<p class="pl-txt">Ultimo passo: tocca il pulsante e scegli <b>Consenti</b>. Gli avvisi (gol, vincite, commenti) arriveranno anche ad app chiusa.</p>
    ${err ? `<div class="msg err">${esc(err)}</div>` : ""}
    <div class="app-actions"><button type="button" class="btn primary" id="pushLinkGo">Attiva gli avvisi</button></div>`;
  $("pushLinkGo").onclick = async () => {
    $("pushLinkGo").disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifiche non consentite: tocca il lucchetto accanto all'indirizzo → Autorizzazioni → Notifiche, poi riprova.");
      await savePushSub(await pushSubscription(true), PUSH_LINK_CODE);
      renderPushLink("done");
    } catch (e) { renderPushLink("ask", e.message || "Non riuscito, riprova."); }
  };
}
// Torni nell'app dopo averli attivati in Chrome: il pulsante si aggiorna
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && IS_NATIVE_APP && ME) syncPushState(); });
// Tocco su un avviso: si apre il pannello delle notifiche
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", e => {
    if (e.data?.type === "open-notifs") {
      if (e.data.nid && /^\d+$/.test(String(e.data.nid))) openNotifById(e.data.nid);
      else { if (ME) loadNotifications(); openNotifModal(); }
    }
    else if (e.data?.type === "push" && ME) { loadNotifications(); if (/won|lost/.test(e.data.kind || "")) refreshCredits(); }
  });
}
if ($("pushLinkClose")) $("pushLinkClose").onclick = () => closePushLinkModal();
if ($("pushLinkModal")) $("pushLinkModal").onclick = e => { if (e.target === $("pushLinkModal")) closePushLinkModal(); };
if (PUSH_LINK_CODE) renderPushLink();
if ($("liveNotifyBtn")) {
  updateNotifyBtn();
  $("liveNotifyBtn").onclick = toggleDeviceNotify;
}

