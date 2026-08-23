import test from "node:test";
import assert from "node:assert/strict";

import {
  CLOUD_WEIGHT,
  MOON_WEIGHT,
  TWILIGHT_WEIGHT,
  BORTLE_WEIGHT,
  DEFAULT_BORTLE_CLASS,
  EXCELLENT_MIN_SCORE,
  GOOD_MIN_SCORE,
  FAIR_MIN_SCORE,
  IDEAL_MAX_CLOUD_PCT,
  OBSCURED_MIN_CLOUD_PCT,
  ASTRO_DARK_SUN_ALT_DEG,
  NAUTICAL_DARK_SUN_ALT_DEG,
  CIVIL_DARK_SUN_ALT_DEG,
  OUTLOOK_PROBE_MAX,
  STARGAZE_POLL_MS,
  OFFLINE_MODE_LABEL,
  moonDarknessScore,
  twilightScore,
  twilightBandName,
  bortleScore,
  classifyVerdict,
  computeStargazeScore,
  sampleCloudAt,
  windowCloudOutlook,
  composePassCloudBadge,
  composeAuroraCloudBadge,
  formatAmPmClock,
  composeScorePlain,
  composeScoreStrip,
  composeScoreMeterLabel,
  createStargazeScoreCard
} from "../public/lib/stargazescore.js";
import { parseHourlySeries } from "../public/lib/skyclarity.js";

const MINUTE_MS = 60000;
const HOUR_MS = 3600000;
const LAT = 48.137;
const LON = 11.575;
const T0 = Date.UTC(2026, 7, 23, 0);
const T1 = T0 + HOUR_MS;
const T2 = T0 + 2 * HOUR_MS;
const T3 = T0 + 3 * HOUR_MS;
const T4 = T0 + 4 * HOUR_MS;

function forecastPayload() {
  return {
    latitude: LAT,
    longitude: LON,
    utc_offset_seconds: 0,
    hourly: {
      time: [
        "2026-08-23T00:00",
        "2026-08-23T01:00",
        "2026-08-23T02:00",
        "2026-08-23T03:00",
        "2026-08-23T04:00"
      ],
      cloud_cover: [0, 10, 40, 80, 90],
      cloud_cover_low: [0, 5, 20, 60, 70],
      cloud_cover_mid: [0, 5, 15, 40, 50],
      cloud_cover_high: [0, 0, 5, 10, 20],
      visibility: [40000, 35000, 20000, 8000, 6000],
      relative_humidity_2m: [55, 60, 70, 85, 90]
    }
  };
}

