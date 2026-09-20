import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skyviewUrl = pathToFileURL(path.join(ROOT, 'public', 'lib', 'skyview.js')).href;
const vendorUrl = pathToFileURL(path.join(ROOT, 'public', 'lib', 'vendor', 'astronomy-engine.js')).href;

const { normalizeBearing, projectHorizontal, starRadius, starAlpha, equatorialToHorizontal, illuminatedFraction, brightLimbUnitVector, linkConstellationStars, createSkyView, springEase, pickTapTarget, pickTargetLock, angularSeparationDeg, composeTargetLockTag, validateCompassPose, validateRadiantMarker, validatePassTrack, SKYVIEW_STATUS, TAP_PROXIMITY_RADIUS_PX, TOUCH_SLOP_PX, RETICLE_ANIMATION_MS, TARGET_LOCK_RADIUS_DEG }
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

describe('tap-to-identify interaction constants', () => {
  it('pins the persona-mandated hitbox, touch-slop and reticle timing values', () => {
    assert.equal(TAP_PROXIMITY_RADIUS_PX, 32);
    assert.equal(TOUCH_SLOP_PX, 10);
    assert.equal(RETICLE_ANIMATION_MS, 350);
    assert.equal(TARGET_LOCK_RADIUS_DEG, 15);
  });
});

describe('angular separation for proximity target snapping', () => {
  it('measures great-circle separation between horizontal directions', () => {
    assert.ok(Math.abs(angularSeparationDeg(123, 45, 123 + 720, 45)) < EPS);
    assert.ok(Math.abs(angularSeparationDeg(0, 0, 90, 0) - 90) < EPS);
    assert.ok(Math.abs(angularSeparationDeg(0, 30, 180, 30) - 120) < EPS);
    const wrapped = angularSeparationDeg(-90, 10, 270, 10);
    assert.ok(wrapped !== null && Math.abs(wrapped) < 1e-6,
      `wrapped azimuths must not leak into the separation (${wrapped})`);
    const ab = angularSeparationDeg(20, 10, 200, -30);
    const ba = angularSeparationDeg(200, -30, 20, 10);
    assert.ok(Math.abs(ab - ba) < EPS, 'separation must be symmetric');
    assert.equal(angularSeparationDeg(Number.NaN, 0, 0, 0), null);
    assert.equal(angularSeparationDeg(0, Number.POSITIVE_INFINITY, 0, 0), null);
  });

  it('keeps separations inside [0, 180] across the full sky', () => {
    for (let az = 0; az < 360; az += 37) {
      for (const alt of [-80, -40, 0, 40, 80]) {
        const sep = angularSeparationDeg(az, alt, az + 179.5, -alt);
        assert.ok(sep >= 0 && sep <= 180.0000001, `separation ${sep} out of range`);
      }
    }
  });
});

describe('target-lock candidate selection', () => {
  const boresight = { az: 200, alt: 35 };
  const candidates = [
    { kind: 'body', name: 'Venus', azimuth: 214, altitude: 41, magnitude: -3.9 },
    { kind: 'body', name: 'Saturn', azimuth: 206, altitude: 38, magnitude: 0.6 },
    { kind: 'star', index: 7, name: 'SIRIUS', azimuth: 260, altitude: 20, magnitude: -1.46 },
    { kind: 'star', index: 9, name: 'FAINT', azimuth: 211, altitude: 47, magnitude: 4.4 }
  ];

  it('locks the candidate nearest the pointing vector within 15 degrees', () => {
    const lock = pickTargetLock(candidates, boresight.az, boresight.alt);
    assert.ok(lock);
    assert.equal(lock.name, 'Saturn');
  });

  it('rejects every candidate beyond the 15 degree snap radius', () => {
    assert.equal(pickTargetLock(candidates, 300, 70), null);
    assert.equal(
      pickTargetLock([{ kind: 'body', name: 'Mars', azimuth: 216, altitude: 51, magnitude: 1 }], 200, 35),
      null
    );
  });

  it('never locks bodies below the horizon fade band', () => {
    const setting = [{ kind: 'body', name: 'Moon', azimuth: 200, altitude: -2, magnitude: -10 }];
    assert.equal(pickTargetLock(setting, boresight.az, 13), null);
    const justUp = [{ kind: 'body', name: 'Moon', azimuth: 200, altitude: 3, magnitude: -10 }];
    assert.ok(pickTargetLock(justUp, 200, 15));
  });

  it('breaks equal-separation ties toward the brighter magnitude', () => {
    const tied = [
      { kind: 'star', index: 1, name: 'A', azimuth: 207.5, altitude: 42.5, magnitude: 2.0 },
      { kind: 'star', index: 2, name: 'B', azimuth: 192.5, altitude: 42.5, magnitude: 1.0 }
    ];
    assert.equal(pickTargetLock(tied, boresight.az, boresight.alt).name, 'B');
  });

  it('honors a custom snap radius and guards malformed input', () => {
    assert.equal(pickTargetLock(candidates, boresight.az, boresight.alt, 5), null);
    const tight = pickTargetLock(candidates, boresight.az, boresight.alt, 8);
    assert.equal(tight.name, 'Saturn');
    assert.equal(pickTargetLock(null, 0, 0), null);
    assert.equal(pickTargetLock([], boresight.az, boresight.alt), null);
    assert.equal(pickTargetLock(candidates, Number.NaN, boresight.alt), null);
    assert.equal(pickTargetLock(candidates, boresight.az, Number.NaN), null);
    assert.equal(pickTargetLock(candidates, boresight.az, boresight.alt, 0), null);
    assert.equal(pickTargetLock(candidates, boresight.az, boresight.alt, Number.NaN), null);
    assert.equal(
      pickTargetLock([{ azimuth: Number.NaN, altitude: 0, magnitude: 1 }], 0, 0),
      null
    );
    assert.equal(
      pickTargetLock([{ azimuth: 0, altitude: 0, magnitude: Number.NaN }], 0, 0),
      null
    );
  });

  it('uses the phase-pinned 15 degree default radius inclusively', () => {
    const edge = [{ kind: 'body', name: 'Jupiter', azimuth: 200, altitude: 50, magnitude: -2.4 }];
    assert.ok(pickTargetLock(edge, 200, 35), 'a body exactly on the snap radius must lock');
    const beyond = [{ kind: 'body', name: 'Jupiter', azimuth: 200, altitude: 50.001, magnitude: -2.4 }];
    assert.equal(pickTargetLock(beyond, 200, 35), null);
  });
});

describe('target-lock HUD tag composition', () => {
  it('renders the phase-exact augmented tag with a brightness phrase', () => {
    assert.equal(
      composeTargetLockTag('Jupiter', -2.4),
      '\u{1F3AF} TARGET LOCKED: JUPITER \u2014 Very Bright in View'
    );
    assert.equal(
      composeTargetLockTag('jupiter', -0.5),
      '\u{1F3AF} TARGET LOCKED: JUPITER \u2014 Bright in View'
    );
    assert.equal(
      composeTargetLockTag('Uranus', 2.4),
      '\u{1F3AF} TARGET LOCKED: URANUS \u2014 Moderately Bright in View'
    );
    assert.equal(
      composeTargetLockTag('HR 2491', 4.1),
      '\u{1F3AF} TARGET LOCKED: HR 2491 \u2014 Faint in View'
    );
  });

  it('degrades honestly without a magnitude and rejects empty names', () => {
    assert.equal(composeTargetLockTag('Sirius'), '\u{1F3AF} TARGET LOCKED: SIRIUS');
    assert.equal(composeTargetLockTag('Sirius', Number.NaN), '\u{1F3AF} TARGET LOCKED: SIRIUS');
    assert.equal(composeTargetLockTag('   '), '');
    assert.equal(composeTargetLockTag(''), '');
  });
});

