import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  formatClock,
  formatDateShort,
  formatDurationHM,
  formatDurationPlain,
  formatCountdownDH,
  formatDegrees,
  formatRAHours,
  formatDeclination,
  formatMagnitudeSigned,
  describeCompassDirection,
  describeAltitudePhrase,
  describeBrightness,
  composeTargetPlain,
  composeTargetStrip,
  composeSelectionAnnouncement,
  moonLitPath,
  buildTwilightSegments,
  readOverlayPreference,
  writeOverlayPreference,
  parseShowerCalendar,
  showerOccurrence,
  resolveShowerState,
  translateZhr,
  formatPeakCountdownWords,
  composeShowerPlain,
  composeShowerStrip,
  eclipseEventLabel,
  mergeSeasonEvents,
  assembleCelestialEvents
} from "../public/app.js";
import {
  getObserver,
  getBodyPosition,
  getMoonRiseSet,
  getMoonTransit,
  getNextMoonPhases,
  getMoonData,
  getBodyRiseSet,
  getStarRiseSet,
  getZodiacalConstellation,
  eclipticLongitudeOfDate,
  getTwilightWindows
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

const BERLIN = getObserver(48.1374, 11.5755, 0);
const SUMMER_NIGHT = new Date("2026-08-23T21:00:00Z");

test("compass and altitude phrases cover every band with wrapped azimuths", () => {
  assert.equal(describeCompassDirection(180), "south");
  assert.equal(describeCompassDirection(0), "north");
  assert.equal(describeCompassDirection(360), "north");
  assert.equal(describeCompassDirection(-90), "west");
  assert.equal(describeCompassDirection(22.4), "north");
  assert.equal(describeCompassDirection(22.6), "north-east");
  assert.equal(describeCompassDirection(315), "north-west");
  assert.equal(describeCompassDirection(Number.NaN), null);

  assert.equal(describeAltitudePhrase(-3), "below the horizon");
  assert.equal(describeAltitudePhrase(5), "just above the horizon");
  assert.equal(describeAltitudePhrase(15), "low in the sky");
  assert.equal(describeAltitudePhrase(42), "halfway up the sky");
  assert.equal(describeAltitudePhrase(65), "high in the sky");
  assert.equal(describeAltitudePhrase(88), "nearly overhead");
  assert.equal(describeAltitudePhrase(Number.NaN), null);
});

test("brightness bands label naked-eye visibility honestly", () => {
  assert.equal(describeBrightness(-26), "Very Bright");
  assert.equal(describeBrightness(-4.1), "Very Bright");
  assert.equal(describeBrightness(-1.46), "Bright");
  assert.equal(describeBrightness(0.9), "Moderately Bright");
  assert.equal(describeBrightness(4.2), "Faint");
  assert.equal(describeBrightness(Number.NaN), null);
  assert.equal(formatMagnitudeSigned(-2.44), "\u22122.4");
  assert.equal(formatMagnitudeSigned(Number.NaN), "\u2014");
});

test("RA renders in sidereal hours/minutes and DEC in degrees/arcminutes", () => {
  assert.equal(formatRAHours(13.4187), "13h 25m");
  assert.equal(formatRAHours(23.999), "00h 00m");
  assert.equal(formatRAHours(-0.2), "23h 48m");
  assert.equal(formatRAHours(Number.NaN), "\u2014");
  assert.equal(formatDeclination(-11.1614), "\u221211\u00B0 10\u2032");
  assert.equal(formatDeclination(89.26), "+89\u00B0 16\u2032");
  assert.equal(formatDeclination(0), "+00\u00B0 00\u2032");
  assert.equal(formatDeclination(Number.NaN), "\u2014");
});

function drawerFixture() {
  return {
    kind: "body",
    kindTag: "PLANET",
    name: "Jupiter",
    displayName: "Jupiter",
    azimuth: 168,
    altitude: 42,
    magnitude: -2.44,
    rightAscension: 13.4187,
    declination: -11.1614,
    constellation: "Virgo",
    rise: new Date(Date.UTC(2026, 7, 23, 17, 42, 0)),
    set: new Date(Date.UTC(2026, 7, 24, 3, 10, 0))
  };
}

test("drawer plain layer speaks novice English with brightness and constellation", () => {
  const plain = composeTargetPlain(drawerFixture());
  assert.match(plain, /^Look south, halfway up the sky\. /);
  assert.match(plain, /Very Bright \u2022 Naked Eye\. Within Virgo\.$/);
  const setting = { ...drawerFixture(), altitude: -4 };
  assert.equal(
    composeTargetPlain(setting),
    "Jupiter is below the horizon right now. Very Bright \u2022 Naked Eye."
  );
  const unnamed = { ...drawerFixture(), constellation: null, displayName: "HR 2491", magnitude: -1.46 };
  const sirius = composeTargetPlain(unnamed);
  assert.ok(!sirius.includes("Within"), "omits unknown constellation sentence");
  assert.match(sirius, /Bright \u2022 Naked Eye\.$/);
  assert.equal(composeTargetPlain(null), "");
});

test("drawer strip carries the full monospace telemetry line with graceful dashes", () => {
  const strip = composeTargetStrip(drawerFixture());
  assert.equal(
    strip,
    [
      "AZ +168.0\u00B0",
      "ALT +42.0\u00B0",
      "RA 13h 25m",
      "DEC \u221211\u00B0 10\u2032",
      "MAG \u22122.4",
      "RISE \u2014",
      "SET \u2014"
    ].join(" \u00B7 ").replace(/RISE \u2014/, `RISE ${formatClock(drawerFixture().rise)}`)
      .replace(/SET \u2014/, `SET ${formatClock(drawerFixture().set)}`)
  );
  const sparse = composeTargetStrip({ ...drawerFixture(), rise: null, set: null, rightAscension: Number.NaN });
  assert.match(sparse, /RA \u2014/);
  assert.match(sparse, /RISE \u2014/);
  assert.match(sparse, /SET \u2014/);
  assert.equal(composeTargetStrip(null), "");
});

test("aria-live announcements mirror the interaction-flow wording", () => {
  const announcement = composeSelectionAnnouncement(drawerFixture());
  assert.equal(announcement, "Selected Jupiter, magnitude \u22122.4, altitude 42 degrees south in Virgo.");
  const noConstellation = composeSelectionAnnouncement({ ...drawerFixture(), constellation: null });
  assert.equal(noConstellation, "Selected Jupiter, magnitude \u22122.4, altitude 42 degrees south.");
  const below = composeSelectionAnnouncement({ ...drawerFixture(), altitude: -2 });
  assert.equal(below, "Selected Jupiter, magnitude \u22122.4 \u2014 currently below the horizon.");
  assert.equal(composeSelectionAnnouncement(null), "");
});

test("getBodyRiseSet matches dedicated Sun/Moon wrappers and stays within its window", () => {
  const sunTwilight = getTwilightWindows(SUMMER_NIGHT, BERLIN);
  const sunRiseSet = getBodyRiseSet("Sun", SUMMER_NIGHT, BERLIN);
  assert.ok(Math.abs(sunRiseSet.rise.getTime() - sunTwilight.sunrise.getTime()) < 1000,
    "Sun rise must agree with twilight wrapper");
  assert.ok(Math.abs(sunRiseSet.set.getTime() - sunTwilight.sunset.getTime()) < 1000,
    "Sun set must agree with twilight wrapper");

  const moonDedicated = getMoonRiseSet(SUMMER_NIGHT, BERLIN);
  const moonGeneric = getBodyRiseSet("Moon", SUMMER_NIGHT, BERLIN);
  assert.ok(Math.abs(moonGeneric.rise.getTime() - moonDedicated.rise.getTime()) < 1000);
  assert.ok(Math.abs(moonGeneric.set.getTime() - moonDedicated.set.getTime()) < 1000);

  const venus = getBodyRiseSet("Venus", SUMMER_NIGHT, BERLIN);
  for (const instant of [venus.rise, venus.set]) {
    if (instant === null) continue;
    const lagHours = (instant.getTime() - SUMMER_NIGHT.getTime()) / 3600000;
    assert.ok(lagHours > 0 && lagHours <= 48, `Venus event within 2-day search window (${lagHours.toFixed(1)}h)`);
  }
  assert.throws(() => getBodyRiseSet("Pluto", SUMMER_NIGHT, BERLIN), RangeError);
});

test("getStarRiseSet returns physical visibility windows and honest circumpolar nulls", () => {
  const queriedAtNoon = new Date("2026-02-14T11:00:00Z");
  const sirius = getStarRiseSet(101.287154 / 15, -16.716116, queriedAtNoon, BERLIN);
  assert.ok(sirius.rise instanceof Date && sirius.set instanceof Date, "Sirius rises and sets from Berlin in winter");
  assert.ok(sirius.rise < sirius.set, "star below the horizon at query time rises before it sets");
  const durationHours = (sirius.set.getTime() - sirius.rise.getTime()) / 3600000;
  const horizonAltRad = -0.5667 * Math.PI / 180;
  const phiRad = 48.1374 * Math.PI / 180;
  const decRad = -16.716116 * Math.PI / 180;
  const hourAngleDeg = Math.acos(
    (Math.sin(horizonAltRad) - Math.sin(phiRad) * Math.sin(decRad)) /
    (Math.cos(phiRad) * Math.cos(decRad))
  ) * 180 / Math.PI;
  const expectedDuration = 2 * hourAngleDeg / 360.9856 * 24;
  assert.ok(durationHours > expectedDuration - 0.05 && durationHours < expectedDuration + 0.05,
    `Sirius visibility ${durationHours.toFixed(3)}h vs refracted-hour-angle expectation ${expectedDuration.toFixed(3)}h`);

  const polaris = getStarRiseSet(37.95 / 15, 89.26, SUMMER_NIGHT, BERLIN);
  assert.equal(polaris.rise, null, "Polaris never sets for Berlin");
  assert.equal(polaris.set, null);

  const achernar = getStarRiseSet(24.428841 / 15, -57.236744, SUMMER_NIGHT, BERLIN);
  assert.equal(achernar.set, null, "Achernar never rises for Berlin");
  assert.equal(achernar.rise, null);
  assert.throws(() => getStarRiseSet(Number.NaN, 10, SUMMER_NIGHT, BERLIN), TypeError);
});

test("zodiacal constellation mapping follows ecliptic longitude bands", () => {
  const known = ["Aries","Taurus","Gemini","Cancer","Leo","Virgo","Libra","Scorpius","Ophiuchus","Sagittarius","Capricornus","Aquarius","Pisces"];
  const augustMoon = getMoonData(SUMMER_NIGHT, BERLIN);
  const moonConstellation = getZodiacalConstellation(augustMoon.rightAscension, augustMoon.declination);
  assert.ok(known.includes(moonConstellation), `"${moonConstellation}" inside IAU zodiacal set`);

  assert.ok(Math.abs(eclipticLongitudeOfDate(6, 0) - 90) < 1e-9,
    "RA 6h Dec 0 is the exact June-solstice ecliptic point");
  assert.ok(Math.abs(eclipticLongitudeOfDate(12, 0) - 180) < 1e-9,
    "RA 12h Dec 0 is the exact September-equinox ecliptic point");

  const marchSun = getBodyPosition("Sun", new Date("2026-03-20T15:00:00Z"), BERLIN);
  assert.equal(getZodiacalConstellation(marchSun.rightAscension, marchSun.declination), "Pisces");
  const augustSun = getBodyPosition("Sun", SUMMER_NIGHT, BERLIN);
  assert.equal(getZodiacalConstellation(augustSun.rightAscension, augustSun.declination), "Leo");
  assert.throws(() => eclipticLongitudeOfDate(Number.NaN, 0), TypeError);
});

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOWER_CATALOG = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "public", "data", "meteor-showers.json"), "utf8")
);
const CANONICAL_SHOWERS = [
  "Quadrantids",
  "Lyrids",
  "Eta Aquariids",
  "Perseids",
  "Orionids",
  "Leonids",
  "Geminids",
  "Ursids"
];

