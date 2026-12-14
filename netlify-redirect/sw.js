/* MIYA moved to https://aldrinapon.github.io/miya-money-tracker/
   This replaces the old offline worker: it clears this address's saved copy and sends open windows to the new address. */
const NEW = "https://aldrinapon.github.io/miya-money-tracker/";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: "window" })) {
      const path = new URL(c.url).pathname.replace(/^\//, "");
      c.navigate(NEW + path).catch(() => {});
    }
  })());
});
