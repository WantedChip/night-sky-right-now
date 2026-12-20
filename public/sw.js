export const CACHE_PREFIX = "nightsky-";

export const CACHE_NAME = "nightsky-v2";
export const RUNTIME_CACHE_NAME = "nightsky-runtime-v2";
export const RUNTIME_CACHE_MAX_ENTRIES = 24;

export const STRATEGY_BYPASS = "bypass";
export const STRATEGY_CACHE_FIRST = "cache-first";
export const STRATEGY_NETWORK_FIRST = "network-first";

export const REQUIRED_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/scotopic-boot.js",
  "/legal.js",
  "/manifest.json",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/fonts/cabinet-grotesk-700.woff2",
  "/fonts/cabinet-grotesk-800.woff2",
  "/fonts/general-sans-400.woff2",
  "/fonts/general-sans-500.woff2",
  "/fonts/general-sans-600.woff2",
  "/fonts/jetbrains-mono-variable.woff2",
  "/data/stars.json",
  "/data/constellations.json",
  "/data/meteor-showers.json",
  "/data/fallback-tle.json",
  "/data/dsos.json",
  "/lib/vendor/astronomy-engine.js",
  "/lib/vendor/satellite.js",
  "/lib/location.js",
  "/lib/network.js",
  "/lib/astro.js",
  "/lib/events.js",
  "/lib/skyview.js",
  "/lib/tle-cache.js",
  "/lib/satellites.js",
  "/lib/aurora.js",
  "/lib/skyclarity.js",
  "/lib/stargazescore.js",
  "/lib/timecontrol.js",
  "/lib/orientation.js",
  "/lib/scotopic.js",
  "/lib/export.js",
  "/lib/wmm.js"
];

export const OPTIONAL_ASSETS = ["/privacy.html", "/terms.html"];

export function classifyRequest(url, origin, method = "GET") {
  let parsed;
  try {
    parsed = url instanceof URL ? url : new URL(String(url));
  } catch {
    return STRATEGY_BYPASS;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return STRATEGY_BYPASS;
  }
  if (String(method).toUpperCase() !== "GET") {
    return STRATEGY_BYPASS;
  }
  if (typeof origin === "string" && parsed.origin === origin) {
    return STRATEGY_CACHE_FIRST;
  }
  return STRATEGY_NETWORK_FIRST;
}

export function shouldCacheResponse(response) {
  if (!response) return false;
  return response.type === "opaque" || response.ok === true;
}

function cacheKeyOf(key) {
  if (typeof key === "string") return key;
  if (key && typeof key.url === "string") return key.url;
  return String(key);
}

export async function precacheStaticAssets(cache) {
  await cache.addAll(REQUIRED_ASSETS);
  await Promise.all(
    OPTIONAL_ASSETS.map(async (asset) => {
      if (typeof cache.add !== "function") return null;
      try {
        await cache.add(asset);
      } catch {
        return null;
      }
      return asset;
    })
  );
}

export async function clearObsoleteCaches(caches) {
  const expected = new Set([CACHE_NAME, RUNTIME_CACHE_NAME]);
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && !expected.has(name))
      .map((name) => caches.delete(name))
  );
}

export async function trimRuntimeCache(cache, limit = RUNTIME_CACHE_MAX_ENTRIES) {
  const keys = await cache.keys();
  if (keys.length <= limit) return [];
  const excess = keys.slice(0, keys.length - limit);
  await Promise.all(excess.map((key) => cache.delete(key)));
  return excess.map(cacheKeyOf);
}

export async function serveCacheFirst(request, env) {
  const cache = await env.caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  let response;
  try {
    response = await env.fetchImpl(request);
  } catch (error) {
    if (request && request.mode === "navigate") {
      const shell =
        (await cache.match("/")) || (await cache.match("/index.html"));
      if (shell) return shell;
    }
    throw error;
  }
  if (shouldCacheResponse(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

export async function serveNetworkFirst(request, env) {
  const cache = await env.caches.open(RUNTIME_CACHE_NAME);
  let response;
  try {
    response = await env.fetchImpl(request);
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
  if (shouldCacheResponse(response)) {
    await cache.put(request, response.clone());
    await trimRuntimeCache(cache);
  }
  return response;
}

export function handleFetch(event, env) {
  const request = event.request;
  const strategy = classifyRequest(request.url, env.origin, request.method);
  if (strategy === STRATEGY_BYPASS) return env.fetchImpl(request);
  if (strategy === STRATEGY_CACHE_FIRST) return serveCacheFirst(request, env);
  return serveNetworkFirst(request, env);
}

const workerScope = typeof self !== "undefined" ? self : null;

if (
  workerScope &&
  typeof workerScope.addEventListener === "function" &&
  workerScope.caches
) {
  const env = {
    caches: workerScope.caches,
    fetchImpl: (request) => fetch(request),
    origin: workerScope.location ? workerScope.location.origin : ""
  };

  workerScope.addEventListener("install", (event) => {
    event.waitUntil(
      (async () => {
        const cache = await env.caches.open(CACHE_NAME);
        await precacheStaticAssets(cache);
        await workerScope.skipWaiting();
      })()
    );
  });

  workerScope.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        await clearObsoleteCaches(env.caches);
        if (
          workerScope.clients &&
          typeof workerScope.clients.claim === "function"
        ) {
          await workerScope.clients.claim();
        }
      })()
    );
  });

  workerScope.addEventListener("fetch", (event) => {
    event.respondWith(handleFetch(event, env));
  });
}