function snapshotFromPayload({ source = "live" } = {}) {
  return {
    source,
    fetchedAt: Date.UTC(2026, 7, 23, 6),
    latitude: LAT,
    longitude: LON,
    utcOffsetSeconds: 0,
    samples: parseHourlySeries(forecastPayload())
  };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("stargaze score module pins the roadmap composite weights and synthesis thresholds", () => {
  assert.equal(CLOUD_WEIGHT, 0.4);
  assert.equal(MOON_WEIGHT, 0.3);
  assert.equal(TWILIGHT_WEIGHT, 0.2);
  assert.equal(BORTLE_WEIGHT, 0.1);
  assert.ok(
    Math.abs(CLOUD_WEIGHT + MOON_WEIGHT + TWILIGHT_WEIGHT + BORTLE_WEIGHT - 1) < 1e-12,
    "weights must sum to unity"
  );
  assert.equal(DEFAULT_BORTLE_CLASS, 5);
  assert.equal(EXCELLENT_MIN_SCORE, 80);
  assert.equal(GOOD_MIN_SCORE, 60);
  assert.equal(FAIR_MIN_SCORE, 40);
  assert.equal(ASTRO_DARK_SUN_ALT_DEG, -18);
  assert.equal(NAUTICAL_DARK_SUN_ALT_DEG, -12);
  assert.equal(CIVIL_DARK_SUN_ALT_DEG, -6);
  assert.equal(IDEAL_MAX_CLOUD_PCT, 25);
  assert.equal(OBSCURED_MIN_CLOUD_PCT, 70);
  assert.ok(OUTLOOK_PROBE_MAX >= 2 && OUTLOOK_PROBE_MAX <= 61);
  assert.equal(STARGAZE_POLL_MS, MINUTE_MS);
});

test("moon darkness applies illumination penalized by horizon-clamped altitude sine", () => {
  assert.equal(moonDarknessScore(1, 90), 0);
  assert.equal(moonDarknessScore(0.5, 90), 50);
  assert.equal(moonDarknessScore(0.5, 30), 75);
  assert.equal(moonDarknessScore(0.14, -5), 100, "below-horizon Moon never penalizes");
  assert.equal(moonDarknessScore(1, 0), 100);
  assert.equal(moonDarknessScore(-0.2, 45), 100 * (1 - 0 * Math.SQRT1_2));
  const clampedIllumination = moonDarknessScore(1.4, 45);
  assert.ok(Math.abs(clampedIllumination - (100 - 100 * Math.SQRT1_2)) < 1e-9);
  assert.equal(moonDarknessScore(Number.NaN, 30), null);
  assert.equal(moonDarknessScore(0.5, Number.POSITIVE_INFINITY), null);
});

test("twilight factor bands match the phase ladder with strict lower bounds", () => {
  assert.equal(twilightScore(-45), 100);
  assert.equal(twilightScore(-18.5), 100);
  assert.equal(twilightScore(-18), 60, "-18\u00B0 exactly is nautical band");
  assert.equal(twilightScore(-12.5), 60);
  assert.equal(twilightScore(-12), 20);
  assert.equal(twilightScore(-6.5), 20);
  assert.equal(twilightScore(-6), 0);
  assert.equal(twilightScore(10), 0);
  assert.equal(twilightScore(Number.NaN), null);
  assert.equal(twilightBandName(-20), "DARK");
  assert.equal(twilightBandName(-15), "NAUTICAL");
  assert.equal(twilightBandName(-8), "CIVIL");
  assert.equal(twilightBandName(2), "DAY");
  assert.equal(twilightBandName(null), null);
});

test("bortle factor is piecewise-linear through the pinned class anchors", () => {
  assert.equal(bortleScore(1), 100);
  assert.equal(bortleScore(5), 50);
  assert.equal(bortleScore(9), 10);
  assert.equal(bortleScore(3), 75);
  assert.equal(bortleScore(7), 30);
  assert.equal(bortleScore(0), 100, "classes below 1 clamp to pristine anchor");
  assert.equal(bortleScore(12), 10, "classes above 9 clamp to inner-city anchor");
  assert.equal(bortleScore(undefined), 50, "missing class defaults to Class 5");
  assert.equal(bortleScore(null), 50);
  assert.equal(bortleScore(Number.NaN), 50);
});

test("verdict ladder mirrors the documented score ranges inclusively", () => {
  assert.equal(classifyVerdict(80).code, "excellent");
  assert.equal(classifyVerdict(100).code, "excellent");
  assert.equal(classifyVerdict(79.99).code, "good");
  assert.equal(classifyVerdict(60).code, "good");
  assert.equal(classifyVerdict(59.9).code, "fair");
  assert.equal(classifyVerdict(40).code, "fair");
  assert.equal(classifyVerdict(39.9).code, "poor");
  assert.equal(classifyVerdict(0).code, "poor");
  assert.equal(classifyVerdict(Number.NaN), null);
  assert.equal(classifyVerdict(95).verdict, "EXCELLENT OBSERVING TONIGHT");
  assert.equal(classifyVerdict(65).verdict, "GOOD");
  assert.equal(classifyVerdict(45).verdict, "FAIR");
  assert.equal(classifyVerdict(10).verdict, "POOR");
});

test("composite score follows the exact weighted formula with documented rounding", () => {
  const result = computeStargazeScore({
    cloudCoverPct: 25,
    illuminationFraction: 0.5,
    moonAltitudeDeg: 30,
    sunAltitudeDeg: -20,
    bortleClass: 5
  });
  assert.ok(result);
  assert.ok(Math.abs(result.raw - 77.5) < 1e-9);
  assert.equal(result.score, 78);
  assert.equal(result.complete, true);
  assert.equal(result.verdict.code, "good");
  assert.deepEqual(
    Object.entries(result.factors).map(([key, value]) => [key, Math.round(value)]),
    [["cloud", 75], ["moon", 75], ["twilight", 100], ["bortle", 50]]
  );
});

test("composite score renormalizes over available factors when clouds are offline", () => {
  const result = computeStargazeScore({
    cloudCoverPct: null,
    illuminationFraction: 0.5,
    moonAltitudeDeg: 30,
    sunAltitudeDeg: -20,
    bortleClass: 5
  });
  assert.equal(result.complete, false);
  assert.ok(Math.abs(result.raw - (22.5 + 20 + 5) / 0.6) < 1e-9);
  assert.equal(result.score, 79);

  const moonUnknown = computeStargazeScore({
    cloudCoverPct: 0,
    illuminationFraction: null,
    moonAltitudeDeg: null,
    sunAltitudeDeg: -20,
    bortleClass: 5
  });
  assert.equal(moonUnknown.factors.moon, null);
  assert.ok(Math.abs(moonUnknown.raw - (40 + 20 + 5) / 0.7) < 1e-9);
  assert.equal(moonUnknown.score, 93);
});

test("composite score clamps to the 0\u2013100 domain under extreme conditions", () => {
  const worst = computeStargazeScore({
    cloudCoverPct: 100,
    illuminationFraction: 1,
    moonAltitudeDeg: 90,
    sunAltitudeDeg: 10,
    bortleClass: 9
  });
  assert.equal(worst.score, 1);
  assert.equal(worst.verdict.code, "poor");

  const best = computeStargazeScore({
    cloudCoverPct: 0,
    illuminationFraction: 0,
    moonAltitudeDeg: -10,
    sunAltitudeDeg: -30,
    bortleClass: 1
  });
  assert.equal(best.score, 100);
  assert.equal(best.verdict.code, "excellent");
});

test("sampleCloudAt interpolates in range and refuses fabrication outside the forecast", () => {
  const samples = snapshotFromPayload().samples;
  assert.ok(Math.abs(sampleCloudAt(samples, T0 + 30 * MINUTE_MS) - 5) < 1e-9);
  assert.ok(Math.abs(sampleCloudAt(samples, T3 + 45 * MINUTE_MS) - 87.5) < 1e-9);
  assert.equal(sampleCloudAt(samples, T0 - MINUTE_MS), null);
  assert.equal(sampleCloudAt(samples, T4 + MINUTE_MS), null);
  assert.equal(sampleCloudAt([], T0), null);
  assert.equal(sampleCloudAt(null, T0), null);
  assert.equal(sampleCloudAt(samples, Number.NaN), null);

  const gapped = parseHourlySeries({
    utc_offset_seconds: 0,
    hourly: {
      time: ["2026-08-23T00:00", "2026-08-23T01:00"],
      cloud_cover: [null, 10],
      cloud_cover_low: [0, 5],
      cloud_cover_mid: [0, 5],
      cloud_cover_high: [0, 0],
      visibility: [30000, 30000],
      relative_humidity_2m: [50, 50]
    }
  });
  assert.equal(sampleCloudAt(gapped, Date.UTC(2026, 7, 23, 0)), null);
});

test("windowCloudOutlook averages the pass window and stays honest at the edges", () => {
  const samples = snapshotFromPayload().samples;
  const idealMean = windowCloudOutlook(samples, T0 + 15 * MINUTE_MS, T0 + 45 * MINUTE_MS);
  assert.ok(Math.abs(idealMean - 5) < 1e-6);
  const partialMean = windowCloudOutlook(samples, T1 + 15 * MINUTE_MS, T1 + 45 * MINUTE_MS);
  assert.ok(Math.abs(partialMean - 25) < 1e-6);
  const obscuredMean = windowCloudOutlook(samples, T3 + 15 * MINUTE_MS, T3 + 45 * MINUTE_MS);
  assert.ok(Math.abs(obscuredMean - 85) < 1e-6);
  assert.equal(windowCloudOutlook(samples, T4 - 10 * MINUTE_MS, T4 + 10 * MINUTE_MS), null);
  assert.equal(windowCloudOutlook(samples, T0 - 5 * MINUTE_MS, T0 + 5 * MINUTE_MS), null);
  assert.equal(windowCloudOutlook([], T0, T1), null);
  assert.equal(windowCloudOutlook(samples, T1, T1), null);
  assert.equal(windowCloudOutlook(samples, Number.NaN, T1), null);
  const longWindow = windowCloudOutlook(samples, T0, T4);
  assert.ok(longWindow > 0 && longWindow < 100);
});

test("pass cloud badges carry the exact phase copy across the three cloud states", () => {
  assert.equal(
    composePassCloudBadge(0).text,
    "\u{1F7E9} [ 0% CLOUDS \u2014 IDEAL VISIBILITY ]"
  );
  assert.deepEqual(composePassCloudBadge(0), {
    text: "\u{1F7E9} [ 0% CLOUDS \u2014 IDEAL VISIBILITY ]",
    cls: "is-ideal"
  });
  assert.equal(composePassCloudBadge(24.6).cls, "is-partial", "rounding to 25 crosses the band");
  assert.equal(
    composePassCloudBadge(25).text,
    "\u{1F7E0} [ 25% CLOUDS \u2014 PARTIALLY VISIBLE ]"
  );
  assert.equal(composePassCloudBadge(70).text,
    "\u{1F7E0} [ 70% CLOUDS \u2014 PARTIALLY VISIBLE ]"
  );
  assert.equal(composePassCloudBadge(70.5).cls, "is-obscured", "rounding to 71 crosses the band");
  assert.equal(
    composePassCloudBadge(96).text,
    "\u{1F534} [ 96% CLOUDS \u2014 OBSCURED BY OVERCAST ]"
  );
  assert.deepEqual(composePassCloudBadge(Number.NaN), {
    text: "[ CLOUD OUTLOOK UNAVAILABLE ]",
    cls: "is-unknown"
  });
});

test("aurora badges fuse storm reach with pole-aware horizon cloud cover", () => {
  assert.deepEqual(
    composeAuroraCloudBadge({ activity: "visible", latitudeDeg: 48.137, cloudPercent: 5 }),
    { text: "\u{1F7E9} [ CLEAR NORTHERN HORIZON ]", cls: "is-ideal" }
  );
  assert.equal(
    composeAuroraCloudBadge({ activity: "visible", latitudeDeg: -51.6, cloudPercent: 3 }).text,
    "\u{1F7E9} [ CLEAR SOUTHERN HORIZON ]"
  );
  assert.equal(
    composeAuroraCloudBadge({ activity: "visible", latitudeDeg: 48.137, cloudPercent: 55 }).text,
    "\u{1F7E0} [ 55% CLOUDS \u2014 PARTIALLY VISIBLE ]"
  );
  assert.deepEqual(
    composeAuroraCloudBadge({ activity: "visible", latitudeDeg: 48.137, cloudPercent: 88 }),
    { text: "\u{1F534} [ NORTHERN HORIZON OVERCAST ]", cls: "is-obscured" }
  );
  assert.deepEqual(
    composeAuroraCloudBadge({ activity: "quiet", latitudeDeg: 48.137, cloudPercent: 0 }),
    { text: "[ AURORA BELOW YOUR LATITUDE ]", cls: "is-dim" }
  );
  assert.deepEqual(
    composeAuroraCloudBadge({ activity: "unknown", latitudeDeg: 48.137, cloudPercent: 0 }),
    { text: "[ SPACE WEATHER UNAVAILABLE ]", cls: "is-unknown" }
  );
  assert.deepEqual(
    composeAuroraCloudBadge({ activity: "visible", latitudeDeg: 48.137, cloudPercent: null }),
    { text: "[ CLOUD OUTLOOK UNAVAILABLE ]", cls: "is-unknown" }
  );
  assert.equal(
    composeAuroraCloudBadge({ activity: "visible", latitudeDeg: null, cloudPercent: 5 }).text,
    "\u{1F7E9} [ CLEAR NORTHERN HORIZON ]",
    "missing hemisphere falls back to the northern default"
  );
});

test("driver summary and telemetry strip compose the dual-layer readouts", () => {
  assert.equal(
    composeScorePlain({
      illuminationFraction: 0.14,
      moonAltitudeDeg: -5,
      moonPhaseName: "Waxing Crescent",
      cloudPercent: 5,
      darknessUntilLabel: "04:18 AM"
    }),
    "Moon is 14% waxing crescent below the horizon, skies 5% clouds, true darkness until 04:18 AM."
  );
  assert.equal(
    composeScorePlain({
      illuminationFraction: 1,
      moonAltitudeDeg: 30,
      moonPhaseName: "Full Moon",
      cloudPercent: null
    }),
    "Moon is 100% full above the horizon, cloud outlook unavailable."
  );
  assert.equal(
    composeScorePlain({
      illuminationFraction: null,
      moonAltitudeDeg: null,
      moonPhaseName: null,
      cloudPercent: 12
    }),
    "skies 12% clouds."
  );

  assert.equal(
    composeScoreStrip({
      score: 62,
      illuminationFraction: 0.14,
      sunAltitudeDeg: -20,
      cloudPercent: 35.4,
      bortleClass: 5
    }),
    "SCORE 62 \u00B7 MOON 14% \u00B7 TWILIGHT DARK \u00B7 CLOUDS 35% \u00B7 BORTLE 5"
  );
  assert.equal(
    composeScoreStrip({}),
    "SCORE \u2014 \u00B7 MOON \u2014 \u00B7 TWILIGHT \u2014 \u00B7 CLOUDS \u2014% \u00B7 BORTLE \u2014"
  );
  assert.equal(
    composeScoreStrip({ score: 50, illuminationFraction: 0.5, sunAltitudeDeg: -9 }),
    "SCORE 50 \u00B7 MOON 50% \u00B7 TWILIGHT CIVIL \u00B7 CLOUDS \u2014% \u00B7 BORTLE \u2014"
  );
});

test("meter label and wall clock formatter produce accessible display strings", () => {
  assert.equal(composeScoreMeterLabel(88), "Stargaze score 88 of 100 \u2014 excellent observing tonight.");
  assert.equal(composeScoreMeterLabel(65), "Stargaze score 65 of 100 \u2014 good.");
  assert.equal(composeScoreMeterLabel(null), "Stargaze score \u2014 of 100 \u2014 unrated.");
  assert.match(formatAmPmClock(new Date(2026, 6, 15, 16, 5)), /^4:05 PM$/);
  assert.equal(formatAmPmClock(new Date(Number.NaN)), "\u2014");
  assert.equal(formatAmPmClock("not-a-date"), "\u2014");
});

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

const CARD_IDS = [
  "score-hero-value",
  "score-verdict",
  "score-meter",
  "score-meter-fill",
  "score-plain",
  "score-strip"
];

const INITIAL_COPY = {
  "score-hero-value": "\u2014",
  "score-verdict": "",
  "score-meter": "",
  "score-meter-fill": "",
  "score-plain": "Set your location to compute tonight's viewing conditions.",
  "score-strip": "MOON \u2014 \u00B7 TWILIGHT \u2014 \u00B7 CLOUDS \u2014"
};

function createCardEnvironment({ omit = null, omitBadges = false } = {}) {
  const intervals = [];
  let nextId = 1;
  const clearedIds = [];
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
      if (id === "score-verdict") el.hidden = true;
      if (id === "score-meter") {
        el.setAttribute("aria-label", "Stargaze score meter appears once your location is set.");
      }
      return [id, omit === id ? null : el];
    })
  );
  elements.set("iss-cloud-badge", omitBadges ? null : createElementStub(""));
  if (!omitBadges) elements.get("iss-cloud-badge").hidden = true;
  elements.set("aurora-cloud-badge", omitBadges ? null : createElementStub(""));
  if (!omitBadges) elements.get("aurora-cloud-badge").hidden = true;
  const doc = {
    defaultView: win,
    hidden: false,
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null)
  };
  const els = Object.fromEntries([...elements.entries()]);
  return { win, doc, els, intervals, clearedIds, winListeners };
}

