import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ISS_SATID,
  WHERETHEISS_ENDPOINT,
  POSITION_TICK_MS,
  FALLBACK_POLL_MS,
  TRACK_MINUTES_BACK,
  TRACK_MINUTES_AHEAD,
  TRACK_STEP_SEC,
  PASS_HORIZON_HOURS,
  PASS_STEP_SEC,
  PASS_MIN_ALT_DEG,
  PASS_TWILIGHT_SUN_ALT_DEG,
  EARTH_MEAN_RADIUS_KM,
  WORLD_COASTLINES,
  normalizeLongitudeDeg,
  footprintRadiusKm,
  projectEquirectangular,
  createSatrec,
  propagateToGeodetic,
  groundHeadingDeg,
  initialBearingDeg,
  sampleGroundTrack,
  splitTrackSegments,
  describeHeadingOctant,
  formatLatitude,
  formatLongitude,
  composeIssStrip,
  composeIssPlain,
  sanitizeLivePosition,
  fetchIssLivePosition,
  resolveMapPalette,
  paintWorldMap,
  createIssTracker,
  observerGd,
  sunStateKm,
  satelliteSunlit,
  sunAltitudeDeg,
  estimateVisualMagnitude,
  classifyPassSamples,
  findSatellitePasses,
  describeCompassShort,
  formatPassCountdown,
  composePassPlain,
  composePassStrip,
  passBadgeText,
  selectDisplayPass,
  createIssPassPlanner,
  TIANGONG_SATID,
  STARLINK_SATIDS,
  PASS_NAKED_EYE_MAG,
  FLEET_MAX_PASSES_PER_TARGET,
  SATELLITE_FLEET,
  passIsNakedEye,
  formatSignedMagnitude,
  composeFleetPlain,
  findFleetPasses,
  createSatelliteFleet
} from '../public/lib/satellites.js';
import { gstime, propagate, eciToEcf, ecfToLookAngles } from '../public/lib/vendor/satellite.js';
import { getBodyPosition, getObserver } from '../public/lib/astro.js';

const PASS_MUNICH = { latDeg: 48.137, lonDeg: 11.575, elevationKm: 0.52 };
const MUNICH_GD = observerGd(48.137, 11.575, 0.52);

function altitudeAtMs(satrec, ms, gd) {
  const date = new Date(ms);
  const result = propagate(satrec, date);
  if (!result || !result.position) return null;
  return ecfToLookAngles(gd, eciToEcf(result.position, gstime(date))).elevation * DEG_PER_RAD;
}

const ISS_LINE1 = '1 25544U 98067A   26234.50053383  .00009133  00000+0  17025-3 0  9997';
const ISS_LINE2 = '2 25544  51.6331 331.8814 0007668  72.6488 287.5339 15.49570248582031';
const DEG_PER_RAD = 180 / Math.PI;

function epochDate(satrec) {
  return new Date(Math.round((satrec.jdsatepoch - 2440587.5) * 86400000));
}

function createElementStub(overrides = {}) {
  const element = {
    textContent: '',
    hidden: false,
    disabled: false,
    style: {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    getAttribute() {
      return null;
    }
  };
  return Object.assign(element, overrides);
}

function createCanvasStub(width = 720, height = 360) {
  const ctx = { ops: [], styles: {} };
  for (const method of [
    'clearRect', 'beginPath', 'moveTo', 'lineTo', 'closePath',
    'fill', 'stroke', 'save', 'restore'
  ]) {
    ctx[method] = (...args) => ctx.ops.push([method, args]);
  }
  return Object.assign(createElementStub(), {
    width,
    height,
    getContext: () => ctx,
    __ctx: ctx
  });
}

function createTrackerEnvironment({ withCanvas = true } = {}) {
  const intervals = [];
  let nextId = 1;
  const clearedIds = [];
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
    }
  };
  const canvas = withCanvas ? createCanvasStub() : null;
  const beacon = createElementStub({ hidden: true });
  const elements = new Map(
    Object.entries({
      'iss-world-map': canvas,
      'iss-beacon': beacon,
      'iss-plain': createElementStub(),
      'iss-strip': createElementStub(),
      'iss-latitude': createElementStub(),
      'iss-longitude': createElementStub(),
      'iss-altitude': createElementStub(),
      'iss-speed': createElementStub(),
      'iss-source-tag': createElementStub()
    })
  );
  const docListeners = new Map();
  const doc = {
    defaultView: win,
    hidden: false,
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type) || [];
      const index = arr.indexOf(fn);
      if (index >= 0) arr.splice(index, 1);
    },
    fire(type) {
      for (const fn of [...(docListeners.get(type) || [])]) fn();
    }
  };
  const els = Object.fromEntries(
    [...elements.entries()].map(([id, el]) => [id.replace('iss-', '').replace('-world-map', 'Map'), el])
  );
  return { win, doc, intervals, clearedIds, canvas, beacon, els, docListeners };
}

test('satellites module pins constants and ships a sane coastline dataset', async () => {
  assert.equal(ISS_SATID, 25544);
  assert.equal(WHERETHEISS_ENDPOINT, 'https://api.wheretheiss.at/v1/satellites/25544');
  assert.equal(POSITION_TICK_MS, 1000);
  assert.equal(FALLBACK_POLL_MS, 5000);
  assert.equal(TRACK_MINUTES_BACK, 40);
  assert.equal(TRACK_MINUTES_AHEAD, 20);
  assert.equal(TRACK_STEP_SEC, 30);
  assert.ok(WORLD_COASTLINES.length >= 12, 'major landmass outlines must exist');
  for (const outline of WORLD_COASTLINES) {
    assert.ok(outline.length >= 6 && outline.length % 2 === 0, 'outlines are flat lon/lat pairs');
    for (let i = 0; i < outline.length; i += 2) {
      assert.ok(outline[i] >= -180 && outline[i] <= 180, 'longitude in range');
      assert.ok(outline[i + 1] >= -90 && outline[i + 1] <= 90, 'latitude in range');
    }
  }
  const antarctica = WORLD_COASTLINES.reduce(
    (min, outline) => Math.min(min, ...outline.filter((_, i) => i % 2 === 1)),
    Infinity
  );
  assert.ok(antarctica <= -70, 'Antarctic coastline reaches polar latitudes');
  const hasAustralia = WORLD_COASTLINES.some((outline) => {
    for (let i = 0; i < outline.length; i += 2) {
      if (outline[i] >= 113 && outline[i] <= 154 && outline[i + 1] >= -40 && outline[i + 1] <= -10) return true;
    }
    return false;
  });
  assert.ok(hasAustralia, 'Australian landmass outline present');
});

test('createSatrec initializes from a real TLE and rejects corrupt input', () => {
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  assert.ok(satrec, 'real ISS pair must initialize');
  assert.equal(satrec.error, 0);
  assert.ok(Number.isFinite(satrec.jdsatepoch));
  assert.equal(createSatrec(null, ISS_LINE2), null);
  assert.equal(createSatrec(ISS_LINE1, null), null);
  assert.equal(createSatrec('', ''), null);
  assert.equal(createSatrec(ISS_LINE1.slice(0, 40), ISS_LINE2), null, 'truncated line rejected');
  assert.equal(createSatrec('garbage line one', 'garbage line two'), null);
});

test('SGP4 propagation yields physical ISS coordinates at the TLE epoch', () => {
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const atEpoch = epochDate(satrec);
  const position = propagateToGeodetic(satrec, atEpoch);
  assert.ok(position, 'propagation must succeed');
  assert.equal(position.source, 'sgp4');
  assert.ok(position.altitudeKm >= 350 && position.altitudeKm <= 550, `altitude ${position.altitudeKm}`);
  assert.ok(position.speedKmS >= 6.5 && position.speedKmS <= 9, `speed ${position.speedKmS}`);
  assert.ok(position.speedKmH >= 23400 && position.speedKmH <= 32400, 'speed converts to km/h');
  assert.ok(Math.abs(position.latitudeDeg) <= 52.3, `sub-satellite latitude ${position.latitudeDeg} within inclination`);
  assert.ok(position.longitudeDeg >= -180 && position.longitudeDeg <= 180);
  assert.ok(position.footprintRadiusKm >= 1800 && position.footprintRadiusKm <= 2700, `footprint ${position.footprintRadiusKm}`);
  assert.ok(Number.isFinite(position.headingDeg), 'heading computed from track probe');

  const repeat = propagateToGeodetic(satrec, atEpoch);
  assert.deepEqual(repeat, position, 'deterministic for identical inputs');
});

test('geodetic output cross-checks independent GMST longitude reconstruction', () => {
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const date = new Date(epochDate(satrec).getTime() + 1234567);
  const result = propagateToGeodetic(satrec, date);
  assert.ok(result);
  const gmstRad = gstime(date);
  const eci = propagate(satrec, date);
  assert.ok(eci.position);

  const rawLonDeg = (Math.atan2(eci.position.y, eci.position.x) * DEG_PER_RAD) - gmstRad * DEG_PER_RAD;
  const expectedLon = normalizeLongitudeDeg(rawLonDeg);
  assert.ok(
    Math.abs(expectedLon - result.longitudeDeg) < 1e-6,
    `wrapper longitude ${result.longitudeDeg} vs manual ${expectedLon}`
  );

  const geocentricLatDeg =
    (Math.atan2(eci.position.z, Math.hypot(eci.position.x, eci.position.y)) * DEG_PER_RAD);
  assert.ok(
    Math.abs(geocentricLatDeg - result.latitudeDeg) < 0.25,
    'geodetic latitude stays near geocentric latitude (flattening only)'
  );
});

