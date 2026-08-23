import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONJUNCTION_BODIES,
  CONJUNCTION_THRESHOLD_DEG,
  angularSeparationDeg,
  getNextSolarEclipse,
  getNextLunarEclipse,
  getNextTransit,
  getUpcomingConjunctions,
  getUpcomingOppositions,
  getSeasonEvents
} from '../public/lib/events.js';
import { getObserver } from '../public/lib/astro.js';
import { Body, Equator } from '../public/lib/vendor/astronomy-engine.js';

const MS_PER_MINUTE = 60000;
const MS_PER_DAY = 86400000;

// ---------------------------------------------------------------------------
// Golden references harvested against NASA/JPL Horizons (DE441, apparent
// equinox-of-date coordinates) and published almanac catalogs (Espenak/NASA
// eclipse canon, timeanddate/USNO season tables):
//   - Great Conjunction 2020: closest approach 2020-12-21 18:22 UTC, ~6.1'
//   - Venus-Mars close conjunction: Horizons grid minimum ~0.174 deg at
//     2026-01-08 ~03:12 UTC (hand-computed from apparent RA/Dec rows)
//   - Solar eclipses: 2026-02-17 annular ~12:12 UT, 2026-08-12 total
//     ~17:46 UT, 2027-02-06 annular ~15:59 UT (greatest-eclipse instants;
//     inter-almanac TD/UT spread covered by tolerances below)
//   - Lunar eclipses: 2026-03-03 total ~11:34 UT, 2026-08-28 partial ~04:13 UT
//   - Transits of the Sun: Mercury greatest 2032-11-13 ~08:54 UT,
//     Venus greatest 2117-12-11 ~02:48 UT
//   - Seasons 2025/2026 UTC values from published almanac tables
// ---------------------------------------------------------------------------

const GREENWICH = () => getObserver(51.4779, -0.0015, 45);

function utc(iso) {
  return new Date(iso);
}

function minutesFrom(actualDate, expectedIso) {
  return (actualDate.getTime() - utc(expectedIso).getTime()) / MS_PER_MINUTE;
}

function eclipticLongitudeDeg(bodyName, date, observer) {
  const eq = Equator(Body[bodyName], date, observer, true, true);
  const raRad = eq.ra * 15 * Math.PI / 180;
  const decRad = eq.dec * Math.PI / 180;
  const obliquityRad = 23.4392911 * Math.PI / 180;
  const lonRad = Math.atan2(
    Math.sin(raRad) * Math.cos(obliquityRad) + Math.tan(decRad) * Math.sin(obliquityRad),
    Math.cos(raRad)
  );
  return ((lonRad * 180 / Math.PI) % 360 + 360) % 360;
}

test('angularSeparationDeg matches closed-form spherical trigonometry', () => {
  assert.equal(angularSeparationDeg(0, 0, 0, 0), 0);
  assert.ok(Math.abs(angularSeparationDeg(0, 0, 6, 0) - 90) < 1e-9);
  assert.ok(Math.abs(angularSeparationDeg(0, 0, 12, 0) - 180) < 1e-9);
  assert.ok(Math.abs(angularSeparationDeg(0, 45, 6, 45) - 60) < 1e-9);
  assert.ok(Math.abs(angularSeparationDeg(0, -45, 6, -45) - 60) < 1e-9);
});

test('angularSeparationDeg converts RA hours to degrees (regression pin)', () => {
  // Two points 1h apart in RA at dec +60: exact value acos(sin^2 60 + cos^2 60 * cos 15deg) = 7.483919 deg.
  // Treating RA hours as degrees would yield ~0.4986 deg instead.
  const actual = angularSeparationDeg(0, 60, 1, 60);
  assert.ok(Math.abs(actual - 7.483919) < 0.001, `expected ~7.483919deg, got ${actual}`);
});