describe('compass pose validation', () => {
  it('passes null through for clean exits and clamps pitch to the horizon band', () => {
    assert.equal(validateCompassPose(null), null);
    assert.equal(validateCompassPose(undefined), null);
    assert.deepEqual(validateCompassPose({ pitchDeg: 32.5, rollDeg: -12 }), { pitchDeg: 32.5, rollDeg: -12 });
    assert.deepEqual(validateCompassPose({ pitchDeg: 120, rollDeg: 190 }), { pitchDeg: 90, rollDeg: -170 });
    assert.deepEqual(validateCompassPose({ pitchDeg: -95, rollDeg: -190 }), { pitchDeg: -90, rollDeg: 170 });
    assert.deepEqual(validateCompassPose({ pitchDeg: "45", rollDeg: "360" }), { pitchDeg: 45, rollDeg: 0 });
  });

  it('rejects malformed poses with typed errors', () => {
    assert.throws(() => validateCompassPose('level'), TypeError);
    assert.throws(() => validateCompassPose([]), TypeError);
    assert.throws(() => validateCompassPose({}), TypeError);
    assert.throws(() => validateCompassPose({ pitchDeg: Number.NaN, rollDeg: 0 }), TypeError);
    assert.throws(() => validateCompassPose({ pitchDeg: 10, rollDeg: Number.NaN }), TypeError);
  });
});

describe('reticle spring easing', () => {
  it('anchors exactly at both ends of the animation', () => {
    assert.equal(springEase(0), 0);
    assert.equal(springEase(1), 1);
    assert.equal(springEase(-0.5), 0);
    assert.equal(springEase(1.5), 1);
    assert.equal(springEase(Number.NaN), 0);
  });

  it('overshoots past 1.0 mid-flight then settles, per the mechanical spring curve', () => {
    let peak = -Infinity;
    for (let p = 0; p <= 1; p += 0.005) {
      peak = Math.max(peak, springEase(p));
    }
    assert.ok(peak > 1.05 && peak < 1.3, `spring peak ${peak.toFixed(3)} outside overshoot band`);
    const late = springEase(0.92);
    assert.ok(late > 0.98 && late < 1.02, `late-flight value ${late.toFixed(3)} not settling on target`);
  });

  it('is monotonic rising to the overshoot peak, then monotonic settling back to 1', () => {
    let previous = -Infinity;
    for (let p = 0; p <= 0.55; p += 0.01) {
      const value = springEase(p);
      assert.ok(value >= previous, `pre-peak easing regressed at progress ${p}`);
      previous = value;
    }
    let settled = Infinity;
    for (let p = 0.62; p <= 1; p += 0.01) {
      const value = springEase(p);
      assert.ok(value <= settled, `settle phase increased at progress ${p}`);
      assert.ok(value > 1, 'settle phase stays above the target until the final frame');
      settled = value;
    }
    assert.equal(springEase(1), 1);
  });
});

describe('64px proximity tap targeting', () => {
  const candidates = [
    { kind: 'star', index: 1, x: CX + 20, y: CY, magnitude: 2.9 },
    { kind: 'body', name: 'Mars', x: CX + 26, y: CY, magnitude: -1.0 },
    { kind: 'star', index: 2, x: CX + 31, y: CY, magnitude: 4.4 }
  ];

  it('locks the brightest body inside the 32px radius even when a dimmer one is nearer', () => {
    const picked = pickTapTarget(candidates, CX, CY);
    assert.ok(picked);
    assert.equal(picked.name, 'Mars');
  });

  it('rejects every candidate beyond the proximity radius', () => {
    const far = [{ kind: 'star', index: 5, x: CX + 33, y: CY, magnitude: -8 }];
    assert.equal(pickTapTarget(far, CX, CY), null);
    assert.equal(pickTapTarget(candidates, CX, CY, 19), null);
  });

  it('breaks equal-magnitude ties by screen distance', () => {
    const tied = [
      { kind: 'star', index: 10, x: CX + 24, y: CY, magnitude: 1.5 },
      { kind: 'star', index: 11, x: CX + 6, y: CY, magnitude: 1.5 }
    ];
    const picked = pickTapTarget(tied, CX, CY);
    assert.equal(picked.index, 11);
  });

  it('honors a custom radius for zoom-dependent hit-testing', () => {
    const tight = pickTapTarget(candidates, CX, CY, 22);
    assert.ok(tight);
    assert.equal(tight.index, 1);
  });

  it('ignores malformed rows and empty or invalid input', () => {
    assert.equal(pickTapTarget([], CX, CY), null);
    assert.equal(pickTapTarget(null, CX, CY), null);
    assert.equal(pickTapTarget([{ x: CX, y: CY }], CX, CY), null);
    assert.equal(
      pickTapTarget([{ x: Number.NaN, y: CY, magnitude: 1 }, { x: CX, y: Number.NaN, magnitude: 1 }], CX, CY),
      null
    );
    assert.equal(pickTapTarget(candidates, Number.NaN, CY), null);
    assert.equal(pickTapTarget(candidates, CX, CY, 0), null);
    assert.equal(pickTapTarget(candidates, CX, CY, Number.NaN), null);
  });
});

function horizontalUnitVector(azDeg, altDeg) {
  const azRad = azDeg * Math.PI / 180;
  const altRad = altDeg * Math.PI / 180;
  const cosAlt = Math.cos(altRad);
  return {
    x: cosAlt * Math.sin(azRad),
    y: cosAlt * Math.cos(azRad),
    z: Math.sin(altRad)
  };
}

describe('lunar glyph math', () => {
  it('derives illuminated fraction k = (1 - cos elongation) / 2', () => {
    assert.ok(Math.abs(illuminatedFraction(0)) < EPS);
    assert.ok(Math.abs(illuminatedFraction(90) - 0.5) < EPS);
    assert.ok(Math.abs(illuminatedFraction(180) - 1) < EPS);
    assert.ok(Math.abs(illuminatedFraction(45) - (1 - Math.SQRT1_2) / 2) < EPS);
    assert.ok(Math.abs(illuminatedFraction(315) - illuminatedFraction(45)) < EPS);
    let previous = -1;
    for (let elongation = 0; elongation <= 180; elongation += 15) {
      const fraction = illuminatedFraction(elongation);
      assert.ok(fraction >= previous, `fraction decreased at ${elongation}`);
      previous = fraction;
    }
    assert.equal(illuminatedFraction(Number.NaN), 0);
  });

  it('aims the bright-limb tangent sunward while staying perpendicular to the moon vector', () => {
    const moonAz = 210, moonAlt = 35, sunAz = 260, sunAlt = 8;
    const limb = brightLimbUnitVector(moonAz, moonAlt, sunAz, sunAlt);
    assert.ok(limb);
    const moonVec = horizontalUnitVector(moonAz, moonAlt);
    const sunVec = horizontalUnitVector(sunAz, sunAlt);
    const perpendicularity = limb.x * moonVec.x + limb.y * moonVec.y + limb.z * moonVec.z;
    assert.ok(Math.abs(perpendicularity) < 1e-9);
    const chord = { x: sunVec.x - moonVec.x, y: sunVec.y - moonVec.y, z: sunVec.z - moonVec.z };
    const sunward = limb.x * chord.x + limb.y * chord.y + limb.z * chord.z;
    assert.ok(sunward > 0, 'bright-limb tangent does not point toward the sun');
  });

  it('guards degenerate geometries with a null direction', () => {
    assert.equal(brightLimbUnitVector(100, 20, 100, 20), null);
    assert.equal(brightLimbUnitVector(0, 0, 180, 0), null);
    assert.equal(brightLimbUnitVector(45, -10, 225, 10), null);
  });
});

