import test from "node:test";
import assert from "node:assert/strict";

import {
  OPEN_METEO_FORECAST_ENDPOINT,
  SKY_CLARITY_HOURLY_VARIABLES,
  FORECAST_DAYS,
  SKY_CLARITY_TTL_MS,
  SKY_CLARITY_STORAGE_KEY,
  SKY_CLARITY_FETCH_TIMEOUT_MS,
  SKY_CLARITY_RETRY_MS,
  SKY_CLARITY_POLL_MS,
  SKY_CLARITY_RECORD_VERSION,
  COORDINATE_MATCH_TOLERANCE_DEG,
  OVERCAST_CLOUD_PCT,
  PRISTINE_MAX_TOTAL_CLOUD_PCT,
  PRISTINE_MAX_LOW_CLOUD_PCT,
  PRISTINE_MAX_MID_CLOUD_PCT,
  PRISTINE_MIN_VISIBILITY_M,
  GOOD_MAX_TOTAL_CLOUD_PCT,
  GOOD_MAX_LAYER_CLOUD_PCT,
  CONDENSATION_RH_PCT,
  buildForecastUrl,
  parseHourlySeries,
  interpolateAt,
  classifyClarity,
  condensationState,
  formatWallClockAmPm,
  formatCloudPercent,
  formatVisibility,
  formatVisibilityCompact,
  composeClarityPlain,
  composeClarityStrip,
  composeLayersAriaLabel,
  composeCondensationSentence,
  createSkyClarityFeed,
  createSkyClarityCard
} from "../public/lib/skyclarity.js";

const MINUTE_MS = 60000;
const HOUR_MS = 3600000;
const LAT = 48.137;
const LON = 11.575;