test('next solar eclipse from 2026-01-01 is the annular eclipse of 2026-02-17', () => {
  const result = getNextSolarEclipse(new Date('2026-01-01T00:00:00Z'));
  assert.equal(result.kind, 'annular');
  assert.ok(Math.abs(minutesFrom(result.peak, '2026-02-17T12:12:00Z')) <= 3,
    `peak ${result.peak.toISOString()} must match greatest eclipse ~12:12 UT`);
  assert.ok(result.obscuration > 0 && result.obscuration < 1);
  assert.ok(Number.isFinite(result.distanceKm) && result.distanceKm > 0);
  assert.equal(typeof result.latitude, 'number');
  assert.equal(typeof result.longitude, 'number');
  const expectedCountdown = (result.peak.getTime() - utc('2026-01-01T00:00:00Z').getTime()) / 1000;
  assert.equal(result.countdownSeconds, expectedCountdown);
  assert.ok(result.countdownSeconds > 0);
});

test('following solar eclipses are the 2026-08-12 total and 2027-02-06 annular', () => {
  const total = getNextSolarEclipse(new Date('2026-02-18T00:00:00Z'));
  assert.equal(total.kind, 'total');
  assert.equal(total.obscuration, 1);
  assert.ok(Math.abs(minutesFrom(total.peak, '2026-08-12T17:46:00Z')) <= 3,
    `peak ${total.peak.toISOString()} must match greatest eclipse ~17:46 UT`);
  assert.ok(Number.isFinite(total.latitude) && Number.isFinite(total.longitude));

  const annular = getNextSolarEclipse(new Date('2026-08-13T00:00:00Z'));
  assert.equal(annular.kind, 'annular');
  assert.ok(Math.abs(minutesFrom(annular.peak, '2027-02-06T15:59:30Z')) <= 3,
    `peak ${annular.peak.toISOString()} must match greatest eclipse ~15:59 UT`);
  assert.ok(annular.obscuration > 0 && annular.obscuration < 1);
});

test('next lunar eclipse from 2026-01-01 is the total eclipse of 2026-03-03', () => {
  const result = getNextLunarEclipse(new Date('2026-01-01T00:00:00Z'));
  assert.equal(result.kind, 'total');
  assert.equal(result.obscuration, 1);
  assert.ok(Math.abs(minutesFrom(result.peak, '2026-03-03T11:34:00Z')) <= 3,
    `peak ${result.peak.toISOString()} must match greatest eclipse ~11:34 UT`);
  assert.ok(result.semiDurationPenumbralMinutes > 0);
  assert.ok(result.semiDurationPartialMinutes > 0);
  assert.ok(result.semiDurationTotalMinutes > 0);
  const expectedCountdown = (result.peak.getTime() - utc('2026-01-01T00:00:00Z').getTime()) / 1000;
  assert.equal(result.countdownSeconds, expectedCountdown);
});

test('next lunar eclipse after March 2026 is the partial eclipse of 2026-08-28', () => {
  const result = getNextLunarEclipse(new Date('2026-03-04T00:00:00Z'));
  assert.equal(result.kind, 'partial');
  assert.ok(Math.abs(minutesFrom(result.peak, '2026-08-28T04:13:00Z')) <= 3,
    `peak ${result.peak.toISOString()} must match greatest eclipse ~04:13 UT`);
  assert.ok(result.obscuration > 0 && result.obscuration < 1);
  assert.ok(result.semiDurationPartialMinutes > 0);
  assert.equal(result.semiDurationTotalMinutes, 0);
});

test('next Mercury transit is on 2032-11-13 with plausible geometry', () => {
  const result = getNextTransit('mercury', new Date('2026-01-01T00:00:00Z'));
  assert.equal(result.body, 'Mercury');
  assert.ok(Math.abs(minutesFrom(result.peak, '2032-11-13T08:54:00Z')) <= 5,
    `peak ${result.peak.toISOString()} must match greatest transit ~08:54 UT`);
  assert.ok(result.start < result.peak && result.peak < result.finish);
  const durationHours = (result.finish.getTime() - result.start.getTime()) / 3600000;
  assert.ok(durationHours > 3 && durationHours < 6, `transit duration ${durationHours}h`);
  assert.ok(Number.isFinite(result.separationArcminutes) && result.separationArcminutes > 0);
  assert.ok(result.separationArcminutes < 16, 'center separation must stay well inside the solar disc');
});

