import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_BODIES,
  getObserver,
  getBodyPosition,
  getMoonData,
  getTwilightWindows,
  getVisibleBodies,
  moonPhaseName
} from '../public/lib/astro.js';

const ARCMIN = 1 / 60;
const MS_PER_MINUTE = 60000;

// Reference sites (geodetic WGS84 coordinates matching the JPL Horizons runs)
const GREENWICH = () => getObserver(51.4779, -0.0015, 45);
const TOKYO = () => getObserver(35.6762, 139.6503, 40);
const NEW_YORK = () => getObserver(40.7128, -74.0060, 10);

function utc(iso) {
  return new Date(iso);
}

function minutesBetween(actual, expectedIso) {
  return Math.abs(actual.getTime() - utc(expectedIso).getTime()) / MS_PER_MINUTE;
}

// ---------------------------------------------------------------------------
// Golden ephemeris extracted from NASA/JPL Horizons (DE441, ITRF93 observer,
// EOP-corrected). "el" is Horizons refracted elevation, directly comparable to
// this module's refraction-corrected altitude above the horizon; "ra"/"dec"
// are Horizons airless apparent (equinox-of-date, aberration-corrected)
// coordinates, comparable to the module's topocentric RA/Dec.
// ---------------------------------------------------------------------------
const HORIZONS_GOLDEN_POSITIONS = [
  {
    body: 'Sun',
    observer: GREENWICH,
    date: '2026-03-20T12:00:00Z',
    az: 177.624262,
    el: 38.471941,
    raDeg: 359.89495,
    dec: -0.0474
  },
  {
    body: 'Moon',
    observer: TOKYO,
    date: '2026-01-15T00:00:00Z',
    az: 184.252476,
    el: 26.104648,
    raDeg: 249.78076,
    dec: -28.12285
  },
  {
    body: 'Mercury',
    observer: NEW_YORK,
    date: '2026-04-08T15:00:00Z',
    az: 172.813738,
    el: 43.650203,
    raDeg: 353.0984,
    dec: -5.40666
  },
  {
    body: 'Venus',
    observer: TOKYO,
    date: '2026-03-25T04:00:00Z',
    az: 181.165578,
    el: 62.687575,
    raDeg: 21.74524,
    dec: 8.35948
  },
  {
    body: 'Mars',
    observer: NEW_YORK,
    date: '2026-10-01T13:00:00Z',
    az: 198.068126,
    el: 69.192958,
    raDeg: 124.50641,
    dec: 20.7107
  },
  {
    body: 'Jupiter',
    observer: NEW_YORK,
    date: '2026-02-20T01:00:00Z',
    az: 137.987814,
    el: 67.596568,
    raDeg: 107.0547,
    dec: 22.84861
  },
  {
    body: 'Saturn',
    observer: GREENWICH,
    date: '2026-09-20T23:00:00Z',
    az: 145.266824,
    el: 35.776134,
    raDeg: 12.413,
    dec: 2.39261
  }
];

test('astro module exposes the documented API surface', () => {
  for (const fn of [
    getObserver,
    getBodyPosition,
    getMoonData,
    getTwilightWindows,
    getVisibleBodies,
    moonPhaseName
  ]) {
    assert.equal(typeof fn, 'function');
  }
  assert.deepEqual([...SUPPORTED_BODIES].sort(), [
    'Jupiter', 'Mars', 'Mercury', 'Moon', 'Saturn', 'Sun', 'Venus'
  ]);
});

test('getObserver validates inputs and produces an engine-compatible observer', () => {
  const observer = getObserver(51.4779, -0.0015, 45);
  assert.equal(observer.latitude, 51.4779);
  assert.equal(observer.longitude, -0.0015);
  assert.equal(observer.height, 45);

  assert.throws(() => getObserver(91, 0, 0), RangeError);
  assert.throws(() => getObserver(-90.5, 0, 0), RangeError);
  assert.throws(() => getObserver(0, 180.1, 0), RangeError);
  assert.throws(() => getObserver(NaN, 0, 0), RangeError);
  assert.throws(() => getObserver(0, Infinity, 0), RangeError);
  assert.throws(() => getObserver(0, 0, Number.NaN), RangeError);
  assert.ok(getObserver(0, 0)); // elevation defaults to sea level
});