test('guards and normalization handle degenerate inputs without throwing', () => {
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  assert.equal(propagateToGeodetic(null, new Date()), null);
  assert.equal(propagateToGeodetic({}, new Date()), null);
  assert.equal(propagateToGeodetic(satrec, new Date('not-a-date')), null);
  assert.equal(normalizeLongitudeDeg(180), 180);
  assert.equal(normalizeLongitudeDeg(-180), 180);
  assert.equal(normalizeLongitudeDeg(190), -170);
  assert.equal(normalizeLongitudeDeg(-190), 170);
  assert.equal(normalizeLongitudeDeg(Number.NaN), null);
  assert.equal(sampleGroundTrack(null, new Date()).length, 0);
  assert.equal(sampleGroundTrack(satrec, new Date('nope')).length, 0);
  assert.equal(splitTrackSegments('nonsense').length, 0);
});

test('footprint radius matches the geometric horizon formula', () => {
  const R = 6371;
  for (const alt of [200, 420, 550]) {
    const expected = R * Math.acos(R / (R + alt));
    assert.ok(Math.abs(footprintRadiusKm(alt) - expected) < 1e-9, `footprint(${alt})`);
  }
  assert.equal(footprintRadiusKm(0), 0);
  assert.equal(footprintRadiusKm(-5), 0);
  assert.equal(footprintRadiusKm(Number.NaN), 0);
});

test('ground-track sampling is monotonic, bounded by inclination and evenly stepped', () => {
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const moment = new Date(epochDate(satrec).getTime() + 600000);
  const track = sampleGroundTrack(satrec, moment);
  const expectedSpanMin = TRACK_MINUTES_BACK + TRACK_MINUTES_AHEAD;
  assert.ok(track.length >= expectedSpanMin * 2 && track.length <= (expectedSpanMin * 60) / TRACK_STEP_SEC + 1);
  for (let i = 1; i < track.length; i++) {
    assert.ok(track[i].timeMs > track[i - 1].timeMs, 'times strictly increasing');
    assert.ok(
      track[i].timeMs - track[i - 1].timeMs <= TRACK_STEP_SEC * 1000 + 1,
      'sample spacing honors the step'
    );
    assert.ok(Math.abs(track[i].latitudeDeg) <= 52.3);
  }
  const aheadOnly = sampleGroundTrack(satrec, moment, { minutesBack: 0, minutesAhead: 1, stepSec: 20 });
  assert.ok(aheadOnly.every((point) => point.timeMs >= moment.getTime()));
});

test('splitTrackSegments breaks only across the antimeridian', () => {
  const unwrapped = [
    { latitudeDeg: 0, longitudeDeg: 170 },
    { latitudeDeg: 1, longitudeDeg: 175 },
    { latitudeDeg: 2, longitudeDeg: -175 }
  ];
  const segments = splitTrackSegments(unwrapped);
  assert.equal(segments.length, 2);
  assert.deepEqual(segments[1], [{ latitudeDeg: 2, longitudeDeg: -175 }]);
  assert.equal(splitTrackSegments(unwrapped.slice(0, 2)).length, 1);
});

test('projection math maps the equirectangular grid correctly', () => {
  assert.deepEqual(projectEquirectangular(0, 0, 720, 360), { x: 360, y: 180 });
  assert.deepEqual(projectEquirectangular(90, -179, 720, 360), { x: 2, y: 0 });
  assert.equal(projectEquirectangular(90, -180, 720, 360).x, 720, 'antimeridian normalizes to +180');
  assert.deepEqual(projectEquirectangular(-90, 180, 720, 360), { x: 720, y: 360 });
  const west = projectEquirectangular(0, -90, 720, 360);
  assert.equal(west.x, 180);
  assert.ok(projectEquirectangular(45, 0).y < 180, 'north is up');
});

test('bearing helper and heading octants agree on cardinal geometry', () => {
  assert.equal(initialBearingDeg(0, 0, 1, 0), 0);
  assert.equal(initialBearingDeg(0, 0, 0, 1), 90);
  assert.equal(initialBearingDeg(0, 0, 0, -1), 270);
  assert.equal(initialBearingDeg(0, 0, -1, 0), 180);
  assert.equal(describeHeadingOctant(0), 'north');
  assert.equal(describeHeadingOctant(45), 'north-east');
  assert.equal(describeHeadingOctant(225), 'south-west');
  assert.equal(describeHeadingOctant(359.9), 'north');
  assert.equal(describeHeadingOctant(-90), 'west');
  assert.equal(describeHeadingOctant(Number.NaN), null);
  assert.equal(describeHeadingOctant(null), null);
});

test('dual-layer telemetry composers pin the instrument copy', () => {
  const position = {
    latitudeDeg: 48.1372,
    longitudeDeg: 11.5755,
    altitudeKm: 420.64,
    speedKmH: 27582.4,
    headingDeg: 225,
    source: 'sgp4'
  };
  assert.equal(composeIssStrip(position), 'LAT +48.1\u00B0 \u00B7 LON +11.6\u00B0 \u00B7 ALT 421 KM \u00B7 SPD 27,582 KM/H');
  assert.equal(composeIssStrip({ ...position, latitudeDeg: -33.86 }),
    'LAT \u221233.9\u00B0 \u00B7 LON +11.6\u00B0 \u00B7 ALT 421 KM \u00B7 SPD 27,582 KM/H');
  assert.equal(
    composeIssPlain(position),
    'The ISS is 421 km above Earth, tracking south-west at roughly 27,582 km/h.'
  );
  assert.equal(
    composeIssPlain({ ...position, headingDeg: null }),
    'The ISS is 421 km above Earth, moving at roughly 27,582 km/h.'
  );
  assert.equal(composeIssPlain(null), 'Station position unavailable right now.');
  assert.equal(composeIssStrip(null), 'LAT \u2014 \u00B7 LON \u2014 \u00B7 ALT \u2014 KM \u00B7 SPD \u2014');
  assert.equal(formatLatitude(48.1372), '48.1\u00B0 N');
  assert.equal(formatLatitude(-33.86), '33.9\u00B0 S');
  assert.equal(formatLongitude(11.5755), '11.6\u00B0 E');
  assert.equal(formatLongitude(-158.03), '158.0\u00B0 W');
  assert.equal(formatLatitude(Number.NaN), '\u2014');
});

test('WhereTheISS fallback maps valid payloads and rejects malformed ones', async () => {
  const payload = { latitude: 47.6, longitude: -122.3, altitude: 421.2, velocity: 27558, heading: 241.5 };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => payload };
  };
  const position = await fetchIssLivePosition(fetchImpl);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, WHERETHEISS_ENDPOINT);
  assert.equal(position.source, 'wheretheiss');
  assert.equal(position.latitudeDeg, 47.6);
  assert.equal(position.longitudeDeg, -122.3);
  assert.ok(Math.abs(position.speedKmS - 27558 / 3600) < 1e-9);
  assert.equal(position.headingDeg, 241.5);
  assert.ok(position.footprintRadiusKm > 0);

  assert.equal(await fetchIssLivePosition(async () => ({ ok: false, status: 503 })), null);
  assert.equal(await fetchIssLivePosition(async () => { throw new Error('offline'); }), null);
  assert.equal(await fetchIssLivePosition(async () => ({ ok: true, json: async () => { throw new Error('bad json'); } })), null);
  assert.equal(await fetchIssLivePosition(null), null);
  assert.equal(sanitizeLivePosition({ ...payload, latitude: 95 }), null);
  assert.equal(sanitizeLivePosition({ ...payload, velocity: -1 }), null);
  assert.equal(sanitizeLivePosition({ ...payload, altitude: 0 }), null);
  assert.equal(sanitizeLivePosition('nonsense'), null);
  assert.equal(sanitizeLivePosition(null), null);

  const hung = async () => new Promise(() => {});
  const started = Date.now();
  assert.equal(await fetchIssLivePosition(hung, WHERETHEISS_ENDPOINT, 15), null, 'timeout aborts hung feeds');
  assert.ok(Date.now() - started < 2000);
});

test('map painting writes canvas commands and adapts palette tokens', () => {
  const canvas = createCanvasStub();
  assert.equal(paintWorldMap(canvas.__ctx, 720, 360, {}, {}), true);
  assert.ok(canvas.__ctx.ops.some(([op]) => op === 'clearRect'));
  assert.ok(canvas.__ctx.ops.some(([op]) => op === 'fill'), 'landmasses filled');
  const strokes = canvas.__ctx.ops.filter(([op]) => op === 'stroke');
  assert.ok(strokes.length >= 2, 'graticule plus coastlines stroked');
  assert.equal(paintWorldMap(null, 720, 360, {}, {}), false);
  const palette = resolveMapPalette((name) =>
    name === '--color-orbit-cyan' ? '#ff0000' : name === '--color-surface-elevated' ? '#101010' : null
  );
  assert.equal(palette.track, '#ff0000');
  assert.equal(palette.land, '#101010');
  assert.equal(palette.coast, '#2a334a');
  assert.equal(resolveMapPalette(null).track, '#38bdf8');
  assert.equal(resolveMapPalette(() => { throw new Error('no dom'); }).graticule, '#1f2637');
});