function createElementStub(initialText = "") {
  const classes = new Set();
  const attributes = new Map();
  const base = {
    textContent: initialText,
    hidden: false,
    style: {},
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const element = Object.assign(base);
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

const INITIAL_COPY = {
  "clarity-plain": "Hourly cloud forecast appears once your location is known.",
  "clarity-badge": "",
  "clarity-strip": "CLOUDS \u2014 % \u00B7 HUMIDITY \u2014 %",
  "clarity-layers": ""
};

const CARD_IDS = [
  "clarity-plain",
  "cloud-cover",
  "visibility",
  "clarity-strip",
  "clarity-badge",
  "clarity-layers",
  "clarity-low",
  "clarity-low-value",
  "clarity-mid",
  "clarity-mid-value",
  "clarity-high",
  "clarity-high-value"
];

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
  const elements = new Map(
    CARD_IDS.map((id) => {
      const el = createElementStub(INITIAL_COPY[id] ?? "");
      if (id === "clarity-badge") el.hidden = true;
      if (id === "clarity-layers") {
        el.setAttribute("aria-label", "Cloud layer breakdown appears with your local forecast.");
      }
      return [id, omit === id ? null : el];
    })
  );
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

function forecastPayload() {
  return {
    latitude: LAT,
    longitude: LON,
    utc_offset_seconds: 7200,
    timezone: "Europe/Berlin",
    hourly: {
      time: ["2026-08-23T00:00", "2026-08-23T01:00", "2026-08-23T02:00"],
      cloud_cover: [0, 10, 20],
      cloud_cover_low: [0, 5, 10],
      cloud_cover_mid: [0, 5, 15],
      cloud_cover_high: [25, 25, 30],
      visibility: [24140, 20000, 15000],
      relative_humidity_2m: [70, 85, 92]
    }
  };
}

const T0_MS = Date.UTC(2026, 7, 22, 22, 0);
const T1_MS = T0_MS + HOUR_MS;
const T2_MS = T0_MS + 2 * HOUR_MS;

function snapshotFromPayload({ source = "live" } = {}) {
  return {
    source,
    fetchedAt: Date.UTC(2026, 7, 23, 10),
    latitude: LAT,
    longitude: LON,
    utcOffsetSeconds: 7200,
    samples: parseHourlySeries(forecastPayload())
  };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("sky clarity module pins Open-Meteo endpoint and cache constants", () => {
  assert.equal(OPEN_METEO_FORECAST_ENDPOINT, "https://api.open-meteo.com/v1/forecast");
  assert.deepEqual(SKY_CLARITY_HOURLY_VARIABLES, [
    "cloud_cover",
    "cloud_cover_low",
    "cloud_cover_mid",
    "cloud_cover_high",
    "visibility",
    "relative_humidity_2m"
  ]);
  assert.equal(FORECAST_DAYS, 2);
  assert.equal(SKY_CLARITY_TTL_MS, 3600000, "cache TTL must be exactly one hour");
  assert.equal(SKY_CLARITY_STORAGE_KEY, "nightsky_weather_data");
  assert.equal(SKY_CLARITY_FETCH_TIMEOUT_MS, 8000, "per-attempt timeout must be the phase-pinned 8 seconds");
  assert.equal(SKY_CLARITY_RETRY_MS, 30000, "degraded cards advertise their next automatic retry");
  assert.ok(SKY_CLARITY_POLL_MS > 0 && SKY_CLARITY_POLL_MS <= MINUTE_MS);
  assert.equal(SKY_CLARITY_RECORD_VERSION, 1);
  assert.equal(COORDINATE_MATCH_TOLERANCE_DEG, 0.01);
  assert.equal(OVERCAST_CLOUD_PCT, 80);
  assert.equal(PRISTINE_MAX_TOTAL_CLOUD_PCT, 10);
  assert.equal(PRISTINE_MAX_LOW_CLOUD_PCT, 20);
  assert.equal(PRISTINE_MAX_MID_CLOUD_PCT, 30);
  assert.equal(PRISTINE_MIN_VISIBILITY_M, 15000);
  assert.equal(GOOD_MAX_TOTAL_CLOUD_PCT, 35);
  assert.equal(GOOD_MAX_LAYER_CLOUD_PCT, 45);
  assert.equal(CONDENSATION_RH_PCT, 90);
});

test("buildForecastUrl emits the phase-specified query and validates coordinates", () => {
  assert.equal(
    buildForecastUrl(LAT, LON),
    "https://api.open-meteo.com/v1/forecast?latitude=48.137&longitude=11.575" +
      "&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,relative_humidity_2m,temperature_2m,dew_point_2m,wind_speed_10m,wind_gusts_10m,precipitation_probability,wind_speed_250hPa" +
      "&forecast_days=2&timezone=auto"
  );
  assert.throws(() => buildForecastUrl(Number.NaN, LON), TypeError);
  assert.throws(() => buildForecastUrl(LAT, 200), TypeError);
  assert.throws(() => buildForecastUrl(-95, LON), TypeError);
});

test("parseHourlySeries anchors timezone-naive local hours onto exact UTC epochs", () => {
  const samples = parseHourlySeries(forecastPayload());
  assert.equal(samples.length, 3);
  assert.equal(samples[0].time.getTime(), T0_MS);
  assert.equal(samples[1].time.getTime(), T1_MS);
  assert.equal(samples[2].time.getTime(), T2_MS);
  assert.equal(samples[0].cloudCover, 0);
  assert.equal(samples[1].cloudCoverLow, 5);
  assert.equal(samples[2].humidity, 92);

  const secondsVariant = parseHourlySeries({
    utc_offset_seconds: 0,
    hourly: {
      time: ["2026-08-23T05:00:00"],
      cloud_cover: [50],
      cloud_cover_low: [50],
      cloud_cover_mid: [50],
      cloud_cover_high: [50],
      visibility: [10000],
      relative_humidity_2m: [50]
    }
  });
  assert.equal(secondsVariant[0].time.getTime(), Date.UTC(2026, 7, 23, 5));
});

test("parseHourlySeries coerces numeric strings, tolerates nulls and rejects structure damage", () => {
  const tolerant = parseHourlySeries({
    utc_offset_seconds: 0,
    hourly: {
      time: ["2026-08-23T00:00", "2026-08-23T01:00", "2026-08-23T02:00"],
      cloud_cover: [10, "20", null],
      cloud_cover_low: [0, 120, 5],
      cloud_cover_mid: [-3, 5, 15],
      cloud_cover_high: [25, 25, "junk"],
      visibility: [10000, null, 8000],
      relative_humidity_2m: [70, 85, 92]
    }
  });
  assert.deepEqual(tolerant[0], {
    time: tolerant[0].time,
    cloudCover: 10,
    cloudCoverLow: 0,
    cloudCoverMid: null,
    cloudCoverHigh: 25,
    visibilityM: 10000,
    humidity: 70,
    temperatureC: null,
    dewPointC: null,
    windSpeedKmh: null,
    windGustKmh: null,
    precipProbPct: null,
    jetStreamKmh: null
  });
  assert.equal(tolerant[1].cloudCover, 20);
  assert.equal(tolerant[1].cloudCoverLow, null);
  assert.equal(tolerant[1].visibilityM, null);
  assert.equal(tolerant[2].cloudCoverHigh, null);

  const base = forecastPayload();
  assert.throws(() => parseHourlySeries(null), TypeError);
  assert.throws(() => parseHourlySeries("nope"), TypeError);
  assert.throws(() => parseHourlySeries({ hourly: {} }), TypeError);
  assert.throws(
    () =>
      parseHourlySeries({
        utc_offset_seconds: 0,
        hourly: { time: [], cloud_cover: [], cloud_cover_low: [], cloud_cover_mid: [], cloud_cover_high: [], visibility: [], relative_humidity_2m: [] }
      }),
    TypeError
  );
  const brokenTimestamp = {
    ...base,
    hourly: { ...base.hourly, time: ["oops", "2026-08-23T01:00", "2026-08-23T02:00"] }
  };
  assert.throws(() => parseHourlySeries(brokenTimestamp), TypeError);
  const misaligned = {
    ...base,
    hourly: { ...base.hourly, cloud_cover: [0, 10] }
  };
  assert.throws(() => parseHourlySeries(misaligned), TypeError);
});

test("interpolateAt linearly blends bracketing hours, clamps edges and propagates nulls", () => {
  const samples = parseHourlySeries(forecastPayload());
  const exact = interpolateAt(samples, T1_MS);
  assert.equal(exact.cloudCover, 10);
  assert.equal(exact.visibilityM, 20000);

  const halfway = interpolateAt(samples, T0_MS + 30 * MINUTE_MS);
  assert.equal(halfway.cloudCover, 5);
  assert.equal(halfway.cloudCoverHigh, 25);
  assert.equal(halfway.humidity, 77.5);
  assert.equal(halfway.visibilityM, 22070);
  assert.equal(halfway.time.getTime(), T0_MS + 30 * MINUTE_MS);

  const before = interpolateAt(samples, T0_MS - HOUR_MS);
  assert.equal(before.cloudCover, 0, "before-first queries clamp to the earliest sample");
  const after = interpolateAt(samples, T2_MS + 5 * HOUR_MS);
  assert.equal(after.cloudCover, 20, "past-last queries clamp to the latest sample");

  const sparse = [
    { time: new Date(T0_MS), cloudCover: 10, cloudCoverLow: null, cloudCoverMid: null, cloudCoverHigh: 0, visibilityM: 20000, humidity: 50 },
    { time: new Date(T1_MS), cloudCover: 30, cloudCoverLow: null, cloudCoverMid: null, cloudCoverHigh: 40, visibilityM: 10000, humidity: 70 }
  ];
  const gapped = interpolateAt(sparse, T0_MS + 30 * MINUTE_MS);
  assert.equal(gapped.cloudCover, 20);
  assert.equal(gapped.cloudCoverLow, null, "one-sided null fields must stay null");
  assert.equal(gapped.cloudCoverHigh, 20);
  assert.equal(interpolateAt([], T0_MS), null);
  assert.equal(interpolateAt(samples, Number.NaN), null);
  assert.equal(interpolateAt(null, T0_MS), null);
});

test("classifyClarity walks the Pristine/Good/Fair/Poor ladder with pinned boundaries", () => {
  const make = (cloudCover, cloudCoverLow = 0, cloudCoverMid = 0, visibilityM = 24000) =>
    classifyClarity({
      cloudCover,
      cloudCoverLow,
      cloudCoverMid,
      cloudCoverHigh: 0,
      visibilityM,
      humidity: 50,
      time: new Date()
    });

  assert.equal(make(0).code, "pristine");
  assert.equal(make(10).code, "pristine", "total-cloud pristine boundary is inclusive");
  assert.equal(make(10).badge, "[ PRISTINE ]");
  assert.equal(make(10).label, "Pristine");
  assert.equal(make(11).code, "good");
  assert.equal(make(15, 0, 10, 18620).code, "good");
  assert.equal(make(15).badge, "[ GOOD ]");
  assert.equal(make(35).code, "good");
  assert.equal(make(36).code, "fair");
  assert.equal(make(36).badge, "[ FAIR ]");
  assert.equal(make(79).code, "fair");
  assert.equal(make(80).code, "poor", "overcast boundary is inclusive");
  assert.equal(make(80).badge, "[ POOR / OVERCAST ]");
  assert.equal(make(80).label, "Poor / Overcast");

  assert.equal(make(20, 50, 0).code, "fair", "thick low cloud blocks the good band");
  assert.equal(make(20, 45, 45).code, "good");
  assert.equal(make(5, 0, 31).code, "good", "mid cloud above the pristine gate drops to good");
  assert.equal(make(5, 0, 0, 14999).code, "good", "hazy visibility blocks pristine");
  assert.equal(make(5, 0, 0, 15000).code, "pristine", "visibility gate is inclusive");
  assert.equal(make(5, null, null, 20000).code, "good", "unknown layers cannot earn pristine");
  assert.equal(make(5, null, null, null).code, "good", "missing visibility cannot earn pristine");
  assert.equal(classifyClarity({ cloudCover: Number.NaN }), null);
  assert.equal(classifyClarity(null), null);
});

test("condensationState flags active saturation or the next crossing hour", () => {
  const samples = parseHourlySeries(forecastPayload());
  const dry = condensationState(samples, T0_MS + 15 * MINUTE_MS);
  assert.equal(dry.active, false);
  assert.equal(dry.at.getTime(), T2_MS, "first sample at/above 90% RH wins");

  const active = condensationState(samples, T2_MS);
  assert.deepEqual(active, { active: true, at: null });

  const never = condensationState(
    samples.filter((sample) => sample.humidity < CONDENSATION_RH_PCT),
    T0_MS
  );
  assert.equal(never, null);
  assert.equal(condensationState([], T0_MS), null);
  assert.equal(condensationState(samples, Number.NaN), null);

  const inclusive = condensationState(
    [
      { time: new Date(T0_MS), humidity: 85 },
      { time: new Date(T1_MS), humidity: 90 }
    ],
    T0_MS
  );
  assert.equal(inclusive.at.getTime(), T1_MS, "exactly 90% counts as risk");
});

test("wall-clock, percent and visibility formatters pin instrument copy", () => {
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 22, 23, 0), 7200), "01:00 AM");
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 23, 0, 0), 7200), "02:00 AM");
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 22, 22, 0), 0), "10:00 PM");
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 23, 0, 0), 0), "12:00 AM");
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 23, 12, 0), 0), "12:00 PM");
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 23, 13, 5), 0), "01:05 PM");
  assert.equal(formatWallClockAmPm(Date.UTC(2026, 7, 23, 2, 0), -3300), "01:05 AM");
  assert.equal(formatWallClockAmPm(Number.NaN, 0), "\u2014");

  assert.equal(formatCloudPercent(14.6), "15%");
  assert.equal(formatCloudPercent(null), "\u2014");
  assert.equal(formatVisibility(18620), "18.6 km");
  assert.equal(formatVisibility(null), "\u2014");
  assert.equal(formatVisibilityCompact(18620), "18.6KM");
  assert.equal(formatVisibilityCompact(null), "\u2014KM");
});