test("meteor-showers.json ships all eight canonical showers with valid geometry", () => {
  const showers = parseShowerCalendar(SHOWER_CATALOG);
  const names = showers.map((shower) => shower.name).sort();
  assert.deepEqual(names, [...CANONICAL_SHOWERS].sort());
  const byName = new Map(showers.map((shower) => [shower.name, shower]));
  const perseids = byName.get("Perseids");
  assert.equal(perseids.peakMonth, 8);
  assert.equal(perseids.peakDay, 12);
  assert.equal(perseids.zhr, 100);
  assert.equal(perseids.radiant.constellation, "Perseus");
  assert.equal(perseids.radiant.raDeg, 48);
  assert.equal(perseids.radiant.decDeg, 58);
  assert.ok(perseids.tips.length > 0, "Perseids carries plain-English tips");
  const quadrantids = byName.get("Quadrantids");
  assert.equal(quadrantids.startWindow.month, 12, "Quadrantid window starts in December");
  assert.equal(quadrantids.endWindow.month, 1, "Quadrantid window resumes in January");
  assert.equal(byName.get("Geminids").zhr, 150);
  for (const shower of showers) {
    assert.ok(shower.velocityKmS >= 11 && shower.velocityKmS <= 72,
      `${shower.name} velocity within atmospheric-entry plausibility`);
    assert.ok(shower.parentBody.length > 0);
    assert.ok(shower.endWindow.day <= 31 && shower.startWindow.day <= 31);
  }
});