test('tracker propagates live SGP4 positions each second and paints the mini map', async () => {
  const env = createTrackerEnvironment();
  let fakeNow = Date.UTC(2026, 7, 23, 12, 0, 0);
  const tracker = createIssTracker(env.doc, {
    getTle: async () => ({ satId: 25544, name: 'ISS (ZARYA)', line1: ISS_LINE1, line2: ISS_LINE2 }),
    now: () => new Date(fakeNow)
  });
  assert.ok(tracker);
  await tracker.whenReady;
  const state = tracker.getState();
  assert.equal(state.mode, 'sgp4');
  assert.ok(state.position, 'first tick rendered immediately');
  assert.equal(env.els['source-tag'].textContent, '[ SGP4 ]');
  assert.match(env.els.strip.textContent, /^LAT [+\u2212]\d/);
  assert.match(env.els.plain.textContent, /km above Earth/);
  assert.ok(env.beacon.style.left.endsWith('%') && env.beacon.style.top.endsWith('%'));
  const leftPct = parseFloat(env.beacon.style.left);
  assert.ok(leftPct >= 0 && leftPct <= 100);
  assert.equal(env.beacon.hidden, false);
  assert.ok(env.canvas.__ctx.ops.some(([op]) => op === 'clearRect'), 'mini map painted');
  assert.ok(state.trackLength > 50, 'ground track sampled around current fix');
  assert.equal(env.intervals.length, 1);
  assert.equal(env.intervals[0].ms, POSITION_TICK_MS);

  env.els.strip.textContent = '';
  fakeNow += 60000;
  env.intervals[0].fn();
  assert.match(env.els.strip.textContent, /^LAT [+\u2212]\d/, 'interval tick recomputes from RAM');
  assert.equal(env.intervals.length, 1, 'single healthy ticker, no re-fetch loop');
  tracker.destroy();
});

test('tracker pauses computation while the document is hidden and resumes on return', async () => {
  const env = createTrackerEnvironment();
  let ticks = 0;
  const tracker = createIssTracker(env.doc, {
    getTle: async () => ({ satId: 25544, name: 'ISS (ZARYA)', line1: ISS_LINE1, line2: ISS_LINE2 }),
    now: () => {
      ticks += 1;
      return new Date(Date.UTC(2026, 7, 23, 12, 0, 0));
    }
  });
  await tracker.whenReady;
  const ticksAfterReady = ticks;
  env.doc.hidden = true;
  env.doc.fire('visibilitychange');
  assert.ok(env.clearedIds.length >= 1, 'ticker cleared on hide');
  assert.equal(env.intervals.length, 0, 'no timers run while hidden');
  const frozenTicks = ticks;
  env.intervals.forEach((entry) => entry.fn());
  assert.equal(ticks, frozenTicks, 'hidden ticks perform zero work');

  env.doc.hidden = false;
  env.doc.fire('visibilitychange');
  assert.ok(env.intervals.length === 1, 'ticker restored on visible');
  assert.ok(ticks > frozenTicks, 'visible transition triggers an immediate refresh');
  assert.ok(ticksAfterReady >= 1);
  tracker.destroy();
});

test('tracker falls back to WhereTheISS when cached elements are unusable', async () => {
  const env = createTrackerEnvironment();
  const corrupted = ISS_LINE1.slice(0, 68) + (ISS_LINE1.endsWith('7') ? '8' : '7');
  const calls = [];
  const tracker = createIssTracker(env.doc, {
    getTle: async () => ({ satId: 25544, name: 'ISS (ZARYA)', line1: corrupted, line2: ISS_LINE2 }),
    fetchImpl: async (url) => {
      calls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ latitude: -12.5, longitude: 130.9, altitude: 419.8, velocity: 27591 })
      };
    }
  });
  await tracker.whenReady;
  assert.equal(tracker.getState().mode, 'fallback');
  assert.equal(calls.length, 1);
  assert.equal(calls[0], WHERETHEISS_ENDPOINT);
  assert.equal(env.els['source-tag'].textContent, '[ LIVE FEED ]');
  assert.match(env.els.strip.textContent, /ALT 420 KM/);
  assert.match(env.els.plain.textContent, /moving at roughly 27,591 km\/h/);
  assert.equal(env.intervals[0].ms, FALLBACK_POLL_MS);
  tracker.destroy();
});

test('tracker degrades honestly when both SGP4 elements and backup feed fail', async () => {
  const env = createTrackerEnvironment();
  const tracker = createIssTracker(env.doc, {
    getTle: async () => null,
    fetchImpl: async () => {
      throw new Error('network down');
    }
  });
  await tracker.whenReady;
  assert.equal(tracker.getState().mode, 'fallback');
  assert.equal(tracker.getState().position, null);
  assert.match(env.els.plain.textContent, /unreachable/);
  assert.equal(env.els['source-tag'].textContent, '[ OFFLINE ]');
  assert.equal(env.beacon.hidden, true, 'beacon stays hidden without any fix');
  assert.equal(env.intervals[0].ms, FALLBACK_POLL_MS, 'polling continues so recovery is automatic');
  tracker.destroy();
});

test('tracker switches to the backup feed when SGP4 fails mid-flight', async () => {
  const env = createTrackerEnvironment();
  let call = 0;
  const good = new Date(Date.UTC(2026, 7, 23, 12, 0, 0));
  const tracker = createIssTracker(env.doc, {
    getTle: async () => ({ satId: 25544, name: 'ISS (ZARYA)', line1: ISS_LINE1, line2: ISS_LINE2 }),
    now: () => {
      call += 1;
      return call === 1 ? good : new Date(Number.NaN);
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ latitude: 10, longitude: 20, altitude: 418, velocity: 27600 })
    })
  });
  await tracker.whenReady;
  assert.equal(tracker.getState().mode, 'sgp4');
  tracker.tick();
  assert.equal(tracker.getState().mode, 'fallback', 'failed propagation flips to backup feed');
  assert.match(env.els.plain.textContent, /backup position feed|live position feed/i);
  tracker.destroy();
});

test('destroy tears down timers and listeners; incomplete DOM returns null', async () => {
  const env = createTrackerEnvironment();
  const tracker = createIssTracker(env.doc, {
    getTle: async () => ({ satId: 25544, name: 'ISS (ZARYA)', line1: ISS_LINE1, line2: ISS_LINE2 })
  });
  await tracker.whenReady;
  const registered = env.docListeners.get('visibilitychange');
  assert.ok(registered && registered.length === 1);
  tracker.destroy();
  assert.ok(env.clearedIds.length >= 1, 'active ticker cleared');
  assert.equal(env.docListeners.get('visibilitychange').length, 0, 'listener removed');
  tracker.tick();
  tracker.destroy();

  const partial = createTrackerEnvironment();
  partial.doc.getElementById = (id) => (id === 'iss-world-map' ? createCanvasStub() : null);
  assert.equal(createIssTracker(partial.doc, { getTle: async () => null }), null);
  assert.equal(createIssTracker({ defaultView: null, getElementById: () => null }), null);
});

test('pass prediction constants pin the documented scan contract', () => {
  assert.equal(PASS_HORIZON_HOURS, 48);
  assert.equal(PASS_STEP_SEC, 10);
  assert.equal(PASS_MIN_ALT_DEG, 10);
  assert.equal(PASS_TWILIGHT_SUN_ALT_DEG, -6);
});

test('observerGd converts degrees to radians and rejects invalid coordinates', () => {
  const gd = observerGd(48.137, 11.575, 0.52);
  assert.ok(Math.abs(gd.latitude - 48.137 / DEG_PER_RAD) < 1e-12);
  assert.ok(Math.abs(gd.longitude - 11.575 / DEG_PER_RAD) < 1e-12);
  assert.equal(gd.height, 0.52);
  assert.equal(observerGd(10, 190).longitude, (-170) / DEG_PER_RAD, 'longitude wraps into [-180, 180]');
  assert.equal(observerGd(95, 0), null);
  assert.equal(observerGd(Number.NaN, 0), null);
  assert.equal(observerGd(48.137, 'west'), null);
});

test('low-precision solar state stays on physical bands and anchors the equinoxes', () => {
  const march = sunStateKm(new Date('2026-03-20T12:00:00Z'));
  assert.ok(march);
  const marchRaHours = ((march.rightAscensionDeg / 15) % 24 + 24) % 24;
  assert.ok(Math.min(marchRaHours, 24 - marchRaHours) < 0.25, `March RA ${marchRaHours}h near zero`);
  assert.ok(Math.abs(march.declinationDeg) < 0.5, `March declination ${march.declinationDeg}`);
  const distanceAu =
    Math.hypot(march.x, march.y, march.z) / 149597870.7;
  assert.ok(distanceAu > 0.98 && distanceAu < 1.02, `sun distance ${distanceAu} AU`);
  const september = sunStateKm(new Date('2026-09-23T00:03:00Z'));
  const septemberRaHours = september.rightAscensionDeg / 15;
  assert.ok(Math.abs(septemberRaHours - 12) < 0.25, `September RA ${septemberRaHours}h near 12h`);
  assert.ok(Math.abs(september.declinationDeg) < 0.5);
  assert.equal(sunStateKm(new Date('nope')), null);
});