test("composers pin plain-language, strip telemetry and layer labels exactly", () => {
  assert.equal(
    composeClarityPlain({ ratingCode: "pristine" }),
    "Skies are effectively cloud-free \u2014 pristine conditions for stargazing."
  );
  assert.equal(
    composeClarityPlain({ ratingCode: "good" }),
    "Mostly clear with scattered thin cloud \u2014 good conditions for observing."
  );
  assert.equal(
    composeClarityPlain({ ratingCode: "fair" }),
    "Broken cloud overhead \u2014 expect gaps between the clouds."
  );
  assert.equal(
    composeClarityPlain({ ratingCode: "poor" }),
    "Overcast skies wash out the faint stars \u2014 only bright planets punch through."
  );

  assert.equal(
    composeCondensationSentence({ active: false, at: new Date(Date.UTC(2026, 7, 22, 23, 0)) }, 7200),
    "Lens condensation risk after 01:00 AM."
  );
  assert.equal(
    composeCondensationSentence({ active: true, at: null }),
    "Lens condensation likely right now \u2014 shield your optics between targets."
  );
  assert.equal(composeCondensationSentence(null), null);
  assert.equal(
    composeClarityPlain({
      ratingCode: "good",
      condensation: { active: false, at: new Date(Date.UTC(2026, 7, 22, 23, 0)) },
      utcOffsetSeconds: 7200
    }),
    "Mostly clear with scattered thin cloud \u2014 good conditions for observing. " +
      "Lens condensation risk after 01:00 AM."
  );

  assert.equal(
    composeClarityStrip({
      cloudCover: 14.6,
      humidity: 91,
      cloudCoverLow: 0.4,
      cloudCoverMid: 10,
      cloudCoverHigh: 25,
      visibilityM: 18620
    }),
    "CLOUDS 15% \u00B7 HUMIDITY 91% \u00B7 LOW 0% \u00B7 MID 10% \u00B7 HIGH 25% \u00B7 VIS 18.6KM"
  );
  assert.equal(
    composeClarityStrip({}),
    "CLOUDS \u2014% \u00B7 HUMIDITY \u2014% \u00B7 LOW \u2014% \u00B7 MID \u2014% \u00B7 HIGH \u2014% \u00B7 VIS \u2014KM"
  );
  assert.equal(
    composeLayersAriaLabel({ cloudCoverLow: 3, cloudCoverMid: 3, cloudCoverHigh: 25 }),
    "Cloud layers: low 3%, mid 3%, high 25%."
  );
});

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