function createWeatherFeedStub({ snapshot = snapshotFromPayload(), fail = false } = {}) {
  const calls = [];
  return {
    calls,
    getWeather(lat, lon) {
      calls.push({ lat, lon });
      if (fail) return Promise.reject(new Error("forecast unreachable"));
      return Promise.resolve(snapshot);
    }
  };
}

function createAuroraFeedStub({ kp = 6.3, fail = false } = {}) {
  const calls = [];
  return {
    calls,
    getSpaceWeather() {
      calls.push(Date.now());
      if (fail) return Promise.reject(new Error("swpc unreachable"));
      return Promise.resolve({
        source: "live",
        fetchedAt: Date.now(),
        kp,
        storm: { code: "g2", short: "G2 MODERATE" }
      });
    }
  };
}

function createFixedClock(ms) {
  return () => new Date(ms);
}

const NOW_MS = T0 + 30 * MINUTE_MS;

test("stargaze card controller gates on its element set and shared feeds", () => {
  const env = createCardEnvironment();
  assert.equal(createStargazeScoreCard({}), null, "no doc means no controller");
  assert.equal(createStargazeScoreCard({ doc: env.doc }), null, "weather feed is required");
  const noWin = createCardEnvironment();
  noWin.doc.defaultView = null;
  assert.equal(
    createStargazeScoreCard({
      doc: noWin.doc,
      weatherFeed: createWeatherFeedStub(),
      getTime: createFixedClock(NOW_MS)
    }),
    null,
    "missing defaultView rejects the controller"
  );
  const partial = createCardEnvironment({ omit: "score-meter-fill" });
  assert.equal(
    createStargazeScoreCard({
      doc: partial.doc,
      weatherFeed: createWeatherFeedStub(),
      getTime: createFixedClock(NOW_MS)
    }),
    null
  );
  const noBadges = createCardEnvironment({ omitBadges: true });
  const resilient = createStargazeScoreCard({
    doc: noBadges.doc,
    weatherFeed: createWeatherFeedStub(),
    getTime: createFixedClock(NOW_MS)
  });
  assert.ok(resilient, "event badges are optional enhancements");
  resilient.destroy();
});

