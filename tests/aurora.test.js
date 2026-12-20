import test from "node:test";
import assert from "node:assert/strict";

import {
  KP_ENDPOINT,
  OVATION_ENDPOINT,
  AURORA_TTL_MS,
  AURORA_STORAGE_KEY,
  AURORA_FETCH_TIMEOUT_MS,
  AURORA_RETRY_MS,
  AURORA_POLL_MS,
  AURORA_RECORD_VERSION,
  ODDS_WINDOW_LAT_DEG,
  ODDS_WINDOW_LON_DEG,
  parseKpIndex,
  latestKpEntry,
  classifyStorm,
  requiredKpForLatitude,
  latitudeAuroraVisible,
  sanitizeOvationCoordinates,
  ovationOddsNear,
  formatUtcClock,
  formatUtcDayClock,
  formatKpHero,
  composeKpPlain,
  composeKpStrip,
  createAuroraFeed,
  createSpaceWeatherCard
} from "../public/lib/aurora.js";

const MINUTE_MS = 60000;

function createElementStub(overrides = {}) {
  const classes = new Set();
  const base = {
    textContent: "",
    hidden: false,
    title: null,
    setAttribute(name, value) {
      if (name === "title") this.title = value;
    },
    removeAttribute(name) {
      if (name === "title") this.title = null;
    },
    getAttribute(name) {
      if (name === "title") return this.title;
      return null;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const element = Object.assign(base, overrides);
  Object.defineProperty(element, "className", {
    get() {
      return [...classes].join(" ");
    },
    set(value) {
      classes.clear();
      for (const token of String(value).split(/\s+/)) {
        if (token) classes.add(token);
      }
    }
  });
  return element;
}

function createCardEnvironment({ omit = null } = {}) {
  const intervals = [];
  const timeouts = [];
  let nextId = 1;
  const clearedIds = [];
  const clearedTimeoutIds = [];
  const winListeners = new Map();
  const win = {
    setInterval(fn, ms) {
      const id = nextId++;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval(id) {
      clearedIds.push(id);
      const index = intervals.findIndex((entry) => entry.id === id);
      if (index >= 0) intervals.splice(index, 1);
    },
    setTimeout(fn, ms) {
      const id = nextId++;
      timeouts.push({ id, fn, ms });
      return id;
    },
    clearTimeout(id) {
      clearedTimeoutIds.push(id);
      const index = timeouts.findIndex((entry) => entry.id === id);
      if (index >= 0) timeouts.splice(index, 1);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    fire(type, detail) {
      for (const fn of [...(winListeners.get(type) || [])]) fn({ detail });
    }
  };
  const ids = ["kp-value", "kp-badge", "kp-plain", "aurora-odds", "kp-updated", "kp-strip"];
  const elements = new Map(ids.map((id) => [id, omit === id ? null : createElementStub()]));
  const doc = {
    defaultView: win,
    hidden: false,
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null)
  };
  const els = Object.fromEntries([...elements.entries()]);
  return { win, doc, els, intervals, timeouts, clearedIds, clearedTimeoutIds, winListeners };
}

function createStorageStub(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    __map: map
  };
}

function createFetchStub(handlers, { failures = [] } = {}) {
  const calls = [];
  let attempt = 0;
  const impl = async (url) => {
    calls.push(url);
    if (failures.includes(attempt++)) throw new Error("network down");
    const handler = handlers[url];
    if (!handler) throw new Error(`unexpected url ${url}`);
    if (handler.status && handler.status !== 200) {
      return { ok: false, status: handler.status, json: async () => null };
    }
    return { ok: true, status: 200, json: async () => handler.body };
  };
  impl.__calls = calls;
  return impl;
}

const KP_URL = KP_ENDPOINT;
const OVATION_URL = OVATION_ENDPOINT;

function liveStyleKpPayload() {
  return [
    { time_tag: "2026-08-23T00:00:00", Kp: 2.33, a_running: 10, station_count: 8 },
    { time_tag: "2026-08-23T03:00:00", Kp: "1.67", a_running: 7, station_count: 8 },
    { time_tag: "2026-08-23T06:00:00", Kp: 5.33, a_running: 24, station_count: 8 }
  ];
}

function ovationPayload() {
  return {
    "Observation Time": "2026-08-23T09:55:00Z",
    "Forecast Time": "2026-08-23T10:57:00Z",
    "Data Format": "[Longitude, Latitude, Aurora]",
    type: "MultiPoint",
    coordinates: [
      [10, 44, 0],
      [10, 46, 18],
      [10, 47, 41],
      [12, 48, 33],
      [359, 48, 9],
      [200, 20, 90]
    ]
  };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("aurora module pins NOAA SWPC endpoints and cache constants", () => {
  assert.equal(KP_ENDPOINT, "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json");
  assert.equal(OVATION_ENDPOINT, "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json");
  assert.equal(AURORA_TTL_MS, 900000);
  assert.equal(AURORA_STORAGE_KEY, "nightsky_aurora_data");
  assert.equal(AURORA_FETCH_TIMEOUT_MS, 8000, "per-attempt timeout must be the phase-pinned 8 seconds");
  assert.equal(AURORA_RETRY_MS, 30000, "degraded cards advertise their next automatic retry");
  assert.ok(AURORA_POLL_MS > 0 && AURORA_POLL_MS <= MINUTE_MS);
  assert.equal(AURORA_RECORD_VERSION, 1);
  assert.equal(ODDS_WINDOW_LAT_DEG, 3);
  assert.equal(ODDS_WINDOW_LON_DEG, 10);
});

test("parseKpIndex reads the live object-row payload with coercion and sorting", () => {
  const entries = parseKpIndex(liveStyleKpPayload());
  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries.map((entry) => entry.kp),
    [2.33, 1.67, 5.33],
    "entries must be sorted ascending by time"
  );
  const latest = entries[2];
  assert.equal(latest.time.toISOString(), "2026-08-23T06:00:00.000Z");
});

test("parseKpIndex treats timezone-naive NOAA timestamps as UTC and accepts legacy header rows", () => {
  const naive = parseKpIndex([{ time_tag: "2026-08-23T06:00:00", Kp: 4 }]);
  assert.equal(naive[0].time.toISOString(), "2026-08-23T06:00:00.000Z");

  const legacy = parseKpIndex([
    ["time_tag", "Kp", "a_running", "station_count"],
    ["2026-08-22T21:00:00", "3.00", 12, 8],
    ["2026-08-23T00:00:00", "5", 15, 8]
  ]);
  assert.deepEqual(legacy.map((entry) => entry.kp), [3, 5]);
  assert.equal(legacy[1].time.getTime(), Date.UTC(2026, 7, 23, 0, 0, 0));

  const missingColumns = parseKpIndex([["tag", "value"], ["2026-01-01T00:00:00", 1]]);
  assert.deepEqual(missingColumns, []);
});

test("parseKpIndex skips malformed rows and rejects non-array payloads", () => {
  const mixed = parseKpIndex([
    { time_tag: "not-a-date", Kp: 3 },
    { time_tag: "2026-08-23T06:00:00", Kp: "junk" },
    { time_tag: "2026-08-23T06:00:00", Kp: 42 },
    null,
    { time_tag: "2026-08-23T09:00:00", Kp: 2.67 }
  ]);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].kp, 2.67);

  assert.throws(() => parseKpIndex("nope"), TypeError);
  assert.throws(() => parseKpIndex(null), TypeError);
  assert.deepEqual(parseKpIndex([]), []);
});

