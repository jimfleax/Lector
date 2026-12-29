const CACHE_VERSION = "lector-shell-v1";
const CACHE_PREFIX = "lector-shell-";
const PRECACHE_URLS = ["/", "/index.html", "/offline.html", "/site.webmanifest", "/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      await Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)));
    }),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheableBasicResponse(response) {
  return Boolean(response?.ok && response.type === "basic" && !response.redirected);
}

function shouldBypass(request, url) {
  if (request.method !== "GET") {
    return true;
  }
  if (url.origin !== self.location.origin) {
    return true;
  }
  if (request.headers.has("range")) {
    return true;
  }
  const path = url.pathname;
  if (path === "/sw.js" || path.startsWith("/api/") || path.startsWith("/media/")) {
    return true;
  }
  return false;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (shouldBypass(request, url)) {
    return;
  }

  // Navigation requests: network-first, fall back to cached app shell or offline page.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableBasicResponse(response)) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => {
              cache.put("/index.html", copy);
            });
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_VERSION);
          return (
            (await cache.match("/index.html")) ||
            (await cache.match("/")) ||
            (await cache.match("/offline.html")) ||
            Response.error()
          );
        }),
    );
    return;
  }

  const path = url.pathname;

  // Hashed Vite assets: cache-first.
  if (path.startsWith("/assets/")) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          return cached;
        }
        const response = await fetch(request);
        if (isCacheableBasicResponse(response)) {
          cache.put(request, response.clone());
        }
        return response;
      }),
    );
    return;
  }

  // Icons, favicons, and web manifest: stale-while-revalidate.
  if (path.startsWith("/icons/") || path.startsWith("/favicon.") || path === "/site.webmanifest") {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (isCacheableBasicResponse(response)) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => undefined);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return (await networkPromise) || Response.error();
      }),
    );
  }
});
