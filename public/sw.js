/* TowerRPG service worker (classic script, served from the site root).
 *
 * Template consumed by scripts/pwa/inject-sw.mjs: the two marker comments below
 * are replaced at build time with the Vite dist precache graph and a content
 * hash. The un-injected file is safe to serve in dev (empty precache, "dev"
 * version); registration is skipped in dev unless explicitly enabled.
 *
 * Behaviour:
 *  - install: precache every built shell/static asset into a versioned cache
 *  - activate: delete older towerrpg-* caches and claim open clients
 *  - fetch: navigations are network-first with a cached app-shell fallback;
 *           same-origin static GETs are cache-first with a runtime cache fill;
 *           everything else passes straight through
 *  - message: SKIP_WAITING activates a waiting worker on user confirmation
 */

const CACHE_PREFIX = "towerrpg-";
const BUILD_VERSION = /* __SW_VERSION__ */ "dev";
const PRECACHE_URLS = /* __SW_PRECACHE__ */ [];
const SHELL_CACHE = `${CACHE_PREFIX}shell-${BUILD_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${BUILD_VERSION}`;
const NAV_FALLBACK_URLS = ["./index.html", "./"];

const OFFLINE_HTML = [
  "<!doctype html>",
  '<html lang="en"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<meta name="theme-color" content="#0d1018">',
  "<title>TowerRPG — offline</title>",
  "<style>html,body{margin:0;min-height:100%;background:#0d1018;color:#eef2ff;font-family:system-ui,sans-serif}",
  "main{min-height:100dvh;display:grid;place-content:center;gap:12px;padding:24px;text-align:center}",
  "h1{margin:0;font-size:22px}p{margin:0;color:#a9b4d0;line-height:1.45}</style></head>",
  "<body><main><h1>TowerRPG is offline</h1>",
  "<p>This page is not cached yet. Reconnect to the tower server to load it.</p>",
  "</main></body></html>",
].join("");

function scopeUrl(path) {
  try {
    return new URL(path, self.location.href).href;
  } catch {
    return path;
  }
}

function isSameOrigin(url) {
  try {
    return new URL(url, self.location.href).origin === self.location.origin;
  } catch {
    return false;
  }
}

async function precache(cache, urls) {
  await Promise.all(
    urls.map(async (url) => {
      try {
        const request = new Request(scopeUrl(url), { cache: "reload" });
        const response = await fetch(request);
        if (response && response.ok) await cache.put(scopeUrl(url), response);
      } catch {
        // A single missing asset must not abort the whole install; the shell
        // still falls back to the network for anything not cached.
      }
    }),
  );
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) return response;
  } catch {
    // offline: fall through to the cached shell
  }
  const shell = await caches.open(SHELL_CACHE);
  for (const url of NAV_FALLBACK_URLS) {
    const cached = await shell.match(scopeUrl(url), { ignoreSearch: true });
    if (cached) return cached;
  }
  return new Response(OFFLINE_HTML, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

async function handleAsset(request) {
  const shell = await caches.open(SHELL_CACHE);
  const shellHit = await shell.match(request, { ignoreSearch: true });
  if (shellHit) return shellHit;

  const runtime = await caches.open(RUNTIME_CACHE);
  const runtimeHit = await runtime.match(request);
  if (runtimeHit) return runtimeHit;

  try {
    const response = await fetch(request);
    if (response && response.ok && (response.type === "basic" || response.type === "default")) {
      runtime.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    return new Response("Offline and not cached.", {
      status: 503,
      statusText: "Offline",
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const urls = PRECACHE_URLS.length > 0 ? PRECACHE_URLS : NAV_FALLBACK_URLS;
      await precache(cache, urls);
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && !keep.has(name))
          .map((name) => caches.delete(name)),
      );
      if (self.clients && typeof self.clients.claim === "function") {
        await self.clients.claim();
      }
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = (event && event.data) || {};
  if (data.type === "SKIP_WAITING") {
    if (typeof self.skipWaiting === "function") self.skipWaiting();
    return;
  }
  if (data.type === "GET_VERSION") {
    const port = event.ports && event.ports[0];
    if (port && typeof port.postMessage === "function") {
      port.postMessage({ type: "VERSION", version: BUILD_VERSION, cache: SHELL_CACHE });
    }
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!request || request.method !== "GET") return;
  if (!isSameOrigin(request.url)) return;
  let parsed;
  try {
    parsed = new URL(request.url, self.location.href);
  } catch {
    return;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }
  event.respondWith(handleAsset(request));
});
