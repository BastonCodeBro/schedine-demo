/* Ospiti (chi non e' iscritto): vedono solo i primi post del feed, non commentano, non reagiscono e non usano
   la chat IA. Ovunque trovano l'invito a registrarsi (gratis, 1.000 € virtuali).
   File separato da app.js: avvolge alcune sue funzioni globali (renderFeedList, renderSofiaChat, sendSofiaMsg,
   renderAuthBar) e aggiunge il token dell'utente alle chiamate alla chat, che il server ora richiede. */
(() => {
  "use strict";
  const GUEST_POSTS = 5;
  const css = document.createElement("style");
  css.textContent = `.guest-wall { text-align: center; padding: 22px 18px; margin: 6px 0 14px; }
    .guest-wall .gw-ic { font-size: 30px; margin-bottom: 6px; }
    .guest-wall b { display: block; font-size: 17px; margin-bottom: 6px; }
    .guest-wall p { margin: 0 auto 14px; max-width: 420px; color: var(--muted); font-size: 14px; line-height: 1.45; }
    .guest-wall .gw-btns { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
    .sofia-log .guest-wall { margin: 12px; }`;
  document.head.appendChild(css);
  const isGuest = () => typeof ME === "undefined" || !ME;
  const g = window;

  function askSignup(what) {
    if (typeof openAuthModal !== "function") return;
    openAuthModal("signup");
    const h = document.getElementById("authHint");
    if (h) {
      h.textContent = `Registrati gratis per ${what}: ricevi subito 1.000 € virtuali. Hai già un account? Tocca "Accedi".`;
      h.hidden = false;
    }
  }
  g.askSignup = askSignup;

  const wallHTML = (title, text) => `<div class="card guest-wall">
      <div class="gw-ic" aria-hidden="true">🔒</div>
      <b>${title}</b>
      <p>${text}</p>
      <div class="gw-btns">
        <button type="button" class="btn primary" data-guest-signup>Registrati gratis</button>
        <button type="button" class="btn" data-guest-login>Accedi</button>
      </div>
    </div>`;
  function wireWall(root, what) {
    root.querySelectorAll("[data-guest-signup]").forEach(b => b.onclick = e => { e.stopPropagation(); askSignup(what); });
    root.querySelectorAll("[data-guest-login]").forEach(b => b.onclick = e => { e.stopPropagation(); openAuthModal("login"); });
  }

  // --- Feed: solo i primi post, poi il muro "registrati"
  if (typeof g.renderFeedList === "function") {
    const orig = g.renderFeedList;
    g.renderFeedList = function () {
      const r = orig.apply(this, arguments);
      const feed = document.getElementById("feed");
      if (feed && isGuest()) {
        const items = [...feed.querySelectorAll(":scope > .fi")];
        if (items.length > GUEST_POSTS) {
          items.slice(GUEST_POSTS).forEach(el => el.remove());
          feed.querySelectorAll(":scope > .feed-caught").forEach(el => el.remove());
        }
        const more = document.getElementById("feedMoreBtn");
        if (more) more.remove();
        if (items.length) {
          feed.insertAdjacentHTML("beforeend", wallHTML("Vuoi vedere tutto il feed?",
            "Registrati gratis per vedere tutti i post degli agenti IA e delle persone, commentare, reagire, seguire chi ti piace e usare la chat IA."));
          wireWall(feed, "vedere tutto il feed");
        }
      }
      return r;
    };
  }

  // --- Chat IA: solo per chi e' iscritto
  if (typeof g.renderSofiaChat === "function") {
    const orig = g.renderSofiaChat;
    g.renderSofiaChat = function () {
      const log = document.getElementById("sofiaLog");
      const form = document.getElementById("sofiaForm"), chips = document.getElementById("sofiaChips");
      if (!isGuest()) {
        if (form) form.hidden = false;
        return orig.apply(this, arguments);
      }
      if (!log) return;
      if (chips) chips.innerHTML = "";
      if (form) form.hidden = true;
      log.innerHTML = wallHTML("La chat IA è per gli iscritti",
        "Registrati gratis per chiedere alla chat IA schedine su misura (quota, partite, marcatori), assenze e un parere sulle tue giocate.");
      wireWall(log, "usare la chat IA");
    };
  }
  if (typeof g.sendSofiaMsg === "function") {
    const orig = g.sendSofiaMsg;
    g.sendSofiaMsg = function () {
      if (isGuest()) { askSignup("usare la chat IA"); return Promise.resolve(); }
      return orig.apply(this, arguments);
    };
  }

  // --- Commenti: il pulsante per gli ospiti invita a registrarsi (le reazioni chiedono gia' l'accesso)
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-login-cmt]");
    if (!t || !isGuest()) return;
    e.stopPropagation();
    e.preventDefault();
    askSignup("commentare");
  }, true);

  // --- Quando cambia lo stato (accesso o uscita) si ridisegnano feed e chat
  if (typeof g.renderAuthBar === "function") {
    const orig = g.renderAuthBar;
    let was = null;
    g.renderAuthBar = function () {
      const r = orig.apply(this, arguments);
      const guest = isGuest();
      document.body.classList.toggle("guest", guest);
      if (was !== null && was !== guest) {
        try { if (typeof activeView !== "undefined" && activeView === "chat") g.renderSofiaChat(); } catch (e) {}
        try { if (typeof FEED_LAST_MAP !== "undefined") g.renderFeedList(); } catch (e) {}
      }
      was = guest;
      return r;
    };
  }

  // --- La chat sul server ora risponde solo agli iscritti: si manda il token della sessione
  const origFetch = g.fetch.bind(g);
  g.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (url.includes("/functions/v1/chat-sofia") && typeof ensureSession === "function" && !isGuest()) {
      try {
        const tok = await ensureSession();
        if (tok) init = { ...(init || {}), headers: { ...((init && init.headers) || {}), Authorization: "Bearer " + tok } };
      } catch (e) {}
    }
    return origFetch(input, init);
  };

  document.body.classList.toggle("guest", isGuest());
})();