test("standby restores the shipped copy whenever the observer is cleared", async () => {
  const env = createCardEnvironment();
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed: createWeatherFeedStub(),
    auroraFeed: createAuroraFeedStub(),
    getTime: createFixedClock(NOW_MS)
  });
  assert.ok(card);
  assert.equal(env.intervals.length, 1, "poll ticker registered");

  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();
  assert.match(env.els["score-hero-value"].textContent, /^\d+$/, "valid location renders a score");

  env.win.fire("locationchange", null);
  assert.equal(env.els["score-hero-value"].textContent, "\u2014");
  assert.equal(env.els["score-plain"].textContent, INITIAL_COPY["score-plain"]);
  assert.equal(env.els["score-strip"].textContent, INITIAL_COPY["score-strip"]);
  assert.equal(env.els["score-verdict"].hidden, true);
  assert.equal(env.els["iss-cloud-badge"].hidden, true);
  assert.equal(env.els["aurora-cloud-badge"].hidden, true);
  assert.equal(env.els["score-meter-fill"].style.width, "");

  card.destroy();
  assert.equal(env.clearedIds.length, 1, "ticker cleared on destroy");
  assert.equal((env.winListeners.get("locationchange") || []).length, 0);
});

test("a known observer renders the hero score, verdict, meter and dual-layer readouts", async () => {
  const env = createCardEnvironment();
  const weatherFeed = createWeatherFeedStub();
  const auroraFeed = createAuroraFeedStub({ kp: 6.3 });
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed,
    auroraFeed,
    getTime: createFixedClock(NOW_MS)
  });

  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.deepEqual(weatherFeed.calls, [{ lat: LAT, lon: LON }]);
  assert.equal(auroraFeed.calls.length, 1);

  const heroText = env.els["score-hero-value"].textContent;
  assert.match(heroText, /^\d+$/, `hero shows an integer score, got "${heroText}"`);
  assert.equal(env.els["score-verdict"].hidden, false);
  assert.match(env.els["score-verdict"].textContent, /^\[ .+ \]$/);
  assert.match(
    env.els["score-verdict"].className,
    /hud-tag pass-badge score-verdict is-(excellent|good|fair|poor)/
  );
  assert.equal(
    env.els["score-meter-fill"].style.width,
    `${heroText}%`,
    "meter fill mirrors the numeric score exactly"
  );
  assert.match(
    env.els["score-meter-fill"].className,
    /score-meter-fill is-(excellent|good|fair|poor)/
  );
  assert.match(env.els["score-meter"].getAttribute("aria-label"), /^Stargaze score \d+ of 100/);
  assert.match(env.els["score-strip"].textContent, /^SCORE \d+ \u00B7 MOON \d+% /);
  assert.match(env.els["score-strip"].textContent, /CLOUDS 5%/);
  assert.match(env.els["score-strip"].textContent, /BORTLE 5$/);
  assert.match(env.els["score-plain"].textContent, /^Moon is \d+% /);
  assert.match(env.els["score-plain"].textContent, /skies 5% clouds/);

  assert.equal(
    env.els["aurora-cloud-badge"].textContent,
    "\u{1F7E9} [ CLEAR NORTHERN HORIZON ]",
    "storm-reaching Kp under clear skies earns the green horizon badge"
  );
  assert.equal(env.els["aurora-cloud-badge"].className.includes("is-ideal"), true);

  card.destroy();
});