test('next Venus transit is the rare 2117-12-11 event', () => {
  const result = getNextTransit('Venus', new Date('2026-01-01T00:00:00Z'));
  assert.equal(result.body, 'Venus');
  assert.ok(Math.abs(minutesFrom(result.peak, '2117-12-11T02:48:00Z')) <= 10,
    `peak ${result.peak.toISOString()} must match greatest transit ~02:48 UT`);
  assert.ok(result.start < result.peak && result.peak < result.finish);
  assert.ok(result.separationArcminutes > 0 && result.separationArcminutes < 16);
});

test('oppositions of superior planets match almanac dates and 180-degrees geometry', () => {
  const events = getUpcomingOppositions(new Date('2026-02-01T00:00:00Z'));
  assert.deepEqual(events.map((e) => e.body), ['Saturn', 'Jupiter', 'Mars']);
  assert.ok(Math.abs(events[0].time.getTime() - utc('2026-10-04T00:00:00Z').getTime()) <= 48 * 60 * MS_PER_MINUTE,
    `Saturn opposition ${events[0].time.toISOString()} should be ~2026-10-04`);
  assert.ok(Math.abs(events[1].time.getTime() - utc('2027-02-10T12:00:00Z').getTime()) <= 48 * 60 * MS_PER_MINUTE,
    `Jupiter opposition ${events[1].time.toISOString()} should be ~2027-02-10/11`);
  assert.ok(Math.abs(events[2].time.getTime() - utc('2027-02-19T12:00:00Z').getTime()) <= 48 * 60 * MS_PER_MINUTE,
    `Mars opposition ${events[2].time.toISOString()} should be ~2027-02-19`);

  const observer = GREENWICH();
  for (const event of events) {
    const planetLon = eclipticLongitudeDeg(event.body, event.time, observer);
    const sunLon = eclipticLongitudeDeg('Sun', event.time, observer);
    let diff = ((planetLon - sunLon) % 180 + 180) % 180;
    if (diff > 90) diff -= 180;
    assert.ok(Math.abs(diff) < 0.05,
      `${event.body} at ${event.time.toISOString()} must be opposite the Sun, off by ${diff} deg`);
  }
});

test('season events for 2025 and 2026 match published almanac timestamps', () => {
  const y2026 = getSeasonEvents(2026);
  const expectations2026 = [
    ['marchEquinox', '2026-03-20T14:46:00Z'],
    ['juneSolstice', '2026-06-21T08:25:00Z'],
    ['septemberEquinox', '2026-09-23T00:05:00Z'],
    ['decemberSolstice', '2026-12-21T20:50:00Z']
  ];
  for (const [key, expectedIso] of expectations2026) {
    assert.ok(y2026[key] instanceof Date, `${key} must be a Date`);
    assert.ok(Math.abs(minutesFrom(y2026[key], expectedIso)) <= 2,
      `${key} ${y2026[key].toISOString()} must be within seconds of ${expectedIso}`);
  }

  const y2025 = getSeasonEvents(2025);
  const expectations2025 = [
    ['marchEquinox', '2025-03-20T09:01:00Z'],
    ['juneSolstice', '2025-06-21T02:42:00Z'],
    ['septemberEquinox', '2025-09-22T18:19:00Z'],
    ['decemberSolstice', '2025-12-21T15:03:00Z']
  ];
  for (const [key, expectedIso] of expectations2025) {
    assert.ok(Math.abs(minutesFrom(y2025[key], expectedIso)) <= 2,
      `${key} ${y2025[key].toISOString()} must be within seconds of ${expectedIso}`);
  }
});

test('conjunction scan detects the 2020 great conjunction with correct geometry', () => {
  const events = getUpcomingConjunctions(new Date('2020-11-15T00:00:00Z'), GREENWICH(), 60);
  const greatConjunction = events.find((e) => e.bodyA === 'Jupiter' && e.bodyB === 'Saturn');
  assert.ok(greatConjunction, 'great conjunction must be detected in the 60-day window');
  assert.ok(Math.abs(minutesFrom(greatConjunction.time, '2020-12-21T18:22:00Z')) <= 90,
    `closest approach ${greatConjunction.time.toISOString()} must match published 18:22 UTC +- 90min`);
  assert.ok(Math.abs(greatConjunction.separationDegrees - 0.102) <= 0.007,
    `minimum separation ${greatConjunction.separationDegrees} must match published ~0.102deg`);

  const observer = GREENWICH();
  const probe = (hours) => {
    const date = new Date(greatConjunction.time.getTime() + hours * 3600000);
    const a = Equator(Body.Jupiter, date, observer, true, true);
    const b = Equator(Body.Saturn, date, observer, true, true);
    return angularSeparationDeg(a.ra, a.dec, b.ra, b.dec);
  };
  assert.ok(greatConjunction.separationDegrees < probe(-6));
  assert.ok(greatConjunction.separationDegrees < probe(6));

  for (const event of events) {
    assert.ok(event.separationDegrees > 0 && event.separationDegrees <= CONJUNCTION_THRESHOLD_DEG);
    assert.ok(CONJUNCTION_BODIES.indexOf(event.bodyA) < CONJUNCTION_BODIES.indexOf(event.bodyB));
  }
});

