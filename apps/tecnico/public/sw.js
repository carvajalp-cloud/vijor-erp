/*
 * Service worker of Vijor Técnico (CONTRACT §10.5, N26, ADR-0010). Hand-written on purpose: no Workbox/Serwist and
 * no build step. It only ever caches user-independent responses:
 *   - the precache: /offline, /manifest.webmanifest, /icons/192, /icons/512;
 *   - /_next/static/*, /icons/*, /manifest.webmanifest: cache-first, filled at runtime;
 *   - navigations: network-first with a 4-s timeout; a response carrying `x-vijor-shell: 1` (the static shells) is
 *     stored under its pathname without the query (/visita?id=… → /visita); on failure the cached pathname, else
 *     /offline.
 * /api/* (incl. /api/auth/* and /api/sync/*), /login* and RSC requests are never intercepted (no respondWith): the
 * browser's own network stack answers them and nothing session-rendered is ever stored (trap #55).
 * Bump VERSION on every release: activate deletes every other cache.
 */
const VERSION = "tecnico-v1";
const PRECACHE = ["/offline", "/manifest.webmanifest", "/icons/192", "/icons/512"];
const NAVIGATION_TIMEOUT_MS = 4000;
const SHELL_HEADER = "x-vijor-shell";
// Next.js answers vary on RSC/router headers; cached shells and assets are keyed by URL only.
const MATCH = { ignoreVary: true };

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// Logout on a shared device ("Salir", §10.4 rule 8): forget every cached response, then put the four
// user-independent precache entries back so /offline keeps working.
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "clear") return;
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => caches.open(VERSION))
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => undefined),
  );
});

function isBypassed(url, request) {
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/login")) return true;
  return request.headers.get("RSC") === "1" || url.searchParams.has("_rsc");
}

function isStaticAsset(url) {
  return url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest";
}

async function cacheFirst(event) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(event.request, MATCH);
  if (cached) return cached;
  const response = await fetch(event.request);
  if (response.ok && response.type === "basic") {
    event.waitUntil(cache.put(event.request, response.clone()).catch(() => undefined));
  }
  return response;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(() => resolve(null), ms));
}

async function fromNetwork(request, pathname, cache) {
  const response = await fetch(request);
  if (response.ok && !response.redirected && response.headers.get(SHELL_HEADER) === "1") {
    await cache.put(pathname, response.clone());
  }
  return response;
}

async function navigate(event, url) {
  const cache = await caches.open(VERSION);
  const network = fromNetwork(event.request, url.pathname, cache);
  const settled = network.catch(() => null);
  const first = await Promise.race([settled, wait(NAVIGATION_TIMEOUT_MS)]);
  if (first) return first;
  const cached = await cache.match(url.pathname, MATCH);
  if (cached) {
    // slow network: answer from the cache now and let the late response refresh the stored shell
    event.waitUntil(settled);
    return cached;
  }
  const late = await settled;
  if (late) return late;
  return (await cache.match("/offline", MATCH)) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isBypassed(url, request)) return;
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(event));
    return;
  }
  if (request.mode === "navigate") event.respondWith(navigate(event, url));
});
