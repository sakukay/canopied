const CACHE_NAME = "forest-check-shell-v3";
const PRECACHE_URLS = [
  "/",
  "/check",
  "/watch",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-192-maskable.png",
  "/icons/icon-512.png",
  "/icons/icon-512-maskable.png",
  "/apple-touch-icon.png",
  "/fonts/geist-latin-wght-normal.woff2",
  "/fonts/geist-latin-ext-wght-normal.woff2",
  "/fonts/noto-sans-sinhala-sinhala-400-normal.woff2",
  "/fonts/noto-sans-sinhala-sinhala-500-normal.woff2",
  "/fonts/noto-sans-sinhala-sinhala-600-normal.woff2",
  "/fonts/noto-sans-sinhala-sinhala-700-normal.woff2",
  "/fonts/noto-sans-tamil-tamil-400-normal.woff2",
  "/fonts/noto-sans-tamil-tamil-500-normal.woff2",
  "/fonts/noto-sans-tamil-tamil-600-normal.woff2",
  "/fonts/noto-sans-tamil-tamil-700-normal.woff2",
];

function isLocalHostname(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function isDevOrHmrRequest(pathname) {
  return (
    pathname.startsWith("/_next/webpack-hmr") ||
    pathname.startsWith("/_next/static/webpack/") ||
    pathname.includes(".hot-update.") ||
    pathname.startsWith("/__nextjs_")
  );
}

function isCacheableStaticAsset(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/fonts/") ||
    pathname.startsWith("/img/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/apple-touch-icon.png"
  );
}

function networkFirstWithCache(request, fallbackPath) {
  return fetch(request)
    .then((response) => {
      if (
        response &&
        response.ok &&
        (response.type === "basic" || response.type === "default")
      ) {
        const copy = response.clone();
        caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(request, copy))
          .catch(() => {});
      }
      return response;
    })
    .catch(() =>
      caches.match(request).then((cached) => {
        if (cached) return cached;
        if (fallbackPath) {
          return caches.match(fallbackPath).then((fb) => fb || Response.error());
        }
        return Response.error();
      }),
    );
}

self.addEventListener("install", (event) => {
  if (isLocalHostname(self.location.hostname)) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const localHost = isLocalHostname(self.location.hostname);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) =>
              localHost
                ? key !== CACHE_NAME || key.startsWith("forest-check-shell-")
                : key !== CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    isDevOrHmrRequest(url.pathname)
  ) {
    return;
  }

  if (isLocalHostname(url.hostname)) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstWithCache(request, "/check"));
    return;
  }

  if (isCacheableStaticAsset(url.pathname)) {
    event.respondWith(networkFirstWithCache(request));
  }
});