test("selection changes drive the cloud-aware satellite pass badge with dedupe", async () => {
  const env = createCardEnvironment();
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed: createWeatherFeedStub(),
    auroraFeed: createAuroraFeedStub(),
    getTime: createFixedClock(NOW_MS)
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  const badge = env.els["iss-cloud-badge"];
  let writes = 0;
  let badgeValue = "";
  Object.defineProperty(badge, "textContent", {
    configurable: true,
    get() {
      return badgeValue;
    },
    set(next) {
      writes++;
      badgeValue = next;
    }
  });

  card.setSelectedPass({
    startMs: T0 + 15 * MINUTE_MS,
    endMs: T0 + 45 * MINUTE_MS,
    visibility: "visible"
  });
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, "\u{1F7E9} [ 5% CLOUDS \u2014 IDEAL VISIBILITY ]");
  assert.equal(badge.className.includes("is-ideal"), true);
  const writesAfterFirst = writes;
  assert.ok(writesAfterFirst >= 1);

  card.setSelectedPass({
    startMs: T0 + 15 * MINUTE_MS,
    endMs: T0 + 45 * MINUTE_MS
  });
  assert.equal(writes, writesAfterFirst, "identical window does not rewrite the badge");

  card.setSelectedPass({
    startMs: T1 + 15 * MINUTE_MS,
    endMs: T1 + 45 * MINUTE_MS
  });
  assert.equal(badge.textContent, "\u{1F7E0} [ 25% CLOUDS \u2014 PARTIALLY VISIBLE ]");

  card.setSelectedPass({
    startMs: T3 + 15 * MINUTE_MS,
    endMs: T3 + 45 * MINUTE_MS
  });
  assert.equal(badge.textContent, "\u{1F534} [ 85% CLOUDS \u2014 OBSCURED BY OVERCAST ]");
  assert.equal(badge.className.includes("is-obscured"), true);

  card.setSelectedPass(null);
  assert.equal(badge.hidden, true, "clearing the selection hides the badge");

  card.destroy();
});

