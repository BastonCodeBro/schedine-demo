const CACHE_NAME = "combibet-shell-v36";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./theme.js",
  "./logo.svg",
  "./logo-full.svg",
  "./og-card.png",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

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

  const isAsset = /\.(png|svg|ico|webp|mp3|wav)$/i.test(url.pathname);
  if (isAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return resp;
        }).catch(() => cached);
        return cached || net;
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
        .catch(() => caches.match(key))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.ok && !url.pathname.includes("/api/") && !url.searchParams.has("code")) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(req).then((c) => c || (req.mode === "navigate" ? caches.match("./index.html") : undefined)))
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
      .then((cs) => cs.forEach((c) => c.postMessage({ type: "push", kind: payload.kind || "" }))),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || "./?notif=1";
  // il numero della notifica: l'app apre proprio quel post o commento
  let nid = data.nid || "";
  if (!nid) { try { nid = new URL(targetUrl, self.location.href).searchParams.get("notif") || ""; } catch (e) {} }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if ("focus" in c) {
          c.postMessage({ type: "open-notifs", nid: /^\d+$/.test(nid) && nid !== "1" ? nid : "" });
          return c.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