test('geometric sun altitude agrees with the astronomy-engine wrapper', () => {
  const berlinObserver = getObserver(52.52, 13.405, 40);
  const cases = [
    new Date('2026-06-21T10:00:00Z'),
    new Date('2026-08-23T12:00:00Z'),
    new Date('2026-01-15T22:30:00Z')
  ];
  for (const when of cases) {
    const mine = sunAltitudeDeg(when, observerGd(52.52, 13.405, 40));
    const reference = getBodyPosition('Sun', when, berlinObserver);
    assert.ok(
      Math.abs(mine - reference.altitude) < 0.35,
      `sun altitude ${mine} diverges from wrapper ${reference.altitude}`
    );
  }
  assert.equal(sunAltitudeDeg(new Date('nope'), MUNICH_GD), null);
  assert.equal(sunAltitudeDeg(new Date(), null), null);
});

test('cylindrical shadow geometry classifies sunlit versus eclipsed positions', () => {
  const sun = { x: 1.4e8, y: 2e7, z: 0 };
  assert.equal(satelliteSunlit({ x: 7000, y: 0, z: 0 }, sun), true, 'sunward hemisphere is lit');
  assert.equal(satelliteSunlit({ x: -7000, y: 0, z: 0 }, sun), false, 'anti-sunar low orbit eclipsed');
  assert.equal(
    satelliteSunlit({ x: -60000, y: EARTH_MEAN_RADIUS_KM + 25, z: 0 }, { x: 1e8, y: 0, z: 0 }),
    true,
    'just outside the shadow cylinder is lit'
  );
  assert.equal(
    satelliteSunlit({ x: -60000, y: -(EARTH_MEAN_RADIUS_KM - 25), z: 0 }, { x: 1e8, y: 0, z: 0 }),
    false,
    'just inside the shadow cylinder is eclipsed'
  );
  assert.equal(satelliteSunlit(null, sun), null);
  assert.equal(satelliteSunlit({ x: Number.NaN, y: 0, z: 0 }, sun), null);
});

test('visual magnitude model calibrates to the documented ISS brightness band', () => {
  const halfPhase = estimateVisualMagnitude(1000, Math.PI / 2);
  assert.ok(Math.abs(halfPhase - (-1.0)) < 0.05, `1000 km half-phase magnitude ${halfPhase}`);
  const zenith = estimateVisualMagnitude(420, 65 / DEG_PER_RAD);
  assert.ok(zenith >= -3.8 && zenith <= -2.9, `zenith pass magnitude ${zenith} inside ISS band`);
  assert.ok(
    estimateVisualMagnitude(2000, Math.PI / 2) > estimateVisualMagnitude(1000, Math.PI / 2),
    'dimmer with range'
  );
  assert.ok(
    estimateVisualMagnitude(1000, 170 / DEG_PER_RAD) > estimateVisualMagnitude(1000, Math.PI / 2),
    'dimmer near new-moon geometry phase angle'
  );
  assert.equal(estimateVisualMagnitude(500, Number.NaN), null);
  assert.equal(estimateVisualMagnitude(-5, Math.PI / 2), null);
});

test('findSatellitePasses yields refined physically plausible flyovers over Munich', () => {
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const start = new Date(epochDate(satrec).getTime() + 3600000);
  const passes = findSatellitePasses(satrec, PASS_MUNICH, { startDate: start });
  assert.ok(passes.length >= 4 && passes.length <= 20, `pass count ${passes.length} plausible for 48h`);
  const seenStarts = new Set();
  for (const pass of passes) {
    assert.ok(pass.startMs < pass.peakMs && pass.peakMs < pass.endMs, 'rise/culmination/set ordered');
    assert.ok(pass.durationSec >= 120 && pass.durationSec <= 720, `duration ${pass.durationSec}`);
    assert.ok(Math.abs((pass.endMs - pass.startMs) / 1000 - pass.durationSec) < 1e-6);
    assert.ok(pass.peakAltitudeDeg > PASS_MIN_ALT_DEG && pass.peakAltitudeDeg <= 90);
    for (const azimuth of [pass.startAzimuthDeg, pass.endAzimuthDeg, pass.peakAzimuthDeg]) {
      assert.ok(azimuth >= 0 && azimuth < 360, `azimuth ${azimuth} in range`);
    }
    assert.ok(['visible', 'daylight', 'eclipsed'].includes(pass.visibility), 'visibility enum');
    assert.ok(pass.visibleFraction >= 0 && pass.visibleFraction <= 1);
    assert.ok(pass.sunlitFraction >= 0 && pass.sunlitFraction <= 1);
    assert.ok(Number.isFinite(pass.peakMagnitude) && pass.peakMagnitude > -4 && pass.peakMagnitude < 6,
      `peak magnitude ${pass.peakMagnitude} sane`);
    assert.ok(pass.samples.length >= 10, 'trajectory sampled at the documented step');
    for (let i = 1; i < pass.samples.length; i++) {
      const gap = pass.samples[i].timeMs - pass.samples[i - 1].timeMs;
      assert.ok(gap > 0 && gap <= PASS_STEP_SEC * 1000, `sample gap ${gap} within the 10 s step`);
      assert.ok(pass.samples[i].altitudeDeg > -90 && pass.samples[i].altitudeDeg < 90);
    }
    assert.ok(!seenStarts.has(pass.startMs), 'passes unique');
    seenStarts.add(pass.startMs);
  }

  const first = passes[0];
  const riseAlt = altitudeAtMs(satrec, first.startMs, MUNICH_GD);
  const setAlt = altitudeAtMs(satrec, first.endMs, MUNICH_GD);
  assert.ok(Math.abs(riseAlt - PASS_MIN_ALT_DEG) < 0.05, `refined rise altitude ${riseAlt}`);
  assert.ok(Math.abs(setAlt - PASS_MIN_ALT_DEG) < 0.05, `refined set altitude ${setAlt}`);

  const probeMs = Math.min(45000, (first.endMs - first.startMs) / 4);
  const beforePeak = altitudeAtMs(satrec, first.peakMs - probeMs, MUNICH_GD);
  const afterPeak = altitudeAtMs(satrec, first.peakMs + probeMs, MUNICH_GD);
  assert.ok(first.peakAltitudeDeg > beforePeak && first.peakAltitudeDeg > afterPeak,
    'culmination strictly exceeds bracketing probes');

  const classifications = new Set(passes.map((p) => p.visibility));
  assert.ok(classifications.has('visible'), 'at least one naked-eye-visible pass exists in the window');
  assert.ok(classifications.has('daylight'), 'daytime passes are labeled rather than hidden');
  for (const pass of passes) {
    if (pass.visibleFraction === 0) assert.notEqual(pass.visibility, 'visible');
    if (pass.visibleFraction >= 0.5) assert.equal(pass.visibility, 'visible');
  }

  const again = findSatellitePasses(satrec, PASS_MUNICH, { startDate: start });
  assert.deepEqual(again, passes, 'prediction is deterministic for identical inputs');

  assert.deepEqual(findSatellitePasses(null, PASS_MUNICH, { startDate: start }), []);
  assert.deepEqual(findSatellitePasses(satrec, { latDeg: 999 }, { startDate: start }), []);
  const fallback = findSatellitePasses(satrec, PASS_MUNICH);
  assert.ok(fallback.length >= 1 && fallback.length <= 20,
    'missing startDate defaults to scanning from the current moment');
});

test('classification rules label daylight and earth-shadow passes honestly', () => {
  const dark = -12;
  const lit = { sunlit: true, sunAltDeg: dark };
  const unlit = { sunlit: false, sunAltDeg: dark };
  const bright = { sunlit: true, sunAltDeg: 5 };

  const visible = classifyPassSamples([lit, lit, lit, unlit]);
  assert.equal(visible.visibility, 'visible');
  assert.ok(Math.abs(visible.visibleFraction - 0.75) < 1e-12);
  assert.ok(Math.abs(visible.sunlitFraction - 0.75) < 1e-12);

  assert.equal(classifyPassSamples([bright, bright, bright]).visibility, 'daylight', 'broad daylight');
  assert.equal(classifyPassSamples([unlit, unlit, unlit]).visibility, 'eclipsed', 'full eclipse');
  assert.equal(classifyPassSamples([lit, bright, bright]).visibility, 'daylight', 'single glimpse, sky too bright dominates');
  assert.equal(classifyPassSamples([lit, unlit, unlit]).visibility, 'eclipsed', 'single glimpse, shadow dominates');
  assert.equal(
    classifyPassSamples([bright, bright], -6).visibility,
    'daylight',
    'custom twilight threshold honored'
  );
  assert.equal(classifyPassSamples([]), null);
  assert.throws(() => classifyPassSamples([{ sunAltDeg: 0 }]), TypeError);
  assert.throws(() => classifyPassSamples('nonsense'), TypeError);
});