describe('constellation asterism linking', () => {
  const starsJson = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'public', 'data', 'stars.json'), 'utf8'));
  const constellationsJson = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'public', 'data', 'constellations.json'), 'utf8'));
  const catalog = {
    count: starsJson.stars.length,
    ids: Int32Array.from(starsJson.stars.map((row) => row[0]))
  };

  it('resolves every curated segment endpoint against the shipped catalog', () => {
    const { groups, skipped } = linkConstellationStars(catalog, constellationsJson);
    assert.equal(skipped, 0);
    assert.equal(groups.length, Object.keys(constellationsJson).length);
    const expectedSegments = Object.values(constellationsJson)
      .reduce((sum, figure) => sum + figure.lines.length, 0);
    const linkedSegments = groups.reduce((sum, group) => sum + group.indices.length / 2, 0);
    assert.equal(linkedSegments, expectedSegments);
    for (const group of groups) {
      assert.ok(group.name.length >= 2, `name too short for ${group.abbr}`);
      assert.equal(group.name, group.name.toUpperCase(), `name not uppercased for ${group.abbr}`);
      for (const index of group.indices) {
        assert.ok(Number.isInteger(index) && index >= 0 && index < catalog.count,
          `index out of range in ${group.abbr}`);
      }
    }
    const orion = groups.find((group) => group.abbr === 'Ori');
    assert.ok(orion, 'Orion figure missing');
    assert.equal(orion.name, 'ORION');
  });

  it('defensively skips dangling star references instead of throwing', () => {
    const { groups, skipped } = linkConstellationStars(catalog, {
      Ori: { name: 'Orion', lines: [[2061, 1790], [999999, 2061]] },
      Bad: { name: 'Broken' }
    });
    assert.equal(skipped, 1);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].indices.length, 2);
  });

  it('rejects malformed payloads loudly', () => {
    assert.throws(() => linkConstellationStars(catalog, null), TypeError);
    assert.throws(() => linkConstellationStars(catalog, 42), TypeError);
    assert.throws(() => linkConstellationStars(null, constellationsJson), TypeError);
  });
});

describe('radiant marker validation', () => {
  it('passes null through and normalizes valid markers', () => {
    assert.equal(validateRadiantMarker(null), null);
    assert.equal(validateRadiantMarker(undefined), null);
    assert.deepEqual(
      validateRadiantMarker({ name: '  Perseids  ', raDeg: 48, decDeg: 58 }),
      { name: 'Perseids', raDeg: 48, decDeg: 58 }
    );
  });

  it('rejects malformed radiant coordinates at the root cause', () => {
    assert.throws(() => validateRadiantMarker('Perseids'), TypeError);
    assert.throws(() => validateRadiantMarker([]), TypeError);
    assert.throws(() => validateRadiantMarker({ name: '   ', raDeg: 10, decDeg: 0 }), TypeError);
    assert.throws(() => validateRadiantMarker({ name: 'X', raDeg: 360, decDeg: 0 }), TypeError);
    assert.throws(() => validateRadiantMarker({ name: 'X', raDeg: -1, decDeg: 0 }), TypeError);
    assert.throws(() => validateRadiantMarker({ name: 'X', raDeg: Number.NaN, decDeg: 0 }), TypeError);
    assert.throws(() => validateRadiantMarker({ name: 'X', raDeg: 10, decDeg: -90.5 }), TypeError);
    assert.throws(() => validateRadiantMarker({ name: 'X', raDeg: 10, decDeg: 90.5 }), TypeError);
  });
});

describe('pass track validation', () => {
  const goodTrack = () => [
    { timeMs: 1000, azimuth: 315, altitude: 10 },
    { timeMs: 2000, azimuth: 0, altitude: 45 },
    { timeMs: 3000, azimuth: 45, altitude: 10 }
  ];

  it('passes null through for clearing and normalizes wrapped azimuths', () => {
    assert.equal(validatePassTrack(null), null);
    assert.equal(validatePassTrack(undefined), null);
    assert.deepEqual(validatePassTrack(goodTrack()), goodTrack());
    const wrapped = validatePassTrack([
      { timeMs: 1, azimuth: -90, altitude: 0 },
      { timeMs: 2, azimuth: 450, altitude: 5 }
    ]);
    assert.equal(wrapped[0].azimuth, 270);
    assert.equal(wrapped[1].azimuth, 90);
    assert.notEqual(wrapped[0], goodTrack()[0], 'returns sanitized copies');
  });

  it('rejects malformed trajectories with typed errors', () => {
    assert.throws(() => validatePassTrack('trajectory'), TypeError);
    assert.throws(() => validatePassTrack([42]), TypeError);
    assert.throws(() => validatePassTrack([]), TypeError);
    assert.throws(() => validatePassTrack([goodTrack()[0]]), TypeError);
    assert.throws(() => validatePassTrack([{ timeMs: 1 }, { timeMs: 2 }]), TypeError);
    assert.throws(() =>
      validatePassTrack([
        { timeMs: -5, azimuth: 0, altitude: 10 },
        { timeMs: 2, azimuth: 0, altitude: 12 }
      ]), TypeError);
    assert.throws(() =>
      validatePassTrack([
        { timeMs: 1, azimuth: Number.NaN, altitude: 10 },
        { timeMs: 2, azimuth: 0, altitude: 12 }
      ]), TypeError);
    assert.throws(() =>
      validatePassTrack([
        { timeMs: 1, azimuth: 0, altitude: -90.5 },
        { timeMs: 2, azimuth: 0, altitude: 12 }
      ]), TypeError);
    assert.throws(() =>
      validatePassTrack([
        { timeMs: 500, azimuth: 0, altitude: 10 },
        { timeMs: 500, azimuth: 0, altitude: 12 }
      ]), TypeError);
    assert.throws(() =>
      validatePassTrack([
        { timeMs: 900, azimuth: 0, altitude: 10 },
        { timeMs: 500, azimuth: 0, altitude: 12 }
      ]), TypeError);
  });
});