test("temporal simulation recomputes the outlook honestly beyond the forecast horizon", async () => {
  const env = createCardEnvironment();
  let viewedMs = NOW_MS;
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed: createWeatherFeedStub(),
    auroraFeed: createAuroraFeedStub(),
    getTime: () => new Date(viewedMs)
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();
  assert.match(env.els["score-strip"].textContent, /CLOUDS 5%/);

  viewedMs = T4 + 3 * HOUR_MS;
  card.applyTimeChange(new Date(viewedMs));

  assert.match(env.els["score-strip"].textContent, /CLOUDS \u2014%/);
  assert.match(env.els["score-plain"].textContent, /cloud outlook unavailable/);
  assert.match(env.els["score-hero-value"].textContent, /^\d+$/, "astronomical-only score still renders");
  assert.equal(env.els["score-verdict"].hidden, false);

  card.setSelectedPass({ startMs: T4 + 2 * HOUR_MS, endMs: T4 + 2 * HOUR_MS + 20 * MINUTE_MS });
  assert.equal(
    env.els["iss-cloud-badge"].textContent,
    "[ CLOUD OUTLOOK UNAVAILABLE ]",
    "passes beyond the hourly grid refuse fabricated percentages"
  );
  assert.equal(
    env.els["aurora-cloud-badge"].textContent,
    "[ CLOUD OUTLOOK UNAVAILABLE ]",
    "aurora badge likewise reports unknown clouds beyond the forecast"
  );

  card.destroy();
});