test('pass telemetry composers pin the dual-layer copy and countdown ladder', () => {
  assert.equal(formatPassCountdown(42_000), '42s');
  assert.equal(formatPassCountdown((18 * 60 + 42) * 1000), '18m 42s');
  assert.equal(formatPassCountdown((3 * 3600 + 5 * 60) * 1000), '3h 05m');
  assert.equal(formatPassCountdown((26 * 3600 + 4 * 60) * 1000), '1d 02h');
  assert.equal(formatPassCountdown(0), '0s');
  assert.equal(formatPassCountdown(-5), '0s');
  assert.equal(formatPassCountdown(Number.NaN), '\u2014');

  assert.equal(describeCompassShort(350), 'N');
  assert.equal(describeCompassShort(45), 'NE');
  assert.equal(describeCompassShort(100), 'E');
  assert.equal(describeCompassShort(225), 'SW');
  assert.equal(describeCompassShort(Number.NaN), null);

  const pass = {
    startMs: Date.UTC(2026, 7, 23, 20, 39, 30),
    peakMs: Date.UTC(2026, 7, 23, 20, 43, 40),
    endMs: Date.UTC(2026, 7, 23, 20, 48, 10),
    startAzimuthDeg: 315,
    peakAzimuthDeg: 180,
    endAzimuthDeg: 135,
    peakAltitudeDeg: 68.2,
    durationSec: 520,
    visibility: 'visible',
    peakMagnitude: -3.46
  };
  assert.equal(
    composePassPlain(pass),
    'Rises north-west, peaks 68\u00B0 high toward the south, sets south-east.'
  );
  assert.equal(composePassPlain(null), 'Flyover details appear once a pass is predicted.');
  assert.equal(
    composePassStrip(pass, () => '20:42'),
    'RISE 20:42 AZ 315\u00B0 \u00B7 PEAK 20:42 +68\u00B0 \u00B7 SET 20:42 AZ 135\u00B0 \u00B7 MAG \u22123.5'
  );
  assert.equal(composePassStrip(null), 'RISE \u2014 \u00B7 PEAK \u2014 \u00B7 SET \u2014 \u00B7 MAG \u2014');
  assert.equal(passBadgeText('visible'), '[ VISIBLE TO NAKED EYE ]');
  assert.equal(passBadgeText('daylight'), '[ DAYLIGHT PASS ]');
  assert.equal(passBadgeText('eclipsed'), '[ IN EARTH SHADOW ]');
  assert.equal(passBadgeText('other'), null);
});

test('selectDisplayPass prefers the next naked-eye-visible flyover over labeled ones', () => {
  const now = 1_000_000;
  const past = { endMs: now - 1, visibility: 'visible' };
  const daylight = { endMs: now + 100, visibility: 'daylight' };
  const laterVisible = { endMs: now + 500, visibility: 'visible' };
  const eclipsedLater = { endMs: now + 900, visibility: 'eclipsed' };

  assert.equal(selectDisplayPass([past, daylight, laterVisible], now), laterVisible,
    'skips a labeled daylight pass when a visible one follows');
  assert.equal(selectDisplayPass([past, eclipsedLater, daylight], now), eclipsedLater,
    'falls back to the earliest future pass when nothing is visible');
  assert.equal(selectDisplayPass([past], now), null, 'ignores fully elapsed passes');
  assert.equal(selectDisplayPass([], now), null);
  assert.equal(selectDisplayPass(null, now), null);
});

function createElementWithListeners() {
  return {
    textContent: '',
    title: '',
    className: '',
    hidden: false,
    disabled: false,
    listeners: {},
    attributes: {},
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      const registered = this.listeners[type] || [];
      const index = registered.indexOf(fn);
      if (index >= 0) registered.splice(index, 1);
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return name in this.attributes ? this.attributes[name] : null;
    }
  };
}

function createPlannerEnvironment({ omit } = {}) {
  const intervals = [];
  let nextId = 1;
  const winListeners = new Map();
  const win = {
    setInterval(fn, ms) {
      const id = nextId++;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval(id) {
      const index = intervals.findIndex((entry) => entry.id === id);
      if (index >= 0) intervals.splice(index, 1);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const registered = winListeners.get(type) || [];
      const index = registered.indexOf(fn);
      if (index >= 0) registered.splice(index, 1);
    },
    dispatchEvent(event) {
      const type = event?.type;
      const registered = winListeners.get(type) || [];
      for (const fn of registered) fn(event);
      return true;
    }
  };
  const ids = [
    'iss-next-pass',
    'iss-max-alt',
    'iss-duration',
    'iss-pass-plain',
    'iss-pass-badge',
    'iss-pass-strip',
    'iss-show-pass'
  ].filter((id) => id !== omit);
  const elements = new Map(ids.map((id) => [id, createElementWithListeners()]));
  const docListeners = new Map();
  const doc = {
    defaultView: win,
    hidden: false,
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const registered = docListeners.get(type) || [];
      const index = registered.indexOf(fn);
      if (index >= 0) registered.splice(index, 1);
    },
    dispatchEvent(event) {
      const type = event?.type;
      const registered = docListeners.get(type) || [];
      for (const fn of registered) fn(event);
      return true;
    }
  };
  const PLANNER_KEYS = {
    'iss-next-pass': 'nextPass',
    'iss-max-alt': 'maxAlt',
    'iss-duration': 'duration',
    'iss-pass-plain': 'passPlain',
    'iss-pass-badge': 'passBadge',
    'iss-pass-strip': 'passStrip',
    'iss-show-pass': 'showPass'
  };
  const els = Object.fromEntries(
    [...elements.entries()].map(([id, el]) => [PLANNER_KEYS[id], el])
  );
  return { win, doc, intervals, els, docListeners, winListeners };
}

test('pass planner renders countdown, badge and toggles the sky-chart trajectory', async () => {
  const env = createPlannerEnvironment();
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const scanStart = new Date(epochDate(satrec).getTime() + 3600000);
  let viewedMs = scanStart.getTime();
  const toggles = [];
  const planner = createIssPassPlanner(env.doc, {
    getSatrec: async () => satrec,
    now: () => new Date(scanStart.getTime()),
    getTime: () => new Date(viewedMs),
    formatClock: () => '20:42',
    rescanIntervalMs: 6 * 3600 * 1000,
    onTrajectoryToggle: (payload) => toggles.push(payload)
  });
  assert.ok(planner);
  assert.match(env.els.passPlain.textContent, /Flyover predictions appear once your location is set\./);

  const [locationListener] = env.docListeners.get('locationchange');
  assert.ok(locationListener, 'planner subscribes to locationchange');
  locationListener({ detail: { lat: 48.137, lon: 11.575, elevation: 520 } });
  assert.match(env.els.passPlain.textContent, /Scanning the next 48 hours/);
  await planner.refresh();

  assert.match(env.els.nextPass.textContent, /^In \d/, `countdown rendered: ${env.els.nextPass.textContent}`);
  assert.ok(env.els.nextPass.title.startsWith('2026-'), 'title carries the absolute ISO rise time');
  assert.match(env.els.maxAlt.textContent, /^\d{1,2}\u00B0$/);
  assert.match(env.els.duration.textContent, /^[a-z0-9]+[mhd]/i);
  assert.equal(env.els.passBadge.hidden, false);
  assert.equal(env.els.passBadge.textContent, '[ VISIBLE TO NAKED EYE ]');
  assert.ok(env.els.passBadge.className.includes('is-visible'));
  assert.equal(env.els.showPass.disabled, false);
  assert.equal(env.els.showPass.getAttribute('aria-pressed'), 'false');

  env.els.showPass.listeners.click[0]();
  assert.equal(env.els.showPass.getAttribute('aria-pressed'), 'true');
  assert.ok(toggles.length >= 1);
  const shown = toggles[toggles.length - 1];
  assert.equal(shown.name, 'ISS');
  assert.equal(shown.satId, ISS_SATID);
  assert.ok(Array.isArray(shown.track) && shown.track.length >= 10);
  for (const point of shown.track) {
    assert.ok(Number.isFinite(point.timeMs));
    assert.ok(point.azimuthDeg >= 0 && point.azimuthDeg < 360);
    assert.ok(point.altitudeDeg > -90 && point.altitudeDeg <= 90);
  }

  env.els.showPass.listeners.click[0]();
  assert.equal(env.els.showPass.getAttribute('aria-pressed'), 'false');
  assert.equal(toggles[toggles.length - 1], null, 'second click clears the trajectory');

  const beforeTick = env.els.nextPass.textContent;
  viewedMs += 60000;
  planner.tick();
  assert.notEqual(env.els.nextPass.textContent, beforeTick, 'per-second tick advances the countdown');
  assert.match(env.els.nextPass.textContent, /^In \d/);

  planner.destroy();
});

test('planner stands down honestly without a location or usable elements', async () => {
  const env = createPlannerEnvironment();
  const toggles = [];
  const planner = createIssPassPlanner(env.doc, {
    getSatrec: async () => null,
    onTrajectoryToggle: (payload) => toggles.push(payload)
  });
  assert.ok(planner);
  assert.equal(env.intervals.length, 1);
  assert.match(env.els.passPlain.textContent, /Flyover predictions appear once your location is set\./);
  assert.equal(env.els.showPass.disabled, true);

  env.doc.hidden = true;
  planner.tick();
  env.doc.hidden = false;

  planner.applyLocation({ lat: 48.137, lon: 11.575 });
  await planner.refresh();
  assert.match(
    env.els.passPlain.textContent,
    /Orbital elements are unavailable/,
    'missing satrec renders the honest unavailable copy'
  );
  assert.equal(env.els.showPass.disabled, true);

  planner.applyLocation({ lat: 48.137, lon: 11.575 });
  planner.applyLocation(null);
  assert.match(env.els.passPlain.textContent, /location is set/, 'clearing the location restores standby');
  planner.destroy();

  assert.equal(env.intervals.length, 0, 'ticker cleared on destroy');
  assert.equal((env.docListeners.get('locationchange') || []).length, 0, 'locationchange listener removed');
});

