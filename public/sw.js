const CACHE = "asha-live-v2";
// App shell for offline use: hashed Next.js build files and the pages someone has opened.
// Pages are static shells (records live in the browser, never in the HTML), and API responses
// are never cached.
const SHELL_CACHE = "asha-shell-v1";
const OFFLINE_PAGE = "/offline.html";
const SHELL_PAGES = /^\/(dashboard(\/.*)?|privacy|terms|disclaimer)?$/;
const EVERYDAY_CACHE = 'asha-everyday-v4';
const EVERYDAY_ASSETS = ['/everyday.html', '/app/everyday/main.js', '/app/everyday/style.css', '/app/everyday/fonts.css',
  '/app/asha-tokens.css', '/app/asha-fonts.css',
  '/fonts/figtree-latin.woff2', '/fonts/figtree-latin-ext.woff2', '/fonts/fraunces-latin.woff2', '/fonts/fraunces-latin-ext.woff2', '/fonts/anek-bangla-latin.woff2', '/fonts/anek-bangla-bangla.woff2',
  '/app/everyday/contracts.js', '/app/everyday/evidence.js', '/app/everyday/platform.js', '/app/everyday/model-registry.js',
  '/app/everyday/safety.js', '/app/everyday/companion-safety.js', '/app/everyday/care.js', '/app/everyday/clinic.js', '/app/everyday/nutrition.js', '/app/everyday/foods.js',
  '/app/everyday/move.js', '/app/everyday/move-engine.js', '/app/everyday/eyespeak.js', '/app/everyday/gaze-engine.js', '/engine/eye-crop.js',
  '/app/speech-capture.js', '/engine/speech-capture.js', '/engine/uuid.js', '/engine/camera-support.js',
  '/app/nutrition/catalogue/index.js', '/app/nutrition/catalogue/records.js', '/app/nutrition/catalogue/recipes.js',
  '/app/nutrition/engine.js', '/app/nutrition/portion.js',
  '/app/nutrition/vision/map.js', '/app/nutrition/vision/contract.js', '/app/nutrition/vision/policy.js',
  '/app/nutrition/vision/quality.js', '/app/nutrition/vision/seg-codec.js', '/app/nutrition/vision/seg-labels.js',
  '/engine/food-segmenter-worker.js',
  '/assets/assets/images/asha-avatar.png', '/assets/brand/asha-favicon-48.png'];
// Old build files pile up across releases; keep the newest few hundred.
async function trim(cache, max = 400) {
  const keys = await cache.keys();
  if (keys.length > max) await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}
self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(["./app/style.css", "./app/asha-tokens.css", "./app/asha-fonts.css", "./engine/icon.svg"]))
      .then(() => caches.open(SHELL_CACHE).then((c) => c.addAll([OFFLINE_PAGE])))
      .then(() => caches.open(EVERYDAY_CACHE).then((c) => c.addAll(EVERYDAY_ASSETS)))
      .catch(() => {}),
  );
});
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      // Drop caches left by earlier versions (model packs from the registry are kept).
      .then((keys) => {
        const current = new Set([CACHE, SHELL_CACHE, EVERYDAY_CACHE]);
        const old = keys.filter((k) => /^asha-(live|shell|everyday)-v\d+$/.test(k) && !current.has(k));
        return Promise.all(old.map((k) => caches.delete(k)));
      })
      .then(() => self.clients.claim()),
  ),
);
// Only immutable model assets are cached. Private API responses are never cached.
self.addEventListener("fetch", (event) => {
  const u = new URL(event.request.url);
  const sameOrigin = u.origin === self.location.origin;
  // Pages: always try the network first, so people get the newest version; fall back to the
  // last copy, then to the offline page. The Everyday app's own page is left to the Everyday
  // cache below, which keeps it for offline use; here it fell through to the offline page.
  if (event.request.mode === "navigate" && sameOrigin && !u.pathname.startsWith("/api/") && !EVERYDAY_ASSETS.includes(u.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const response = await fetch(event.request);
          if (response.ok && response.type === "basic" && SHELL_PAGES.test(u.pathname))
            cache.put(u.pathname, response.clone()).catch(() => {});
          return response;
        } catch (error) {
          return (await cache.match(u.pathname)) || (await cache.match(OFFLINE_PAGE)) || Promise.reject(error);
        }
      })(),
    );
    return;
  }
  // Hashed build files never change, so a cached copy is always right.
  if (event.request.method === "GET" && sameOrigin && u.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const r = await fetch(event.request);
        if (r.ok) cache.put(event.request, r.clone()).then(() => trim(cache)).catch(() => {});
        return r;
      }),
    );
    return;
  }
  if (event.request.method === 'GET' && u.origin === self.location.origin && EVERYDAY_ASSETS.includes(u.pathname)) {
    event.respondWith(caches.open(EVERYDAY_CACHE).then(async (cache) => {
      try { const response = await fetch(event.request); if (response.ok) await cache.put(event.request, response.clone()); return response; }
      catch { const hit = await cache.match(event.request, { ignoreSearch: true }); if (hit) return hit; throw Error('Open Everyday once while online to use its offline tools.'); }
    }));
    return;
  }
  if (
    event.request.method === "GET" &&
    u.origin === self.location.origin &&
    (/\.(task|onnx|wasm)$/.test(u.pathname) ||
      u.pathname === '/engine/ort.wasm.min.mjs' ||
      u.pathname === '/engine/ort-wasm-simd-threaded.mjs' ||
      u.pathname.startsWith('/neuroface/vendor/'))
  ) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const r = await fetch(event.request);
        if (r.ok) cache.put(event.request, r.clone());
        return r;
      }),
    );
  }
});
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data?.json() || {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification(d.title || "Asha · new request", {
      body: d.body || "Open your caregiver dashboard.",
      tag: d.tag,
      icon: "./assets/brand/asha-icon-192.png",
      badge: "./assets/brand/asha-icon-192.png",
      data: { url: "./dashboard/caregiver" },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (list) => {
        const url = new URL("./dashboard/caregiver", self.registration.scope).href;
        for (const c of list)
          if (c.url.startsWith(self.registration.scope)) {
            await c.navigate(url);
            return c.focus();
          }
        return self.clients.openWindow(url);
      }),
  );
});