test("latestKpEntry picks the newest record or returns honest null", () => {
  assert.equal(latestKpEntry([]), null);
  assert.equal(latestKpEntry(null), null);
  const older = { time: new Date(Date.UTC(2026, 7, 23, 3)), kp: 2 };
  const newer = { time: new Date(Date.UTC(2026, 7, 23, 6)), kp: 5.33 };
  assert.equal(latestKpEntry([newer, older]), newer);
});

test("classifyStorm maps the full Kp range onto the NOAA G-scale with red-alert flags", () => {
  const cases = [
    [0, "quiet", "[ QUIET ]", false],
    [3.99, "quiet", "[ QUIET ]", false],
    [4, "unsettled", "[ UNSETTLED ]", false],
    [4.67, "unsettled", "[ UNSETTLED ]", false],
    [5, "g1", "[ G1 MINOR STORM ]", false],
    [5.33, "g1", "[ G1 MINOR STORM ]", false],
    [5.99, "g1", "[ G1 MINOR STORM ]", false],
    [6, "g2", "[ G2 MODERATE STORM ]", false],
    [6.67, "g2", "[ G2 MODERATE STORM ]", false],
    [7, "g3", "[ G3 STRONG STORM ]", false],
    [7.67, "g3", "[ G3 STRONG STORM ]", false],
    [8, "g4", "[ G4 SEVERE STORM ]", true],
    [9, "g5", "[ G5 EXTREME STORM ]", true]
  ];
  for (const [kp, code, badge, alert] of cases) {
    const storm = classifyStorm(kp);
    assert.equal(storm.code, code, `code at Kp ${kp}`);
    assert.equal(storm.badge, badge, `badge at Kp ${kp}`);
    assert.equal(storm.alert, alert, `alert flag at Kp ${kp}`);
  }
  const g1 = classifyStorm(5.33);
  assert.equal(g1.label, "G1 Minor Storm");
  assert.equal(g1.short, "G1 MINOR");
  assert.equal(g1.level, 1);
  assert.equal(classifyStorm(Number.NaN), null);
});