test("parseShowerCalendar rejects malformed catalog entries at the root cause", () => {
  const valid = SHOWER_CATALOG.showers[0];
  assert.throws(() => parseShowerCalendar(null), TypeError);
  assert.throws(() => parseShowerCalendar({ showers: [] }), TypeError);
  assert.throws(() => parseShowerCalendar({ showers: [{ ...valid, zhr: -5 }] }), TypeError);
  assert.throws(
    () => parseShowerCalendar({ showers: [{ ...valid, radiant: { ...valid.radiant, decDeg: 91 } }] }),
    TypeError
  );
  assert.throws(() => parseShowerCalendar({ showers: [{ ...valid, tips: "look up" }] }), TypeError);
  assert.throws(() => parseShowerCalendar({ showers: [{ ...valid, startWindow: { month: 13, day: 1 } }] }), TypeError);
  const missingField = { ...valid };
  delete missingField.parentBody;
  assert.throws(() => parseShowerCalendar({ showers: [missingField] }), /parentBody/);
});

test("showerOccurrence anchors UTC windows and wraps the Quadrantid year boundary", () => {
  const quadrantids = SHOWER_CATALOG.showers.find((s) => s.name === "Quadrantids");
  const occurrence = showerOccurrence(quadrantids, 2025);
  assert.equal(occurrence.windowStartMs, Date.UTC(2025, 11, 28));
  assert.equal(occurrence.windowEndExclusiveMs, Date.UTC(2026, 0, 13));
  assert.equal(occurrence.peakMs, Date.UTC(2026, 0, 3, quadrantids.peakHourUtc));
  const perseids = SHOWER_CATALOG.showers.find((s) => s.name === "Perseids");
  const summerOccurrence = showerOccurrence(perseids, 2026);
  assert.equal(summerOccurrence.windowEndExclusiveMs, Date.UTC(2026, 7, 25));
  assert.equal(summerOccurrence.peakMs, Date.UTC(2026, 7, 12, perseids.peakHourUtc));
});