test('planner requires its full element set', () => {
  const partial = createPlannerEnvironment({ omit: 'iss-pass-strip' });
  assert.equal(createIssPassPlanner(partial.doc, {}), null);
  const noWin = createPlannerEnvironment();
  noWin.doc.defaultView = null;
  assert.equal(createIssPassPlanner(noWin.doc, {}), null);
});

const CSS_LINE1 = '1 48274U 21035A   26234.46683157  .00014340  00000+0  18184-3 0  9999';
const CSS_LINE2 = '2 48274  41.4688 279.6646 0001556 255.0784 104.9883 15.59157790303510';
const STARLINK_LINE1 = '1 44723U 19074L   26354.12759531  .00030560  00000+0  58433-3 0  9993';
const STARLINK_LINE2 = '2 44723  53.0398 271.0335 0002947  82.5660 277.5682 15.47845121392829';

function fleetTleProvider(satId) {
  if (satId === ISS_SATID) return { satId, name: 'ISS (ZARYA)', line1: ISS_LINE1, line2: ISS_LINE2 };
  if (satId === TIANGONG_SATID) return { satId, name: 'CSS (TIANHE)', line1: CSS_LINE1, line2: CSS_LINE2 };
  if (satId === 44723) return { satId, name: 'STARLINK-1017', line1: STARLINK_LINE1, line2: STARLINK_LINE2 };
  return null;
}

test('fleet constants pin the tracked spacecraft roster and brightness threshold', () => {
  assert.equal(TIANGONG_SATID, 48274);
  assert.deepEqual(STARLINK_SATIDS, [44723, 49134, 51986, 54820, 56127]);
  assert.equal(PASS_NAKED_EYE_MAG, 3.5);
  assert.equal(FLEET_MAX_PASSES_PER_TARGET, 12);
  assert.deepEqual(SATELLITE_FLEET.map((entry) => entry.key), ['iss', 'tiangong', 'hst', 'starlink']);
  assert.deepEqual(
    SATELLITE_FLEET.map((entry) => entry.label),
    ['ISS (Zarya)', 'Tiangong (CSS)', 'Hubble (HST)', 'Bright Starlink Passes']
  );
  assert.deepEqual(
    SATELLITE_FLEET.flatMap((entry) => entry.satIds).sort((a, b) => a - b),
    [20580, 25544, 48274, ...STARLINK_SATIDS].sort((a, b) => a - b)
  );
});

test('naked-eye filter gates visible passes by peak magnitude and steers selection', () => {
  const mk = (peakMagnitude, visibility = 'visible') => ({ visibility, peakMagnitude });
  assert.equal(passIsNakedEye({ ...mk(-3.2), startMs: 100, endMs: 200 }), true);
  assert.equal(passIsNakedEye({ ...mk(3.5), startMs: 100, endMs: 200 }), true, 'boundary magnitude is inclusive');
  assert.equal(passIsNakedEye({ ...mk(3.51), startMs: 100, endMs: 200 }), false);
  assert.equal(passIsNakedEye({ ...mk(1.2), startMs: 100, endMs: 200 }, 0), false,
    'custom tighter threshold rejects passes above it');
  assert.equal(passIsNakedEye(mk(-3.2, 'daylight')), false);
  assert.equal(passIsNakedEye(mk(-3.2, 'eclipsed')), false);
  assert.equal(passIsNakedEye({ visibility: 'visible', peakMagnitude: Number.NaN }), false);
  assert.equal(passIsNakedEye(null), false);

  const now = 50;
  const dim = { ...mk(4.8), startMs: 100, endMs: 150 };
  const bright = { ...mk(-2.5), startMs: 200, endMs: 260 };
  const laterDim = { ...mk(4.2), startMs: 300, endMs: 360 };
  const daylight = { visibility: 'daylight', peakMagnitude: -3, startMs: 400, endMs: 450 };
  assert.equal(selectDisplayPass([dim, bright, laterDim], now, { preferNakedEye: true }), bright,
    'naked-eye preference skips a merely visible pass');
  assert.equal(selectDisplayPass([dim, laterDim], now, { preferNakedEye: true }), dim,
    'falls back to the first merely visible pass');
  assert.equal(selectDisplayPass([daylight, laterDim], now, { preferNakedEye: true }), laterDim,
    'a dim but dark-and-sunlit pass beats an earlier labeled daylight one');
  assert.equal(selectDisplayPass([daylight, dim], now), dim, 'legacy two-argument semantics unchanged');
});

test('findFleetPasses merges tagged chronological passes across the fleet', () => {
  const issSatrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const cssSatrec = createSatrec(CSS_LINE1, CSS_LINE2);
  const baseMs = Math.max(epochDate(issSatrec).getTime(), epochDate(cssSatrec).getTime()) + 3600000;
  const targets = [
    { satId: 25544, name: 'ISS', satrec: issSatrec },
    { satId: 48274, name: 'Tiangong', satrec: cssSatrec },
    { satId: 99999, name: 'Ghost', satrec: null }
  ];
  const options = { startDate: new Date(baseMs) };
  const passes = findFleetPasses(targets, PASS_MUNICH, options);
  assert.ok(passes.length >= 4, `merged pass count ${passes.length}`);
  const byId = new Set(passes.map((pass) => pass.satId));
  assert.ok(byId.has(25544), 'ISS passes present');
  assert.ok(byId.has(48274), 'Tiangong passes present');
  for (let i = 1; i < passes.length; i++) {
    assert.ok(passes[i].startMs >= passes[i - 1].startMs, 'merged passes sorted chronologically');
  }
  for (const pass of passes) {
    assert.ok(Number.isFinite(pass.startMs) && Number.isFinite(pass.endMs));
    assert.ok(['visible', 'daylight', 'eclipsed'].includes(pass.visibility));
    if (pass.satId === 25544) assert.equal(pass.name, 'ISS');
    if (pass.satId === 48274) assert.equal(pass.name, 'Tiangong');
  }
  assert.deepEqual(findFleetPasses(targets, PASS_MUNICH, options), passes, 'deterministic for identical inputs');
  assert.deepEqual(findFleetPasses([], PASS_MUNICH, options), []);
  assert.deepEqual(findFleetPasses('nonsense', PASS_MUNICH, options), []);
  assert.deepEqual(
    findFleetPasses([{ satId: 25544, name: 'ISS', satrec: null }, null], PASS_MUNICH, options),
    [],
    'targets without usable satrecs are skipped'
  );
  const unnamed = findFleetPasses(
    [{ satId: 25544, satrec: issSatrec }],
    PASS_MUNICH,
    { startDate: new Date(baseMs), maxPasses: 1 }
  );
  assert.ok(unnamed.length >= 1);
  assert.ok(unnamed.every((pass) => typeof pass.name === 'string' && pass.name.length > 0),
    'missing names fall back to catalog defaults');
});

test('fleet telemetry helpers pin per-target copy and signed magnitude formatting', () => {
  const position = {
    latitudeDeg: 48.1,
    longitudeDeg: 11.6,
    altitudeKm: 389.5,
    speedKmH: 27480.2,
    headingDeg: 100,
    source: 'sgp4'
  };
  assert.equal(
    composeFleetPlain(position, 'Tiangong'),
    'Tiangong is 390 km above Earth, tracking east at roughly 27,480 km/h.'
  );
  assert.equal(
    composeFleetPlain({ ...position, headingDeg: null }, 'ISS'),
    'ISS is 390 km above Earth, moving at roughly 27,480 km/h.'
  );
  assert.equal(composeFleetPlain(null, 'ISS'), 'Live position unavailable right now.');
  assert.equal(
    composeFleetPlain(position, ''),
    'The spacecraft is 390 km above Earth, tracking east at roughly 27,480 km/h.'
  );
  assert.equal(formatSignedMagnitude(-3.46), '\u22123.5');
  assert.equal(formatSignedMagnitude(4.14), '+4.1');
  assert.equal(formatSignedMagnitude(Number.NaN), '\u2014');
});

