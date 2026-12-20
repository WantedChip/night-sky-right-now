import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  classifyOpticalAid,
  EXTENDED_BODIES,
  getConstellationFor,
  getExtendedVisibleBodies,
  getJupiterMoons,
  getObserver,
  getSolarElongation
} from "../public/lib/astro.js";
import {
  getLocalSolarEclipse,
  getNextLunarApsis,
  getNextMaxElongation
} from "../public/lib/events.js";
import {
  composeDewSeeingLine,
  estimateDewPointSpread,
  estimateSeeingFromJetStream
} from "../public/lib/skyclarity.js";
import {
  findBestObservingWindow,
  loadBortleClass,
  sanitizeBortleClass,
  saveBortleClass
} from "../public/lib/stargazescore.js";
import {
  parseSolarWindMag,
  parseSolarWindPlasma
} from "../public/lib/aurora.js";
import {
  HST_SATID,
  SATELLITE_FLEET,
  subsolarPoint
} from "../public/lib/satellites.js";
import {
  buildIcsCalendarEvent,
  buildShareUrl,
  parseShareParams
} from "../public/lib/export.js";
import {
  applyDeclination,
  computeMagneticDeclination
} from "../public/lib/wmm.js";

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test("dsos.json ships curated Messier and bright southern deep-sky objects", () => {
  const payload = JSON.parse(fs.readFileSync(path.join(rootDir, "public", "data", "dsos.json"), "utf8"));
  assert.ok(Array.isArray(payload.objects) && payload.objects.length >= 35);
  const ids = new Set(payload.objects.map((o) => o.id));
  for (const id of ["M31", "M42", "M45", "M13", "M57", "NGC5139"]) {
    assert.ok(ids.has(id), `expected ${id} in dsos.json`);
  }
  for (const obj of payload.objects) {
    assert.ok(Number.isFinite(obj.ra) && obj.ra >= 0 && obj.ra <= 24);
    assert.ok(Number.isFinite(obj.dec) && obj.dec >= -90 && obj.dec <= 90);
    assert.ok(["galaxy", "nebula", "globular", "open"].includes(obj.type));
  }
});

test("astro.js supports Uranus/Neptune, 88 constellations, Jupiter moons, elongation and optical aid", () => {
  assert.ok(EXTENDED_BODIES.includes("Uranus") && EXTENDED_BODIES.includes("Neptune"));
  const date = new Date("2026-12-20T22:00:00Z");
  const obs = getObserver(48.137, 11.575, 520);
  const visible = getExtendedVisibleBodies(date, obs);
  assert.ok(Array.isArray(visible) && visible.length >= 1);
  assert.equal(getConstellationFor(5.588, -5.391)?.name, "Orion");
  const moons = getJupiterMoons(date);
  assert.equal(moons.length, 4);
  assert.ok(Number.isFinite(getSolarElongation("Venus", date)));

  assert.equal(classifyOpticalAid({ body: "Sun", magnitude: -26.7 }).tier, "filter");
  assert.equal(classifyOpticalAid({ body: "Mercury", magnitude: -0.5, elongationDeg: 5 }).tier, "glare");
  assert.equal(classifyOpticalAid({ body: "Jupiter", magnitude: -2.2, bortleClass: 5, sunAltitudeDeg: -20 }).tier, "naked");
  assert.equal(classifyOpticalAid({ body: "Uranus", magnitude: 5.7, bortleClass: 6, sunAltitudeDeg: -20 }).tier, "binoculars");
  assert.equal(classifyOpticalAid({ body: "Neptune", magnitude: 7.8, bortleClass: 6, sunAltitudeDeg: -20 }).tier, "telescope");
});

test("events.js computes local solar eclipses, lunar apsis and max elongations", () => {
  const date = new Date("2026-12-20T00:00:00Z");
  const obs = getObserver(48.137, 11.575, 520);
  const eclipse = getLocalSolarEclipse(date, obs);
  assert.ok(eclipse && eclipse.peak instanceof Date);
  const apsis = getNextLunarApsis(date);
  assert.ok(apsis && (apsis.kind === "perigee" || apsis.kind === "apogee"));
  const elong = getNextMaxElongation("Mercury", date);
  assert.ok(elong && elong.time instanceof Date && elong.elongationDeg > 15);
});