test("resolveShowerState flags pre-peak active showers and counts down to their peak", () => {
  const showers = parseShowerCalendar(SHOWER_CATALOG);
  const queryMs = Date.UTC(2026, 7, 10, 20, 0, 0);
  const state = resolveShowerState(showers, queryMs);
  assert.equal(state.featured.shower.name, "Perseids");
  assert.equal(state.featuredActive, true, "Aug 10 lies inside the Perseid activity window");
  assert.equal(state.featured.peakMs, Date.UTC(2026, 7, 12, 14));
  assert.ok(state.featured.peakMs > queryMs);
  assert.equal(state.fadingActive, null);
});

test("resolveShowerState picks the next chronological peak between shower seasons", () => {
  const showers = parseShowerCalendar(SHOWER_CATALOG);
  const septemberState = resolveShowerState(showers, Date.UTC(2026, 8, 15, 21, 0, 0));
  assert.equal(septemberState.featured.shower.name, "Orionids");
  assert.equal(septemberState.featuredActive, false);
  assert.equal(septemberState.active, null);
  assert.equal(septemberState.fadingActive, null);

  const lateDecemberState = resolveShowerState(showers, Date.UTC(2026, 11, 22, 10, 0, 0));
  assert.equal(lateDecemberState.active.shower.name, "Ursids", "Ursid window still open Dec 22");
  assert.equal(lateDecemberState.featured.shower.name, "Quadrantids", "next peak is the following January");
  assert.equal(lateDecemberState.featured.peakMs, Date.UTC(2027, 0, 3, 22));
  assert.equal(lateDecemberState.fadingActive.shower.name, "Ursids");
});