test("requiredKpForLatitude hits the phase anchors, mirrors hemispheres and clamps", () => {
  assert.equal(requiredKpForLatitude(45), 6);
  assert.equal(requiredKpForLatitude(-45), 6);
  assert.equal(requiredKpForLatitude(55), 3);
  assert.equal(requiredKpForLatitude(65), 0);
  assert.equal(requiredKpForLatitude(80), 0);
  assert.equal(requiredKpForLatitude(20), 9);
  assert.equal(requiredKpForLatitude(0), 9);
  assert.equal(requiredKpForLatitude(Number.NaN), null);

  let previous = null;
  for (let absolute = 0; absolute <= 90; absolute += 5) {
    const required = requiredKpForLatitude(absolute);
    assert.ok(required >= 0 && required <= 9, `clamped at |lat| ${absolute}`);
    if (previous !== null) {
      assert.ok(required <= previous, `non-increasing with latitude at |lat| ${absolute}`);
    }
    previous = required;
  }
});

test("latitudeAuroraVisible evaluates the threshold inclusively", () => {
  assert.equal(latitudeAuroraVisible(3, 55), true);
  assert.equal(latitudeAuroraVisible(2.67, 55), false);
  assert.equal(latitudeAuroraVisible(6, 45), true);
  assert.equal(latitudeAuroraVisible(5.99, 45), false);
  assert.equal(latitudeAuroraVisible(9, -45), true);
  assert.equal(latitudeAuroraVisible(Number.NaN, 50), false);
  assert.equal(latitudeAuroraVisible(5, Number.NaN), false);
});

test("sanitizeOvationCoordinates keeps only finite in-range triplets", () => {
  const clean = sanitizeOvationCoordinates([
    [10, 44, 0],
    [400, 10, 5],
    [-1, 10, 5],
    [10, 95, 5],
    [10, 44, 101],
    [10, 44, -3],
    ["x", 44, 5],
    [10, 44, "72"],
    [12]
  ]);
  assert.deepEqual(clean, [[10, 44, 0], [10, 44, 72]]);

  assert.equal(sanitizeOvationCoordinates([]), null);
  assert.equal(sanitizeOvationCoordinates([[NaN, 0, 0]]), null);
  assert.equal(sanitizeOvationCoordinates("nope"), null);
  assert.equal(sanitizeOvationCoordinates(null), null);
});

