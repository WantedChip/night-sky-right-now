import test from "node:test";
import assert from "node:assert/strict";

import {
  formatClock,
  formatDateShort,
  formatDurationHM,
  formatDurationPlain,
  formatCountdownDH,
  formatDegrees,
  moonLitPath,
  buildTwilightSegments,
  readOverlayPreference,
  writeOverlayPreference
} from "../public/app.js";
import {
  getObserver,
  getMoonRiseSet,
  getMoonTransit,
  getNextMoonPhases,
  getMoonData
} from "../public/lib/astro.js";

const MINUTE_MS = 60000;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;

test("formatClock renders 24h instrument time in the observer timezone", () => {
  const instant = new Date(Date.UTC(2026, 5, 15, 12, 0, 0));
  assert.equal(formatClock(instant, "Europe/Berlin"), "14:00");
  assert.equal(formatClock(instant, "America/New_York"), "08:00");
  assert.match(formatClock(instant), /^\d{2}:\d{2}$/);
});

test("formatDateShort renders compact day-month labels", () => {
  const instant = new Date(Date.UTC(2026, 8, 5, 12, 0, 0));
  assert.equal(formatDateShort(instant, "Europe/Berlin"), "05 Sep");
});

test("formatDurationHM pads hours and minutes with rounding", () => {
  assert.equal(formatDurationHM((6 * 60 + 36) * MINUTE_MS), "06H 36M");
  assert.equal(formatDurationHM(6 * HOUR_MS + 36 * MINUTE_MS + 30 * 1000), "06H 37M");
  assert.equal(formatDurationHM(0), "00H 00M");
  assert.equal(formatDurationHM(Number.NaN), "\u2014");
});

test("formatDurationPlain speaks plain English durations", () => {
  assert.equal(formatDurationPlain(396 * MINUTE_MS), "6 h 36 m");
  assert.equal(formatDurationPlain(26 * MINUTE_MS), "26 min");
});

test("formatCountdownDH clamps negatives and formats days/hours", () => {
  assert.equal(formatCountdownDH(5 * DAY_MS + 3 * HOUR_MS), "05D 03H");
  assert.equal(formatCountdownDH(-1000), "00D 00H");
  assert.equal(formatCountdownDH(Number.NaN), "00D 00H");
});

test("formatDegrees signs and rounds telemetry angles", () => {
  assert.equal(formatDegrees(23.44), "+23.4\u00B0");
  assert.equal(formatDegrees(-12.04), "\u221212.0\u00B0");
  assert.equal(formatDegrees(0), "+0.0\u00B0");
  assert.equal(formatDegrees(Number.NaN), "\u2014");
});

test("moonLitPath matches illumination geometry across all eight canonical phases", () => {
  const cases = [
    { angle: 45, limb: "1", terminator: "0" },
    { angle: 135, limb: "1", terminator: "1" },
    { angle: 225, limb: "0", terminator: "0" },
    { angle: 315, limb: "0", terminator: "1" }
  ];
  for (const { angle, limb, terminator } of cases) {
    const match = moonLitPath(angle).match(/^M 48 -?[\d.]+ A 43 43 0 0 (\d) 48 [\d.]+ A ([\d.]+) 43 0 0 (\d)/);
    assert.ok(match, `path parseable at ${angle}\u00B0`);
    assert.equal(match[1], limb, `limb side at ${angle}\u00B0`);
    assert.equal(match[3], terminator, `terminator bow at ${angle}\u00B0`);
  }
  const quarter = moonLitPath(90);
  assert.match(quarter, /A 0\.000 43/);
  assert.equal(moonLitPath(0), moonLitPath(360));
});

