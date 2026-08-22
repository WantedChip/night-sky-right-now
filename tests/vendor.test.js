import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(rootDir, 'public');
const vendorDir = path.join(publicDir, 'lib', 'vendor');

const ISS_TLE_LINE1 =
  '1 25544U 98067A   26234.50053383  .00009133  00000+0  17025-3 0  9997';
const ISS_TLE_LINE2 =
  '2 25544  51.6331 331.8814 0007668  72.6488 287.5339 15.49570248582031';

test('vendor directory ships both self-hosted ES module libraries', () => {
  for (const file of ['astronomy-engine.js', 'satellite.js']) {
    const info = statSync(path.join(vendorDir, file));
    assert.ok(info.isFile(), `public/lib/vendor/${file} must exist as a file`);
  }
});

test('astronomy-engine.js imports natively and exposes the ephemeris API', async () => {
  const Astronomy = await import(
    new URL('../public/lib/vendor/astronomy-engine.js', import.meta.url).href
  );

  for (const name of [
    'Body', 'Observer', 'Equator', 'Horizon', 'SiderealTime',
    'MoonPhase', 'SearchRiseSet', 'MakeTime'
  ]) {
    assert.ok(Astronomy[name], `astronomy-engine must export "${name}"`);
  }

  // --- Basic math sanity: Sun position over Berlin at June solstice noon ---
  const observer = new Astronomy.Observer(52.52, 13.405, 43);
  const date = new Date('2026-06-21T12:00:00Z');

  const equatorial = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
  assert.ok(Number.isFinite(equatorial.ra), 'right ascension must be finite');
  assert.ok(Number.isFinite(equatorial.dec), 'declination must be finite');
  assert.ok(
    Math.abs(equatorial.dec - 23.44) < 0.5,
    `Sun declination near solstice should be ~+23.44deg, got ${equatorial.dec}`
  );

  const horizontal = Astronomy.Horizon(date, observer, equatorial.ra, equatorial.dec, 'normal');
  assert.ok(horizontal.altitude > 50 && horizontal.altitude < 70,
    `Berlin solstice noon Sun altitude should be ~61deg, got ${horizontal.altitude}`);
  assert.ok(horizontal.azimuth >= 0 && horizontal.azimuth < 360,
    `azimuth must be normalized [0,360), got ${horizontal.azimuth}`);

  // --- Sunrise search within a bounded window ---
  const start = Astronomy.MakeTime(new Date('2026-06-20T00:00:00Z'));
  const sunrise = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, +1, start, 2);
  assert.ok(sunrise, 'sunrise must be found within 2 days');
  const sunriseMs = sunrise.date.getTime();
  const windowStart = Date.UTC(2026, 5, 19);
  const windowEnd = Date.UTC(2026, 5, 23);
  assert.ok(sunriseMs > windowStart && sunriseMs < windowEnd,
    `sunrise should fall inside Jun 19-23 2026 window, got ${sunrise.date.toISOString()}`);

  // --- Moon phase angle bounds ---
  const phase = Astronomy.MoonPhase(new Date('2026-01-01T00:00:00Z'));
  assert.ok(phase >= 0 && phase < 360, `moon phase elongation must be [0,360), got ${phase}`);
});

test('satellite.js imports natively and propagates an ISS TLE via SGP4', async () => {
  const satellite = await import(
    new URL('../public/lib/vendor/satellite.js', import.meta.url).href
  );

  for (const name of [
    'twoline2satrec', 'propagate', 'gstime',
    'eciToGeodetic', 'degreesLat', 'degreesLong', 'jday'
  ]) {
    assert.ok(satellite[name], `satellite.js must export "${name}"`);
  }

  const satrec = satellite.twoline2satrec(ISS_TLE_LINE1, ISS_TLE_LINE2);
  assert.ok(satrec, 'twoline2satrec must produce a satrec record');
  assert.equal(satrec.error, 0, `TLE initialization must succeed (error=${satrec.error})`);

  // Propagate exactly at the TLE epoch (derived from its Julian date) so the
  // fixture stays accurate regardless of when the suite runs.
  assert.ok(Number.isFinite(satrec.jdsatepoch), 'satrec must carry a Julian epoch');
  const epochDate = new Date((satrec.jdsatepoch - 2440587.5) * 86400000);

  const pv = satellite.propagate(satrec, epochDate);
  assert.ok(pv && pv.position, 'propagation at TLE epoch must yield a position');

  const radius = Math.hypot(pv.position.x, pv.position.y, pv.position.z);
  assert.ok(radius > 6500 && radius < 7500,
    `ISS geocentric radius should be ~6800-7000km, got ${radius.toFixed(1)}km`);

  const speed = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
  assert.ok(speed > 6.5 && speed < 9,
    `orbital speed should be ~7.66km/s, got ${speed.toFixed(3)}km/s`);

  const gmst = satellite.gstime(epochDate);
  assert.ok(gmst >= 0 && gmst < 2 * Math.PI,
    `Greenwich sidereal time must be [0,2pi), got ${gmst}`);

  const geo = satellite.eciToGeodetic(pv.position, gmst);
  const latDeg = satellite.degreesLat(geo.latitude);
  const lonDeg = satellite.degreesLong(geo.longitude);
  assert.ok(latDeg >= -90 && latDeg <= 90, `latitude must be [-90,90], got ${latDeg}`);
  assert.ok(lonDeg >= -180 && lonDeg <= 180, `longitude must be [-180,180], got ${lonDeg}`);
  assert.ok(Math.abs(latDeg) <= 52.2,
    `ISS inclination 51.63deg bounds latitude, got ${latDeg.toFixed(2)}deg`);
  assert.ok(geo.height > 350 && geo.height < 550,
    `ISS altitude should be ~400-450km, got ${geo.height.toFixed(1)}km`);
});

test('vendor modules are pure ES modules (no CommonJS residue)', async () => {
  for (const file of ['astronomy-engine.js', 'satellite.js']) {
    const source = await readFile(path.join(vendorDir, file), 'utf8');
    assert.match(source, /(^|\n)\s*export\s/m, `${file} must contain export statements`);
    assert.doesNotMatch(source, /\bmodule\.exports\b/, `${file} must not use module.exports`);
    assert.doesNotMatch(source, /\brequire\s*\(/, `${file} must not call require()`);
    assert.ok(source.length > 50_000, `${file} looks implausibly small for a full library build`);
  }
});

test('no CDN scripts or third-party asset links exist anywhere under public/', async () => {
  const cdnPattern =
    /(unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|ajax\.googleapis\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|api\.fontshare\.com|cdn\.fontshare\.com)/i;

  const textExtensions = new Set(['.html', '.css', '.js', '.json', '.svg', '.webmanifest']);
  const offenders = [];

  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (textExtensions.has(path.extname(entry.name).toLowerCase())) {
        const source = await readFile(full, 'utf8');
        const line = source.split('\n').findIndex((l) => cdnPattern.test(l));
        if (line !== -1) offenders.push(`${path.relative(rootDir, full)}:${line + 1}`);
      }
    }
  }

  await walk(publicDir);
  assert.deepEqual(offenders, [],
    'CDN references found (all assets must be self-hosted): ' + offenders.join(', '));
});