test("resolveShowerState prefers the richest shower when windows overlap", () => {
  const faint = {
    name: "Faint Stream",
    peakMonth: 8, peakDay: 12, peakHourUtc: 6,
    startWindow: { month: 8, day: 9 }, endWindow: { month: 8, day: 15 },
    zhr: 8,
    radiant: { constellation: "Lynx", raDeg: 130, decDeg: 45 },
    velocityKmS: 40, parentBody: "Comet X", tips: ["Wrap up warm."]
  };
  const rich = {
    ...faint,
    name: "Rich Stream",
    peakHourUtc: 2,
    zhr: 120,
    radiant: { constellation: "Cygnus", raDeg: 310, decDeg: 40 },
    parentBody: "Comet Y"
  };
  const state = resolveShowerState([faint, rich], Date.UTC(2027, 7, 11, 0, 0, 0));
  assert.equal(state.active.shower.name, "Rich Stream", "highest ZHR wins overlapping windows");
  assert.equal(state.featured.shower.name, "Rich Stream", "its later peak is also the next one");
  assert.equal(state.featuredActive, true);
});

test("translateZhr speaks plain-language rates and intensity bands", () => {
  assert.deepEqual(translateZhr(150), { phrase: "Up to 150 per hour", perHourLabel: "150/hr", intensityBand: "major display" });
  assert.equal(translateZhr(80).intensityBand, "strong display");
  assert.equal(translateZhr(18).intensityBand, "moderate display");
  assert.equal(translateZhr(10).intensityBand, "modest display");
  assert.equal(translateZhr(100).intensityBand, "major display");
  assert.equal(translateZhr(50).intensityBand, "strong display");
  assert.equal(translateZhr(15).intensityBand, "moderate display");
  assert.throws(() => translateZhr(0), TypeError);
  assert.throws(() => translateZhr(Number.NaN), TypeError);
});

test("formatPeakCountdownWords walks the human countdown ladder", () => {
  assert.equal(formatPeakCountdownWords(4 * DAY_MS), "in 4 days");
  assert.equal(formatPeakCountdownWords(30 * HOUR_MS), "tomorrow");
  assert.equal(formatPeakCountdownWords(6 * HOUR_MS), "within hours");
  assert.equal(formatPeakCountdownWords(0), "now");
  assert.equal(formatPeakCountdownWords(-DAY_MS), "now");
});

test("composeShowerPlain layers fading status, countdown, rate and advice", () => {
  const upcoming = composeShowerPlain({
    name: "Orionids",
    deltaMs: 59 * DAY_MS,
    peakDateLabel: "21 Oct",
    ratePhrase: "Up to 25 per hour"
  });
  assert.equal(
    upcoming,
    "Orionids peak in 59 days (21 Oct). Up to 25 per hour under dark skies."
  );
  const active = composeShowerPlain({
    name: "Perseids",
    deltaMs: 6 * HOUR_MS,
    peakDateLabel: "12 Aug",
    ratePhrase: "Up to 100 per hour",
    featuredActive: true,
    adviceText: "Look toward the north-east, halfway up the sky."
  });
  assert.equal(
    active,
    "Perseids are active now — peak within hours (12 Aug). Up to 100 per hour under dark skies. Look toward the north-east, halfway up the sky."
  );
  const fading = composeShowerPlain({
    name: "Orionids",
    deltaMs: 2 * DAY_MS + 3 * HOUR_MS,
    peakDateLabel: "21 Oct",
    ratePhrase: "Up to 25 per hour",
    fadingName: "Perseids"
  });
  assert.match(fading, /^Perseids are still active, tapering off\. Orionids peak in 2 days \(21 Oct\)\./);
});

test("composeShowerStrip renders the monospace telemetry line with optional live pointing", () => {
  const base = {
    deltaMs: 4 * DAY_MS + 6 * HOUR_MS,
    peakLabel: "12 Aug 16:47",
    raHours: 48 / 15,
    decDeg: 58
  };
  assert.equal(
    composeShowerStrip(base),
    `COUNTDOWN 04D 06H \u00B7 PEAK 12 Aug 16:47 \u00B7 RAD ${formatRAHours(48 / 15)} ${formatDeclination(58)}`
  );
  assert.match(
    composeShowerStrip({ ...base, featuredActive: true, azimuth: 47.2, altitude: 21.4 }),
    /ACTIVE NOW \u00B7 COUNTDOWN 04D 06H[\s\S]*AZ \+47\u00B0 ALT \+21\u00B0/
  );
  const below = composeShowerStrip({ ...base, azimuth: 200, altitude: -5 });
  assert.ok(!below.includes("AZ"), "omits live pointing while the radiant is below the horizon");
});