const URL_MUNICH = buildForecastUrl(LAT, LON);
const URL_BERLIN = buildForecastUrl(52.52, 13.405);

test("sky clarity feed caches hourly in memory and localStorage before touching the network", async () => {
  const storage = createStorageStub();
  const fetchImpl = createFetchStub({ [URL_MUNICH]: { body: forecastPayload() } });
  let clockMs = Date.UTC(2026, 7, 23, 10);
  const feed = createSkyClarityFeed({ fetchImpl, storage, now: () => clockMs });

  const first = await feed.getWeather(LAT, LON);
  assert.equal(first.source, "live");
  assert.equal(first.samples.length, 3);
  assert.equal(first.utcOffsetSeconds, 7200);
  assert.equal(fetchImpl.__calls.length, 1);
  assert.ok(storage.__map.has(SKY_CLARITY_STORAGE_KEY));

  clockMs += 59 * MINUTE_MS;
  const second = await feed.getWeather(LAT, LON);
  assert.equal(second.source, "cache");
  assert.equal(fetchImpl.__calls.length, 1, "fresh TTL must make zero network calls");

  clockMs += 2 * MINUTE_MS;
  const third = await feed.getWeather(LAT, LON);
  assert.equal(third.source, "live");
  assert.equal(fetchImpl.__calls.length, 2, "expiry triggers exactly one refresh");

  const rehydrated = createSkyClarityFeed({ fetchImpl, storage, now: () => clockMs });
  const fromStorage = await rehydrated.getWeather(LAT, LON);
  assert.equal(fromStorage.source, "cache");
  assert.equal(fromStorage.samples.length, 3);
  assert.equal(fromStorage.samples[2].humidity, 92);
  assert.equal(fetchImpl.__calls.length, 2, "persisted record serves without refetch");
});