test("ovationOddsNear takes the window maximum with antimeridian wraparound", () => {
  const grid = [];
  for (let lon = 0; lon < 360; lon += 10) {
    for (let lat = -90; lat <= 90; lat += 10) {
      grid.push([lon, lat, 1]);
    }
  }
  assert.equal(ovationOddsNear(grid, 48, 11), 1);

  const hot = grid.map(([lon, lat, prob]) =>
    lon === 10 && Math.abs(lat - 48) <= 10 ? [lon, lat, 64] : [lon, lat, prob]
  );
  assert.equal(ovationOddsNear(hot, 48, 11), 64);
  assert.equal(ovationOddsNear(hot, 48, 170), 1, "outside longitude window stays cold");

  const seam = [[359, 48, 77]];
  assert.equal(ovationOddsNear(seam, 48, -1), 77);
  assert.equal(ovationOddsNear(seam, 48, -12), null);

  assert.equal(ovationOddsNear([], 48, 11), null);
  assert.equal(ovationOddsNear(grid, Number.NaN, 11), null);
  assert.equal(ovationOddsNear(null, 48, 11), null);
});

test("telemetry composers pin hero, plain-language and strip copy exactly", () => {
  assert.equal(formatKpHero(5.33), "Kp 5.33");
  assert.equal(formatKpHero(2), "Kp 2.00");
  assert.equal(formatKpHero(Number.NaN), "Kp \u2014");

  assert.equal(
    composeKpPlain({ latitudeKnown: false }),
    "Set your location to see whether aurora reaches your sky."
  );
  assert.equal(
    composeKpPlain({ latitudeKnown: true, visible: true, latitudeDeg: 48.137 }),
    "Aurora reaches your latitude \u2014 look toward the northern horizon under dark skies."
  );
  assert.equal(
    composeKpPlain({ latitudeKnown: true, visible: true, latitudeDeg: -41.3 }),
    "Aurora reaches your latitude \u2014 look toward the southern horizon under dark skies."
  );
  assert.equal(
    composeKpPlain({ latitudeKnown: true, visible: false, latitudeDeg: 48.137 }),
    "Activity below your horizon \u2014 the auroral oval lies beyond your latitude tonight."
  );

  assert.equal(
    composeKpStrip({
      kp: 5.33,
      storm: classifyStorm(5.33),
      oddsPercent: 34.2,
      forecastTime: new Date(Date.UTC(2026, 7, 23, 10, 57))
    }),
    "KP 5.33 \u00B7 G1 MINOR \u00B7 ODDS 34% \u00B7 FCST 10:57Z"
  );
  assert.equal(
    composeKpStrip({ kp: null, storm: null, oddsPercent: null, forecastTime: null }),
    "KP \u2014 \u00B7 CLASS \u2014 \u00B7 ODDS \u2014"
  );

  assert.equal(formatUtcClock(new Date(Date.UTC(2026, 7, 23, 9, 5))), "09:05Z");
  assert.equal(formatUtcDayClock(new Date(Date.UTC(2026, 7, 23, 9, 5))), "23 Aug 09:05Z");
  assert.equal(formatUtcClock(null), "\u2014");
});