function createFleetChip(key) {
  const classes = new Set();
  const chip = {
    textContent: '',
    className: '',
    disabled: false,
    hidden: false,
    style: {},
    title: '',
    dataset: { fleetKey: key },
    listeners: {},
    attributes: {},
    classList: {
      toggle(cls, force) {
        const effective = force === undefined ? !classes.has(cls) : Boolean(force);
        if (effective) classes.add(cls);
        else classes.delete(cls);
      }
    },
    addEventListener(type, fn) {
      (chip.listeners[type] = chip.listeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      const registered = chip.listeners[type] || [];
      const index = registered.indexOf(fn);
      if (index >= 0) registered.splice(index, 1);
    },
    setAttribute(name, value) {
      chip.attributes[name] = String(value);
    },
    getAttribute(name) {
      return name in chip.attributes ? chip.attributes[name] : null;
    }
  };
  return chip;
}

function createFleetEnvironment({ omit } = {}) {
  const intervals = [];
  let nextId = 1;
  const winListeners = new Map();
  const win = {
    setInterval(fn, ms) {
      const id = nextId++;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval(id) {
      const index = intervals.findIndex((entry) => entry.id === id);
      if (index >= 0) intervals.splice(index, 1);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const registered = winListeners.get(type) || [];
      const index = registered.indexOf(fn);
      if (index >= 0) registered.splice(index, 1);
    },
    dispatchEvent(event) {
      const type = event?.type;
      const registered = winListeners.get(type) || [];
      for (const fn of registered) fn(event);
      return true;
    }
  };
  const chips = ['iss', 'tiangong', 'starlink'].map((key) => createFleetChip(key));
  const selector = {
    querySelectorAll: (sel) => (sel === '[data-fleet-key]' ? [...chips] : [])
  };
  const FLEET_IDS = {
    'iss-plain': 'plain',
    'iss-strip': 'strip',
    'iss-latitude': 'latitude',
    'iss-longitude': 'longitude',
    'iss-altitude': 'altitude',
    'iss-speed': 'speed',
    'iss-source-tag': 'sourceTag',
    'iss-next-pass': 'nextPass',
    'iss-max-alt': 'maxAlt',
    'iss-duration': 'duration',
    'iss-pass-plain': 'passPlain',
    'iss-pass-badge': 'badge',
    'iss-pass-strip': 'passStrip',
    'iss-show-pass': 'button'
  };
  const elements = new Map();
  elements.set('fleet-selector', omit === 'fleet-selector' ? null : selector);
  elements.set('iss-world-map', omit === 'iss-world-map' ? null : createCanvasStub());
  elements.set('iss-beacon', omit === 'iss-beacon' ? null : createElementStub({ hidden: true }));
  for (const [id, key] of Object.entries(FLEET_IDS)) {
    elements.set(id, omit === id ? null : createElementWithListeners());
  }
  const docListeners = new Map();
  const doc = {
    defaultView: win,
    hidden: false,
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const registered = docListeners.get(type) || [];
      const index = registered.indexOf(fn);
      if (index >= 0) registered.splice(index, 1);
    },
    dispatchEvent(event) {
      const type = event?.type;
      const registered = docListeners.get(type) || [];
      for (const fn of registered) fn(event);
      return true;
    }
  };
  const els = Object.fromEntries(
    Object.entries(FLEET_IDS).map(([id, key]) => [key, elements.get(id)])
  );
  return {
    win,
    doc,
    intervals,
    chips,
    canvas: elements.get('iss-world-map'),
    beacon: elements.get('iss-beacon'),
    els,
    docListeners,
    winListeners
  };
}

test('satellite fleet controller switches targets, filters bright passes and wires the chart trajectory', async () => {
  const env = createFleetEnvironment();
  let viewedMs =
    Math.max(epochDate(createSatrec(ISS_LINE1, ISS_LINE2)).getTime(),
      epochDate(createSatrec(CSS_LINE1, CSS_LINE2)).getTime()) + 3600000;
  const toggles = [];
  const fleetController = createSatelliteFleet(env.doc, {
    getTle: async (satId) => fleetTleProvider(satId),
    now: () => new Date(viewedMs),
    getTime: () => new Date(viewedMs),
    formatClock: () => '20:42',
    rescanIntervalMs: 6 * 3600 * 1000,
    onTrajectoryToggle: (payload) => toggles.push(payload)
  });
  assert.ok(fleetController);
  await fleetController.whenReady;

  const readyState = fleetController.getState();
  assert.equal(readyState.mode, 'sgp4', 'ISS live propagation renders once elements land');
  assert.ok(readyState.positionPresent);
  assert.match(env.els.strip.textContent, /^LAT [+\u2212]\d/);
  assert.equal(env.els.sourceTag.textContent, '[ SGP4 ]');
  assert.equal(env.beacon.hidden, false);
  assert.ok(env.chips[0].getAttribute('aria-pressed') === 'true');
  assert.ok(env.chips[1].getAttribute('aria-pressed') === 'false');

  const issSatrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const issWindow = findSatellitePasses(issSatrec, PASS_MUNICH, { startDate: new Date(viewedMs) });
  assert.ok(issWindow.some(passIsNakedEye), 'scan window contains a naked-eye ISS flyover');

  const [locationListener] = env.docListeners.get('locationchange');
  assert.ok(locationListener, 'fleet subscribes to locationchange');
  locationListener({ detail: { lat: 48.137, lon: 11.575, elevation: 520 } });
  assert.match(env.els.passPlain.textContent, /Scanning the next 48 hours/);
  await fleetController.refresh();

  const scanned = fleetController.getState();
  assert.ok(scanned.passCount > 0, `active group carries ${scanned.passCount} passes`);
  const selection = fleetController.getSelection();
  assert.ok(selection && Number.isFinite(selection.startMs));
  assert.equal(scanned.nakedEyeSelected, true, 'selection honors the naked-eye brightness filter');
  assert.match(env.els.nextPass.textContent, /^In \d/);
  assert.equal(env.els.badge.hidden, false);
  assert.equal(env.els.badge.textContent, '[ VISIBLE TO NAKED EYE ]');
  assert.ok(env.els.badge.className.includes('is-visible'));
  assert.match(env.els.maxAlt.textContent, /^\d{1,2}\u00B0$/);
  assert.match(env.els.duration.textContent, /^[a-z0-9]+[mhd]/i);
  assert.match(env.els.passPlain.textContent, /^ISS: /);
  assert.equal(env.els.button.disabled, false);

  env.chips[1].listeners.click[0]();
  assert.equal(env.chips[0].getAttribute('aria-pressed'), 'false');
  assert.equal(env.chips[1].getAttribute('aria-pressed'), 'true');
  assert.equal(fleetController.getState().activeKey, 'tiangong');
  assert.match(env.els.plain.textContent, /Tiangong is \d+ km above Earth/);
  assert.match(env.els.passPlain.textContent, /^Tiangong: /);

  env.chips[2].listeners.click[0]();
  assert.equal(fleetController.getState().activeKey, 'starlink');
  assert.match(env.els.nextPass.textContent, /^STARLINK-\d+ \u00B7 In /);
  assert.match(env.els.passPlain.textContent, /^STARLINK-\d+: /);
  assert.equal(env.els.badge.className.includes('hud-tag'), true);

  env.els.button.listeners.click[0]();
  const shown = toggles[toggles.length - 1];
  assert.ok(shown, 'trajectory payload emitted');
  assert.equal(shown.satId, 44723);
  assert.match(shown.name, /^STARLINK-/);
  assert.ok(Array.isArray(shown.track) && shown.track.length >= 2,
    'payload carries the selected pass trajectory');
  assert.deepEqual(shown.track, fleetController.getSelection().samples,
    'chart trajectory matches the selected pass samples exactly');
  env.els.button.listeners.click[0]();
  assert.equal(toggles[toggles.length - 1], null, 'second click clears the trajectory');

  const before = env.els.nextPass.textContent;
  viewedMs += 60000;
  fleetController.tick();
  assert.notEqual(env.els.nextPass.textContent, before, 'tick advances the countdown');

  env.doc.hidden = true;
  const snapshot = env.els.strip.textContent;
  fleetController.tick();
  assert.equal(env.els.strip.textContent, snapshot, 'hidden ticks perform zero work');
  env.doc.hidden = false;

  fleetController.destroy();
  assert.equal(env.intervals.length, 0, 'ticker cleared on destroy');
  assert.equal((env.docListeners.get('locationchange') || []).length, 0, 'locationchange listener removed');
  assert.equal(env.chips[2].listeners.click.length, 0, 'chip listeners removed');
  fleetController.tick();
});

test('fleet controller degrades honestly when elements are unavailable and requires its element set', async () => {
  const env = createFleetEnvironment();
  let viewedMs = epochDate(createSatrec(ISS_LINE1, ISS_LINE2)).getTime() + 3600000;
  const fleetController = createSatelliteFleet(env.doc, {
    getTle: async (satId) => (satId === TIANGONG_SATID ? null : fleetTleProvider(satId)),
    now: () => new Date(viewedMs),
    getTime: () => new Date(viewedMs)
  });
  assert.ok(fleetController);
  await fleetController.whenReady;

  env.chips[1].listeners.click[0]();
  const state = fleetController.getState();
  assert.equal(state.activeKey, 'tiangong');
  assert.equal(state.mode, 'unavailable', 'missing Tiangong elements degrade honestly');
  assert.match(env.els.plain.textContent, /Orbital elements for Tiangong \(CSS\) are unavailable/);
  assert.equal(env.els.sourceTag.textContent, '[ UNAVAILABLE ]');
  assert.match(env.els.passPlain.textContent, /Orbital elements are unavailable/);
  assert.equal(env.beacon.hidden, true);
  fleetController.destroy();

  for (const omitted of ['fleet-selector', 'iss-beacon', 'iss-pass-badge']) {
    const partial = createFleetEnvironment({ omit: omitted });
    assert.equal(createSatelliteFleet(partial.doc, {}), null, `${omitted} is required`);
  }
  const noWin = createFleetEnvironment();
  noWin.doc.defaultView = null;
  assert.equal(createSatelliteFleet(noWin.doc, {}), null);
});

test('planner emits selection changes through the cloud-aware synthesis hook', async () => {
  const env = createPlannerEnvironment();
  const emissions = [];
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const scanStart = new Date(epochDate(satrec).getTime() + 3600000);
  const planner = createIssPassPlanner(env.doc, {
    getSatrec: async () => satrec,
    now: () => new Date(scanStart.getTime()),
    getTime: () => new Date(scanStart.getTime()),
    formatClock: () => '20:42',
    rescanIntervalMs: 6 * 3600 * 1000,
    onSelectionChange: (pass) => emissions.push(pass)
  });
  assert.ok(planner);
  assert.ok(
    emissions.length > 0 && emissions.every((entry) => entry === null),
    'standby construction emits null selections only'
  );

  const [locationListener] = env.docListeners.get('locationchange');
  locationListener({ detail: { lat: 48.137, lon: 11.575, elevation: 520 } });
  await planner.refresh();
  const emitted = emissions[emissions.length - 1];
  assert.ok(emitted && Number.isFinite(emitted.startMs) && Array.isArray(emitted.samples),
    'completed scan emits the selected pass object');
  assert.equal(env.els.passBadge.hidden, false, 'orbital badge still renders alongside the hook');

  planner.applyLocation(null);
  assert.equal(emissions[emissions.length - 1], null, 'clearing the location emits a null selection');
  planner.destroy();

  const hostile = createPlannerEnvironment();
  let hostileThrew = false;
  const hostilePlanner = createIssPassPlanner(hostile.doc, {
    getSatrec: async () => satrec,
    now: () => new Date(scanStart.getTime()),
    getTime: () => new Date(scanStart.getTime()),
    rescanIntervalMs: 6 * 3600 * 1000,
    onSelectionChange: () => {
      hostileThrew = true;
      throw new Error('synthesis consumer failure');
    }
  });
  hostile.docListeners.get('locationchange')[0]({ detail: { lat: 48.137, lon: 11.575 } });
  await hostilePlanner.refresh();
  assert.ok(hostileThrew, 'consumer failure actually exercised the guard');
  assert.match(hostile.els.nextPass.textContent, /^In \d/,
    'a throwing synthesis consumer cannot break orbital rendering');
  hostilePlanner.destroy();
});

test('fleet emits active-tab selection changes through the cloud-aware synthesis hook', async () => {
  const env = createFleetEnvironment();
  const emissions = [];
  let viewedMs =
    Math.max(epochDate(createSatrec(ISS_LINE1, ISS_LINE2)).getTime(),
      epochDate(createSatrec(CSS_LINE1, CSS_LINE2)).getTime()) + 3600000;
  const fleetController = createSatelliteFleet(env.doc, {
    getTle: async (satId) => fleetTleProvider(satId),
    now: () => new Date(viewedMs),
    getTime: () => new Date(viewedMs),
    formatClock: () => '20:42',
    rescanIntervalMs: 6 * 3600 * 1000,
    onSelectionChange: (pass) => emissions.push(pass)
  });
  assert.ok(fleetController);
  await fleetController.whenReady;
  assert.ok(emissions.every((entry) => entry === null), 'pre-location ticks emit null selections');

  const [locationListener] = env.docListeners.get('locationchange');
  locationListener({ detail: { lat: 48.137, lon: 11.575, elevation: 520 } });
  await fleetController.refresh();

  const issSelection = fleetController.getSelection();
  assert.ok(issSelection && Number.isFinite(issSelection.startMs));
  assert.equal(emissions[emissions.length - 1], issSelection,
    'scan emits exactly the active-tab selection reference');

  env.chips[1].listeners.click[0]();
  await fleetController.refresh();
  const tiangongSelection = fleetController.getSelection();
  if (tiangongSelection) {
    assert.equal(emissions[emissions.length - 1], tiangongSelection,
      'tab switch emits the newly selected spacecraft pass');
  }
  fleetController.destroy();
});

test('satellite fleet updates observerPresent and begins 48-hour pass scan when locationchange fires on window or document', async () => {
  const env = createFleetEnvironment();
  const toggles = [];
  let viewedMs =
    Math.max(epochDate(createSatrec(ISS_LINE1, ISS_LINE2)).getTime(),
      epochDate(createSatrec(CSS_LINE1, CSS_LINE2)).getTime()) + 3600000;
  const fleetController = createSatelliteFleet(env.doc, {
    getTle: async (satId) => fleetTleProvider(satId),
    now: () => new Date(viewedMs),
    getTime: () => new Date(viewedMs),
    formatClock: () => '20:42',
    rescanIntervalMs: 6 * 3600 * 1000,
    onTrajectoryToggle: (payload) => toggles.push(payload)
  });
  assert.ok(fleetController);
  await fleetController.whenReady;

  // Initial standby state: no observer set
  const initial = fleetController.getState();
  assert.equal(initial.observerPresent, false, 'observerPresent is false initially');
  assert.equal(initial.scanning, false, 'scanning is false initially');
  assert.equal(initial.passCount, 0, 'passCount is 0 initially');
  assert.equal(env.els.button.disabled, true, 'Show Pass on Sky Chart is disabled initially');
  assert.equal(env.els.passPlain.textContent, 'Flyover predictions appear once your location is set.');

  // Verify listeners were registered on both window and document
  assert.equal((env.winListeners.get('locationchange') || []).length, 1, 'fleet registers locationchange on window');
  assert.equal((env.docListeners.get('locationchange') || []).length, 1, 'fleet registers locationchange on document');

  // Dispatch locationchange on window (as happens in the browser via window.dispatchEvent)
  env.win.dispatchEvent({
    type: 'locationchange',
    detail: { lat: 48.137, lon: 11.575, elevation: 520 }
  });

  // State should immediately reflect observerPresent = true and scanning = true
  const afterWinEvent = fleetController.getState();
  assert.equal(afterWinEvent.observerPresent, true, 'observerPresent transitions to true upon locationchange on window');
  assert.equal(afterWinEvent.scanning, true, 'scanning begins immediately upon locationchange');
  assert.match(env.els.passPlain.textContent, /Scanning the next 48 hours for/);

  // Complete the pass scan
  await fleetController.refresh();

  const scanned = fleetController.getState();
  assert.ok(scanned.passCount > 0, `passes found: ${scanned.passCount}`);
  assert.equal(scanned.observerPresent, true);
  assert.equal(env.els.button.disabled, false, 'Show Pass on Sky Chart enables when passes exist');

  // Verify "Show Pass on Sky Chart" plots trajectory
  env.els.button.listeners.click[0]();
  assert.equal(fleetController.getState().showOnChart, true);
  assert.equal(env.els.button.getAttribute('aria-pressed'), 'true');
  assert.ok(toggles.length > 0 && toggles[toggles.length - 1] !== null);
  assert.equal(toggles[toggles.length - 1].name, 'ISS (ZARYA)');

  // Clear observer location via locationchange on window
  env.win.dispatchEvent({
    type: 'locationchange',
    detail: null
  });

  const cleared = fleetController.getState();
  assert.equal(cleared.observerPresent, false, 'observerPresent transitions back to false on clear');
  assert.equal(cleared.showOnChart, false);
  assert.equal(env.els.button.disabled, true);
  assert.equal(env.els.passPlain.textContent, 'Flyover predictions appear once your location is set.');

  // Dispatch locationchange on document to verify document listener works as well
  env.doc.dispatchEvent({
    type: 'locationchange',
    detail: { lat: 48.137, lon: 11.575, elevation: 520 }
  });

  const afterDocEvent = fleetController.getState();
  assert.equal(afterDocEvent.observerPresent, true, 'observerPresent transitions to true upon locationchange on document');
  assert.equal(afterDocEvent.scanning, true);
  await fleetController.refresh();
  assert.ok(fleetController.getState().passCount > 0);

  // Destroy cleans up listeners on both window and document
  fleetController.destroy();
  assert.equal((env.winListeners.get('locationchange') || []).length, 0, 'window locationchange listener removed on destroy');
  assert.equal((env.docListeners.get('locationchange') || []).length, 0, 'document locationchange listener removed on destroy');
});

test('iss pass planner updates observerPresent and begins scan when locationchange fires on window or document', async () => {
  const env = createPlannerEnvironment();
  const satrec = createSatrec(ISS_LINE1, ISS_LINE2);
  const scanStart = new Date(epochDate(satrec).getTime() + 3600000);
  let viewedMs = scanStart.getTime();
  const toggles = [];
  const planner = createIssPassPlanner(env.doc, {
    getSatrec: async () => satrec,
    now: () => new Date(scanStart.getTime()),
    getTime: () => new Date(viewedMs),
    formatClock: () => '20:42',
    rescanIntervalMs: 6 * 3600 * 1000,
    onTrajectoryToggle: (payload) => toggles.push(payload)
  });
  assert.ok(planner);

  assert.equal(planner.getState().observerPresent, false);
  assert.equal((env.winListeners.get('locationchange') || []).length, 1, 'planner registers on window');
  assert.equal((env.docListeners.get('locationchange') || []).length, 1, 'planner registers on document');

  // Dispatch on window
  env.win.dispatchEvent({
    type: 'locationchange',
    detail: { lat: 48.137, lon: 11.575, elevation: 520 }
  });

  assert.equal(planner.getState().observerPresent, true, 'planner observerPresent becomes true upon window locationchange');
  assert.match(env.els.passPlain.textContent, /Scanning the next 48 hours/);
  await planner.refresh();
  assert.ok(planner.getState().passCount > 0);
  assert.equal(env.els.showPass.disabled, false);

  // Destroy cleans up both
  planner.destroy();
  assert.equal((env.winListeners.get('locationchange') || []).length, 0, 'window listener removed on destroy');
  assert.equal((env.docListeners.get('locationchange') || []).length, 0, 'document listener removed on destroy');
});