test("sky clarity feed degrades to stale data and rejects only when nothing usable exists", async () => {
  const storage = createStorageStub();
  let clockMs = Date.UTC(2026, 7, 23, 10);

  const emptyFeed = createSkyClarityFeed({
    fetchImpl: createFetchStub({}, { failures: [0] }),
    storage,
    now: () => clockMs,
    retry: { sleep: async () => {} }
  });
  await assert.rejects(() => emptyFeed.getWeather(LAT, LON));

  const seeding = createSkyClarityFeed({
    fetchImpl: createFetchStub({ [URL_MUNICH]: { body: forecastPayload() } }),
    storage,
    now: () => clockMs
  });
  await seeding.getWeather(LAT, LON);

  clockMs += 2 * HOUR_MS;
  const staleFeed = createSkyClarityFeed({
    fetchImpl: createFetchStub({}, { failures: [0] }),
    storage,
    now: () => clockMs,
    retry: { sleep: async () => {} }
  });
  const stale = await staleFeed.getWeather(LAT, LON);
  assert.equal(stale.source, "stale");
  assert.equal(stale.samples.length, 3);
  assert.equal(stale.samples[1].cloudCover, 10);

  const corruptStorage = createStorageStub({ [SKY_CLARITY_STORAGE_KEY]: "{not json" });
  const corruptFeed = createSkyClarityFeed({
    fetchImpl: createFetchStub({ [URL_MUNICH]: { body: forecastPayload() } }),
    storage: corruptStorage,
    now: () => clockMs
  });
  const recovered = await corruptFeed.getWeather(LAT, LON);
  assert.equal(recovered.source, "live", "corrupt storage must fall through to network");

  const wrongShape = createStorageStub({
    [SKY_CLARITY_STORAGE_KEY]: JSON.stringify({ version: 99, fetchedAt: 1 })
  });
  const shapeFeed = createSkyClarityFeed({
    fetchImpl: createFetchStub({ [URL_MUNICH]: { body: forecastPayload() } }),
    storage: wrongShape,
    now: () => clockMs
  });
  const reshaped = await shapeFeed.getWeather(LAT, LON);
  assert.equal(reshaped.source, "live");

  const brokenPayload = createFetchStub({
    [URL_MUNICH]: { body: { hourly: { time: ["garbage"] } } }
  });
  const unusableFeed = createSkyClarityFeed({
    fetchImpl: brokenPayload,
    storage: createStorageStub(),
    now: () => clockMs
  });
  await assert.rejects(() => unusableFeed.getWeather(LAT, LON));
});