test("aurora feed fetches both endpoints once, persists and serves from cache within TTL", async () => {
  const storage = createStorageStub();
  const fetchImpl = createFetchStub({
    [KP_URL]: { body: liveStyleKpPayload() },
    [OVATION_URL]: { body: ovationPayload() }
  });
  let clockMs = Date.UTC(2026, 7, 23, 10, 0, 0);
  const feed = createAuroraFeed({ fetchImpl, storage, now: () => clockMs });

  const first = await feed.getSpaceWeather();
  assert.equal(first.source, "live");
  assert.equal(first.kp, 5.33);
  assert.equal(first.storm.code, "g1");
  assert.equal(first.observationTime.toISOString(), "2026-08-23T09:55:00.000Z");
  assert.equal(first.forecastTime.toISOString(), "2026-08-23T10:57:00.000Z");
  assert.ok(Array.isArray(first.coordinates) && first.coordinates.length === 6);
  assert.equal(fetchImpl.__calls.length, 2);
  assert.ok(storage.__map.has(AURORA_STORAGE_KEY));

  clockMs += 14 * MINUTE_MS;
  const second = await feed.getSpaceWeather();
  assert.equal(second.source, "cache");
  assert.equal(second.kp, 5.33);
  assert.equal(fetchImpl.__calls.length, 2, "fresh TTL must make zero network calls");

  clockMs += 2 * MINUTE_MS;
  const third = await feed.getSpaceWeather();
  assert.equal(third.source, "live");
  assert.equal(fetchImpl.__calls.length, 4, "expired TTL triggers exactly one refresh pair");

  const rehydrated = createAuroraFeed({ fetchImpl, storage, now: () => clockMs });
  const fromStorage = await rehydrated.getSpaceWeather();
  assert.equal(fromStorage.source, "cache");
  assert.equal(fromStorage.kp, 5.33);
  assert.equal(fromStorage.observationTime.toISOString(), "2026-08-23T09:55:00.000Z");
  assert.equal(fetchImpl.__calls.length, 4, "persisted record serves without refetch");
});

test("aurora feed degrades to stale cached data on failure and rejects only when empty", async () => {
  const storage = createStorageStub();
  let clockMs = Date.UTC(2026, 7, 23, 10, 0, 0);

  const failingEmpty = createFetchStub({}, { failures: [0, 1] });
  const emptyFeed = createAuroraFeed({
    fetchImpl: failingEmpty,
    storage,
    now: () => clockMs,
    retry: { sleep: async () => {} }
  });
  await assert.rejects(() => emptyFeed.getSpaceWeather());

  const seedFetch = createFetchStub({
    [KP_URL]: { body: liveStyleKpPayload() },
    [OVATION_URL]: { body: ovationPayload() }
  });
  const seedingFeed = createAuroraFeed({ fetchImpl: seedFetch, storage, now: () => clockMs });
  await seedingFeed.getSpaceWeather();

  clockMs += 16 * MINUTE_MS;
  const failingFeed = createAuroraFeed({
    fetchImpl: createFetchStub({}, { failures: [0, 1] }),
    storage,
    now: () => clockMs,
    retry: { sleep: async () => {} }
  });
  const stale = await failingFeed.getSpaceWeather();
  assert.equal(stale.source, "stale");
  assert.equal(stale.kp, 5.33);
  assert.equal(stale.storm.badge, "[ G1 MINOR STORM ]");
  assert.ok(stale.coordinates);

  const corruptStorage = createStorageStub({ [AURORA_STORAGE_KEY]: "{not json" });
  const corruptFeed = createAuroraFeed({
    fetchImpl: createFetchStub({}, { failures: [0, 1] }),
    storage: corruptStorage,
    now: () => clockMs,
    retry: { sleep: async () => {} }
  });
  await assert.rejects(() => corruptFeed.getSpaceWeather());

  const wrongShapeStorage = createStorageStub({
    [AURORA_STORAGE_KEY]: JSON.stringify({ version: 99, fetchedAt: 1, kp: [] })
  });
  const wrongShapeFeed = createAuroraFeed({
    fetchImpl: createFetchStub({}, { failures: [0, 1] }),
    storage: wrongShapeStorage,
    now: () => clockMs,
    retry: { sleep: async () => {} }
  });
  await assert.rejects(() => wrongShapeFeed.getSpaceWeather());
});