test("weather failure degrades to astronomical scoring with honest unknown-cloud badges", async () => {
  const env = createCardEnvironment();
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed: createWeatherFeedStub({ fail: true }),
    auroraFeed: createAuroraFeedStub({ kp: 6.3 }),
    getTime: createFixedClock(NOW_MS)
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.match(env.els["score-hero-value"].textContent, /^\d+$/, "offline score renormalizes");
  assert.match(env.els["score-plain"].textContent, /cloud outlook unavailable/);
  assert.match(env.els["score-strip"].textContent, /CLOUDS \u2014%/);
  assert.equal(
    env.els["aurora-cloud-badge"].textContent,
    "[ CLOUD OUTLOOK UNAVAILABLE ]",
    "reached aurora without cloud data stays honest"
  );
  card.setSelectedPass({ startMs: T0 + 15 * MINUTE_MS, endMs: T0 + 45 * MINUTE_MS });
  assert.equal(env.els["iss-cloud-badge"].textContent, "[ CLOUD OUTLOOK UNAVAILABLE ]");

  card.destroy();
});

test("composeScorePlain swaps the unknown-cloud sentence for the phase's offline label on demand", () => {
  assert.equal(OFFLINE_MODE_LABEL, "Offline Mode: Weather data unavailable \u2014 calculated purely from astronomical darkness");
  const base = {
    illuminationFraction: 0.2,
    moonAltitudeDeg: -5,
    moonPhaseName: "Waxing Crescent",
    darknessUntilLabel: "04:18 AM"
  };
  assert.equal(
    composeScorePlain({ ...base, cloudPercent: null, offlineMode: true }),
    "Moon is 20% waxing crescent below the horizon, " + OFFLINE_MODE_LABEL + ", true darkness until 04:18 AM."
  );
  assert.equal(
    composeScorePlain({ ...base, cloudPercent: null }),
    "Moon is 20% waxing crescent below the horizon, cloud outlook unavailable, true darkness until 04:18 AM.",
    "connected transient outages keep the original wording"
  );
  assert.equal(
    composeScorePlain({ ...base, cloudPercent: null, offlineMode: false }),
    composeScorePlain({ ...base, cloudPercent: null }),
    "offlineMode defaults to false"
  );
  assert.equal(
    composeScorePlain({ cloudPercent: 12, offlineMode: true }),
    "skies 12% clouds.",
    "known clouds are never replaced by the offline sentence"
  );
});