test('getBodyPosition rejects unsupported bodies and invalid dates', () => {
  const observer = GREENWICH();
  assert.throws(
    () => getBodyPosition('Pluto', utc('2026-01-01T00:00:00Z'), observer),
    /Unsupported celestial body/
  );
  assert.throws(
    () => getBodyPosition('Earth', utc('2026-01-01T00:00:00Z'), observer),
    /Unsupported celestial body/
  );
  assert.throws(
    () => getBodyPosition('Sun', 'not-a-date', observer),
    TypeError
  );
});

test('computed Az/Alt/RA/Dec match JPL Horizons reference ephemeris within 1 arcminute', () => {
  for (const golden of HORIZONS_GOLDEN_POSITIONS) {
    const position = getBodyPosition(golden.body, utc(golden.date), golden.observer());
    const context = `${golden.body} @ ${golden.date}`;
    const fail = (label, got, want) =>
      `${context} ${label}: got ${got.toFixed(6)}deg, want ${want.toFixed(6)}deg ` +
      `(delta ${((got - want) * 60).toFixed(2)} arcmin exceeds ${ARCMIN * 60}')`;

    assert.ok(
      Math.abs(position.azimuth - golden.az) <= ARCMIN,
      fail('azimuth', position.azimuth, golden.az)
    );
    assert.ok(
      Math.abs(position.altitude - golden.el) <= ARCMIN,
      fail('altitude', position.altitude, golden.el)
    );
    const raDeg = position.rightAscension * 15;
    assert.ok(
      Math.abs(raDeg - golden.raDeg) <= ARCMIN,
      fail('right ascension', raDeg, golden.raDeg)
    );
    assert.ok(
      Math.abs(position.declination - golden.dec) <= ARCMIN,
      fail('declination', position.declination, golden.dec)
    );
  }
});

test('visual magnitudes stay within physical bounds for the golden instants', () => {
  const cases = [
    { body: 'Sun', max: -25.5, min: -28 },
    { body: 'Venus', max: -3.0, min: -5.0 },
    { body: 'Jupiter', max: -1.5, min: -3.0 },
    { body: 'Saturn', max: 2.0, min: -0.5 },
    { body: 'Mercury', max: 2.0, min: -2.5 }
  ];
  for (const { body, max, min } of cases) {
    const golden = HORIZONS_GOLDEN_POSITIONS.find((g) => g.body === body);
    const { visualMagnitude } = getBodyPosition(body, utc(golden.date), golden.observer());
    assert.ok(
      visualMagnitude >= min && visualMagnitude <= max,
      `${body} magnitude ${visualMagnitude.toFixed(2)} outside plausible range [${min}, ${max}]`
    );
  }
});

test('position results are normalized and self-consistent', () => {
  const position = getBodyPosition('jupiter', utc('2026-02-20T01:00:00Z'), NEW_YORK());
  assert.equal(position.body, 'Jupiter'); // case-insensitive lookup normalizes
  assert.ok(position.azimuth >= 0 && position.azimuth < 360, 'azimuth in [0,360)');
  assert.ok(position.altitude > -90 && position.altitude < 90, 'altitude in (-90,90)');
  assert.ok(position.rightAscension >= 0 && position.rightAscension < 24, 'RA in sidereal hours [0,24)');
  assert.ok(Number.isFinite(position.visualMagnitude));

  const again = getBodyPosition('JUPITER', utc('2026-02-20T01:00:00Z'), NEW_YORK());
  assert.deepEqual(again, position, 'computation is deterministic');
});

test('moonPhaseName maps ecliptic elongation onto the eight canonical phases', () => {
  assert.equal(moonPhaseName(0), 'New Moon');
  assert.equal(moonPhaseName(22.4), 'New Moon');
  assert.equal(moonPhaseName(337.5), 'New Moon');
  assert.equal(moonPhaseName(359.9), 'New Moon');
  assert.equal(moonPhaseName(22.5), 'Waxing Crescent');
  assert.equal(moonPhaseName(67.4), 'Waxing Crescent');
  assert.equal(moonPhaseName(67.5), 'First Quarter');
  assert.equal(moonPhaseName(112.4), 'First Quarter');
  assert.equal(moonPhaseName(112.5), 'Waxing Gibbous');
  assert.equal(moonPhaseName(157.4), 'Waxing Gibbous');
  assert.equal(moonPhaseName(157.5), 'Full Moon');
  assert.equal(moonPhaseName(202.4), 'Full Moon');
  assert.equal(moonPhaseName(202.5), 'Waning Gibbous');
  assert.equal(moonPhaseName(247.4), 'Waning Gibbous');
  assert.equal(moonPhaseName(247.5), 'Third Quarter');
  assert.equal(moonPhaseName(292.4), 'Third Quarter');
  assert.equal(moonPhaseName(292.5), 'Waning Crescent');
  assert.equal(moonPhaseName(337.4), 'Waning Crescent');
  assert.equal(moonPhaseName(-90), 'Third Quarter'); // wraps negatives
});

