import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skyviewUrl = pathToFileURL(path.join(ROOT, 'public', 'lib', 'skyview.js')).href;
const vendorUrl = pathToFileURL(path.join(ROOT, 'public', 'lib', 'vendor', 'astronomy-engine.js')).href;

const { normalizeBearing, projectHorizontal, starRadius, starAlpha, equatorialToHorizontal, createSkyView }
  = await import(skyviewUrl);
const { Observer, MakeTime, VectorFromSphere, Rotation_EQJ_HOR, RotateVector, HorizonFromVector }
  = await import(vendorUrl);

const CX = 400;
const CY = 300;
const R = 250;
const EPS = 1e-9;

function assertPointClose(actual, expectedX, expectedY, tolerance = 1e-6) {
  assert.ok(Math.abs(actual.x - expectedX) < tolerance,
    `x ${actual.x} != ${expectedX}`);
  assert.ok(Math.abs(actual.y - expectedY) < tolerance,
    `y ${actual.y} != ${expectedY}`);
}

describe('planisphere projection math', () => {
  it('places the four cardinal azimuths at the correct screen edges', () => {
    assertPointClose(projectHorizontal(0, 0, CX, CY, R, 0), CX, CY - R);
    assertPointClose(projectHorizontal(90, 0, CX, CY, R, 0), CX + R, CY);
    assertPointClose(projectHorizontal(180, 0, CX, CY, R, 0), CX, CY + R);
    assertPointClose(projectHorizontal(270, 0, CX, CY, R, 0), CX - R, CY);
  });

  it('collapses the zenith to the chart center and scales altitude linearly', () => {
    assertPointClose(projectHorizontal(123, 90, CX, CY, R, 0), CX, CY);
    const point = projectHorizontal(0, 30, CX, CY, R, 0);
    assert.ok(Math.abs((point.y - (CY - R * 60 / 90))) < EPS);
    assert.ok(Math.abs(point.x - CX) < EPS);
  });

  it('rotates the whole graticule counter-clockwise with positive heading', () => {
    assertPointClose(projectHorizontal(45, 0, CX, CY, R, 90), CX - R * Math.SQRT1_2, CY - R * Math.SQRT1_2);
    assertPointClose(projectHorizontal(90, 0, CX, CY, R, 90), CX, CY - R);
  });

  it('maps below-horizon altitudes beyond the horizon ring for clipping', () => {
    const point = projectHorizontal(0, -30, CX, CY, R, 0);
    assert.ok(Math.abs(point.y - (CY - R * 120 / 90)) < EPS);
  });
});

describe('star visual scaling rules', () => {
  it('follows the phase formula r = max(1, 3.5 - 0.5 * mag)', () => {
    assert.ok(Math.abs(starRadius(-1.46) - 4.23) < EPS);
    assert.ok(Math.abs(starRadius(0.5) - 3.25) < EPS);
    assert.ok(Math.abs(starRadius(4.5) - 1.25) < EPS);
    assert.equal(starRadius(9), 1);
    assert.equal(starRadius(Number.NaN), 1);
  });

  it('keeps brightness alpha monotonic and clamped inside [0.22, 1]', () => {
    assert.equal(starAlpha(-1.46), 1);
    const faint = starAlpha(4.5);
    const fainter = starAlpha(8);
    assert.ok(faint > fainter);
    assert.equal(fainter, 0.22);
    for (let mag = -2; mag <= 6; mag += 0.5) {
      const alpha = starAlpha(mag);
      assert.ok(alpha >= 0.22 && alpha <= 1, `alpha out of range at mag ${mag}`);
    }
  });
});

describe('bearing normalization', () => {
  it('wraps arbitrary angles into [0, 360)', () => {
    assert.equal(normalizeBearing(-90), 270);
    assert.equal(normalizeBearing(450), 90);
    assert.equal(normalizeBearing(720), 0);
    assert.equal(normalizeBearing(359.999), 359.999);
    assert.equal(normalizeBearing(Number.NaN), 0);
  });
});