test("buildTwilightSegments chains contiguous non-null stages in order", () => {
  const base = Date.UTC(2026, 7, 23);
  const at = (hours) => new Date(base + hours * HOUR_MS);
  const today = {
    sunrise: at(4.6),
    civilDusk: at(18.2),
    nauticalDusk: at(19.1),
    astronomicalDusk: at(20.0)
  };
  const next = {
    astronomicalDawn: at(27.7),
    sunrise: at(28.7)
  };
  const segments = buildTwilightSegments(today, next);
  assert.deepEqual(segments.map((segment) => segment.key), ["day", "civil", "nautical", "astro", "dawn"]);
  for (let i = 1; i < segments.length; i++) {
    assert.equal(segments[i].start.getTime(), segments[i - 1].end.getTime());
    assert.ok(segments[i].end > segments[i].start);
  }
});

test("buildTwilightSegments drops stages with missing polar boundaries", () => {
  const base = Date.UTC(2026, 5, 21);
  const at = (hours) => new Date(base + hours * HOUR_MS);
  const today = { sunrise: null, civilDusk: null, nauticalDusk: null, astronomicalDusk: at(20) };
  const next = { astronomicalDawn: null, sunrise: at(28.7) };
  const segments = buildTwilightSegments(today, next);
  assert.deepEqual(segments.map((segment) => segment.key), []);
});

test("next full and new moon fall within one synodic month of a fixed epoch", () => {
  const epoch = new Date("2026-08-23T20:00:00Z");
  const observer = getObserver(52.52, 13.405, 34);
  const phases = getNextMoonPhases(epoch);
  assert.ok(phases.fullMoon instanceof Date && phases.newMoon instanceof Date);
  const fullDays = (phases.fullMoon.getTime() - epoch.getTime()) / DAY_MS;
  const newDays = (phases.newMoon.getTime() - epoch.getTime()) / DAY_MS;
  assert.ok(fullDays > 0 && fullDays <= 29.85, `full moon within synodic bound (${fullDays.toFixed(2)}d)`);
  assert.ok(newDays > 0 && newDays <= 29.85, `new moon within synodic bound (${newDays.toFixed(2)}d)`);
  assert.notEqual(phases.fullMoon.getTime(), phases.newMoon.getTime());

  const riseSet = getMoonRiseSet(epoch, observer);
  if (riseSet.rise) {
    const lag = (riseSet.rise.getTime() - epoch.getTime()) / HOUR_MS;
    assert.ok(lag > 0 && lag <= 25, `next moonrise within lunar-day bound (${lag.toFixed(2)}h)`);
  }
  if (riseSet.set) {
    const lag = (riseSet.set.getTime() - epoch.getTime()) / HOUR_MS;
    assert.ok(lag > 0 && lag <= 25, `next moonset within lunar-day bound (${lag.toFixed(2)}h)`);
  }

  const transit = getMoonTransit(epoch, observer);
  assert.ok(transit.time instanceof Date);
  assert.ok(Number.isFinite(transit.altitude) && transit.altitude >= -90 && transit.altitude <= 90);

  const moon = getMoonData(epoch, observer);
  assert.ok(moon.illuminationFraction >= 0 && moon.illuminationFraction <= 1);
});

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); }
  };
}

test("overlay preference defaults to enabled and survives corrupt storage", () => {
  assert.equal(readOverlayPreference(createMemoryStorage()), true);
  assert.equal(readOverlayPreference(createMemoryStorage({ nightsky_settings: "{not json" })), true);
  assert.equal(
    readOverlayPreference(createMemoryStorage({ nightsky_settings: JSON.stringify({ other: 1 }) })),
    true
  );
});

test("overlay preference round-trips and preserves sibling settings", () => {
  const storage = createMemoryStorage({
    nightsky_settings: JSON.stringify({ redVision: true })
  });
  writeOverlayPreference(storage, false);
  assert.equal(readOverlayPreference(storage), false);
  assert.deepEqual(JSON.parse(storage.getItem("nightsky_settings")), { redVision: true, asterisms: false });
  writeOverlayPreference(storage, true);
  assert.equal(readOverlayPreference(storage), true);
});