test('getMoonData agrees with known eclipse phase anchors', () => {
  // Total solar eclipse of 2024-04-08: greatest eclipse 18:17-18:18 UT,
  // exact conjunction (new moon) 18:21 UT. Query after conjunction.
  const solarEclipse = getMoonData(utc('2024-04-08T18:30:00Z'), NEW_YORK());
  assert.equal(solarEclipse.phaseName, 'New Moon');
  assert.ok(solarEclipse.illuminationFraction < 0.005,
    `new-moon illumination should be ~0, got ${solarEclipse.illuminationFraction}`);
  assert.ok(solarEclipse.ageDays !== null && solarEclipse.ageDays < 1.5,
    `moon age at solar eclipse should be <1.5 days, got ${solarEclipse.ageDays}`);
  const solarElong = solarEclipse.phaseAngleDegrees;
  assert.ok(solarElong < 1 || solarElong > 359,
    `elongation at new moon should be ~0/360, got ${solarElong}`);

  // Total lunar eclipse of 2019-01-21 (greatest ~04:12 UT) => Full Moon.
  const lunarEclipse = getMoonData(utc('2019-01-21T04:12:00Z'), GREENWICH());
  assert.equal(lunarEclipse.phaseName, 'Full Moon');
  assert.ok(lunarEclipse.illuminationFraction > 0.995,
    `full-moon illumination should be ~1, got ${lunarEclipse.illuminationFraction}`);
  assert.ok(lunarEclipse.ageDays > 13 && lunarEclipse.ageDays < 16,
    `moon age at lunar eclipse should be ~14.8 days, got ${lunarEclipse.ageDays}`);
  const lunarElong = lunarEclipse.phaseAngleDegrees;
  assert.ok(Math.abs(lunarElong - 180) < 1,
    `elongation at full moon should be ~180, got ${lunarElong}`);

  // Structural invariants for any instant.
  assert.ok(solarEclipse.illuminationFraction >= 0 && solarEclipse.illuminationFraction <= 1);
  assert.ok(solarEclipse.phaseAngleDegrees >= 0 && solarEclipse.phaseAngleDegrees < 360);
  assert.ok(solarEclipse.azimuth >= 0 && solarEclipse.azimuth < 360);
  assert.ok(Number.isFinite(solarEclipse.altitude));
  assert.ok(Number.isFinite(solarEclipse.visualMagnitude));
});

test('getMoonData reports a monotonically increasing age across a lunar cycle', () => {
  const observer = GREENWICH();
  let previousAge = -1;
  for (let hours = 0; hours <= 24 * 28; hours += 6) {
    const t = new Date(Date.UTC(2026, 0, 20, 12, 0, 0) + hours * 3600000);
    const { ageDays } = getMoonData(t, observer);
    assert.ok(ageDays > previousAge, `moon age must increase at ${t.toISOString()}`);
    assert.ok(ageDays < 30, `synodic age must stay under 30 days, got ${ageDays}`);
    previousAge = ageDays;
  }
});