test("sky clarity feed refetches when coordinates move and validates inputs", async () => {
  const storage = createStorageStub();
  let clockMs = Date.UTC(2026, 7, 23, 10);
  const fetchImpl = createFetchStub({
    [URL_MUNICH]: { body: forecastPayload() },
    [URL_BERLIN]: {
      body: {
        ...forecastPayload(),
        latitude: 52.52,
        longitude: 13.405
      }
    }
  });
  const feed = createSkyClarityFeed({ fetchImpl, storage, now: () => clockMs });

  await feed.getWeather(LAT, LON);
  await feed.getWeather(LAT, LON);
  assert.equal(fetchImpl.__calls.length, 1);

  const berlin = await feed.getWeather(52.52, 13.405);
  assert.equal(berlin.source, "live", "moved observer must bypass the location-bound cache");
  assert.equal(berlin.latitude, 52.52);
  assert.equal(fetchImpl.__calls.length, 2);

  clockMs += MINUTE_MS;
  const berlinAgain = await feed.getWeather(52.52, 13.405);
  assert.equal(berlinAgain.source, "cache");
  assert.equal(fetchImpl.__calls.length, 2);

  assert.throws(() => feed.getWeather(Number.NaN, LON), TypeError);
  assert.throws(() => feed.getWeather(LAT, 999), TypeError);
});

test("sky clarity feed dedupes concurrent callers onto one request", async () => {
  const storage = createStorageStub();
  let openGate;
  const gate = new Promise((resolve) => {
    openGate = resolve;
  });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    await gate;
    return { ok: true, status: 200, json: async () => forecastPayload() };
  };
  const feed = createSkyClarityFeed({ fetchImpl, storage, now: () => Date.UTC(2026, 7, 23, 10) });

  const first = feed.getWeather(LAT, LON);
  const second = feed.getWeather(LAT, LON);
  assert.equal(second, first, "concurrent callers must join the in-flight request");
  openGate();
  const resolved = await first;
  assert.equal(resolved.source, "live");
  assert.equal(calls.length, 1, "single forecast request");
});