test("aurora feed survives an OVATION-only outage with honest null coordinates", async () => {
  const storage = createStorageStub();
  const fetchImpl = async (url) => {
    if (url === KP_URL) {
      return { ok: true, status: 200, json: async () => liveStyleKpPayload() };
    }
    return { ok: false, status: 503, json: async () => null };
  };
  const feed = createAuroraFeed({
    fetchImpl,
    storage,
    now: () => Date.UTC(2026, 7, 23, 10),
    retry: { sleep: async () => {} }
  });
  const partial = await feed.getSpaceWeather();
  assert.equal(partial.source, "live");
  assert.equal(partial.kp, 5.33);
  assert.equal(partial.coordinates, null);
  assert.equal(partial.forecastTime, null);
  assert.ok(storage.__map.has(AURORA_STORAGE_KEY));
});

test("aurora feed retries a transient Kp outage through the resilience engine before failing", async () => {
  const storage = createStorageStub();
  let attempts = 0;
  const fetchImpl = async (url) => {
    if (url === OVATION_URL) {
      return { ok: true, status: 200, json: async () => ovationPayload() };
    }
    attempts++;
    if (attempts < 3) return { ok: false, status: 503, json: async () => null };
    return { ok: true, status: 200, json: async () => liveStyleKpPayload() };
  };
  const sleeps = [];
  const feed = createAuroraFeed({
    fetchImpl,
    storage,
    now: () => Date.UTC(2026, 7, 23, 10),
    retry: { sleep: async (ms) => sleeps.push(ms) }
  });
  const recovered = await feed.getSpaceWeather();
  assert.equal(recovered.source, "live", "a transient outage must recover inside one poll cycle");
  assert.equal(recovered.kp, 5.33);
  assert.deepEqual(sleeps, [1000, 2000], "backoff must grow exponentially from the pinned base");
});

test("aurora feed dedupes concurrent callers onto one request pair", async () => {
  const storage = createStorageStub();
  let openGate;
  const gate = new Promise((resolve) => {
    openGate = resolve;
  });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    await gate;
    if (url === KP_URL) {
      return { ok: true, status: 200, json: async () => liveStyleKpPayload() };
    }
    return { ok: true, status: 200, json: async () => ovationPayload() };
  };
  const feed = createAuroraFeed({ fetchImpl, storage, now: () => Date.UTC(2026, 7, 23, 10) });

  const first = feed.getSpaceWeather();
  const second = feed.getSpaceWeather();
  assert.equal(second, first, "concurrent callers must join the in-flight request");
  openGate();
  const resolved = await first;
  assert.equal(resolved.source, "live");
  assert.equal(resolved.kp, 5.33);
  assert.equal(calls.filter((url) => url === KP_URL).length, 1, "single Kp request");
  assert.equal(calls.filter((url) => url === OVATION_URL).length, 1, "single OVATION request");
});

test("space weather card renders telemetry, badges and location-aware visibility", async () => {
  const env = createCardEnvironment();
  const data = {
    source: "live",
    fetchedAt: Date.UTC(2026, 7, 23, 10, 30),
    kpEntries: parseKpIndex(liveStyleKpPayload()),
    kp: 5.33,
    kpTime: new Date(Date.UTC(2026, 7, 23, 6)),
    storm: classifyStorm(5.33),
    observationTime: new Date(Date.UTC(2026, 7, 23, 9, 55)),
    forecastTime: new Date(Date.UTC(2026, 7, 23, 10, 57)),
    coordinates: sanitizeOvationCoordinates(ovationPayload().coordinates)
  };
  const feed = { getSpaceWeather: async () => data };
  const controller = createSpaceWeatherCard({ doc: env.doc, feed, pollMs: 1000 });

  assert.ok(controller, "controller must bind complete DOM");
  await flush();

  assert.equal(env.els["kp-value"].textContent, "Kp 5.33");
  assert.ok(!env.els["kp-badge"].hidden);
  assert.equal(env.els["kp-badge"].textContent, "[ G1 MINOR STORM ]");
  assert.match(env.els["kp-badge"].className, /is-g1/);
  assert.equal(
    env.els["kp-plain"].textContent,
    "Set your location to see whether aurora reaches your sky."
  );
  assert.equal(env.els["aurora-odds"].textContent, "\u2014");
  assert.equal(env.els["kp-updated"].textContent, "23 Aug 10:30Z");
  assert.equal(
    env.els["kp-strip"].textContent,
    "KP 5.33 \u00B7 G1 MINOR \u00B7 ODDS \u2014 \u00B7 FCST 10:57Z"
  );

  env.win.fire("locationchange", { lat: 48.137, lon: 11.575 });
  assert.equal(
    env.els["kp-plain"].textContent,
    "Aurora reaches your latitude \u2014 look toward the northern horizon under dark skies."
  );
  assert.equal(env.els["aurora-odds"].textContent, "41%");
  assert.match(env.els["kp-strip"].textContent, /ODDS 41%/);

  controller.destroy();
  assert.equal(env.clearedIds.length, 1, "destroy clears the poll interval");
  assert.deepEqual(
    env.winListeners.get("locationchange") || [],
    [],
    "destroy removes the location listener"
  );
});