test('rise/set/transit match JPL Horizons TVH reference times within convention spread', () => {
  // Horizons TVH applies its own "yellow-light" refraction model at the
  // horizon while astronomy-engine uses the standard almanac convention
  // (fixed 34 arcminute refraction + semidiameter + horizon dip). Reputable
  // sources legitimately disagree by up to ~2 minutes near the horizon;
  // transits are convention-free and are held to a much tighter tolerance.
  const riseSetToleranceMinutes = 3;
  const transitToleranceMinutes = 1;
  const cases = [
    {
      name: 'Greenwich 2026-03-20',
      observer: GREENWICH(),
      input: '2026-03-20T12:00:00Z',
      solarNoon: '2026-03-20T12:08:00Z',
      sunrise: '2026-03-20T06:02:00Z',
      sunset: '2026-03-20T18:15:00Z'
    },
    {
      name: 'Tokyo 2026-01-15',
      observer: TOKYO(),
      input: '2026-01-15T00:00:00Z',
      solarNoon: '2026-01-15T02:51:00Z',
      sunrise: '2026-01-14T21:50:00Z', // 2026-01-15 06:50 JST
      sunset: '2026-01-15T07:53:00Z'
    },
    {
      name: 'New York 2026-06-21',
      observer: NEW_YORK(),
      input: '2026-06-21T12:00:00Z',
      solarNoon: '2026-06-21T16:58:00Z',
      sunrise: '2026-06-21T09:25:00Z', // 05:25 EDT
      sunset: '2026-06-22T00:32:00Z' // 20:32 EDT
    }
  ];

  for (const c of cases) {
    const windows = getTwilightWindows(utc(c.input), c.observer);
    assert.ok(minutesBetween(windows.solarNoon, c.solarNoon) <= transitToleranceMinutes,
      `${c.name} solar noon: ${windows.solarNoon.toISOString()} vs ${c.solarNoon}`);
    assert.ok(minutesBetween(windows.sunrise, c.sunrise) <= riseSetToleranceMinutes,
      `${c.name} sunrise: ${windows.sunrise.toISOString()} vs ${c.sunrise}`);
    assert.ok(minutesBetween(windows.sunset, c.sunset) <= riseSetToleranceMinutes,
      `${c.name} sunset: ${windows.sunset.toISOString()} vs ${c.sunset}`);

    // Day-symmetry sanity around the (convention-free) transit.
    const halfDayAsymmetryMinutes =
      Math.abs((windows.solarNoon.getTime() - windows.sunrise.getTime()) -
        (windows.sunset.getTime() - windows.solarNoon.getTime())) / MS_PER_MINUTE;
    assert.ok(halfDayAsymmetryMinutes <= 4,
      `${c.name} morning/afternoon halves should be near-symmetric, off by ${halfDayAsymmetryMinutes.toFixed(1)}min`);
  }
});

test('twilight dusk instants match Horizons-derived crossings at the equinox', () => {
  // Crossings interpolated from a 1-minute JPL Horizons airless elevation grid
  // for Greenwich (51.4779N) over the night of 2026-03-20 -> 2026-03-21.
  const windows = getTwilightWindows(utc('2026-03-20T12:00:00Z'), GREENWICH());
  const tolMinutes = 1.5;
  const checks = [
    ['civilDusk', '2026-03-20T18:46:20Z'],
    ['nauticalDusk', '2026-03-20T19:25:45Z'],
    ['astronomicalDusk', '2026-03-20T20:06:49Z']
  ];
  for (const [key, expected] of checks) {
    assert.ok(windows[key], `${key} must exist at Greenwich near the equinox`);
    assert.ok(minutesBetween(windows[key], expected) <= tolMinutes,
      `${key}: ${windows[key].toISOString()} vs ${expected}`);
  }

  // Dawn crossings for the following morning belong to the next solar day.
  const nextMorning = getTwilightWindows(utc('2026-03-21T12:00:00Z'), GREENWICH());
  const dawnChecks = [
    ['civilDawn', '2026-03-21T05:27:22Z'],
    ['nauticalDawn', '2026-03-21T04:48:01Z'],
    ['astronomicalDawn', '2026-03-21T04:07:00Z']
  ];
  for (const [key, expected] of dawnChecks) {
    assert.ok(nextMorning[key], `${key} must exist at Greenwich near the equinox`);
    assert.ok(minutesBetween(nextMorning[key], expected) <= tolMinutes,
      `${key}: ${nextMorning[key].toISOString()} vs ${expected}`);
  }
});