test("sky clarity card renders rated telemetry, layer bars and condensation warnings", async () => {
  const env = createCardEnvironment();
  let weatherCalls = 0;
  const feed = {
    getWeather: async () => {
      weatherCalls++;
      return snapshotFromPayload();
    }
  };
  let clockMs = T0_MS + 30 * MINUTE_MS;
  const controller = createSkyClarityCard({
    doc: env.doc,
    feed,
    getTime: () => new Date(clockMs),
    pollMs: 60000
  });

  assert.ok(controller, "controller must bind complete DOM");
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.equal(weatherCalls, 1);
  assert.ok(!env.els["clarity-badge"].hidden);
  assert.equal(env.els["clarity-badge"].textContent, "[ PRISTINE ]");
  assert.match(env.els["clarity-badge"].className, /is-pristine/);
  assert.equal(
    env.els["clarity-plain"].textContent,
    "Skies are effectively cloud-free \u2014 pristine conditions for stargazing. " +
      "Lens condensation risk after 02:00 AM."
  );
  assert.equal(env.els["cloud-cover"].textContent, "5%");
  assert.match(env.els["cloud-cover"].getAttribute("title"), /Total cloud cover at 12:30 AM local forecast time/);
  assert.equal(env.els["visibility"].textContent, "22.1 km");
  assert.equal(env.els["clarity-low"].style.width, "3%");
  assert.equal(env.els["clarity-mid"].style.width, "3%");
  assert.equal(env.els["clarity-high"].style.width, "25%");
  assert.equal(env.els["clarity-low-value"].textContent, "3%");
  assert.equal(env.els["clarity-mid-value"].textContent, "3%");
  assert.equal(env.els["clarity-high-value"].textContent, "25%");
  assert.equal(
    env.els["clarity-layers"].getAttribute("aria-label"),
    "Cloud layers: low 3%, mid 3%, high 25%."
  );
  assert.equal(
    env.els["clarity-strip"].textContent,
    "CLOUDS 5% \u00B7 HUMIDITY 78% \u00B7 LOW 3% \u00B7 MID 3% \u00B7 HIGH 25% \u00B7 VIS 22.1KM"
  );

  clockMs = T2_MS;
  controller.applyTimeChange(new Date(clockMs));
  assert.equal(weatherCalls, 1, "simulation-time updates must not touch the network");
  assert.equal(env.els["clarity-badge"].textContent, "[ GOOD ]");
  assert.match(env.els["clarity-badge"].className, /is-good/);
  assert.equal(
    env.els["clarity-plain"].textContent,
    "Mostly clear with scattered thin cloud \u2014 good conditions for observing. " +
      "Lens condensation likely right now \u2014 shield your optics between targets."
  );
  assert.equal(env.els["cloud-cover"].textContent, "20%");
  assert.equal(env.els["visibility"].textContent, "15.0 km");
  assert.equal(env.els["clarity-low"].style.width, "10%");
  assert.equal(env.els["clarity-mid"].style.width, "15%");
  assert.equal(env.els["clarity-high"].style.width, "30%");
  assert.equal(
    env.els["clarity-strip"].textContent,
    "CLOUDS 20% \u00B7 HUMIDITY 92% \u00B7 LOW 10% \u00B7 MID 15% \u00B7 HIGH 30% \u00B7 VIS 15.0KM"
  );

  env.win.fire("locationchange", null);
  assert.equal(
    env.els["clarity-plain"].textContent,
    "Hourly cloud forecast appears once your location is known.",
    "clearing the observer restores standby copy"
  );
  assert.equal(env.els["clarity-badge"].hidden, true);
  assert.equal(env.els["clarity-strip"].textContent, "CLOUDS \u2014 % \u00B7 HUMIDITY \u2014 %");
  assert.equal(env.els["clarity-low"].style.width, "");

  controller.destroy();
  assert.equal(env.clearedIds.length, 1, "destroy clears the poll interval");
  assert.deepEqual(
    env.winListeners.get("locationchange") || [],
    [],
    "destroy removes the location listener"
  );
});