test('conjunction scan finds the close Venus-Mars approach of January 2026', () => {
  const events = getUpcomingConjunctions(new Date('2026-01-01T00:00:00Z'), GREENWICH());
  assert.ok(events.length > 0, 'a 30-day window in Jan 2026 must contain close approaches');
  const venusMars = events.find((e) => e.bodyA === 'Venus' && e.bodyB === 'Mars');
  assert.ok(venusMars, 'Venus-Mars close approach must be flagged');
  assert.ok(Math.abs(minutesFrom(venusMars.time, '2026-01-08T03:12:00Z')) <= 120,
    `Venus-Mars minimum ${venusMars.time.toISOString()} must match Horizons-derived ~03:12 UTC`);
  assert.ok(Math.abs(venusMars.separationDegrees - 0.1738) <= 0.01,
    `Venus-Mars minimum separation ${venusMars.separationDegrees} must match Horizons ~0.174deg`);
});

test('conjunction results are chronologically ordered, bounded and distinct per pair', () => {
  const events = getUpcomingConjunctions(new Date('2026-08-01T00:00:00Z'), GREENWICH());
  assert.ok(events.length >= 1);
  let previousMs = 0;
  for (const event of events) {
    assert.ok(event.time instanceof Date && !Number.isNaN(event.time.getTime()));
    const ms = event.time.getTime();
    assert.ok(ms >= utc('2026-08-01T00:00:00Z').getTime());
    assert.ok(ms <= utc('2026-08-31T00:00:00Z').getTime());
    assert.ok(ms >= previousMs, 'events must be sorted chronologically');
    previousMs = ms;
    assert.ok(event.separationDegrees <= CONJUNCTION_THRESHOLD_DEG);
  }
  const mercuryJupiter = events.find((e) => e.bodyA === 'Mercury' && e.bodyB === 'Jupiter');
  assert.ok(mercuryJupiter, 'Mercury-Jupiter August 2026 close approach must appear');
  assert.ok(Math.abs(minutesFrom(mercuryJupiter.time, '2026-08-15T10:43:00Z')) <= 360);
  assert.ok(mercuryJupiter.separationDegrees < 1);

  const seenPairs = new Map();
  for (const event of events) {
    const key = `${event.bodyA}|${event.bodyB}`;
    if (seenPairs.has(key)) {
      assert.ok(event.time.getTime() - seenPairs.get(key) >= 2 * MS_PER_DAY,
        `pair ${key} cannot have two dips closer than two days`);
    }
    seenPairs.set(key, event.time.getTime());
  }
});

test('invalid inputs raise typed errors instead of returning fake events', () => {
  assert.throws(() => getNextSolarEclipse('not-a-date'), TypeError);
  assert.throws(() => getNextLunarEclipse(Number.NaN), TypeError);
  assert.throws(() => getNextTransit('Saturn', new Date()), RangeError);
  assert.throws(() => getNextTransit(undefined, new Date()), RangeError);
  assert.throws(() => getUpcomingConjunctions(new Date(), null), TypeError);
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 5000]) {
    assert.throws(
      () => getUpcomingConjunctions(new Date('2026-01-01T00:00:00Z'), GREENWICH(), bad),
      RangeError
    );
  }
  assert.throws(() => getUpcomingOppositions(new Date(), []), RangeError);
  assert.throws(() => getUpcomingOppositions(new Date(), 'Venus'), RangeError);
  assert.throws(() => getSeasonEvents(2026.5), TypeError);
  assert.throws(() => getSeasonEvents('2026'), TypeError);
});
