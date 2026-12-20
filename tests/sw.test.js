import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CACHE_NAME,
  CACHE_PREFIX,
  RUNTIME_CACHE_NAME,
  RUNTIME_CACHE_MAX_ENTRIES,
  STRATEGY_BYPASS,
  STRATEGY_CACHE_FIRST,
  STRATEGY_NETWORK_FIRST,
  REQUIRED_ASSETS,
  OPTIONAL_ASSETS,
  classifyRequest,
  shouldCacheResponse,
  precacheStaticAssets,
  clearObsoleteCaches,
  trimRuntimeCache,
  serveCacheFirst,
  serveNetworkFirst,
  handleFetch
} from "../public/sw.js";
import {
  SERVICE_WORKER_SCRIPT_URL,
  registerServiceWorker,
  initOfflineBanner
} from "../public/app.js";

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(rootDir, "public");

function publicPath(urlPath) {
  return path.join(publicDir, urlPath.replace(/^\//, ""));
}

function createPrecacheStub({ failingAdds = [] } = {}) {
  const order = [];
  const calls = { addAll: [], add: [] };
  return {
    order,
    calls,
    async addAll(urls) {
      order.push("addAll");
      calls.addAll.push([...urls]);
    },
    async add(url) {
      order.push(`add:${url}`);
      calls.add.push(url);
      if (failingAdds.includes(url)) throw new Error(`add failed: ${url}`);
    }
  };
}

function createCacheStub(initialEntries = {}, { origin = "https://nightsky.example" } = {}) {
  const entries = new Map(Object.entries(initialEntries));
  const resolveKey = (key) => {
    const url = typeof key === "string" ? key : key.url;
    return url.startsWith("/") ? `${origin}${url}` : url;
  };
  const stub = {
    entries,
    puts: [],
    deletedKeys: [],
    async match(key) {
      return entries.get(resolveKey(key)) || null;
    },
    async put(key, response) {
      const url = typeof key === "string" ? key : key.url;
      stub.puts.push({ key: url, response });
      entries.set(url, response);
    },
    async keys() {
      return [...entries.keys()];
    },
    async delete(key) {
      const url = typeof key === "string" ? key : key.url;
      stub.deletedKeys.push(url);
      return entries.delete(url);
    }
  };
  return stub;
}

function createEnv({ origin = "https://nightsky.example", cache, fetchImpl } = {}) {
  const opened = [];
  return {
    origin,
    opened,
    caches: {
      async open(name) {
        opened.push(name);
        return cache;
      }
    },
    fetchImpl
  };
}

function responseLike({ ok = true, type = "basic", cloneRecorder = null } = {}) {
  return {
    ok,
    type,
    clone() {
      if (cloneRecorder) cloneRecorder.clones += 1;
      return this;
    }
  };
}

test("service worker pins phase-literal versioned cache names under the nightsky prefix", () => {
  assert.equal(CACHE_NAME, "nightsky-v2");
  assert.ok(CACHE_NAME.startsWith(CACHE_PREFIX), "static cache name must carry the nightsky prefix");
  assert.ok(RUNTIME_CACHE_NAME.startsWith(CACHE_PREFIX), "runtime cache name must carry the nightsky prefix");
  assert.notEqual(CACHE_NAME, RUNTIME_CACHE_NAME);
  assert.match(RUNTIME_CACHE_NAME, /-v\d+$/, "runtime cache name must be versioned");
  assert.ok(Number.isInteger(RUNTIME_CACHE_MAX_ENTRIES) && RUNTIME_CACHE_MAX_ENTRIES > 0);
});

test("required precache inventory matches the phase list and every file exists on disk", () => {
  for (const phaseAsset of [
    "/",
    "/index.html",
    "/styles.css",
    "/app.js",
    "/manifest.json",
    "/data/stars.json",
    "/data/constellations.json",
    "/data/meteor-showers.json",
    "/data/fallback-tle.json",
    "/lib/vendor/astronomy-engine.js",
    "/lib/vendor/satellite.js"
  ]) {
    assert.ok(REQUIRED_ASSETS.includes(phaseAsset), `phase-pinned asset ${phaseAsset} must be precached`);
  }

  assert.equal(new Set(REQUIRED_ASSETS).size, REQUIRED_ASSETS.length, "asset list must be duplicate-free");

  for (const asset of REQUIRED_ASSETS) {
    if (asset === "/") continue;
    assert.ok(fs.existsSync(publicPath(asset)), `precached asset ${asset} must exist under public/`);
  }
});

test("required precache covers every shipped lib module, font and icon artifact", () => {
  const libModules = fs
    .readdirSync(path.join(publicDir, "lib"))
    .filter((name) => name.endsWith(".js"));
  assert.ok(libModules.length >= 10, "expected the full lib module roster");
  for (const module of libModules) {
    assert.ok(
      REQUIRED_ASSETS.includes(`/lib/${module}`),
      `lib module ${module} must be precached`
    );
  }

  const vendorModules = fs.readdirSync(path.join(publicDir, "lib", "vendor"));
  for (const module of vendorModules) {
    assert.ok(
      REQUIRED_ASSETS.includes(`/lib/vendor/${module}`),
      `vendor module ${module} must be precached`
    );
  }

  const fonts = fs.readdirSync(path.join(publicDir, "fonts")).filter((name) => name.endsWith(".woff2"));
  assert.ok(fonts.length >= 6, "expected the full self-hosted font suite");
  for (const font of fonts) {
    assert.ok(REQUIRED_ASSETS.includes(`/fonts/${font}`), `font ${font} must be precached`);
  }

  for (const icon of ["/icon.svg", "/icon-192.png", "/icon-512.png"]) {
    assert.ok(fs.existsSync(publicPath(icon)), `icon ${icon} must exist`);
    assert.ok(REQUIRED_ASSETS.includes(icon), `icon ${icon} must be precached`);
  }
});

test("optional legal pages stay phase-pinned, best-effort and disjoint from required assets", () => {
  assert.deepEqual(OPTIONAL_ASSETS, ["/privacy.html", "/terms.html"]);
  for (const asset of OPTIONAL_ASSETS) {
    assert.ok(!REQUIRED_ASSETS.includes(asset), `${asset} must not gate atomic install while absent`);
  }
  const combined = new Set([...REQUIRED_ASSETS, ...OPTIONAL_ASSETS]);
  assert.equal(combined.size, REQUIRED_ASSETS.length + OPTIONAL_ASSETS.length);
});

test("classifyRequest routes same-origin GETs cache-first, APIs network-first and everything else bypassed", () => {
  const origin = "https://nightsky.example";

  assert.equal(classifyRequest("https://nightsky.example/styles.css", origin), STRATEGY_CACHE_FIRST);
  assert.equal(classifyRequest(new URL("https://nightsky.example/data/stars.json"), origin), STRATEGY_CACHE_FIRST);
  assert.equal(classifyRequest("https://nightsky.example/", origin, "GET"), STRATEGY_CACHE_FIRST);

  assert.equal(classifyRequest("https://api.open-meteo.com/v1/forecast?hourly=cloud_cover", origin), STRATEGY_NETWORK_FIRST);
  assert.equal(classifyRequest("https://celestrak.org/NORAD/elements/gp.php?CATNR=25544", origin), STRATEGY_NETWORK_FIRST);
  assert.equal(classifyRequest("http://open-notify.org/ippp/iss-now.json", origin), STRATEGY_NETWORK_FIRST);

  assert.equal(classifyRequest("https://nightsky.example/anything", origin, "POST"), STRATEGY_BYPASS);
  assert.equal(classifyRequest("https://api.open-meteo.com/v1", origin, "put"), STRATEGY_BYPASS);
  assert.equal(classifyRequest("chrome-extension://abcdef/icon.png", origin), STRATEGY_BYPASS);
  assert.equal(classifyRequest("about:blank", origin), STRATEGY_BYPASS);
  assert.equal(classifyRequest("not a url at all", origin), STRATEGY_BYPASS);
  assert.equal(classifyRequest("https://elsewhere.example/x", null), STRATEGY_NETWORK_FIRST);
});

test("shouldCacheResponse admits successful and opaque payloads and rejects failures", () => {
  assert.equal(shouldCacheResponse(null), false);
  assert.equal(shouldCacheResponse(undefined), false);
  assert.equal(shouldCacheResponse(responseLike({ ok: true, type: "basic" })), true);
  assert.equal(shouldCacheResponse(responseLike({ ok: true, type: "cors" })), true);
  assert.equal(shouldCacheResponse(responseLike({ ok: false, type: "basic" })), false);
  assert.equal(shouldCacheResponse(responseLike({ ok: false, type: "opaque" })), true);
  assert.equal(shouldCacheResponse({ ok: false, type: "opaqueredirect" }), false);
});

test("precacheStaticAssets atomically addAlls required assets then best-effort caches optional pages", async () => {
  const cache = createPrecacheStub();
  await precacheStaticAssets(cache);

  assert.equal(cache.calls.addAll.length, 1, "install must use exactly one atomic addAll");
  assert.deepEqual(cache.calls.addAll[0], REQUIRED_ASSETS);
  assert.deepEqual(cache.calls.add.sort(), [...OPTIONAL_ASSETS].sort());
  assert.equal(cache.order[0], "addAll");
});

test("precacheStaticAssets swallows missing optional pages without failing install", async () => {
  const cache = createPrecacheStub({ failingAdds: ["/privacy.html"] });
  await assert.doesNotReject(precacheStaticAssets(cache));
  assert.ok(cache.calls.add.includes("/terms.html"), "remaining optional assets must still be attempted");
});

test("precacheStaticAssets lets a failing core addAll reject the install", async () => {
  const cache = {
    async addAll() {
      throw new Error("cache exploded");
    },
    async add() {}
  };
  await assert.rejects(precacheStaticAssets(cache), /cache exploded/);
});

test("clearObsoleteCaches deletes only stale nightsky-prefixed caches and keeps current plus foreign names", async () => {
  const deleted = [];
  const fakeCaches = {
    keys: async () => ["nightsky-v0", "nightsky-v1", RUNTIME_CACHE_NAME, "other-app-v3"],
    delete: async (name) => {
      deleted.push(name);
      return true;
    }
  };

  await clearObsoleteCaches(fakeCaches);

  assert.deepEqual(deleted.sort(), ["nightsky-v0", "nightsky-v1"].sort());
});

test("trimRuntimeCache evicts oldest insertion-order entries beyond the cap and no-ops under it", async () => {
  const overfull = createCacheStub();
  for (let i = 0; i < RUNTIME_CACHE_MAX_ENTRIES + 3; i += 1) {
    overfull.entries.set(`https://api.example/feed/${i}`, responseLike());
  }

  const evicted = await trimRuntimeCache(overfull);

  assert.equal(evicted.length, 3);
  assert.deepEqual(evicted, [
    "https://api.example/feed/0",
    "https://api.example/feed/1",
    "https://api.example/feed/2"
  ]);
  assert.equal(overfull.entries.size, RUNTIME_CACHE_MAX_ENTRIES);

  const comfortable = createCacheStub();
  for (let i = 0; i < RUNTIME_CACHE_MAX_ENTRIES; i += 1) {
    comfortable.entries.set(`https://api.example/tight/${i}`, responseLike());
  }
  const untouched = await trimRuntimeCache(comfortable);
  assert.deepEqual(untouched, []);
  assert.equal(comfortable.deletedKeys.length, 0);
});

test("serveCacheFirst serves hits straight from the static cache with zero network", async () => {
  const cached = responseLike();
  const cache = createCacheStub({ "https://nightsky.example/styles.css": cached });
  let fetches = 0;
  const env = createEnv({
    cache,
    fetchImpl: async () => {
      fetches += 1;
      return responseLike();
    }
  });

  const response = await serveCacheFirst(
    { url: "https://nightsky.example/styles.css", mode: "same-origin" },
    env
  );

  assert.equal(response, cached);
  assert.equal(fetches, 0);
  assert.deepEqual(env.opened, [CACHE_NAME]);
});

test("serveCacheFirst backfills the static cache from the network on miss", async () => {
  const cloneRecorder = { clones: 0 };
  const fresh = responseLike({ ok: true, type: "basic", cloneRecorder });
  const cache = createCacheStub();
  const env = createEnv({ cache, fetchImpl: async () => fresh });

  const request = { url: "https://nightsky.example/data/stars.json", mode: "same-origin" };
  const response = await serveCacheFirst(request, env);

  assert.equal(response, fresh);
  assert.equal(cloneRecorder.clones, 1);
  assert.equal(cache.puts.length, 1);
  assert.equal(cache.puts[0].key, request.url);
});

test("serveCacheFirst caches opaque payloads but never error responses", async () => {
  const opaque = responseLike({ ok: false, type: "opaque" });
  const cache = createCacheStub();
  const env = createEnv({ cache, fetchImpl: async () => opaque });
  await serveCacheFirst({ url: "https://nightsky.example/a.js", mode: "script" }, env);
  assert.equal(cache.puts.length, 1);

  const failing = createCacheStub();
  const failingEnv = createEnv({ cache: failing, fetchImpl: async () => ({ ok: false, type: "basic" }) });
  await serveCacheFirst({ url: "https://nightsky.example/b.js", mode: "script" }, failingEnv);
  assert.equal(failing.puts.length, 0);
});

test("serveCacheFirst falls back to the cached shell when an offline navigation misses", async () => {
  const shell = responseLike();
  const cache = createCacheStub({ "https://nightsky.example/": shell });
  const networkError = new Error("network unreachable");
  const env = createEnv({
    cache,
    fetchImpl: async () => {
      throw networkError;
    }
  });

  const response = await serveCacheFirst(
    { url: "https://nightsky.example/?utm=banner", mode: "navigate" },
    env
  );
  assert.equal(response, shell);
});

test("serveCacheFirst rethrows when offline with nothing cached and no navigation fallback applies", async () => {
  const cache = createCacheStub();
  const env = createEnv({
    cache,
    fetchImpl: async () => {
      throw new Error("offline");
    }
  });

  await assert.rejects(
    serveCacheFirst({ url: "https://nightsky.example/lib/astro.js", mode: "script" }, env),
    /offline/
  );

  await assert.rejects(
    serveCacheFirst({ url: "https://nightsky.example/missing-shell", mode: "navigate" }, env),
    /offline/
  );
});

test("serveNetworkFirst prefers fresh API responses and refreshes the runtime cache", async () => {
  const cloneRecorder = { clones: 0 };
  const fresh = responseLike({ ok: true, type: "cors", cloneRecorder });
  const stale = responseLike();
  const cache = createCacheStub({ "https://api.open-meteo.com/v1": stale });
  const env = createEnv({ cache, fetchImpl: async () => fresh });

  const request = { url: "https://api.open-meteo.com/v1", method: "GET" };
  const response = await serveNetworkFirst(request, env);

  assert.equal(response, fresh);
  assert.equal(cloneRecorder.clones, 1);
  assert.equal(cache.puts.length, 1);
  assert.equal(cache.puts[0].key, request.url);
  assert.deepEqual(env.opened, [RUNTIME_CACHE_NAME]);
});

test("serveNetworkFirst skips caching unsuccessful responses but still serves them online", async () => {
  const failing = responseLike({ ok: false, type: "cors" });
  const cache = createCacheStub();
  const env = createEnv({ cache, fetchImpl: async () => failing });

  const response = await serveNetworkFirst({ url: "https://celestrak.org/x", method: "GET" }, env);

  assert.equal(response, failing);
  assert.equal(cache.puts.length, 0);
});

test("serveNetworkFirst falls back to the last cached copy when the network fails", async () => {
  const stale = responseLike();
  const cache = createCacheStub({ "https://services.swpc.noaa.gov/kp.json": stale });
  const env = createEnv({
    cache,
    fetchImpl: async () => {
      throw new Error("dns failure");
    }
  });

  const response = await serveNetworkFirst(
    { url: "https://services.swpc.noaa.gov/kp.json", method: "GET" },
    env
  );

  assert.equal(response, stale);
});

test("serveNetworkFirst rethrows when both network and runtime cache are unavailable", async () => {
  const cache = createCacheStub();
  const env = createEnv({
    cache,
    fetchImpl: async () => {
      throw new Error("offline");
    }
  });

  await assert.rejects(serveNetworkFirst({ url: "https://api.example/none", method: "GET" }, env), /offline/);
});

test("handleFetch routes bypass requests straight to the network without opening any cache", async () => {
  const marker = responseLike();
  let opened = 0;
  const env = {
    origin: "https://nightsky.example",
    caches: {
      open: async () => {
        opened += 1;
        return createCacheStub();
      }
    },
    fetchImpl: async (request) => (request === undefined ? undefined : marker)
  };

  const event = { request: { url: "https://nightsky.example/api", method: "POST" } };
  const response = await handleFetch(event, env);

  assert.equal(response, marker);
  assert.equal(opened, 0);
});

test("handleFetch dispatches same-origin requests to the static cache and APIs to the runtime cache", async () => {
  const sameOriginEnv = createEnv({ cache: createCacheStub(), fetchImpl: async () => responseLike() });
  await handleFetch(
    { request: { url: "https://nightsky.example/app.js", method: "GET", mode: "same-origin" } },
    sameOriginEnv
  );
  assert.deepEqual(sameOriginEnv.opened, [CACHE_NAME]);

  const crossOriginEnv = createEnv({ cache: createCacheStub(), fetchImpl: async () => responseLike() });
  await handleFetch(
    { request: { url: "https://api.wheretheiss.at/v1/satellites/25544", method: "GET" } },
    crossOriginEnv
  );
  assert.deepEqual(crossOriginEnv.opened, [RUNTIME_CACHE_NAME]);
});

test("sw.js wires install, activate and fetch lifecycle handlers for real worker scopes only", () => {
  const source = fs.readFileSync(path.join(publicDir, "sw.js"), "utf8");

  assert.match(source, /addEventListener\("install"/);
  assert.match(source, /addEventListener\("activate"/);
  assert.match(source, /addEventListener\("fetch"/);
  assert.match(source, /event\.respondWith\(handleFetch\(event, env\)\)/);
  assert.match(source, /skipWaiting\(\)/);
  assert.match(source, /clients\.claim\(\)/);

  const guardIndex = source.indexOf("const workerScope");
  assert.ok(guardIndex > 0, "worker wiring must sit behind a Node-safe scope guard");
  assert.ok(
    source.slice(0, guardIndex).indexOf("addEventListener") === -1,
    "no listener may attach before the worker-scope guard"
  );
});

test("index.html ships a hidden offline status pill wired for assistive tech", () => {
  const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  const bannerTagMatch = html.match(/<div id="offline-banner"[^>]*>/);

  assert.ok(bannerTagMatch, "offline banner element must exist exactly once at body top");
  assert.equal((html.match(/id="offline-banner"/g) || []).length, 1);

  const tag = bannerTagMatch[0];
  assert.ok(tag.includes('class="offline-banner"'), "banner must carry its styling hook class");
  assert.ok(tag.includes('role="status"'), "banner must be announced politely as a status region");
  assert.ok(tag.includes('aria-live="polite"'), "banner must use a polite live region");
  assert.ok(/\bhidden\b/.test(tag), "banner must start hidden while online by default");
  const bannerContent = html.slice(
    html.indexOf(bannerTagMatch[0]) + bannerTagMatch[0].length,
    html.indexOf("</div>", html.indexOf(bannerTagMatch[0]))
  ).trim();
  assert.equal(
    bannerContent,
    "[ 📡 OFFLINE MODE — SHOWING CACHED DATA ]",
    "the pill must carry the phase-literal offline mode copy"
  );
});

test("styles.css styles the offline banner with token-driven rules and keeps the sheet balanced", () => {
  const css = fs.readFileSync(path.join(publicDir, "styles.css"), "utf8");

  assert.ok(/\.offline-banner \{[\s\S]*?z-index:\s*80;/.test(css), "banner must layer above toasts but below dialogs");
  assert.ok(/\.offline-banner \{[\s\S]*?font-family:\s*var\(--font-telemetry\)/.test(css));
  assert.ok(/\.offline-banner \{[\s\S]*?border:[\s\S]*?var\(--color-celestial-amber\)/.test(css), "the pill must use the amber degradation accent");
  assert.ok(/\.offline-banner \{[\s\S]*?color:\s*var\(--color-celestial-amber\)/.test(css));
  assert.ok(/\.offline-banner \{[\s\S]*?border-radius:\s*var\(--radius-full\)/.test(css), "the indicator must render as a top pill");
  assert.ok(/\.offline-banner\[hidden\] \{[\s\S]*?display:\s*none;/.test(css), "hidden attribute must fully remove the banner");

  assert.ok(/\.pass-badge\.is-degraded \{[\s\S]*?var\(--color-celestial-amber\)/.test(css), "cards need an amber degraded-state badge variant");

  const opens = (css.match(/\{/g) || []).length;
  const closes = (css.match(/\}/g) || []).length;
  assert.equal(opens, closes, "stylesheet braces must stay balanced");
});

function createRegistrationWindow({ supported = true } = {}) {
  const state = { registeredUrl: null, registeredOptions: null };
  let resolveRegistration;
  let rejectRegistration;
  const registration = new Promise((resolve, reject) => {
    resolveRegistration = resolve;
    rejectRegistration = reject;
  });
  const listeners = new Map();
  const win = {
    navigator: supported
      ? {
          onLine: true,
          serviceWorker: {
            register(url, options) {
              state.registeredUrl = url;
              state.registeredOptions = options;
              return registration;
            }
          }
        }
      : { onLine: true },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      const index = arr.indexOf(fn);
      if (index >= 0) arr.splice(index, 1);
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) || [])]) fn({});
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    }
  };
  return { win, state, resolveRegistration, rejectRegistration };
}

function settleMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("registerServiceWorker stays inert where service workers are unsupported", () => {
  const { win } = createRegistrationWindow({ supported: false });
  assert.equal(registerServiceWorker(win), null);
  assert.equal(win.listenerCount("load"), 0, "no load hook may attach without service worker support");
});

test("registerServiceWorker registers the module worker from window load with the pinned script", async () => {
  const { win, state, resolveRegistration } = createRegistrationWindow();
  const outcomes = [];

  const result = registerServiceWorker(win, {
    onSuccess: (registration) => outcomes.push(["success", registration])
  });

  assert.deepEqual(result, { scriptUrl: SERVICE_WORKER_SCRIPT_URL });
  assert.equal(SERVICE_WORKER_SCRIPT_URL, "./sw.js");
  assert.equal(state.registeredUrl, null, "registration must wait for the load event");
  assert.equal(win.listenerCount("load"), 1);

  win.fire("load");
  assert.equal(state.registeredUrl, "./sw.js");
  assert.equal(state.registeredOptions.type, "module");

  resolveRegistration({ scope: "/" });
  await settleMicrotasks();
  await settleMicrotasks();

  assert.equal(outcomes.length, 1);
  assert.deepEqual(outcomes[0][1], { scope: "/" });
});

test("registerServiceWorker routes registration failures into onError without unhandled rejections", async () => {
  const { win, rejectRegistration } = createRegistrationWindow();
  const errors = [];

  registerServiceWorker(win, { onError: (error) => errors.push(error) });
  win.fire("load");
  rejectRegistration(new Error("storage quota"));
  await settleMicrotasks();
  await settleMicrotasks();

  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /storage quota/);
});

function createBannerElementStub() {
  const attributes = new Map();
  return {
    __attributes: attributes,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    hasAttribute(name) {
      return attributes.has(name);
    }
  };
}

function createBannerWindow({ online }) {
  const listeners = new Map();
  const win = {
    navigator: { onLine: online },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      const index = arr.indexOf(fn);
      if (index >= 0) arr.splice(index, 1);
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) || [])]) fn({});
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    }
  };
  return win;
}

test("initOfflineBanner returns null without the banner element or a window to listen on", () => {
  const missingDoc = { getElementById: () => null };
  assert.equal(initOfflineBanner(missingDoc, createBannerWindow({ online: true })), null);
  assert.equal(initOfflineBanner({ getElementById: () => createBannerElementStub() }, null), null);
});

test("initOfflineBanner mirrors navigator state at boot and toggles on connectivity events", () => {
  const banner = createBannerElementStub();
  const doc = { getElementById: (id) => (id === "offline-banner" ? banner : null) };
  const changes = [];

  const offlineWin = createBannerWindow({ online: false });
  const controller = initOfflineBanner(doc, offlineWin, { onChange: (online) => changes.push(online) });

  assert.ok(controller);
  assert.deepEqual(changes, [false]);
  assert.equal(banner.hasAttribute("hidden"), false, "offline at boot must reveal the banner");

  offlineWin.fire("online");
  assert.equal(banner.hasAttribute("hidden"), true, "returning online must hide the banner");
  assert.deepEqual(changes, [false, true]);

  offlineWin.fire("online");
  offlineWin.fire("online");
  assert.deepEqual(changes, [false, true], "redundant online events must not spam callbacks");

  controller.dispose();
  assert.equal(offlineWin.listenerCount("offline"), 0);
  assert.equal(offlineWin.listenerCount("online"), 0);

  offlineWin.fire("offline");
  assert.equal(banner.hasAttribute("hidden"), true, "disposed controller must stop reacting");

  const freshBanner = createBannerElementStub();
  const onlineDoc = { getElementById: (id) => (id === "offline-banner" ? freshBanner : null) };
  const onlineWin = createBannerWindow({ online: true });
  const hiddenController = initOfflineBanner(onlineDoc, onlineWin);

  assert.ok(hiddenController);
  assert.equal(freshBanner.hasAttribute("hidden"), true, "online at boot must keep the banner hidden");
  assert.equal(typeof hiddenController.setOnline, "function");
  assert.equal(typeof hiddenController.dispose, "function");

  hiddenController.setOnline(false);
  assert.equal(freshBanner.hasAttribute("hidden"), false, "setOnline must drive visibility directly");
  hiddenController.setOnline(true);
  assert.equal(freshBanner.hasAttribute("hidden"), true);
});