test("space weather card evaluates polar visibility and hemisphere wording", async () => {
  const env = createCardEnvironment();
  const data = {
    source: "cache",
    fetchedAt: Date.UTC(2026, 7, 23, 10, 30),
    kpEntries: [],
    kp: 7.33,
    kpTime: new Date(Date.UTC(2026, 7, 23, 6)),
    storm: classifyStorm(7.33),
    observationTime: null,
    forecastTime: null,
    coordinates: null
  };
  const card = createSpaceWeatherCard({
    doc: env.doc,
    feed: { getSpaceWeather: async () => data },
    pollMs: 60000
  });
  await flush();

  assert.equal(env.els["kp-badge"].textContent, "[ G3 STRONG STORM ]");
  env.win.fire("locationchange", { lat: 66.5, lon: 25.8 });
  assert.equal(
    env.els["kp-plain"].textContent,
    "Aurora reaches your latitude \u2014 look toward the northern horizon under dark skies."
  );
  env.win.fire("locationchange", { lat: -70.6, lon: -25.8 });
  assert.equal(
    env.els["kp-plain"].textContent,
    "Aurora reaches your latitude \u2014 look toward the southern horizon under dark skies."
  );

  const quietEnv = createCardEnvironment();
  const quietCard = createSpaceWeatherCard({
    doc: quietEnv.doc,
    feed: { getSpaceWeather: async () => ({ ...data, kp: 2.67, storm: classifyStorm(2.67) }) },
    pollMs: 60000
  });
  await flush();
  quietEnv.win.fire("locationchange", { lat: 48.137, lon: 11.575 });
  assert.equal(quietEnv.els["kp-badge"].textContent, "[ QUIET ]");
  assert.equal(
    quietEnv.els["kp-plain"].textContent,
    "Activity below your horizon \u2014 the auroral oval lies beyond your latitude tonight."
  );
  quietCard.destroy();
  env.win.fire("locationchange", null);
  card.destroy();
});