test("offline mode swaps the unknown-cloud sentence for the phase label only while disconnected", async () => {
  const env = createCardEnvironment();
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed: createWeatherFeedStub({ fail: true }),
    auroraFeed: createAuroraFeedStub({ kp: 6.3 }),
    getTime: createFixedClock(NOW_MS),
    isOffline: () => true
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.match(env.els["score-plain"].textContent, /Offline Mode: Weather data unavailable/);
  assert.match(env.els["score-plain"].textContent, /calculated purely from astronomical darkness/);
  assert.doesNotMatch(env.els["score-plain"].textContent, /cloud outlook unavailable/);
  assert.match(env.els["score-hero-value"].textContent, /^\d+$/, "astronomical score still renders while offline");
  assert.equal(env.els["score-verdict"].hidden, false);

  const onlineEnv = createCardEnvironment();
  const onlineCard = createStargazeScoreCard({
    doc: onlineEnv.doc,
    weatherFeed: createWeatherFeedStub({ fail: true }),
    auroraFeed: createAuroraFeedStub({ kp: 6.3 }),
    getTime: createFixedClock(NOW_MS)
  });
  onlineEnv.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();
  assert.match(onlineEnv.els["score-plain"].textContent, /cloud outlook unavailable/, "connected transient outages keep the original copy");
  onlineCard.destroy();

  const cachedEnv = createCardEnvironment();
  const cachedCard = createStargazeScoreCard({
    doc: cachedEnv.doc,
    weatherFeed: createWeatherFeedStub(),
    auroraFeed: createAuroraFeedStub({ kp: 6.3 }),
    getTime: createFixedClock(NOW_MS),
    isOffline: () => true
  });
  cachedEnv.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();
  assert.match(cachedEnv.els["score-plain"].textContent, /skies 5% clouds/, "cached cloud data still shows while offline");
  assert.doesNotMatch(cachedEnv.els["score-plain"].textContent, /Offline Mode/);
  cachedCard.destroy();

  card.destroy();
});

test("quiet space weather reports the sub-threshold badge instead of fabricating odds", async () => {
  const env = createCardEnvironment();
  const card = createStargazeScoreCard({
    doc: env.doc,
    weatherFeed: createWeatherFeedStub(),
    auroraFeed: createAuroraFeedStub({ kp: 3 }),
    getTime: createFixedClock(NOW_MS)
  });
  env.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();

  assert.equal(env.els["aurora-cloud-badge"].textContent, "[ AURORA BELOW YOUR LATITUDE ]");
  assert.equal(env.els["aurora-cloud-badge"].className.includes("is-dim"), true);
  card.destroy();

  const broken = createCardEnvironment();
  const failingCard = createStargazeScoreCard({
    doc: broken.doc,
    weatherFeed: createWeatherFeedStub(),
    auroraFeed: createAuroraFeedStub({ fail: true }),
    getTime: createFixedClock(NOW_MS)
  });
  broken.win.fire("locationchange", { lat: LAT, lon: LON });
  await flush();
  assert.ok(failingCard);
  assert.equal(
    broken.els["aurora-cloud-badge"].textContent,
    "[ SPACE WEATHER UNAVAILABLE ]",
    "unreachable SWPC feed reports availability instead of a latitude verdict"
  );
  failingCard.destroy();
});