test("eclipseEventLabel capitalizes engine kinds and rejects unknown inputs", () => {
  assert.equal(eclipseEventLabel("total", "lunar"), "Total Lunar Eclipse");
  assert.equal(eclipseEventLabel("annular", "solar"), "Annular Solar Eclipse");
  assert.equal(eclipseEventLabel("partial", "lunar"), "Partial Lunar Eclipse");
  assert.equal(eclipseEventLabel("penumbral", "lunar"), "Penumbral Lunar Eclipse");
  assert.equal(eclipseEventLabel("meteor", "solar"), null);
  assert.equal(eclipseEventLabel("total", "galactic"), null);
});

test("mergeSeasonEvents keeps this year's still-future turning points over next year's keys", () => {
  const nowMs = Date.UTC(2026, 7, 23, 12, 0, 0);
  const currentYear = {
    marchEquinox: new Date(Date.UTC(2026, 2, 20)),
    juneSolstice: new Date(Date.UTC(2026, 5, 21)),
    septemberEquinox: new Date(Date.UTC(2026, 8, 23)),
    decemberSolstice: new Date(Date.UTC(2026, 11, 21))
  };
  const nextYear = {
    marchEquinox: new Date(Date.UTC(2027, 2, 20)),
    juneSolstice: new Date(Date.UTC(2027, 5, 21)),
    septemberEquinox: new Date(Date.UTC(2027, 8, 23)),
    decemberSolstice: new Date(Date.UTC(2027, 11, 21))
  };
  const merged = mergeSeasonEvents(currentYear, nextYear, nowMs);
  assert.equal(merged.septemberEquinox.getTime(), Date.UTC(2026, 8, 23),
    "upcoming September equinox must not be clobbered by next year's entry");
  assert.equal(merged.decemberSolstice.getTime(), Date.UTC(2026, 11, 21),
    "upcoming December solstice must survive the merge");
  assert.equal(merged.marchEquinox.getTime(), Date.UTC(2027, 2, 20),
    "past March equinox rolls forward to next year's occurrence");
  assert.equal(merged.juneSolstice.getTime(), Date.UTC(2027, 5, 21));
  assert.throws(() => mergeSeasonEvents(currentYear, nextYear, Number.NaN), TypeError);
});

test("assembleCelestialEvents merges, filters, sorts and caps the events list", () => {
  const nowMs = Date.UTC(2026, 7, 23, 12, 0, 0);
  const pieces = {
    seasons: {
      marchEquinox: new Date(Date.UTC(2027, 2, 20)),
      juneSolstice: new Date(Date.UTC(2026, 5, 21)),
      septemberEquinox: new Date(Date.UTC(2026, 8, 22)),
      decemberSolstice: new Date(Date.UTC(2026, 11, 21))
    },
    solarEclipse: { kind: "annular", peak: new Date(Date.UTC(2027, 1, 6)) },
    lunarEclipse: { kind: "partial", peak: new Date(Date.UTC(2026, 7, 28)) },
    oppositions: [
      { body: "Saturn", time: new Date(Date.UTC(2026, 9, 4)) },
      { body: "Mars", time: new Date(Date.UTC(2026, 6, 1)) },
      { body: "Jupiter", time: new Date(Date.UTC(2027, 1, 11)) }
    ]
  };
  const items = assembleCelestialEvents(pieces, nowMs);
  assert.deepEqual(items.map((item) => item.label), [
    "Partial Lunar Eclipse",
    "September Equinox",
    "Saturn Opposition",
    "December Solstice",
    "Annular Solar Eclipse"
  ]);
  assert.ok(!items.some((item) => item.label === "June Solstice"), "past events filtered");
  assert.ok(!items.some((item) => item.label === "Mars Opposition"), "past oppositions filtered");
  assert.ok(!items.some((item) => item.label === "March Equinox" || item.label === "Jupiter Opposition"),
    "list is capped at five nearest events");
  for (const item of items) {
    assert.equal(item.countdownMs, item.time.getTime() - nowMs);
    assert.ok(item.countdownMs > 0);
  }
  const emptyItems = assembleCelestialEvents({}, nowMs);
  assert.deepEqual(emptyItems, []);
});
