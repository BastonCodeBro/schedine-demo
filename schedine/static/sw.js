const CACHE_NAME = "combibet-shell-v49";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./theme.js",
  "./logo.svg",
  "./manifest.webmanifest",
  "./icons/icon-192.png"
];
// Nel sito pubblicato i file portano la versione nell'indirizzo (app.js?v=...): offline va bene la copia che c'e'
const fromCache = (req) => caches.match(req).then((c) => c || caches.match(req, { ignoreSearch: true }));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/admin.html") || url.pathname.endsWith("/admin.js")) return;

  const isAsset = /\.(png|svg|ico|webp)$/i.test(url.pathname);
  if (isAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return resp;
        }).catch(() => cached || new Response("", { status: 503 }));
        if (cached) {
          event.waitUntil(net);
          return cached;
        }
        return net;
      })
    );
    return;
  }

  // Dati del motore (data/*.json?t=...): sempre dalla rete. In cache una sola copia per file (senza ?t=),
  // usata solo offline: prima ogni aggiornamento ne salvava una nuova e la cache cresceva all'infinito.
  if (url.pathname.includes("/data/")) {
    const key = url.origin + url.pathname;
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(key, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(key).then((c) => c || new Response("", { status: 503 })))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (
          resp && resp.ok
          && !url.pathname.includes("/api/")
          && !url.searchParams.has("code")
          && !url.searchParams.has("conferma")
          && !url.searchParams.has("recupero")
          && !url.searchParams.has("pushlink")
        ) {
          const copy = resp.clone();
          const cacheKey = req.mode === "navigate" ? "./index.html" : req;
          caches.open(CACHE_NAME).then((c) => c.put(cacheKey, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => fromCache(req).then((c) => c || (req.mode === "navigate" ? caches.match("./index.html") : null)).then((c) => c || new Response("", { status: 503 })))
  );
});

self.addEventListener("push", (event) => {
  let payload = { title: "CombiBet", body: "Nuovo aggiornamento su CombiBet!", url: "./?notif=1" };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch (e) {
    if (event.data) payload.body = event.data.text();
  }
  const opts = {
    body: payload.body || "",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    data: { url: payload.url || "./?notif=1", nid: payload.nid || "" },
  };
  // stesso tag = stessa notifica (es. il gol visto dall'app aperta e quello del server non si doppiano)
  if (payload.tag) { opts.tag = payload.tag; opts.renotify = true; }
  event.waitUntil(Promise.all([
    self.registration.showNotification(payload.title || "CombiBet", opts),
    // le pagine aperte aggiornano subito notifiche e saldo
    self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then((cs) => cs.forEach((c) => {
        if (c.url && (c.url.includes("/admin.html") || c.url.includes("/privacy.html"))) return;
        c.postMessage({ type: "push", kind: payload.kind || "" });
      })),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || "./?notif=1";
  let safeUrl = "./?notif=1";
  let nid = data.nid || "";
  try {
    const u = new URL(targetUrl, self.location.href);
    if (u.origin === self.location.origin) {
      safeUrl = u.href;
      if (!nid) nid = u.searchParams.get("notif") || "";
    }
  } catch (e) {}
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if (c.url && (c.url.includes("/admin.html") || c.url.includes("/privacy.html"))) continue;
        if ("focus" in c) {
          c.postMessage({ type: "open-notifs", nid: /^\d+$/.test(nid) && nid !== "1" ? nid : "" });
          return c.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(safeUrl);
    })
  );
});