test("sky clarity card shows stale-feed badge while serving aged data honestly", async () => {
  const env = createCardEnvironment();
  const feed = { getWeather: async () => snapshotFromPayload({ source: "stale" }) };
  const controller = createSkyClarityCard({
    doc: env.doc,
    feed,
    getTime: () => new Date(T1_MS),
    pollMs: 60000
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.equal(env.els["clarity-badge"].textContent, "[ STALE FEED ]");
  assert.match(env.els["clarity-badge"].className, /is-stale/);
  assert.equal(env.els["cloud-cover"].textContent, "10%");
  controller.destroy();
});

test("sky clarity card degrades offline without breaking the rest of the dashboard", async () => {
  const env = createCardEnvironment();
  let attempts = 0;
  const feed = {
    getWeather: async () => {
      attempts++;
      throw new Error("down");
    }
  };
  const controller = createSkyClarityCard({
    doc: env.doc,
    feed,
    getTime: () => new Date(T1_MS),
    pollMs: 60000
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.equal(attempts, 1);
  assert.equal(
    env.els["clarity-badge"].textContent,
    "[ CLOUD FORECAST OFFLINE \u2014 RETRYING IN 30S ]",
    "failure must surface the phase's degraded recovery badge"
  );
  assert.match(env.els["clarity-badge"].className, /is-degraded/);
  assert.equal(env.els["clarity-badge"].className.includes("is-offline"), false);
  assert.equal(
    env.els["clarity-plain"].textContent,
    "Weather forecast offline \u2014 showing pure astronomical sky"
  );
  assert.equal(env.els["cloud-cover"].textContent, "\u2014");
  assert.equal(env.els["visibility"].textContent, "\u2014");
  assert.equal(env.els["clarity-layers"].getAttribute("aria-label"), "Cloud layer breakdown unavailable.");
  assert.equal(env.els["clarity-low"].style.width, "0%");
  assert.equal(
    env.els["clarity-strip"].textContent,
    "CLOUDS \u2014% \u00B7 HUMIDITY \u2014% \u00B7 LOW \u2014% \u00B7 MID \u2014% \u00B7 HIGH \u2014% \u00B7 VIS \u2014KM"
  );
  assert.equal(env.timeouts.length, 1, "a fast automatic retry must be armed after failure");
  assert.equal(env.timeouts[0].ms, SKY_CLARITY_RETRY_MS);

  env.doc.hidden = true;
  env.intervals[0].fn();
  assert.equal(attempts, 1, "hidden tabs must not poll");
  env.doc.hidden = false;
  env.intervals[0].fn();
  await flush();
  assert.equal(attempts, 2, "visible tabs resume polling");

  const armed = env.timeouts.pop();
  armed.fn();
  await flush();
  assert.equal(attempts, 3, "the armed recovery retry fires its own refresh");
  controller.destroy();
  assert.equal(env.timeouts.length, 0, "destroy clears any pending recovery retry");
});

test("sky clarity card recovers automatically when the feed heals", async () => {
  const env = createCardEnvironment();
  let healthy = false;
  const feed = {
    getWeather: async () => {
      if (!healthy) throw new Error("still down");
      return snapshotFromPayload();
    }
  };
  const controller = createSkyClarityCard({
    doc: env.doc,
    feed,
    getTime: () => new Date(T1_MS),
    pollMs: 60000
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();
  assert.match(env.els["clarity-badge"].className, /is-degraded/);

  healthy = true;
  const armed = env.timeouts.pop();
  armed.fn();
  await flush();

  assert.equal(env.els["clarity-badge"].textContent, "[ PRISTINE ]");
  assert.equal(env.timeouts.length, 0, "recovery disarms the retry cycle");
  controller.destroy();
});

test("sky clarity card requires its full element set", () => {
  for (const id of CARD_IDS) {
    const env = createCardEnvironment({ omit: id });
    const card = createSkyClarityCard({
      doc: env.doc,
      feed: { getWeather: async () => snapshotFromPayload() },
      pollMs: 60000
    });
    assert.equal(card, null, `${id} is mandatory`);
  }
});

test("sky clarity card ignores stale responses after location change or destroy", async () => {
  const env = createCardEnvironment();
  let resolveFirst;
  let call = 0;
  const feed = {
    getWeather: () => {
      call += 1;
      if (call === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.reject(new Error("down"));
    }
  };
  const controller = createSkyClarityCard({
    doc: env.doc,
    feed,
    getTime: () => new Date(T1_MS),
    pollMs: 60000
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  env.win.fire("locationchange", null);
  resolveFirst(snapshotFromPayload());
  await flush();
  assert.equal(env.els["cloud-cover"].textContent, "", "stale response after clearing location must not overwrite standby");

  env.win.fire("locationchange", { lat: LAT, lon: LON });
  controller.destroy();
  await flush();
  assert.equal(env.timeouts.length, 0, "failed fetch resolving after destroy must not arm retry timer");
});
