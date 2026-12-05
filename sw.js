/* MIYA service worker: opens instantly and works offline.
   - App files (this site): network first, so updates show right away; saved copy when offline.
   - Libraries and fonts from CDNs: saved copy first, refreshed in the background.
   - Supabase (your data and sign-in): never cached here; the app keeps its own offline copy. */
const VERSION = "miya-2026-12-06a";
const SHELL = ["./", "./index.html", "./config.js", "./manifest.webmanifest", "./icon-192.png", "./icon-180.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== "miya-reminders").map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

const timeout = (ms) => new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (/supabase\.co$/.test(url.hostname)) return; // data and sign-in always go to the server

  if (url.origin === self.location.origin) {
    // Network first; if it's slow (4 s) or offline, use the saved copy. With no saved copy yet, keep waiting for the network.
    const net = fetch(req).then((res) => {
      if (res && res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    });
    net.catch(() => {}); // a late failure after we've answered from the saved copy is fine
    const saved = () => caches.match(req, { ignoreSearch: true }).then((r) => r || (req.mode === "navigate" ? caches.match("./index.html") : null));
    e.respondWith(
      Promise.race([net, timeout(4000)])
        .catch(() => saved().then((r) => r || net))
        .catch(() => saved().then((r) => r || Response.error()))
    );
    return;
  }

  if (/^(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname)) {
    // Saved copy first; refresh it in the background.
    e.respondWith(
      caches.open(VERSION).then((c) =>
        c.match(req).then((hit) => {
          const net = fetch(req).then((res) => { if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()); return res; }).catch(() => hit);
          return hit || net;
        })
      )
    );
  }
});

/* Bill reminders: the server only wakes the phone; the text comes from the schedule the app saved here. */
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    let items = [];
    try { const r = await (await caches.open("miya-reminders")).match("schedule"); if (r) items = (await r.json()).filter((x) => x.d === today); } catch {}
    const n = items[0] || { t: "MIYA", b: "Reminders are working. You'll hear from Miya when a bill is coming up." };
    await self.registration.showNotification(n.t, { body: n.b, icon: "icon-192.png", badge: "icon-192.png", tag: "miya-" + (n.d || "test"), data: { url: "./" } });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).pathname.startsWith(new URL(self.registration.scope).pathname));
    if (open) { await open.focus(); open.navigate && open.navigate(open.url); } else await self.clients.openWindow("./");
  })());
});