describe('standby planisphere and constellation layer guard', () => {
  function createTestCanvas() {
    let textsDrawn = [];
    const docListeners = new Map();
    const doc = {
      hidden: false,
      fonts: { ready: Promise.resolve() },
      addEventListener: (t, fn) => {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => {
        docListeners.get(t)?.delete(fn);
      }
    };

    const win = {
      requestAnimationFrame: (cb) => {
        setTimeout(cb, 0);
        return 1;
      },
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => '#ffffff' }),
      performance: { now: () => Date.now() },
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {}
    };
    doc.defaultView = win;

    const ctx = {
      setTransform: () => {},
      clearRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      fillText: (text) => {
        textsDrawn.push(text);
      },
      strokeText: () => {},
      save: () => {},
      restore: () => {},
      clip: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
      translate: () => {},
      rotate: () => {},
      closePath: () => {},
      fillRect: () => {},
      setLineDash: () => {},
      measureText: () => ({ width: 0 }),
      ellipse: () => {}
    };

    const canvas = {
      ownerDocument: doc,
      parentElement: { clientWidth: 400, clientHeight: 400 },
      clientWidth: 400,
      clientHeight: 400,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      getContext: () => ctx,
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    return { canvas, getTexts: () => [...textsDrawn], clearTexts: () => { textsDrawn = []; } };
  }

  it('drawConstellationLayer does not render text when observer is null', async () => {
    const originalFetch = globalThis.fetch;
    const constellationsRaw = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/data/constellations.json'), 'utf8')
    );
    const constellationNames = Object.values(constellationsRaw).map((c) =>
      String(c.name || '').trim().toUpperCase()
    );

    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('stars.json')) {
        const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/stars.json'), 'utf8'));
        return { ok: true, status: 200, json: async () => data };
      }
      if (urlStr.includes('constellations.json')) {
        return { ok: true, status: 200, json: async () => constellationsRaw };
      }
      return typeof originalFetch === 'function' ? originalFetch(url) : { ok: false, status: 404 };
    };

    try {
      const { canvas, getTexts, clearTexts } = createTestCanvas();
      const sky = createSkyView(canvas);

      await new Promise((resolve) => setTimeout(resolve, 80));

      const standbyTexts = getTexts();

      assert.ok(standbyTexts.includes('[ AWAITING OBSERVER ]'), 'must show [ AWAITING OBSERVER ] prompt');
      assert.ok(
        standbyTexts.includes("Set your location to plot tonight's sky."),
        'must show location subtitle prompt'
      );
      assert.ok(standbyTexts.includes('N'), 'cardinal N must be rendered');
      assert.ok(standbyTexts.includes('S'), 'cardinal S must be rendered');

      for (const name of constellationNames) {
        assert.equal(
          standbyTexts.includes(name),
          false,
          `constellation "${name}" must not be rendered when observer is null`
        );
      }

      clearTexts();
      sky.setObserver(new Observer(48.1374, 11.5755, 520));
      await new Promise((resolve) => setTimeout(resolve, 80));

      const activeTexts = getTexts();
      assert.equal(activeTexts.includes('[ AWAITING OBSERVER ]'), false, 'awaiting prompt clears when observer is set');
      const renderedConstellations = constellationNames.filter((name) => activeTexts.includes(name));
      assert.ok(renderedConstellations.length > 0, 'constellations should render once observer is configured');

      clearTexts();
      sky.setObserver(null);
      await new Promise((resolve) => setTimeout(resolve, 80));

      const resetTexts = getTexts();
      assert.ok(resetTexts.includes('[ AWAITING OBSERVER ]'), 'returns to awaiting observer prompt');
      for (const name of constellationNames) {
        assert.equal(
          resetTexts.includes(name),
          false,
          `constellation "${name}" must not be rendered after clearing observer`
        );
      }

      sky.destroy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('responsive desktop HUD and dynamic instrument status badge (v1.2.2)', () => {
  function createHarnessWithBadge() {
    let textsDrawn = [];
    const docListeners = new Map();
    const winListeners = new Map();

    const badgeEl = {
      id: 'skyview-status',
      textContent: '[ STANDBY ]',
      className: 'hud-tag pass-badge is-standby',
      dataset: { status: 'standby' }
    };

    const doc = {
      hidden: false,
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => {
        if (id === 'skyview-status' || id === 'sky-status-tag') return badgeEl;
        return null;
      },
      addEventListener: (t, fn) => {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => {
        docListeners.get(t)?.delete(fn);
      }
    };

    const win = {
      requestAnimationFrame: (cb) => {
        setTimeout(cb, 0);
        return 1;
      },
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => '#ffffff' }),
      performance: { now: () => Date.now() },
      devicePixelRatio: 1,
      addEventListener: (t, fn) => {
        if (!winListeners.has(t)) winListeners.set(t, new Set());
        winListeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => {
        winListeners.get(t)?.delete(fn);
      }
    };
    doc.defaultView = win;

    const ctx = {
      setTransform: () => {},
      clearRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      fillText: (text) => { textsDrawn.push(text); },
      strokeText: () => {},
      save: () => {},
      restore: () => {},
      clip: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} })
    };

    const canvas = {
      ownerDocument: doc,
      parentElement: { clientWidth: 400, clientHeight: 400 },
      clientWidth: 400,
      clientHeight: 400,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      getContext: () => ctx,
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    return { canvas, badgeEl, doc, win };
  }

  it('exports SKYVIEW_STATUS constants matching the design system copy', () => {
    assert.deepEqual(SKYVIEW_STATUS, {
      STANDBY: '[ STANDBY ]',
      LIVE: '[ LIVE ]',
      SIMULATING: '[ SIMULATING ]',
      SENSOR_COMPASS: '[ SENSOR COMPASS ]'
    });
  });

  it('transitions badge text dynamically through standby, live, simulating, and sensor compass', () => {
    const { canvas, badgeEl } = createHarnessWithBadge();
    const sky = createSkyView(canvas);

    // 1. Initial standby state prior to observer
    assert.equal(sky.getStatusBadge(), '[ STANDBY ]');
    assert.equal(badgeEl.textContent, '[ STANDBY ]');
    assert.equal(badgeEl.dataset.status, 'standby');
    assert.ok(badgeEl.className.includes('is-standby'));

    // 2. Observer set -> live tracking
    sky.setObserver(new Observer(48.1374, 11.5755, 520));
    assert.equal(sky.getStatusBadge(), '[ LIVE ]');
    assert.equal(badgeEl.textContent, '[ LIVE ]');
    assert.equal(badgeEl.dataset.status, 'live');
    assert.ok(badgeEl.className.includes('is-live'));

    // 3. Time offset / simulation active
    sky.setSimulating(true);
    assert.equal(sky.getStatusBadge(), '[ SIMULATING ]');
    assert.equal(badgeEl.textContent, '[ SIMULATING ]');
    assert.equal(badgeEl.dataset.status, 'simulating');
    assert.ok(badgeEl.className.includes('is-simulating'));

    // 4. Reset simulation -> back to live
    sky.setSimulating(false);
    assert.equal(sky.getStatusBadge(), '[ LIVE ]');
    assert.equal(badgeEl.textContent, '[ LIVE ]');
    assert.equal(badgeEl.dataset.status, 'live');

    // 5. Look Up / Device orientation active -> sensor compass
    sky.setCompassPose({ pitchDeg: 35, rollDeg: 0 });
    assert.equal(sky.getStatusBadge(), '[ SENSOR COMPASS ]');
    assert.equal(badgeEl.textContent, '[ SENSOR COMPASS ]');
    assert.equal(badgeEl.dataset.status, 'sensor-compass');
    assert.ok(badgeEl.className.includes('is-sensor-compass'));

    // 6. Compass exit while simulating -> returns to simulating
    sky.setSimulating(true);
    // While compass is active, it remains sensor compass
    assert.equal(sky.getStatusBadge(), '[ SENSOR COMPASS ]');
    // Exit compass
    sky.setCompassPose(null);
    assert.equal(sky.getStatusBadge(), '[ SIMULATING ]');
    assert.equal(badgeEl.textContent, '[ SIMULATING ]');

    // 7. Clear simulation -> returns to live
    sky.setSimulating(false);
    assert.equal(sky.getStatusBadge(), '[ LIVE ]');

    // 8. Clear observer -> returns to standby
    sky.setObserver(null);
    assert.equal(sky.getStatusBadge(), '[ STANDBY ]');
    assert.equal(badgeEl.textContent, '[ STANDBY ]');
    assert.equal(badgeEl.dataset.status, 'standby');

    sky.destroy();
  });

  it('accepts custom status updates via updateStatusBadge and notifies onStatusChange hook', () => {
    const { canvas, badgeEl } = createHarnessWithBadge();
    const transitions = [];
    const sky = createSkyView(canvas, {
      statusBadge: badgeEl,
      onStatusChange: (text, code) => {
        transitions.push({ text, code });
      }
    });

    assert.equal(transitions.length, 1);
    assert.equal(transitions[0].text, '[ STANDBY ]');

    sky.updateStatusBadge('[ LIVE ]');
    assert.equal(sky.getStatusBadge(), '[ LIVE ]');
    assert.equal(badgeEl.textContent, '[ LIVE ]');

    sky.updateStatusBadge('simulating');
    assert.equal(sky.getStatusBadge(), '[ SIMULATING ]');

    sky.updateStatusBadge('sensor compass');
    assert.equal(sky.getStatusBadge(), '[ SENSOR COMPASS ]');

    sky.destroy();
  });

  it('supports fallback hook sky-status-tag when skyview-status is absent', () => {
    const legacyBadge = {
      id: 'sky-status-tag',
      textContent: '[ Standby ]',
      className: 'hud-tag',
      dataset: {}
    };

    const doc = {
      hidden: false,
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => (id === 'sky-status-tag' ? legacyBadge : null),
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    const win = {
      requestAnimationFrame: (cb) => { setTimeout(cb, 0); return 1; },
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => '#ffffff' }),
      performance: { now: () => Date.now() },
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {}
    };
    doc.defaultView = win;

    const canvas = {
      ownerDocument: doc,
      parentElement: { clientWidth: 400, clientHeight: 400 },
      clientWidth: 400,
      clientHeight: 400,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      getContext: () => ({
        setTransform: () => {},
        clearRect: () => {},
        beginPath: () => {},
        arc: () => {},
        fill: () => {},
        stroke: () => {},
        moveTo: () => {},
        lineTo: () => {},
        fillText: () => {},
        strokeText: () => {},
        save: () => {},
        restore: () => {},
        clip: () => {},
        createRadialGradient: () => ({ addColorStop: () => {} })
      }),
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    const sky = createSkyView(canvas);
    assert.equal(legacyBadge.textContent, '[ STANDBY ]');

    sky.setObserver(new Observer(48.1374, 11.5755, 520));
    assert.equal(legacyBadge.textContent, '[ LIVE ]');

    sky.destroy();
  });

  it('styles.css configures desktop sticky HUD rules for .skyview-column and max-height for .skyview-frame', () => {
    const css = fs.readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');

    // Desktop sticky column rules per v1.2.2 step 1
    const desktopMediaMatch = css.match(/@media\s*\(min-width:\s*1024px\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(desktopMediaMatch, '@media (min-width: 1024px) block must exist in styles.css');
    const desktopBlock = desktopMediaMatch[1];

    assert.match(
      desktopBlock,
      /\.skyview-column\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?top:\s*calc\(var\(--header-height,\s*64px\)\s*\+\s*var\(--space-4\)\);[\s\S]*?align-self:\s*start;/
    );

    assert.match(
      desktopBlock,
      /\.skyview-frame\s*\{[\s\S]*?max-height:\s*calc\(100vh\s*-\s*120px\);/
    );

    // Instrument badge state styling variants
    assert.match(css, /\.pass-badge\.is-live\s*\{[\s\S]*?var\(--color-aurora-green\)/);
    assert.match(css, /\.pass-badge\.is-simulating\s*\{[\s\S]*?var\(--color-celestial-amber\)/);
    assert.match(css, /\.pass-badge\.is-sensor-compass\s*\{[\s\S]*?var\(--color-aurora-cyan\)/);
    assert.match(css, /\.pass-badge\.is-standby\s*\{[\s\S]*?var\(--color-text-muted\)/);
  });

  it('index.html provides semantic skyview-column container and #skyview-status badge', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

    assert.match(
      html,
      /<section\s+id="sky-view-container"\s+class="[^"]*\bskyview-column\b[^"]*"/,
      'sky-view-container must include skyview-column class'
    );

    assert.match(
      html,
      /<span\s+class="[^"]*\bhud-tag\b[^"]*"\s+id="skyview-status"[^>]*>\[\s*STANDBY\s*\]<\/span>/,
      'skyview-status badge element must exist with initial [ STANDBY ] text'
    );
  });

  it('end-to-end integration via app.js updates skyview-status across location and time simulation changes', async () => {
    const { initApp } = await import(pathToFileURL(path.join(ROOT, 'public', 'app.js')).href);

    const docListeners = new Map();
    const winListeners = new Map();
    let nextTimerId = 1;

    class MockCustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    }

    const storageMap = new Map();
    const win = {
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const set = winListeners.get(event.type);
        if (set) {
          for (const fn of [...set]) fn(event);
        }
        return true;
      },
      setInterval(fn, ms) {
        return nextTimerId++;
      },
      clearInterval(id) {},
      setTimeout(fn, ms) {
        return nextTimerId++;
      },
      clearTimeout(id) {},
      requestAnimationFrame(fn) {
        return nextTimerId++;
      },
      cancelAnimationFrame(id) {},
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
        clear: () => storageMap.clear()
      },
      CustomEvent: MockCustomEvent,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      navigator: { onLine: true },
      HTMLElement: class {}
    };

    const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const idMatches = [...indexHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    const elements = new Map();

    function createMockEl(id, tag = 'div') {
      const classes = new Set();
      const attrs = new Map();
      const listeners = new Map();
      const children = [];
      const el = {
        id,
        tagName: tag.toUpperCase(),
        textContent: id === 'skyview-status' ? '[ STANDBY ]' : '',
        value: '0',
        disabled: false,
        hidden: false,
        dataset: {},
        style: {},
        ownerDocument: null,
        parentElement: null,
        children,
        classList: {
          add: (...c) => c.forEach((cls) => classes.add(cls)),
          remove: (...c) => c.forEach((cls) => classes.delete(cls)),
          toggle: (c, force) => {
            const next = force !== undefined ? Boolean(force) : !classes.has(c);
            if (next) classes.add(c);
            else classes.delete(c);
            return next;
          },
          contains: (c) => classes.has(c)
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) || null; },
        removeAttribute(k) { attrs.delete(k); },
        hasAttribute(k) { return attrs.has(k); },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
          const arr = listeners.get(type) || [];
          const idx = arr.indexOf(fn);
          if (idx >= 0) arr.splice(idx, 1);
        },
        dispatchEvent(evt) {
          const arr = listeners.get(evt.type) || [];
          for (const fn of [...arr]) fn(evt);
          return true;
        },
        getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0 }),
        getContext: () => ({
          setTransform: () => {},
          clearRect: () => {},
          beginPath: () => {},
          arc: () => {},
          fill: () => {},
          stroke: () => {},
          moveTo: () => {},
          lineTo: () => {},
          save: () => {},
          restore: () => {},
          clip: () => {},
          createRadialGradient: () => ({ addColorStop: () => {} }),
          fillText: () => {},
          strokeText: () => {},
          translate: () => {},
          rotate: () => {},
          closePath: () => {},
          fillRect: () => {},
          setLineDash: () => {},
          measureText: () => ({ width: 0 }),
          ellipse: () => {}
        }),
        querySelectorAll: () => [],
        querySelector: () => null,
        appendChild(ch) {
          children.push(ch);
          ch.parentElement = el;
          return ch;
        },
        append(...items) {
          for (const item of items) {
            if (item && typeof item === "object") {
              el.appendChild(item);
            } else {
              el.appendChild({ textContent: String(item), parentElement: el });
            }
          }
        }
      };
      return el;
    }

    for (const id of idMatches) {
      elements.set(id, createMockEl(id, id === 'sky-canvas' ? 'canvas' : 'div'));
    }

    const body = createMockEl('body', 'body');
    const doc = {
      defaultView: win,
      body,
      fonts: { ready: Promise.resolve() },
      hidden: false,
      getElementById: (id) => elements.get(id) || null,
      querySelector: (sel) => {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll: () => [],
      createElement: (tag) => createMockEl('', tag),
      addEventListener(t, fn) {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t).add(fn);
      },
      removeEventListener(t, fn) {
        docListeners.get(t)?.delete(fn);
      },
      dispatchEvent(evt) {
        const set = docListeners.get(evt.type);
        if (set) {
          for (const fn of [...set]) fn(evt);
        }
        return true;
      }
    };
    body.ownerDocument = doc;
    win.document = doc;

    for (const el of elements.values()) {
      el.ownerDocument = doc;
    }

    const app = initApp(doc);
    const badge = doc.getElementById('skyview-status');

    try {
      // 1. Initial boot without location: STANDBY
      assert.equal(badge.textContent, '[ STANDBY ]');

      // 2. Location set: LIVE
      win.dispatchEvent(new MockCustomEvent('locationchange', {
        detail: { lat: 48.1374, lon: 11.5755, name: 'Munich', timezone: 'Europe/Berlin' }
      }));
      assert.equal(badge.textContent, '[ LIVE ]');

      // 3. Time simulation active: SIMULATING
      win.dispatchEvent(new MockCustomEvent('timechange', {
        detail: { simulated: true, targetTime: new Date(Date.now() + 3600000) }
      }));
      assert.equal(badge.textContent, '[ SIMULATING ]');

      // 4. Time simulation cleared / reset: LIVE
      win.dispatchEvent(new MockCustomEvent('timechange', {
        detail: { simulated: false, targetTime: new Date() }
      }));
      assert.equal(badge.textContent, '[ LIVE ]');

      // 5. Location cleared: STANDBY
      win.dispatchEvent(new MockCustomEvent('locationchange', { detail: null }));
      assert.equal(badge.textContent, '[ STANDBY ]');
    } finally {
      if (app && typeof app.destroy === 'function') app.destroy();
    }
  });
});