function referenceHorizontal(raDeg, decDeg, date, observer) {
  const time = MakeTime(date);
  const vector = VectorFromSphere({ lat: decDeg, lon: raDeg, dist: 1 }, time);
  return HorizonFromVector(RotateVector(Rotation_EQJ_HOR(time, observer), vector), null);
}

describe('equatorial J2000 to horizontal transform', () => {
  const cases = [
    { site: new Observer(48.1374, 11.5755, 100), when: new Date('2026-08-23T21:00:00Z') },
    { site: new Observer(-33.8688, 151.2093, 20), when: new Date('2026-02-14T03:30:00Z') },
    { site: new Observer(40.7128, -74.006, 10), when: new Date('2026-11-05T18:45:00Z') }
  ];
  const j2000Fixtures = [
    { name: 'Sirius', ra: 101.287154, dec: -16.716116 },
    { name: 'Vega', ra: 279.234735, dec: 38.783691 },
    { name: 'Betelgeuse', ra: 88.792939, dec: 7.407064 },
    { name: 'Rigil Kentaurus', ra: 219.900859, dec: -60.835379 }
  ];

  it('matches astronomy-engine rotation primitives within a microdegree', () => {
    let worst = 0;
    for (const { site, when } of cases) {
      for (const star of j2000Fixtures) {
        const mine = equatorialToHorizontal(star.ra, star.dec, when, site);
        const reference = referenceHorizontal(star.ra, star.dec, when, site);
        const dAlt = Math.abs(mine.altitude - reference.lat);
        const dAz = Math.abs(((mine.azimuth - reference.lon + 540) % 360) - 180);
        worst = Math.max(worst, dAlt, dAz);
        assert.ok(dAlt < 1e-6 && dAz < 1e-6,
          `${star.name} diverged: dAlt=${dAlt} dAz=${dAz}`);
      }
    }
    assert.ok(worst >= 0);
  });

  it('puts Polaris near the north celestial altitude for the observer latitude', () => {
    const berlin = new Observer(48.1374, 11.5755, 0);
    const polaris = equatorialToHorizontal(37.95, 89.26, new Date('2026-08-23T21:00:00Z'), berlin);
    assert.ok(Math.abs(polaris.altitude - 48.1374) < 1.2,
      `Polaris altitude ${polaris.altitude} too far from latitude`);
    const azDelta = Math.min(polaris.azimuth, 360 - polaris.azimuth);
    assert.ok(azDelta < 2, `Polaris azimuth ${polaris.azimuth} not near north`);
  });

  it('transforms the full catalog quickly and keeps coordinates in physical bounds', async () => {
    const catalog = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'public', 'data', 'stars.json'), 'utf8'));
    assert.equal(catalog.fields.join(','), 'id,name,bayer,ra,dec,mag');
    const berlin = new Observer(48.1374, 11.5755, 0);
    const when = new Date('2026-08-23T21:00:00Z');
    const startedAt = performance.now();
    let aboveHorizon = 0;
    for (const row of catalog.stars) {
      const horizontal = equatorialToHorizontal(row[3], row[4], when, berlin);
      assert.ok(horizontal.altitude >= -90 && horizontal.altitude <= 90,
        `declination/altitude out of bounds for id ${row[0]}`);
      assert.ok(horizontal.azimuth >= 0 && horizontal.azimuth < 360,
        `azimuth out of range for id ${row[0]}`);
      if (horizontal.altitude > 0) aboveHorizon++;
    }
    const elapsed = performance.now() - startedAt;
    assert.ok(elapsed < 1000, `catalog transform took ${elapsed.toFixed(0)}ms`);
    assert.ok(aboveHorizon > catalog.stars.length / 4 && aboveHorizon < catalog.stars.length * 3 / 4,
      `implausible visible count ${aboveHorizon}/${catalog.stars.length}`);
  });
});

describe('module surface', () => {
  it('exports a DOM-safe factory without touching document at import time', () => {
    assert.equal(typeof createSkyView, 'function');
    assert.throws(() => createSkyView(null), TypeError);
    assert.throws(() => createSkyView({}), TypeError);
  });
});