test("space weather card renders stale and offline degradation states honestly", async () => {
  const staleEnv = createCardEnvironment();
  const staleData = {
    source: "stale",
    fetchedAt: Date.UTC(2026, 7, 23, 8, 0),
    kpEntries: parseKpIndex(liveStyleKpPayload()),
    kp: 2.67,
    kpTime: new Date(Date.UTC(2026, 7, 23, 6)),
    storm: classifyStorm(2.67),
    observationTime: null,
    forecastTime: null,
    coordinates: null
  };
  const staleCard = createSpaceWeatherCard({
    doc: staleEnv.doc,
    feed: { getSpaceWeather: async () => staleData },
    pollMs: 60000
  });
  assert.ok(staleCard);
  await flush();
  assert.equal(staleEnv.els["kp-badge"].textContent, "[ STALE FEED ]");
  assert.match(staleEnv.els["kp-badge"].className, /is-stale/);
  assert.equal(staleEnv.els["kp-value"].textContent, "Kp 2.67");
  assert.equal(staleEnv.els["kp-strip"].textContent, "KP 2.67 \u00B7 QUIET \u00B7 ODDS \u2014");
  staleCard.destroy();

  const offlineEnv = createCardEnvironment();
  let swAttempts = 0;
  const offlineCard = createSpaceWeatherCard({
    doc: offlineEnv.doc,
    feed: {
      getSpaceWeather: async () => {
        swAttempts++;
        throw new Error("down");
      }
    },
    pollMs: 60000
  });
  assert.ok(offlineCard);
  await flush();
  assert.equal(
    offlineEnv.els["kp-badge"].textContent,
    "[ SPACE WEATHER OFFLINE \u2014 RETRYING IN 30S ]",
    "failure must surface the phase's degraded recovery badge"
  );
  assert.match(offlineEnv.els["kp-badge"].className, /is-degraded/);
  assert.equal(offlineEnv.els["kp-value"].textContent, "Kp \u2014");
  assert.equal(
    offlineEnv.els["kp-plain"].textContent,
    "Space weather link unavailable \u2014 retrying shortly."
  );
  assert.equal(offlineEnv.els["kp-updated"].textContent, "\u2014");
  assert.equal(
    offlineEnv.els["kp-strip"].textContent,
    "KP \u2014 \u00B7 CLASS \u2014 \u00B7 ODDS \u2014"
  );
  assert.equal(offlineEnv.timeouts.length, 1, "a fast automatic retry must be armed after failure");
  assert.equal(offlineEnv.timeouts[0].ms, AURORA_RETRY_MS);

  const armed = offlineEnv.timeouts.pop();
  armed.fn();
  await flush();
  assert.equal(swAttempts, 2, "the armed recovery retry fires its own refresh");
  offlineCard.destroy();
  assert.equal(offlineEnv.timeouts.length, 0, "destroy clears any pending recovery retry");
});

test("space weather card requires its full element set and skips hidden-tab ticks", async () => {
  for (const id of ["kp-value", "kp-badge", "kp-plain", "aurora-odds", "kp-updated", "kp-strip"]) {
    const env = createCardEnvironment({ omit: id });
    const card = createSpaceWeatherCard({
      doc: env.doc,
      feed: {
        getSpaceWeather: async () => {
          throw new Error("unused");
        }
      },
      pollMs: 60000
    });
    assert.equal(card, null, `${id} is mandatory`);
  }

  const env = createCardEnvironment();
  let fetchCount = 0;
  const card = createSpaceWeatherCard({
    doc: env.doc,
    feed: {
      getSpaceWeather: async () => {
        fetchCount++;
        throw new Error("counting");
      }
    },
    pollMs: 1000
  });
  await flush();
  const baseline = fetchCount;
  env.doc.hidden = true;
  env.intervals[0].fn();
  assert.equal(fetchCount, baseline, "hidden tab must not poll");
  env.doc.hidden = false;
  env.intervals[0].fn();
  assert.equal(fetchCount, baseline + 1, "visible tab resumes polling");
  card.destroy();
});

test("parseKpIndex treats space-separated NOAA naive timestamps as UTC", () => {
  const entries = parseKpIndex([
    ["time_tag", "Kp", "a_running", "station_count"],
    ["2026-12-20 12:00:00.000", "3.33", "18", "8"]
  ]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].time.toISOString(), "2026-12-20T12:00:00.000Z");
  assert.equal(entries[0].kp, 3.33);
});

test("space weather card ignores in-flight failure after destroy without arming retry", async () => {
  const env = createCardEnvironment();
  let rejectWeather;
  const card = createSpaceWeatherCard({
    doc: env.doc,
    feed: {
      getSpaceWeather: () => new Promise((_, reject) => { rejectWeather = reject; })
    },
    pollMs: 60000
  });
  card.destroy();
  rejectWeather(new Error("offline"));
  await flush();
  assert.equal(env.timeouts.length, 0, "failed fetch resolving after destroy must not arm retry timer");
});