test("skyclarity.js computes dew-point spread and jet-stream seeing estimate", () => {
  assert.deepEqual(estimateDewPointSpread({ temperatureC: 10, dewPointC: 8.8 }), { spreadC: 1.2, risk: "severe" });
  assert.deepEqual(estimateSeeingFromJetStream(40, 10), { rating: 5, label: "Excellent" });
  assert.deepEqual(estimateSeeingFromJetStream(40, 35), { rating: 4, label: "Good" });
  const line = composeDewSeeingLine({ temperatureC: 12, dewPointC: 6, jetStreamKmh: 75, windSpeedKmh: 12, precipProbPct: 5 });
  assert.match(line, /DEW SPREAD 6\.0°C/);
  assert.match(line, /EST\. SEEING 4\/5 GOOD/);
});

test("stargazescore.js persists Bortle class and computes best observing window tonight", () => {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  assert.equal(sanitizeBortleClass(12), 5);
  assert.equal(saveBortleClass(2, storage), 2);
  assert.equal(loadBortleClass(storage), 2);
  const obs = getObserver(48.137, 11.575, 520);
  const start = Date.UTC(2026, 11, 20, 18, 0);
  const end = Date.UTC(2026, 11, 21, 5, 0);
  const best = findBestObservingWindow(null, start, end, obs, 3);
  assert.ok(best && best.start < best.end && best.score >= 0 && best.score <= 100);
});

test("aurora.js parses NOAA RTSW solar wind mag and plasma feeds", () => {
  const mag = parseSolarWindMag([{ time_tag: "2026-12-20 12:00:00", bz_gsm: "-7.4", bt: "11.2" }]);
  assert.equal(mag.bzGsm, -7.4);
  assert.equal(mag.bt, 11.2);
  const plasma = parseSolarWindPlasma([{ time_tag: "2026-12-20 12:00:00", proton_speed: "540.3", proton_density: "6.1" }]);
  assert.equal(plasma.speedKms, 540);
  assert.equal(plasma.density, 6.1);
});

test("satellites.js tracks Hubble (HST) and computes valid subsolar point", () => {
  assert.equal(HST_SATID, 20580);
  assert.ok(SATELLITE_FLEET.some((f) => f.key === "hst"));
  const sub = subsolarPoint(new Date("2026-12-21T12:00:00Z"));
  assert.ok(sub && Math.abs(sub.latDeg + 23.4) < 1.5, "December solstice subsolar lat near -23.4");
});

test("export.js builds valid RFC 5545 .ics events and safe share URLs", () => {
  const ics = buildIcsCalendarEvent({
    title: "ISS Flyover, Bright",
    description: "Peak 62 deg",
    startDate: new Date("2026-12-21T19:00:00Z"),
    endDate: new Date("2026-12-21T19:06:00Z")
  });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:ISS Flyover\\, Bright/);
  assert.match(ics, /DTSTART:20261221T190000Z/);
  const url = buildShareUrl({ baseUrl: "https://nightsky.example/", lat: 48.1372, lon: 11.5755, timeMs: 1700000000000, target: "Jupiter", scotopic: true });
  const parsed = parseShareParams(new URL(url).search);
  assert.deepEqual(parsed, { lat: 48.1372, lon: 11.5755, timeMs: 1700000000000, target: "Jupiter", scotopic: true });
});

test("wmm.js estimates offline WMM-2025 declination and normalizes headings", () => {
  assert.ok(computeMagneticDeclination(40.7, -74.0, new Date("2026-12-20")) < -5);
  assert.ok(computeMagneticDeclination(48.1, 11.6, new Date("2026-12-20")) > 0);
  assert.equal(applyDeclination(355, 10), 5);
  assert.equal(applyDeclination(3, -10), 353);
});
