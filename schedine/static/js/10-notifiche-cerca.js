/* ---------- Notifiche (gol in schedina, commenti, risposte, reazioni, condivisioni) ---------- */
const NOTIF_EMOJI = REACT_IC;
function saveGoalNotifs() {
  try {
    GOAL_NOTIFS = GOAL_NOTIFS.filter(x => x && (Date.now() - Date.parse(x.created_at || 0)) < 86400_000).slice(0, 40);
    localStorage.setItem("combibet_goal_notifs", JSON.stringify(GOAL_NOTIFS));
  } catch (e) {}
}
function saveNotifSeen() {
  try { localStorage.setItem("combibet_notif_seen", JSON.stringify([...NOTIF_SEEN_LOCAL].slice(-200))); } catch (e) {}
}
function sendBrowserNotif(title, body, tag = "") {
  // con gli avvisi push attivi la notifica sul dispositivo la manda il server (stesso tag: niente doppioni)
  if (PUSH_ON || !("Notification" in window) || Notification.permission !== "granted") return;
  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.ready.then(reg => reg.showNotification(title, { body, icon: "./icons/icon-192.png", tag: tag || undefined })).catch(() => {});
  } else {
    try { new Notification(title, { body, icon: "./icons/icon-192.png", tag: tag || undefined }); } catch (e) {}
  }
}
function myBetLegsByEvent() {
  const map = new Map();
  const seenSlip = new Set();
  for (const s of (MY_PENDING_SLIPS || [])) {
    if (s.status !== "pending") continue;
    seenSlip.add(s.id);
    for (const l of (s.user_legs || [])) {
      if (!l.event_id || (l.status && l.status !== "pending")) continue;
      if (!map.has(l.event_id)) map.set(l.event_id, []);
      map.get(l.event_id).push({ slipId: s.id, home: l.home, away: l.away, market: l.market, selection: l.selection, market_label: l.market_label });
    }
  }
  if (ME?.id) {
    for (const s of (USER_SLIPS || [])) {
      if (s.bot_id !== ME.id || s.status !== "pending" || seenSlip.has(s.id)) continue;
      for (const l of (s.legs || [])) {
        if (!l.event_id || (l.status && l.status !== "pending")) continue;
        if (!map.has(l.event_id)) map.set(l.event_id, []);
        map.get(l.event_id).push({ slipId: s.id, home: l.home, away: l.away, market: l.market, selection: l.selection, market_label: l.market_label });
      }
    }
  }
  return map;
}
function allNotifications() {
  const out = [];
  for (const g of (GOAL_NOTIFS || [])) {
    out.push({ ...g, unread: !NOTIF_SEEN_LOCAL.has(g.id) });
  }
  const localGoals = new Set((GOAL_NOTIFS || []).map(g => g.id));
  for (const r of (SB_NOTIFS || [])) {
    if (r.kind === "goal" || r.kind === "won" || r.kind === "lost" || r.kind === "system") {
      if (r.kind === "goal" && localGoals.has(r.post_key)) continue;
      const evId = r.kind === "goal" ? String(r.post_key || "").split(":")[1] || "" : "";
      out.push({
        id: r.kind === "goal" ? r.post_key : "sb:" + r.id, sbId: r.id, kind: r.kind,
        title: r.actor_name || "", body: r.preview || "", post_key: r.kind === "goal" ? "" : r.post_key,
        eventId: evId, espnId: evId.replace(/^espn-/, ""),
        unread: !r.read_at, created_at: r.created_at,
      });
      continue;
    }
    if (r.actor_id) rememberUser(r.actor_id, r.actor_color, r.actor_avatar);
    out.push({
      id: "sb:" + r.id, sbId: r.id, kind: r.kind,
      actorId: r.actor_id, actorName: r.actor_name || "Giocatore",
      actorAvatar: r.actor_avatar || "", actorColor: r.actor_color, isBot: false,
      post_key: r.post_key, cref: r.ref || "", emoji: r.emoji, preview: plainMentions(r.preview || ""),
      unread: !r.read_at, created_at: r.created_at,
    });
  }
  if (ME?.id) {
    const mine = ME.id + ":";
    for (const it of (SOCIAL || [])) {
      if (it.kind === "comment" && (String(it.post_key || "").startsWith(mine) || it.ref?.to_user === ME.id)) {
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: it.parent_ref ? "reply" : "comment",
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: it.post_key, cref: "a:" + it.id, preview: plainMentions(it.text || ""),
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      } else if (it.kind === "status" && it.ref?.to_user === ME.id) {
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: "mention",
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: it.post_key, preview: plainMentions(it.text || ""),
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      } else if (it.kind === "react" && REACT_IC[it.text]) {
        // gli agenti reagiscono ai tuoi post e ai tuoi commenti
        const pk = String(it.post_key || ""), m = pk.match(/^cm:u:(\d+)$/);
        const myCmt = m ? UCOMMENTS.find(c => String(c.id) === m[1] && c.user_id === ME.id) : null;
        if (!pk.startsWith(mine) && !myCmt) continue;
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: "reaction", emoji: it.text,
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: myCmt ? myCmt.post_key : pk, cref: myCmt ? "u:" + myCmt.id : "", preview: myCmt ? plainMentions(myCmt.body || "") : "",
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      } else if (it.kind === "share" && String(it.post_key || "").startsWith(mine)) {
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: "share",
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: it.post_key, preview: plainMentions(it.text || ""),
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      }
    }
  }
  if (ME?.id) {
    for (const f of AGENT_FOLLOWS) {
      if (f.target !== ME.id) continue;
      const nid = `af:${f.follower}`;
      out.push({ id: nid, kind: "follow", actorId: f.follower, actorName: authorName(f.follower), isBot: true,
        post_key: "", preview: f.why ? `Perché: ${f.why}` : "", unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: f.at ? f.at + "Z" : "" });
    }
  }
  return out.sort((a, b) => (parseTS(b.created_at) || 0) - (parseTS(a.created_at) || 0));
}
function notifCopy(n) {
  if (n.kind === "goal") return { ic: "⚽", html: `<b>${esc(n.title)}</b>`, sub: n.body || "" };
  if (n.kind === "won") return { ic: "🏆", html: `<b>${esc(n.title || "Schedina vinta!")}</b>`, sub: n.body || "" };
  if (n.kind === "lost") return { ic: "❌", html: `<b>${esc(n.title || "Schedina persa")}</b>`, sub: n.body || "" };
  if (n.kind === "system") return { ic: "📣", html: `<b>${esc(n.title || "CombiBet")}</b>`, sub: n.body || "" };
  if (n.kind === "follow") return { ic: "👋", html: `<b>${esc(n.actorName || "Qualcuno")}</b> ha iniziato a seguirti`, sub: "" };
  const who = `<b>${esc(n.actorName || "Qualcuno")}</b>`;
  if (n.kind === "comment") return { ic: "💬", html: `${who} ha commentato il tuo post`, sub: n.preview || "" };
  if (n.kind === "reply") return { ic: "↪️", html: `${who} ha risposto al tuo commento`, sub: n.preview || "" };
  if (n.kind === "reaction") return { ic: NOTIF_EMOJI[n.emoji] || "👍", html: `${who} ha reagito ${NOTIF_EMOJI[n.emoji] || "👍"} ${n.cref ? "al tuo commento" : "al tuo post"}`, sub: n.cref && n.preview ? `«${String(n.preview).slice(0, 90)}»` : "" };
  if (n.kind === "follow") return { ic: "👥", html: `${who} ha iniziato a seguirti`, sub: n.preview || "" };
  if (n.kind === "mention") return { ic: "📣", html: `${who} ti ha taggato`, sub: n.preview || "" };
  return { ic: "🔁", html: `${who} ha ricondiviso il tuo post`, sub: n.preview || "" };
}
function notifPlainText(n) {
  if (n.kind === "goal" || n.kind === "won" || n.kind === "lost" || n.kind === "system") return { title: n.title || "CombiBet", body: n.body || "" };
  const who = n.actorName || "Qualcuno";
  if (n.kind === "comment") return { title: `${who} ha commentato`, body: n.preview || "Nuovo commento sul tuo post" };
  if (n.kind === "reply") return { title: `${who} ti ha risposto`, body: n.preview || "Nuova risposta al tuo commento" };
  if (n.kind === "reaction") return { title: `${who} ha reagito ${NOTIF_EMOJI[n.emoji] || "👍"}`, body: n.cref ? "Al tuo commento su CombiBet" : "Sul tuo post su CombiBet" };
  if (n.kind === "follow") return { title: `${who} ha iniziato a seguirti`, body: "Apri il suo profilo su CombiBet" };
  if (n.kind === "mention") return { title: `${who} ti ha taggato`, body: n.preview || "Apri per vedere" };
  return { title: `${who} ha ricondiviso il tuo post`, body: n.preview || "Apri per vedere" };
}
function showToast(n) {
  const stack = $("toastStack");
  if (!stack || !prefOn("combibet_toasts")) return;
  const cp = notifCopy(n);
  const el = document.createElement("button");
  el.type = "button";
  el.className = "toast";
  el.innerHTML = `<span class="n-ic">${cp.ic}</span><span class="n-body"><span>${cp.html}</span>${cp.sub ? `<span class="n-prev">${esc(cp.sub)}</span>` : ""}</span>`;
  el.onclick = () => { if (el.dataset.swiped) return; el.remove(); handleNotifClick(n); };
  stack.prepend(el);
  while (stack.children.length > 3) stack.lastElementChild.remove();
  let timer = setTimeout(() => dismissToast(el), 6500);
  // Trascinandolo a destra o a sinistra (o verso l'alto) l'avviso se ne va, come le notifiche del telefono
  let x0 = 0, y0 = 0, dx = 0, dy = 0, drag = false, pid = null;
  el.addEventListener("pointerdown", e => {
    pid = e.pointerId; x0 = e.clientX; y0 = e.clientY; dx = dy = 0; drag = false;
    clearTimeout(timer);
  });
  el.addEventListener("pointermove", e => {
    if (e.pointerId !== pid) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    if (!drag && (Math.abs(dx) > 8 || dy < -8)) { drag = true; el.classList.add("dragging"); try { el.setPointerCapture(pid); } catch (er) {} }
    if (!drag) return;
    const up = Math.min(0, dy);
    const horiz = Math.abs(dx) >= Math.abs(up);
    el.style.transform = horiz ? `translateX(${dx}px)` : `translateY(${up}px)`;
    el.style.opacity = String(Math.max(0.15, 1 - (horiz ? Math.abs(dx) / 220 : Math.abs(up) / 90)));
  });
  const end = e => {
    if (e.pointerId !== pid) return;
    pid = null;
    el.classList.remove("dragging");
    if (!drag) { timer = setTimeout(() => dismissToast(el), 4000); return; }
    el.dataset.swiped = "1";
    setTimeout(() => { delete el.dataset.swiped; }, 60);
    if (Math.abs(dx) > 70 || dy < -40) {
      dismissToast(el, Math.abs(dx) >= Math.abs(Math.min(0, dy)) ? (dx > 0 ? "right" : "left") : "up");
    } else {
      el.style.transform = ""; el.style.opacity = "";
      timer = setTimeout(() => dismissToast(el), 4000);
    }
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}
function dismissToast(el, dir = "up") {
  if (!el?.isConnected || el.classList.contains("out")) return;
  el.classList.add("out");
  el.style.transform = dir === "right" ? "translateX(120%)" : dir === "left" ? "translateX(-120%)" : "translateY(-140%)";
  el.style.opacity = "0";
  setTimeout(() => el.remove(), 220);
}
// Come sui social: aprendo la campanella il pallino rosso sparisce; nell'elenco le notifiche non lette
// restano evidenziate finche' non le apri o premi "Segna lette".
let NOTIF_BELL_AT = 0;
try { NOTIF_BELL_AT = Number(localStorage.getItem("cb_notif_bell_at") || 0) || 0; } catch (e) {}
function markBellSeen() {
  NOTIF_BELL_AT = Date.now();
  try { localStorage.setItem("cb_notif_bell_at", String(NOTIF_BELL_AT)); } catch (e) {}
  renderNotifBadge();
}
function renderNotifBadge() {
  const badge = $("notifBadge");
  if (!badge) return;
  const unread = allNotifications().filter(x => x.unread && ts0(x.created_at) > NOTIF_BELL_AT).length;
  badge.textContent = unread > 99 ? "99+" : String(unread);
  badge.hidden = unread === 0;
}
function renderNotifPerm() {
  const box = $("notifPermBox");
  if (!box) return;
  const show = (txt, btn = "", cls = "primary") => {
    box.hidden = false;
    box.innerHTML = `<span>${txt}</span>${btn ? `<button type="button" class="btn sm ${cls}" id="notifPushToggle">${btn}</button>` : ""}`;
    if ($("notifPushToggle")) $("notifPushToggle").onclick = () => (ME ? toggleDeviceNotify() : swapOverlay(closeNotifModal, () => openAuthModal("login")));
  };
  if (!IS_NATIVE_APP && !pushSupported()) {
    // Su iPhone da Safari lo spiega gia' la voce fissa "Aggiungi alla schermata Home".
    const hint = appPromoPlatform() === "ios" ? "" : iosNotifyHint();
    if (hint) show(`📲 ${hint}`); else box.hidden = true;
    return;
  }
  if (!ME) { show("🔔 Accedi per ricevere gli avvisi su gol, vincite, commenti e reazioni anche ad app chiusa", "Accedi"); return; }
  // avvisi gia' attivi: niente riquadro (si gestiscono da Impostazioni → Avvisi)
  if (PUSH_ON) { box.hidden = true; box.innerHTML = ""; return; }
  if (!IS_NATIVE_APP && Notification.permission === "denied") {
    show(isAppleMobile() ? "Notifiche bloccate: abilitale da Impostazioni → Notifiche → CombiBet"
                         : "Notifiche bloccate: consentile per questo sito dalle impostazioni del browser (icona accanto all'indirizzo), poi riprova", "Riprova");
    return;
  }
  if (NATIVE_PUSH && nativePushPerm() === "denied") {
    show("🔕 Le notifiche di CombiBet sono bloccate sul telefono: consentile dalle impostazioni", "Apri impostazioni");
    $("notifPushToggle").onclick = () => window.CombiBetNative.openNotifSettings?.();
    return;
  }
  show(IS_NATIVE_APP && !NATIVE_PUSH ? "🔔 Ricevi gli avvisi anche ad app chiusa: si attivano con un tocco tramite Chrome"
                     : "🔔 Ricevi gli avvisi anche ad app chiusa: gol, vincite, commenti e reazioni", "Attiva avvisi");
}

/* Voce fissa nelle notifiche per chi usa CombiBet dal browser del telefono: "scarica l'app".
   Sparisce dentro l'app, dopo aver scaricato l'APK / installato l'app, o se il browser vede l'app Android gia' installata. */
const APP_GOT_KEY = "combibet_app_got";
const APK_URL = "https://github.com/BastonCodeBro/schedine-demo/releases/download/app-latest/CombiBet.apk";
let relatedAppInstalled = false;
function runningInApp() {
  return IS_NATIVE_APP || navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
}
function markAppGot() {
  try { localStorage.setItem(APP_GOT_KEY, String(Date.now())); } catch (e) {}
}
function appPromoPlatform() {
  if (runningInApp() || relatedAppInstalled) return "";
  try { if (localStorage.getItem(APP_GOT_KEY)) return ""; } catch (e) {}
  if (isAppleMobile()) return "ios";
  if (/Android/i.test(navigator.userAgent || "")) return "android";
  return "";
}
function renderNotifAppPromo() {
  const box = $("notifAppBox");
  if (!box) return;
  const p = appPromoPlatform();
  box.hidden = !p;
  if (!p) { box.innerHTML = ""; return; }
  box.innerHTML = p === "android"
    ? `<div class="n-item n-app"><span class="n-ic">📲</span><span class="n-body">
        <b>Scarica l'app CombiBet per Android</b>
        <span class="n-app-txt">Si apre con un tocco dalla schermata Home, con avvisi e condivisione diretta su WhatsApp.</span>
        <span class="n-app-act"><a class="btn sm primary" id="notifApkBtn" href="${APK_URL}" target="_blank" rel="noopener noreferrer">Scarica l'app</a>
        <button type="button" class="btn sm ghost" id="notifAppHow">Come si installa</button></span></span></div>`
    : `<div class="n-item n-app"><span class="n-ic">📲</span><span class="n-body">
        <b>Scarica l'app CombiBet su iPhone</b>
        <span class="n-app-txt">In Safari tocca <b>Condividi</b> (quadrato con freccia in su) → <b>Aggiungi a schermata Home</b>, poi apri CombiBet dall'icona: lì arrivano anche gli avvisi.</span>
        <span class="n-app-act"><button type="button" class="btn sm primary" id="notifAppDone">Fatto, l'ho aggiunta</button></span></span></div>`;
  if ($("notifApkBtn")) $("notifApkBtn").onclick = () => { markAppGot(); setTimeout(renderNotifModal, 400); };
  if ($("notifAppHow")) $("notifAppHow").onclick = () => swapOverlay(closeNotifModal, openAppModal);
  if ($("notifAppDone")) $("notifAppDone").onclick = () => { markAppGot(); renderNotifModal(); renderOpenAppBar(); };
}
/* Chi ha l'app e apre CombiBet dal browser del telefono viene riportato nell'app, sulla stessa pagina.
   Android: link combibet://open (se l'app manca o e' vecchia, Chrome torna qui con ?web=1).
   iPhone: Safari non puo' aprire l'app della Home, quindi solo un promemoria. */
const OPENAPP_HIDE_KEY = "combibet_openapp_hide";
const OPENAPP_TRIED_KEY = "combibet_openapp_tried";
const LANDED_FROM_LOGIN = /[?&](code|error_description)=/.test(location.search);
const LANDED_WEB_FALLBACK = new URLSearchParams(location.search).has("web");
if (LANDED_WEB_FALLBACK) {
  // l'app non si e' aperta: per questa visita si resta sul sito senza chiederlo di nuovo
  try { sessionStorage.setItem(OPENAPP_HIDE_KEY, "1"); } catch (e) {}
  const u = new URL(location.href); u.searchParams.delete("web");
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}
function openAppIntentUrl() {
  const here = new URL(location.href);
  here.searchParams.delete("web");
  const fallback = new URL(here.href); fallback.searchParams.set("web", "1");
  const u = here.pathname + here.search + here.hash;
  return `intent://open?u=${encodeURIComponent(u)}#Intent;scheme=combibet;package=com.bastoncodebro.combibet;`
       + `S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`;
}
function hideOpenAppBar() {
  try { sessionStorage.setItem(OPENAPP_HIDE_KEY, "1"); } catch (e) {}
  if ($("openAppBar")) $("openAppBar").hidden = true;
}
function renderOpenAppBar(autoOpen = false) {
  const bar = $("openAppBar");
  if (!bar || runningInApp() || LANDED_FROM_LOGIN || PUSH_LINK_CODE) return;
  try { if (sessionStorage.getItem(OPENAPP_HIDE_KEY)) return; } catch (e) {}
  let got = false;
  try { got = !!localStorage.getItem(APP_GOT_KEY); } catch (e) {}
  const android = /Android/i.test(navigator.userAgent || "");
  if (android && (relatedAppInstalled || got)) {
    bar.innerHTML = `<span class="oa-txt">📲 Hai l'app CombiBet: continua da lì</span>
      <a class="btn sm primary" id="openAppGo" href="${esc(openAppIntentUrl())}">Apri nell'app</a>
      <button type="button" class="oa-x" id="openAppX" aria-label="Resta sul sito">×</button>`;
    $("openAppGo").onclick = () => { $("openAppGo").href = openAppIntentUrl(); };
    bar.hidden = false;
    // apertura automatica una volta per visita, solo quando il telefono conferma che l'app c'e'
    if (autoOpen && relatedAppInstalled) {
      let tried = true;
      try { tried = !!sessionStorage.getItem(OPENAPP_TRIED_KEY); sessionStorage.setItem(OPENAPP_TRIED_KEY, "1"); } catch (e) {}
      if (!tried) location.href = openAppIntentUrl();
    }
  } else if (isAppleMobile() && got) {
    bar.innerHTML = `<span class="oa-txt">📲 Hai CombiBet sulla schermata Home: aprila dall'icona per avere avvisi e schermo intero.</span>
      <button type="button" class="oa-x" id="openAppX" aria-label="Chiudi">×</button>`;
    bar.hidden = false;
  } else {
    bar.hidden = true;
    return;
  }
  $("openAppX").onclick = hideOpenAppBar;
}
renderOpenAppBar();
if (navigator.getInstalledRelatedApps && !runningInApp()) {
  navigator.getInstalledRelatedApps().then(apps => {
    if (apps && apps.length) { relatedAppInstalled = true; renderNotifAppPromo(); renderOpenAppBar(true); }
  }).catch(() => {});
}

function renderNotifModal() {
  const flt = $("notifFilters"), list = $("notifList"), readBtn = $("notifReadAll");
  if (!flt || !list) return;
  renderNotifAppPromo();
  renderNotifPerm();
  const all = allNotifications();
  if (readBtn) { readBtn.hidden = !all.length; readBtn.disabled = !all.some(x => x.unread); }
  flt.innerHTML = [["", "Tutte"], ["goal", "⚽ Gol"], ["comment", "💬 Commenti"], ["reaction", "🔥 Reazioni"], ["follow", "👥 Seguaci"]]
    .map(([v, l]) => `<button type="button" class="seg ${notifFilter === v ? "on" : ""}" data-nf="${v}">${l}</button>`).join("");
  flt.querySelectorAll("[data-nf]").forEach(b => b.onclick = () => { notifFilter = b.dataset.nf; renderNotifModal(); });

  const rows = all.filter(x => {
    if (!notifFilter) return true;
    if (notifFilter === "goal") return x.kind === "goal";
    if (notifFilter === "comment") return x.kind === "comment" || x.kind === "reply" || x.kind === "mention";
    if (notifFilter === "follow") return x.kind === "follow";
    if (notifFilter === "reaction") return x.kind === "reaction" || x.kind === "share";
    return true;
  });
  if (!rows.length) {
    const emptyMsg = !ME && notifFilter !== "goal"
      ? "Accedi per ricevere notifiche su commenti, reazioni e gol nelle tue schedine."
      : "Nessuna notifica qui per ora.";
    list.innerHTML = `<div class="empty" style="padding:22px 10px">${emptyMsg}</div>`;
    return;
  }
  list.innerHTML = rows.map((n, idx) => {
    const cp = notifCopy(n);
    const av = n.kind === "goal" || !n.actorId
      ? `<span class="n-ic">${cp.ic}</span>`
      : avatarHTML(n.actorId, n.actorName, n.isBot ? col(n.actorId) : safeColor(n.actorColor), { cls: "mini", av: n.isBot ? null : n.actorAvatar });
    return `<button type="button" class="n-item ${n.unread ? "unread" : ""}" data-nidx="${idx}">
      ${av}
      <span class="n-body"><span>${cp.html}</span>${cp.sub ? `<span class="n-prev">${esc(cp.sub)}</span>` : ""}<span class="n-time">${esc(ago(n.created_at))}</span></span>
      ${n.unread ? '<span class="n-dot" aria-label="Non letta"></span>' : ""}
    </button>`;
  }).join("");
  list.querySelectorAll(".n-item").forEach(btn => btn.onclick = () => handleNotifClick(rows[Number(btn.dataset.nidx)]));
}
async function markOneNotifRead(n) {
  if (!n || !n.unread) return;
  if (n.sbId) {
    const row = SB_NOTIFS.find(x => x.id === n.sbId);
    if (row && !row.read_at) row.read_at = new Date().toISOString();
    renderNotifBadge();
    const tok = await ensureSession();
    if (tok) {
      fetch(`${SB_URL}/rest/v1/user_notifications?id=eq.${encodeURIComponent(n.sbId)}`, {
        method: "PATCH", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: JSON.stringify({ read_at: new Date().toISOString() }),
      }).catch(() => {});
    }
  } else {
    NOTIF_SEEN_LOCAL.add(n.id);
    saveNotifSeen();
    renderNotifBadge();
  }
}
async function markAllNotifsRead() {
  for (const n of allNotifications()) {
    if (!n.sbId) NOTIF_SEEN_LOCAL.add(n.id);
  }
  saveNotifSeen();
  const nowIso = new Date().toISOString();
  for (const r of SB_NOTIFS) if (!r.read_at) r.read_at = nowIso;
  renderNotifBadge();
  renderNotifModal();
  if (ME?.id) {
    const tok = await ensureSession();
    if (tok) {
      fetch(`${SB_URL}/rest/v1/user_notifications?user_id=eq.${encodeURIComponent(ME.id)}&read_at=is.null`, {
        method: "PATCH", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: JSON.stringify({ read_at: nowIso }),
      }).catch(() => {});
    }
  }
}
async function handleNotifClick(n) {
  if (!n) return;
  await markOneNotifRead(n);
  if (n.kind === "system") { renderNotifBadge(); return; }  // avviso dalla dashboard: basta leggerlo
  const modalOpen = $("notifModal") && !$("notifModal").hidden;
  if (n.kind === "goal") {
    if (modalOpen) swapOverlay(closeNotifModal, () => openMatchModal(n.eventId, n.espnId, null, "live"));
    else openMatchModal(n.eventId, n.espnId, null, "live");
    return;
  }
  if (n.kind === "follow") {
    if (modalOpen) closeNotifModal();
    if (isBotId(n.actorId)) openDrawer(n.actorId); else openUserDrawer(n.actorId);
    return;
  }
  // Post, commento, risposta, tag, reazione, condivisione, schedina chiusa: si apre proprio quel post
  // (anche se non e' piu' nel feed) e si arriva al commento che ha fatto partire la notifica
  if (n.post_key && n.post_key !== "system") {
    const open = () => openPostModal(n.post_key, n.cref || "");
    if (modalOpen) swapOverlay(closeNotifModal, open); else open();
    return;
  }
  if (modalOpen) closeNotifModal();
  if (ME?.id) openUserDrawer(ME.id);
}

/* ---------- Un post aperto da solo (dalle notifiche): intero, con tutti i commenti, fino al commento giusto ---------- */
let POST_MODAL_KEY = "", POST_MODAL_REF = "";
async function ensurePostLoaded(key) {
  const k = String(key || "");
  const h = { headers: sbHeaders(), cache: "no-store" };
  const getJ = u => fetch(`${SB_URL}/rest/v1/${u}`, h).then(r => r.ok ? r.json() : []).catch(() => []);
  const jobs = [];
  if (!resolvePost(k)) {
    let m;
    if ((m = k.match(/^([0-9a-f-]{36}):p(\d+)$/))) {
      jobs.push(getJ(`user_posts?id=eq.${m[2]}&select=*,profiles(username,avatar,color)`).then(rows => {
        const p = (rows || []).find(x => x.profiles);
        if (p && !UPOSTS.some(x => x.id === p.id)) { rememberUser(p.user_id, p.profiles.color, p.profiles.avatar); UPOSTS.push(p); }
      }));
    } else if ((m = k.match(/^([0-9a-f-]{36}):(\d+)$/))) {
      jobs.push(getJ(`user_slips?id=eq.${m[2]}&select=*,user_legs(*),profiles(username,avatar,color)`).then(rows => {
        const x = (rows || []).find(r => r.profiles);
        if (x) { rememberUser(x.user_id, x.profiles.color, x.profiles.avatar); USER_SLIPS.push(normUserSlip(x, { id: x.user_id, username: x.profiles.username })); }
      }));
    } else if ((m = k.match(/^([a-z]{2,12}):(\d+)$/))) {
      jobs.push(api("api/bot?id=" + encodeURIComponent(m[1])).then(d => {
        const sl = (d?.slips || []).find(x => Number(x.id) === Number(m[2]));
        if (sl) { sl.bot_id = sl.bot_id || m[1]; sl.bot_name = sl.bot_name || d?.bot?.name || authorName(m[1]); ALLSLIPS = [...(ALLSLIPS || []), sl]; }
      }).catch(() => {}));
    } else if (k.startsWith("st:") || k.startsWith("upd:")) {
      jobs.push(loadSocial().catch(() => {}));
    }
  }
  // tutta la discussione, anche i commenti piu' vecchi di quelli caricati nel feed
  jobs.push(getJ(`social_comments?post_key=eq.${encodeURIComponent(k)}&select=*&order=id.asc&limit=300`).then(rows => {
    if (!Array.isArray(rows)) return;
    const have = new Set(UCOMMENTS.map(c => String(c.id)));
    for (const c of rows) {
      rememberUser(c.user_id, c.color, c.avatar);
      if (!have.has(String(c.id))) UCOMMENTS.push(c);
    }
  }));
  await Promise.all(jobs);
  return Boolean(resolvePost(k));
}
function singlePostHTML(key) {
  const res = resolvePost(key);
  if (!res) return "";
  const evMap = playableEvents();
  if (res.kind === "audio") return audioPostHTML(res.post, evMap);
  if (res.kind === "upost") return upostHTML(res.post);
  if (res.kind === "status") return statusHTML(res.it);
  if (res.kind === "update") return updateHTML(res.it);
  return slipHTML(res.slip, false, evMap);
}
function renderPostModal(scroll = true) {
  const box = $("postBody");
  if (!box) return;
  const h = singlePostHTML(POST_MODAL_KEY);
  box.innerHTML = h || `<div class="card empty">Questo post non è più disponibile.</div>`;
  wireDossierButtons(box);
  wireAudioPosts(box);
  const leg = POST_MODAL_HL ? [...box.querySelectorAll(".pleg")].find(el => el.dataset.ev === POST_MODAL_HL) : null;
  if (leg) { leg.classList.add("hl-leg"); if (scroll) setTimeout(() => leg.scrollIntoView({ block: "center", behavior: "smooth" }), 80); }
  if (!scroll) return;
  const target = POST_MODAL_REF ? [...box.querySelectorAll(".cmt")].find(el => el.dataset.ref === POST_MODAL_REF) : null;
  if (target) {
    target.classList.add("cmt-hl");
    setTimeout(() => target.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
    setTimeout(() => target.classList.remove("cmt-hl"), 4500);
  }
}
let POST_MODAL_HL = "";  // partita da evidenziare nella schedina (aperta dall'analisi di una partita)
async function openPostModal(key, ref = "", { hl = "" } = {}) {
  if (!$("postModal")) return;
  const k = String(key || "");
  POST_MODAL_KEY = k; POST_MODAL_REF = String(ref || ""); POST_MODAL_HL = String(hl || "");
  OPEN_THREADS.add(k);
  if ($("postModal").hidden) overlayOpened();
  $("postModal").hidden = false;
  document.body.classList.add("lock");
  if (resolvePost(k)) renderPostModal(false); else $("postBody").innerHTML = `<div class="card empty">Carico il post…</div>`;
  await ensurePostLoaded(k);
  if ($("postModal").hidden || POST_MODAL_KEY !== k) return;
  renderPostModal(true);
}
function closePostModal(fromPop = false) {
  if (!$("postModal") || $("postModal").hidden) return;
  $("postModal").hidden = true;
  POST_MODAL_KEY = ""; POST_MODAL_REF = ""; POST_MODAL_HL = "";
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && (!$("notifModal") || $("notifModal").hidden) && (!$("peopleModal") || $("peopleModal").hidden)) {
    document.body.classList.remove("lock");
  }
  if (fromPop !== true) overlayClosed();
}
if ($("postClose")) $("postClose").onclick = () => closePostModal();
if ($("postModal")) $("postModal").onclick = e => { if (e.target === $("postModal")) closePostModal(); };
/** Apre la notifica col numero indicato (tocco sull'avviso del telefono o del browser). */
async function openNotifById(nid) {
  if (!ME) { openNotifModal(); return; }
  await loadNotifications();
  const n = allNotifications().find(x => String(x.sbId || "") === String(nid));
  if (n) handleNotifClick(n); else openNotifModal();
}
async function loadNotifications() {
  if (!ME?.id || !AUTH) { SB_NOTIFS = []; renderNotifBadge(); return; }
  const tok = await ensureSession();
  if (!tok) return;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_notifications?select=*&order=id.desc&limit=60`,
      { headers: sbHeaders(tok), cache: "no-store" });
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) SB_NOTIFS = rows;
    }
  } catch (e) {}
  const all = allNotifications();
  if (!notifBooted) {
    for (const n of all) NOTIF_TOASTED.add(n.id);
    notifBooted = true;
  } else {
    let money = false;
    for (const n of all) {
      if (!n.unread || NOTIF_TOASTED.has(n.id)) continue;
      NOTIF_TOASTED.add(n.id);
      if (n.kind === "won" || n.kind === "lost") money = true;
      showToast(n);
      const txt = notifPlainText(n);
      sendBrowserNotif(txt.title, txt.body, n.id);
    }
    // schedina vinta o persa: saldo aggiornato subito
    if (money) loadMe().then(() => { renderSlipBox(); loadLeaderboard(); });
  }
  renderNotifBadge();
  if ($("notifModal") && !$("notifModal").hidden) renderNotifModal();
}
function openNotifModal() {
  if (!$("notifModal")) return;
  if ($("notifModal").hidden) overlayOpened();
  $("notifModal").hidden = false;
  document.body.classList.add("lock");
  markBellSeen();
  renderNotifModal();
  if (ME) loadNotifications();
}
function closeNotifModal(fromPop = false) {
  if (!$("notifModal") || $("notifModal").hidden) return;
  $("notifModal").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && (!$("postModal") || $("postModal").hidden) && (!$("peopleModal") || $("peopleModal").hidden)) {
    document.body.classList.remove("lock");
  }
  if (fromPop !== true) overlayClosed();
}
if ($("openNotifModal")) $("openNotifModal").onclick = openNotifModal;
if ($("notifClose")) $("notifClose").onclick = () => closeNotifModal();
if ($("notifReadAll")) $("notifReadAll").onclick = markAllNotifsRead;
if ($("notifModal")) $("notifModal").onclick = e => { if (e.target === $("notifModal")) closeNotifModal(); };
renderNotifBadge();

/* ---------- Cerca persone e agenti ---------- */
function peopleCandidates() {
  const byId = new Map();
  for (const b of (S?.bots || [])) {
    byId.set(b.id, {
      kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA",
      bio: AGENT_BIO[b.id] || "", equity: Number(liveBot(b).bankroll ?? b.equity ?? 0), n: b.n || 0, c: col(b.id), avatar: "",
    });
  }
  for (const u of [...(USERS || []), ...(peopleRemote || [])]) {
    if (!u || !u.id) continue;
    rememberUser(u.id, u.color, u.avatar);
    if (byId.has(u.id)) continue;
    byId.set(u.id, {
      kind: "user", id: u.id, name: u.username || "Giocatore", nick: "Giocatore",
      bio: u.bio || "", equity: Number(u.bankroll ?? u.equity ?? 0), n: u.n || 0, c: safeColor(u.color), avatar: u.avatar || "",
    });
  }
  return [...byId.values()];
}
function renderPeopleResults() {
  const fltBox = $("peopleFilters"), listBox = $("peopleList");
  if (!fltBox || !listBox) return;
  fltBox.innerHTML = [["", "Tutti"], ["user", "Persone"], ["bot", "Agenti IA"], ["follow", "Seguiti"]]
    .map(([v, l]) => `<button type="button" class="seg ${peopleFilter === v ? "on" : ""}" data-pf="${v}">${l}</button>`).join("");
  fltBox.querySelectorAll("[data-pf]").forEach(b => b.onclick = () => { peopleFilter = b.dataset.pf; renderPeopleResults(); });

  const q = peopleQuery.trim().toLowerCase();
  const rows = peopleCandidates().filter(r => {
    if (peopleFilter === "user" && r.kind !== "user") return false;
    if (peopleFilter === "bot" && r.kind !== "bot") return false;
    if (peopleFilter === "follow" && !FOLLOW.has(r.id)) return false;
    if (q && !`${r.name} ${r.nick} ${r.bio}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => {
    if (q) {
      const an = a.name.toLowerCase(), bn = b.name.toLowerCase();
      const as = an === q ? 0 : an.startsWith(q) ? 1 : an.includes(q) ? 2 : 3;
      const bs = bn === q ? 0 : bn.startsWith(q) ? 1 : bn.includes(q) ? 2 : 3;
      if (as !== bs) return as - bs;
    }
    return (b.equity - a.equity) || (b.n - a.n);
  }).slice(0, 40);

  if (!rows.length) {
    listBox.innerHTML = `<div class="empty" style="padding:20px 10px">${q ? `Nessuna persona trovata per "${esc(peopleQuery.trim())}".` : peopleFilter === "follow" ? "Non segui ancora nessuno." : "Nessun risultato disponibile."}</div>`;
    return;
  }
  listBox.innerHTML = rows.map(r => {
    const isMe = Boolean(ME && r.id === ME.id), fol = FOLLOW.has(r.id);
    const sub = r.bio ? r.bio : `${r.kind === "bot" ? r.nick : "Giocatore"} · ${eur(r.equity)} · ${r.n || 0} ${(r.n || 0) === 1 ? "schedina" : "schedine"}`;
    return `<div class="p-row" style="--c:${r.c}">
      <button type="button" class="p-main" data-p-kind="${r.kind}" data-p-id="${esc(r.id)}">
        ${avatarHTML(r.id, r.name, r.c, { cls: "mini", av: r.avatar })}
        <span class="p-info">
          <span class="p-name"><span class="p-nm">${esc(r.name)}</span><span class="badge-type ${r.kind}">${r.kind === "bot" ? "Agente IA" : "Persona"}</span>${isMe ? `<span class="badge-type me">Tu</span>` : ""}</span>
          <span class="p-sub">${esc(sub)}</span>
        </span>
      </button>
      ${!isMe ? `<button type="button" class="btn sm agc-follow ${fol ? "on" : ""}" data-p-fol="${esc(r.id)}" aria-pressed="${fol}">${fol ? "Segui già" : "Segui"}</button>` : ""}
    </div>`;
  }).join("");
  listBox.querySelectorAll(".p-main").forEach(btn => btn.onclick = () => {
    const kind = btn.dataset.pKind, id = btn.dataset.pId;
    swapOverlay(closePeopleModal, () => openPlayer(kind, id));
  });
  listBox.querySelectorAll("[data-p-fol]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    toggleFollow(btn.dataset.pFol);
    renderPeopleResults();
  });
}
async function searchPeopleRemote(q) {
  const clean = String(q || "").replace(/[%*,()]/g, "").trim();
  if (clean.length < 2) { peopleRemote = []; renderPeopleResults(); return; }
  const seq = ++peopleSeq;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?username=ilike.*${encodeURIComponent(clean)}*&select=*&order=equity.desc&limit=30`,
      { headers: sbHeaders(), cache: "no-store" });
    if (!r.ok || seq !== peopleSeq) return;
    const data = await r.json();
    if (Array.isArray(data) && seq === peopleSeq) { peopleRemote = data; renderPeopleResults(); }
  } catch (e) {}
}
function openPeopleModal() {
  if (!$("peopleModal")) return;
  if ($("peopleModal").hidden) overlayOpened();
  $("peopleModal").hidden = false;
  document.body.classList.add("lock");
  if ($("peopleInput")) $("peopleInput").value = peopleQuery;
  renderPeopleResults();
  if (!USERS.length) loadLeaderboard().then(renderPeopleResults);
  setTimeout(() => $("peopleInput")?.focus(), 0);
}
function closePeopleModal(fromPop = false) {
  if (!$("peopleModal") || $("peopleModal").hidden) return;
  $("peopleModal").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && (!$("postModal") || $("postModal").hidden)) {
    document.body.classList.remove("lock");
  }
  if (fromPop !== true) overlayClosed();
}
if ($("openPeopleModal")) $("openPeopleModal").onclick = openPeopleModal;
if ($("peopleClose")) $("peopleClose").onclick = () => closePeopleModal();
if ($("peopleModal")) $("peopleModal").onclick = e => { if (e.target === $("peopleModal")) closePeopleModal(); };
if ($("peopleInput")) $("peopleInput").oninput = e => {
  peopleQuery = e.target.value;
  renderPeopleResults();
  clearTimeout(peopleTimer);
  peopleTimer = setTimeout(() => searchPeopleRemote(peopleQuery), 220);
};