describe('v1.3.2 touch controls, horizon asterisms & cardinal layout alignment', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');

  it('repositions asterisms toggle to card header adjacent to status badge and removes floating controls from skyview frame', () => {
    // 1. Check index.html markup
    const skyViewContainerMatch = indexHtml.match(/<section id="sky-view-container"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(skyViewContainerMatch, '#sky-view-container must exist');
    const containerContent = skyViewContainerMatch[1];

    const panelHeadMatch = containerContent.match(/<div class="panel-head">([\s\S]*?)<\/div>/);
    assert.ok(panelHeadMatch, '.panel-head must exist in skyview container');
    const headContent = panelHeadMatch[1];

    // toggle-asterisms must be inside panel-head (adjacent to status badge)
    assert.match(headContent, /id="toggle-asterisms"/, '#toggle-asterisms must be located in .panel-head');
    assert.match(headContent, /id="skyview-status"/, '#skyview-status must be located in .panel-head');
    assert.match(headContent, /class="[^"]*\basterisms-toggle\b[^"]*"/, 'button must feature .asterisms-toggle class');

    // skyview-frame must contain the canvas and NO buttons
    const frameMatch = containerContent.match(/<div class="skyview-frame">([\s\S]*?)<\/div>/);
    assert.ok(frameMatch, '.skyview-frame must exist');
    const frameContent = frameMatch[1];
    assert.match(frameContent, /<canvas id="sky-canvas"/, 'canvas must be inside skyview-frame');
    assert.doesNotMatch(frameContent, /<button/i, 'no floating button controls allowed inside .skyview-frame');

    // 2. Check styles.css rules
    assert.match(stylesCss, /\.panel-head\s*\{[^}]*display:\s*flex/, '.panel-head must be a flex container');
    assert.match(stylesCss, /\.panel-head\s*\{[^}]*justify-content:\s*space-between/, '.panel-head must justify content space-between');
    assert.match(stylesCss, /\.panel-actions\s*\{[^}]*display:\s*(inline-flex|flex)/, '.panel-actions must be a flex/inline-flex container');
    assert.match(stylesCss, /\.asterisms-toggle[^{]*\{[^}]*font-family:\s*var\(--font-telemetry\)/, '.asterisms-toggle must use telemetry font');
  });

  it('enforces non-wrapping single-row toolbar layout for cardinal controls in styles.css', () => {
    // 1. Cardinal controls markup in index.html
    assert.match(indexHtml, /<div id="reticle-controls" class="[^"]*\bcardinal-controls\b[^"]*"/, '#reticle-controls must have class cardinal-controls');
    assert.match(indexHtml, /<button[^>]*data-heading="north"[^>]*>N<\/button>/, 'North button must exist');
    assert.match(indexHtml, /<button[^>]*data-heading="east"[^>]*>E<\/button>/, 'East button must exist');
    assert.match(indexHtml, /<button[^>]*data-heading="south"[^>]*>S<\/button>/, 'South button must exist');
    assert.match(indexHtml, /<button[^>]*data-heading="west"[^>]*>W<\/button>/, 'West button must exist');
    assert.match(indexHtml, /<button[^>]*id="reset-view"[^>]*class="[^"]*\bbtn--reset\b[^"]*"/, '#reset-view must have class btn--reset');

    // 2. Cardinal controls CSS in styles.css
    const cardinalBlock = stylesCss.match(/\.cardinal-controls\s*\{([^{}]+)\}/);
    assert.ok(cardinalBlock, '.cardinal-controls rule block must exist in styles.css');
    assert.match(cardinalBlock[1], /display:\s*flex/, '.cardinal-controls must display flex');
    assert.match(cardinalBlock[1], /align-items:\s*center/, '.cardinal-controls must align items center');
    assert.match(cardinalBlock[1], /flex-wrap:\s*nowrap/, '.cardinal-controls must enforce nowrap');
    assert.match(cardinalBlock[1], /gap:\s*var\(--space-2\)/, '.cardinal-controls must use var(--space-2) gap');
    assert.match(cardinalBlock[1], /width:\s*100%/, '.cardinal-controls must span 100% width');

    const cardinalBtnBlock = stylesCss.match(/\.cardinal-controls\s+\.btn\s*\{([^{}]+)\}/);
    assert.ok(cardinalBtnBlock, '.cardinal-controls .btn rule block must exist');
    assert.match(cardinalBtnBlock[1], /flex:\s*1/, '.cardinal-controls .btn must have flex: 1');
    assert.match(cardinalBtnBlock[1], /min-width:\s*0/, '.cardinal-controls .btn must have min-width: 0');
    assert.match(cardinalBtnBlock[1], /padding-inline:\s*var\(--space-2\)/, '.cardinal-controls .btn must have padding-inline: var(--space-2)');
    assert.match(cardinalBtnBlock[1], /text-align:\s*center/, '.cardinal-controls .btn must have text-align: center');

    const resetBtnBlock = stylesCss.match(/\.cardinal-controls\s+\.btn--reset\s*\{([^{}]+)\}/);
    assert.ok(resetBtnBlock, '.cardinal-controls .btn--reset rule block must exist');
    assert.match(resetBtnBlock[1], /flex:\s*2/, '.cardinal-controls .btn--reset must have flex: 2');
  });

  it('toggles asterisms overlays and updates aria-pressed and localStorage on click', async () => {
    const { initApp } = await import(pathToFileURL(path.join(ROOT, 'public', 'app.js')).href);

    const docListeners = new Map();
    const winListeners = new Map();
    const storageMap = new Map();
    let nextTimerId = 1;

    class MockCustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    }

    const win = {
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const set = winListeners.get(event.type);
        if (set) {
          for (const fn of [...set]) fn(event);
        }
        return true;
      },
      setInterval() { return nextTimerId++; },
      clearInterval() {},
      setTimeout() { return nextTimerId++; },
      clearTimeout() {},
      requestAnimationFrame() { return nextTimerId++; },
      cancelAnimationFrame() {},
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
        clear: () => storageMap.clear()
      },
      CustomEvent: MockCustomEvent,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      navigator: { onLine: true },
      HTMLElement: class {}
    };

    const idMatches = [...indexHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    const elements = new Map();

    function createMockEl(id, tag = 'div') {
      const classes = new Set();
      const attrs = new Map();
      const listeners = new Map();
      const children = [];
      const el = {
        id,
        tagName: tag.toUpperCase(),
        textContent: id === 'skyview-status' ? '[ STANDBY ]' : '',
        value: '0',
        disabled: false,
        hidden: false,
        dataset: {},
        style: {},
        ownerDocument: null,
        parentElement: null,
        children,
        classList: {
          add: (...c) => c.forEach((cls) => classes.add(cls)),
          remove: (...c) => c.forEach((cls) => classes.delete(cls)),
          toggle: (c, force) => {
            const next = force !== undefined ? Boolean(force) : !classes.has(c);
            if (next) classes.add(c);
            else classes.delete(c);
            return next;
          },
          contains: (c) => classes.has(c)
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) || null; },
        removeAttribute(k) { attrs.delete(k); },
        hasAttribute(k) { return attrs.has(k); },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
          const arr = listeners.get(type) || [];
          const idx = arr.indexOf(fn);
          if (idx >= 0) arr.splice(idx, 1);
        },
        dispatchEvent(evt) {
          const arr = listeners.get(evt.type) || [];
          for (const fn of [...arr]) fn(evt);
          return true;
        },
        getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0 }),
        getContext: () => ({
          setTransform: () => {},
          clearRect: () => {},
          beginPath: () => {},
          arc: () => {},
          fill: () => {},
          stroke: () => {},
          moveTo: () => {},
          lineTo: () => {},
          save: () => {},
          restore: () => {},
          clip: () => {},
          createRadialGradient: () => ({ addColorStop: () => {} }),
          fillText: () => {},
          strokeText: () => {},
          translate: () => {},
          rotate: () => {},
          closePath: () => {},
          fillRect: () => {},
          setLineDash: () => {},
          measureText: () => ({ width: 0 }),
          ellipse: () => {}
        }),
        querySelectorAll: () => [],
        querySelector: () => null,
        appendChild(ch) {
          children.push(ch);
          ch.parentElement = el;
          return ch;
        },
        append(...items) {
          for (const item of items) {
            if (item && typeof item === 'object') el.appendChild(item);
            else el.appendChild({ textContent: String(item), parentElement: el });
          }
        }
      };
      return el;
    }

    for (const id of idMatches) {
      elements.set(id, createMockEl(id, id === 'sky-canvas' ? 'canvas' : id.includes('toggle') ? 'button' : 'div'));
    }

    const cardinalButtons = ['north', 'east', 'south', 'west'].map((h) => {
      const btn = createMockEl(`cardinal-${h}`, 'button');
      btn.dataset = { heading: h };
      btn.textContent = h[0].toUpperCase();
      btn.disabled = true;
      return btn;
    });

    const reticleControlsEl = elements.get('reticle-controls');
    if (reticleControlsEl) {
      reticleControlsEl.querySelectorAll = (sel) => {
        if (sel.includes('[data-heading]')) return cardinalButtons;
        return [];
      };
    }

    const body = createMockEl('body', 'body');
    const doc = {
      defaultView: win,
      body,
      fonts: { ready: Promise.resolve() },
      hidden: false,
      getElementById: (id) => elements.get(id) || null,
      querySelector: (sel) => {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel.includes('[data-heading]')) return cardinalButtons;
        return [];
      },
      createElement: (tag) => createMockEl('', tag),
      addEventListener(t, fn) {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t).add(fn);
      },
      removeEventListener(t, fn) {
        docListeners.get(t)?.delete(fn);
      },
      dispatchEvent(evt) {
        const set = docListeners.get(evt.type);
        if (set) {
          for (const fn of [...set]) fn(evt);
        }
        return true;
      }
    };
    body.ownerDocument = doc;
    win.document = doc;
    for (const el of elements.values()) el.ownerDocument = doc;
    for (const btn of cardinalButtons) btn.ownerDocument = doc;

    const app = initApp(doc);
    const toggleBtn = doc.getElementById('toggle-asterisms');
    assert.ok(toggleBtn, '#toggle-asterisms must exist');

    try {
      // 1. Initial state: overlays enabled, aria-pressed is true
      assert.equal(toggleBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(app.sky.getOverlaysEnabled(), true);

      // 2. Click toggles overlays off
      toggleBtn.dispatchEvent({ type: 'click' });
      assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');
      assert.equal(app.sky.getOverlaysEnabled(), false);
      const savedOff = JSON.parse(storageMap.get('nightsky_settings') || '{}');
      assert.equal(savedOff.asterisms, false);

      // 3. Click toggles overlays back on
      toggleBtn.dispatchEvent({ type: 'click' });
      assert.equal(toggleBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(app.sky.getOverlaysEnabled(), true);
      const savedOn = JSON.parse(storageMap.get('nightsky_settings') || '{}');
      assert.equal(savedOn.asterisms, true);
    } finally {
      if (app && typeof app.destroy === 'function') app.destroy();
    }
  });

  it('dispatches headingchange events and updates skyview heading upon cardinal button clicks', async () => {
    const { initApp } = await import(pathToFileURL(path.join(ROOT, 'public', 'app.js')).href);

    const docListeners = new Map();
    const winListeners = new Map();
    const dispatchedHeadings = [];
    let nextTimerId = 1;

    class MockCustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    }

    const win = {
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        if (event.type === 'headingchange') dispatchedHeadings.push(event.detail);
        const set = winListeners.get(event.type);
        if (set) {
          for (const fn of [...set]) fn(event);
        }
        return true;
      },
      setInterval() { return nextTimerId++; },
      clearInterval() {},
      setTimeout() { return nextTimerId++; },
      clearTimeout() {},
      requestAnimationFrame() { return nextTimerId++; },
      cancelAnimationFrame() {},
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
        clear: () => {}
      },
      CustomEvent: MockCustomEvent,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      navigator: { onLine: true },
      HTMLElement: class {}
    };

    const idMatches = [...indexHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
    const elements = new Map();

    function createMockEl(id, tag = 'div') {
      const classes = new Set();
      const attrs = new Map();
      const listeners = new Map();
      const children = [];
      const el = {
        id,
        tagName: tag.toUpperCase(),
        textContent: id === 'skyview-status' ? '[ STANDBY ]' : '',
        value: '0',
        disabled: false,
        hidden: false,
        dataset: {},
        style: {},
        ownerDocument: null,
        parentElement: null,
        children,
        classList: {
          add: (...c) => c.forEach((cls) => classes.add(cls)),
          remove: (...c) => c.forEach((cls) => classes.delete(cls)),
          toggle: (c, force) => {
            const next = force !== undefined ? Boolean(force) : !classes.has(c);
            if (next) classes.add(c);
            else classes.delete(c);
            return next;
          },
          contains: (c) => classes.has(c)
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) || null; },
        removeAttribute(k) { attrs.delete(k); },
        hasAttribute(k) { return attrs.has(k); },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
          const arr = listeners.get(type) || [];
          const idx = arr.indexOf(fn);
          if (idx >= 0) arr.splice(idx, 1);
        },
        dispatchEvent(evt) {
          const arr = listeners.get(evt.type) || [];
          for (const fn of [...arr]) fn(evt);
          return true;
        },
        getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0 }),
        getContext: () => ({
          setTransform: () => {},
          clearRect: () => {},
          beginPath: () => {},
          arc: () => {},
          fill: () => {},
          stroke: () => {},
          moveTo: () => {},
          lineTo: () => {},
          save: () => {},
          restore: () => {},
          clip: () => {},
          createRadialGradient: () => ({ addColorStop: () => {} }),
          fillText: () => {},
          strokeText: () => {},
          translate: () => {},
          rotate: () => {},
          closePath: () => {},
          fillRect: () => {},
          setLineDash: () => {},
          measureText: () => ({ width: 0 }),
          ellipse: () => {}
        }),
        querySelectorAll: () => [],
        querySelector: () => null,
        appendChild(ch) {
          children.push(ch);
          ch.parentElement = el;
          return ch;
        },
        append(...items) {
          for (const item of items) {
            if (item && typeof item === 'object') el.appendChild(item);
            else el.appendChild({ textContent: String(item), parentElement: el });
          }
        }
      };
      return el;
    }

    for (const id of idMatches) {
      elements.set(id, createMockEl(id, id === 'sky-canvas' ? 'canvas' : id.includes('toggle') ? 'button' : 'div'));
    }

    const cardinalMap = new Map();
    for (const h of ['north', 'east', 'south', 'west']) {
      const btn = createMockEl(`cardinal-${h}`, 'button');
      btn.dataset = { heading: h };
      btn.textContent = h[0].toUpperCase();
      btn.disabled = true;
      cardinalMap.set(h, btn);
    }
    const cardinalButtons = Array.from(cardinalMap.values());

    const reticleControlsEl = elements.get('reticle-controls');
    if (reticleControlsEl) {
      reticleControlsEl.querySelectorAll = (sel) => {
        if (sel.includes('[data-heading]')) return cardinalButtons;
        return [];
      };
    }

    const resetViewBtn = elements.get('reset-view');
    assert.ok(resetViewBtn, '#reset-view element must exist');

    const body = createMockEl('body', 'body');
    const doc = {
      defaultView: win,
      body,
      fonts: { ready: Promise.resolve() },
      hidden: false,
      getElementById: (id) => elements.get(id) || null,
      querySelector: (sel) => {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel.includes('[data-heading]')) return cardinalButtons;
        return [];
      },
      createElement: (tag) => createMockEl('', tag),
      addEventListener(t, fn) {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t).add(fn);
      },
      removeEventListener(t, fn) {
        docListeners.get(t)?.delete(fn);
      },
      dispatchEvent(evt) {
        const set = docListeners.get(evt.type);
        if (set) {
          for (const fn of [...set]) fn(evt);
        }
        return true;
      }
    };
    body.ownerDocument = doc;
    win.document = doc;
    for (const el of elements.values()) el.ownerDocument = doc;
    for (const btn of cardinalButtons) btn.ownerDocument = doc;

    const app = initApp(doc);

    try {
      // Verify buttons are enabled
      for (const btn of cardinalButtons) {
        assert.equal(btn.disabled, false, `cardinal button ${btn.dataset.heading} must be enabled on boot`);
      }
      assert.equal(resetViewBtn.disabled, false, '#reset-view must be enabled on boot');

      // 1. Click East (90 deg)
      dispatchedHeadings.length = 0;
      cardinalMap.get('east').dispatchEvent({ type: 'click' });
      assert.equal(app.sky.getHeading(), 90, 'heading must rotate to 90 degrees East');
      assert.equal(dispatchedHeadings.length, 1);
      assert.deepEqual(dispatchedHeadings[0], { headingDeg: 90, heading: 'east' });

      // 2. Click South (180 deg)
      dispatchedHeadings.length = 0;
      cardinalMap.get('south').dispatchEvent({ type: 'click' });
      assert.equal(app.sky.getHeading(), 180, 'heading must rotate to 180 degrees South');
      assert.equal(dispatchedHeadings.length, 1);
      assert.deepEqual(dispatchedHeadings[0], { headingDeg: 180, heading: 'south' });

      // 3. Click West (270 deg)
      dispatchedHeadings.length = 0;
      cardinalMap.get('west').dispatchEvent({ type: 'click' });
      assert.equal(app.sky.getHeading(), 270, 'heading must rotate to 270 degrees West');
      assert.equal(dispatchedHeadings.length, 1);
      assert.deepEqual(dispatchedHeadings[0], { headingDeg: 270, heading: 'west' });

      // 4. Click North (0 deg)
      dispatchedHeadings.length = 0;
      cardinalMap.get('north').dispatchEvent({ type: 'click' });
      assert.equal(app.sky.getHeading(), 0, 'heading must rotate to 0 degrees North');
      assert.equal(dispatchedHeadings.length, 1);
      assert.deepEqual(dispatchedHeadings[0], { headingDeg: 0, heading: 'north' });

      // 5. Compass exit integration
      app.sky.setCompassPose({ pitchDeg: 20, rollDeg: -10 });
      assert.ok(app.sky.getCompassPose(), 'compass pose should be active');
      cardinalMap.get('east').dispatchEvent({ type: 'click' });
      assert.equal(app.sky.getCompassPose(), null, 'manual cardinal heading must exit compass mode');
      assert.equal(app.sky.getHeading(), 90);

      // 6. Reset View
      dispatchedHeadings.length = 0;
      resetViewBtn.dispatchEvent({ type: 'click' });
      assert.equal(app.sky.getHeading(), 0, 'heading must reset to 0');
      assert.equal(dispatchedHeadings.length, 1);
      assert.deepEqual(dispatchedHeadings[0], { headingDeg: 0, heading: 'reset' });
    } finally {
      if (app && typeof app.destroy === 'function') app.destroy();
    }
  });
});