test('twilight windows are strictly ordered and physically consistent', () => {
  const windows = getTwilightWindows(utc('2026-06-21T12:00:00Z'), NEW_YORK());
  const sequence = [
    windows.astronomicalDawn,
    windows.nauticalDawn,
    windows.civilDawn,
    windows.sunrise,
    windows.solarNoon,
    windows.sunset,
    windows.civilDusk,
    windows.nauticalDusk,
    windows.astronomicalDusk
  ];
  for (let i = 1; i < sequence.length; i++) {
    assert.ok(sequence[i] instanceof Date, `event ${i} missing`);
    assert.ok(sequence[i].getTime() > sequence[i - 1].getTime(),
      `events must be chronological at index ${i}`);
  }

  // The windows describe one almanac-style solar day (that day's morning
  // dawns before its noon, its evening dusks after). Tonight's darkness
  // therefore spans this evening's astronomical dusk into the NEXT solar
  // day's astronomical dawn, obtained from the following day's call.
  const nextDay = getTwilightWindows(utc('2026-06-22T12:00:00Z'), NEW_YORK());
  const darknessHours =
    (nextDay.astronomicalDawn.getTime() - windows.astronomicalDusk.getTime()) / 3600000;
  assert.ok(darknessHours > 0.5 && darknessHours < 6,
    `NYC solstice night should have a short dark stretch (~3.7h), got ${darknessHours.toFixed(2)}h`);

  const dayLengthHours =
    (windows.sunset.getTime() - windows.sunrise.getTime()) / 3600000;
  assert.ok(dayLengthHours > 14.5 && dayLengthHours < 16,
    `NYC solstice day length should be ~15.1h, got ${dayLengthHours.toFixed(2)}h`);
});

test('astronomical darkness never begins at Greenwich around the June solstice', () => {
  // Minimum solar altitude at 51.48N on the solstice is about -15 degrees,
  // so the Sun never reaches the -18 degree astronomical threshold.
  const windows = getTwilightWindows(utc('2026-06-21T11:55:00Z'), GREENWICH());
  assert.equal(windows.astronomicalDusk, null, 'astronomical dusk must be null');
  assert.equal(windows.astronomicalDawn, null, 'astronomical dawn must be null');
  assert.ok(windows.nauticalDusk, 'nautical dusk still occurs');
  assert.ok(windows.nauticalDawn, 'nautical dawn still occurs');
  assert.ok(windows.sunset && windows.sunrise, 'sun still rises and sets');

  // Madrid (40.42N) does reach full darkness on the same night.
  const madrid = getTwilightWindows(utc('2026-06-21T11:55:00Z'), getObserver(40.4168, -3.7038, 667));
  assert.ok(madrid.astronomicalDusk, 'Madrid reaches astronomical darkness at the solstice');
  assert.ok(madrid.astronomicalDawn, 'Madrid sees the astronomical dawn');
});

test('getVisibleBodies returns horizon-visible bodies sorted brightest-first', () => {
  const visible = getVisibleBodies(utc('2026-02-20T01:00:00Z'), NEW_YORK());

  assert.ok(visible.length > 0, 'at least one body must be visible');
  for (let i = 0; i < visible.length; i++) {
    assert.ok(visible[i].altitude > 0, `${visible[i].body} must be above the horizon`);
    if (i > 0) {
      assert.ok(visible[i].visualMagnitude >= visible[i - 1].visualMagnitude,
        'result must be sorted by ascending visual magnitude (brightest first)');
    }
  }

  const names = visible.map((p) => p.body);
  assert.ok(names.includes('Jupiter'), 'Jupiter was 67.6 degrees high at this instant');
  assert.ok(!names.includes('Sun'), 'Sun must be absent below the horizon');

  for (const entry of visible) {
    const direct = getBodyPosition(entry.body, utc('2026-02-20T01:00:00Z'), NEW_YORK());
    assert.deepEqual(entry, direct, `${entry.body} entry must match getBodyPosition output`);
  }
});

test('getVisibleBodies can be empty and handles polar extremes without throwing', () => {
  // Deep polar night in Antarctica winter: Sun far below horizon; whether any
  // planet is up depends on geometry, so only assert structural validity.
  const antarctic = getVisibleBodies(utc('2026-06-21T12:00:00Z'), getObserver(-89.9, 0, 2835));
  for (const entry of antarctic) {
    assert.ok(entry.altitude > 0);
  }

  const midnightSun = getVisibleBodies(utc('2026-06-21T12:00:00Z'), getObserver(78.2232, 15.6267, 0));
  assert.ok(midnightSun.some((p) => p.body === 'Sun'),
    'Sun must be visible above Svalbard during the midnight sun');
});
