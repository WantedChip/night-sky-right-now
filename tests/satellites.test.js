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
  createIssTracker
} from '../public/lib/satellites.js';
import { gstime, propagate } from '../public/lib/vendor/satellite.js';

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
