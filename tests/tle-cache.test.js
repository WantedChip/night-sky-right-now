import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tleCacheUrl = new URL('../public/lib/tle-cache.js', import.meta.url);
const fallbackJsonPath = path.join(rootDir, 'public', 'data', 'fallback-tle.json');
const satelliteUrl = new URL('../public/lib/vendor/satellite.js', import.meta.url);

const NOW = Date.parse('2026-08-23T12:00:00Z');
const HOUR = 3600000;
const TTL = 6 * HOUR;

const ISS_LINE1 = '1 25544U 98067A   26234.50053383  .00009133  00000+0  17025-3 0  9997';
const ISS_LINE2 = '2 25544  51.6331 331.8814 0007668  72.6488 287.5339 15.49570248582031';
const CELESTRAK_ISS_PAYLOAD =
  'ISS (ZARYA)             \r\n' + ISS_LINE1 + '\r\n' + ISS_LINE2 + '\r\n';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map)
  };
}

function createFetchSpy(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  fn.calls = calls;
  return fn;
}

function okResponse(text) {
  return { ok: true, status: 200, text: async () => text };
}

function seedRecord(satId, { ageMs, name = 'ISS (ZARYA)', source = 'celestrak', attemptedAgeMs = ageMs } = {}) {
  return {
    satId,
    name,
    line1: ISS_LINE1,
    line2: ISS_LINE2,
    source,
    fetchedAt: NOW - ageMs,
    attemptedAt: NOW - attemptedAgeMs
  };
}

test('tle-cache module imports natively and pins the documented constants', async () => {
  const mod = await import(tleCacheUrl);
  for (const name of [
    'TLE_TTL_MS', 'CELESTRAK_TLE_ENDPOINT', 'TRACKED_TARGETS',
    'storageKey', 'tleChecksumValid', 'validateTleLines', 'parseTleText',
    'sanitizeTleRecord', 'readCachedTle', 'writeCachedTle', 'clearCachedTle',
    'clearAllTleCache', 'parseSeedCatalog', 'createTleCache'
  ]) {
    assert.ok(mod[name] !== undefined, `must export "${name}"`);
  }
  assert.equal(mod.TLE_TTL_MS, 6 * 60 * 60 * 1000, 'TTL must be exactly 6 hours');
  assert.equal(
    mod.CELESTRAK_TLE_ENDPOINT,
    'https://celestrak.org/NORAD/elements/gp.php'
  );
  assert.equal(mod.storageKey(25544), 'nightsky_tle_25544');
  const ids = mod.TRACKED_TARGETS.map((t) => t.satId);
  assert.ok(ids.includes(25544), 'ISS must be tracked');
  assert.ok(ids.includes(48274), 'Tiangong/CSS must be tracked');
  assert.ok(ids.includes(56127), 'STARLINK-5811 (NORAD 56127) must be tracked');
  assert.ok(!ids.includes(57156), 'decayed satellite 57156 must no longer be tracked');
  assert.ok(
    ids.filter((id) => id !== 25544 && id !== 48274 && String(id).startsWith('4') || String(id).startsWith('5')).length >= 3,
    'several Starlink targets must be tracked'
  );
});

test('TLE structural validation enforces prefixes, catalog-number match and checksum', async () => {
  const { validateTleLines } = await import(tleCacheUrl);
  assert.equal(validateTleLines(25544, ISS_LINE1, ISS_LINE2), true, 'real ISS pair must validate');
  assert.equal(validateTleLines(25544, ISS_LINE1.slice(0, 68) + '8', ISS_LINE2), false, 'corrupted checksum rejected');
  assert.equal(validateTleLines(25544, ISS_LINE1.slice(0, 40), ISS_LINE2), false, 'truncated line rejected');
  assert.equal(validateTleLines(48274, ISS_LINE1, ISS_LINE2), false, 'mismatched catalog numbers rejected');
  assert.equal(
    validateTleLines(25544, ISS_LINE1, '2 25545' + ISS_LINE2.slice(7)),
    false,
    'line2 catalog mismatch rejected'
  );
  assert.equal(validateTleLines(25544, 'x' + ISS_LINE1.slice(1), ISS_LINE2), false, 'bad line1 prefix rejected');
  assert.equal(validateTleLines(25544, undefined, ISS_LINE2), false, 'missing line rejected');
});

test('parseTleText extracts name plus both element lines from CelesTrak payloads', async () => {
  const { parseTleText } = await import(tleCacheUrl);
  const parsed = parseTleText(CELESTRAK_ISS_PAYLOAD);
  assert.deepEqual(parsed, { name: 'ISS (ZARYA)', line1: ISS_LINE1, line2: ISS_LINE2 });
  assert.equal(parseTleText(ISS_LINE1 + '\n' + ISS_LINE2).name, '', 'headerless payload tolerated');
  assert.equal(parseTleText('No GP data found'), null, 'CelesTrak miss response rejected');
  assert.equal(parseTleText(''), null);
  assert.equal(parseTleText(null), null);
});

test('sanitizeTleRecord accepts full records and attempt tombstones, rejecting garbage', async () => {
  const { sanitizeTleRecord } = await import(tleCacheUrl);
  const full = sanitizeTleRecord(seedRecord(25544, { ageMs: HOUR }));
  assert.equal(full.line1, ISS_LINE1);
  assert.equal(full.source, 'celestrak');
  assert.equal(full.attemptedAt, NOW - HOUR);

  const implicitAttempt = sanitizeTleRecord({
    satId: 25544, line1: ISS_LINE1, line2: ISS_LINE2, fetchedAt: NOW
  });
  assert.equal(implicitAttempt.attemptedAt, NOW, 'successful fetch implies an attempt');

  const tombstone = sanitizeTleRecord({ satId: 9999, attemptedAt: NOW });
  assert.deepEqual(
    { satId: tombstone.satId, line1: tombstone.line1, fetchedAt: tombstone.fetchedAt, attemptedAt: tombstone.attemptedAt },
    { satId: 9999, line1: null, fetchedAt: null, attemptedAt: NOW }
  );

  assert.equal(sanitizeTleRecord({ satId: 25544 }), null, 'record with neither lines nor attempt rejected');
  assert.equal(sanitizeTleRecord({ attemptedAt: NOW }), null, 'record without satId rejected');
  assert.equal(sanitizeTleRecord(seedRecord(25544, { ageMs: HOUR }), 48274), null, 'cross-id read rejected');
  assert.equal(sanitizeTleRecord(null), null);
});

test('fresh cache hits within the 6h TTL never touch the network', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage({
    nightsky_tle_25544: JSON.stringify(seedRecord(25544, { ageMs: TTL - 1000 }))
  });
  const fetchImpl = createFetchSpy(() => {
    throw new Error('network must not be touched while cache is fresh');
  });
  const cache = createTleCache({ storage, fetchImpl, now: () => NOW });
  const tle = await cache.getTle(25544);
  assert.equal(tle.fresh, true);
  assert.equal(tle.stale, false);
  assert.equal(tle.line1, ISS_LINE1);
  assert.equal(fetchImpl.calls.length, 0, 'fresh cache must serve with zero requests');
});

test('expired cache triggers exactly one live fetch and persists it', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage({
    nightsky_tle_25544: JSON.stringify(seedRecord(25544, { ageMs: TTL + 60000 }))
  });
  const fetchImpl = createFetchSpy(() => okResponse(CELESTRAK_ISS_PAYLOAD));
  const cache = createTleCache({ storage, fetchImpl, now: () => NOW });
  const first = await cache.getTle(25544);
  assert.equal(first.fresh, true);
  assert.equal(first.source, 'celestrak');
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(fetchImpl.calls[0].url, 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE');

  const persisted = JSON.parse(storage.dump().nightsky_tle_25544);
  assert.equal(persisted.fetchedAt, NOW);
  assert.equal(persisted.attemptedAt, NOW);

  const second = await cache.getTle(25544);
  assert.equal(fetchImpl.calls.length, 1, 'second call inside TTL must not refetch');
  assert.equal(second.fresh, true);

  const reloaded = createTleCache({ storage: createMemoryStorage(storage.dump()), fetchImpl, now: () => NOW + HOUR });
  await reloaded.getTle(25544);
  assert.equal(fetchImpl.calls.length, 1, 'a fresh controller sharing persisted state must hit cache only');
});

test('attempt gate suppresses all network traffic within 6h of a prior attempt', async () => {
  const { createTleCache } = await import(tleCacheUrl);

  const expiredWithRecentAttempt = createMemoryStorage({
    nightsky_tle_25544: JSON.stringify(
      seedRecord(25544, { ageMs: TTL + HOUR, attemptedAgeMs: HOUR })
    )
  });
  const fetchA = createFetchSpy(() => okResponse(CELESTRAK_ISS_PAYLOAD));
  const cacheA = createTleCache({ storage: expiredWithRecentAttempt, fetchImpl: fetchA, now: () => NOW });
  const servedA = await cacheA.getTle(25544);
  assert.equal(fetchA.calls.length, 0, 'recent failed attempt must gate the network');
  assert.equal(servedA.stale, true, 'expired-but-gated data must be flagged stale');
  assert.equal(servedA.fresh, false);
  assert.equal(servedA.line1, ISS_LINE1, 'stale cached lines still served');

  const tombstoneOnly = createMemoryStorage({
    nightsky_tle_48274: JSON.stringify({ satId: 48274, attemptedAt: NOW - 30 * 60000 })
  });
  const seedCatalog = { generated: '2026-08-23', source: 'test', targets: [
    {
      satId: 48274,
      name: 'CSS (TIANHE)',
      line1: '1 48274U 21035A   26234.46683157  .00014340  00000+0  18184-3 0  9999',
      line2: '2 48274  41.4688 279.6646 0001556 255.0784 104.9883 15.59157790303510'
    }
  ] };
  const fetchB = createFetchSpy(() => okResponse('No GP data found'));
  const cacheB = createTleCache({
    storage: tombstoneOnly, fetchImpl: fetchB, now: () => NOW, seedCatalog
  });
  const servedB = await cacheB.getTle(48274);
  assert.equal(fetchB.calls.length, 0, 'gated fresh install must make zero requests');
  assert.equal(servedB.source, 'seed');
  assert.equal(servedB.stale, true);
});

test('network failure falls back to expired cache lines flagged stale, preserving them on disk', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage({
    nightsky_tle_25544: JSON.stringify(seedRecord(25544, { ageMs: TTL + HOUR }))
  });
  const fetchImpl = createFetchSpy(async () => {
    throw new Error('ECONNREFUSED');
  });
  const cache = createTleCache({ storage, fetchImpl, now: () => NOW, retry: { sleep: async () => {} } });
  const tle = await cache.getTle(25544);
  assert.equal(fetchImpl.calls.length, 3, 'CelesTrak outages must exhaust the resilience engine before fallback');
  assert.equal(tle.stale, true, 'failed refresh must flag data as stale/cached');
  assert.equal(tle.fresh, false);
  assert.equal(tle.line1, ISS_LINE1);

  const persisted = JSON.parse(storage.dump().nightsky_tle_25544);
  assert.equal(persisted.line1, ISS_LINE1, 'lines must survive the failed-attempt merge');
  assert.equal(persisted.fetchedAt, NOW - TTL - HOUR, 'fetchedAt stays honest');
  assert.equal(persisted.attemptedAt, NOW, 'attempt marker persisted');
});

test('offline fresh install serves seeds and goes quiet across reloads', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage();
  const seedCatalog = { generated: '2026-08-23', source: 'test', targets: [
    {
      satId: 48274,
      name: 'CSS (TIANHE)',
      line1: '1 48274U 21035A   26234.46683157  .00014340  00000+0  18184-3 0  9999',
      line2: '2 48274  41.4688 279.6646 0001556 255.0784 104.9883 15.59157790303510'
    }
  ] };
  const fetchImpl = createFetchSpy(async () => {
    throw new TypeError('fetch failed');
  });
  const firstSession = createTleCache({
    storage, fetchImpl, now: () => NOW, seedCatalog, retry: { sleep: async () => {} }
  });
  const served = await firstSession.getTle(48274);
  assert.equal(served.source, 'seed');
  assert.equal(served.stale, true);
  assert.equal(served.fetchedAt, null, 'seeds must never claim a fetch timestamp');

  const persisted = JSON.parse(storage.dump().nightsky_tle_48274);
  assert.deepEqual(
    { satId: persisted.satId, line1: persisted.line1, attemptedAt: persisted.attemptedAt },
    { satId: 48274, line1: null, attemptedAt: NOW },
    'crash-safe attempt tombstone must be persisted before the network call'
  );

  const reloaded = createTleCache({ storage: createMemoryStorage(storage.dump()), fetchImpl, now: () => NOW + HOUR });
  await reloaded.getTle(48274);
  assert.equal(fetchImpl.calls.length, 3, 'reload inside the gate window must make zero requests');
});

test('concurrent getTle calls share a single in-flight request', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const fetchImpl = createFetchSpy(async () => {
    await gate;
    return okResponse(CELESTRAK_ISS_PAYLOAD);
  });
  const cache = createTleCache({ storage, fetchImpl, now: () => NOW });
  const first = cache.getTle(25544);
  const second = cache.getTle(25544);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(fetchImpl.calls.length, 1, 'parallel callers must dedupe onto one request');
  assert.equal(a.line1, ISS_LINE1);
  assert.deepEqual(b, a);
});

test('corrupt localStorage entries are discarded gracefully and refetched', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage({
    nightsky_tle_25544: '{"satId":25544, line1: broken'
  });
  const fetchImpl = createFetchSpy(() => okResponse(CELESTRAK_ISS_PAYLOAD));
  const cache = createTleCache({ storage, fetchImpl, now: () => NOW });
  const tle = await cache.getTle(25544);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(tle.fresh, true);
});

test('getTracked batches every tracked target with per-target outcomes', async () => {
  const { createTleCache } = await import(tleCacheUrl);
  const storage = createMemoryStorage();
  const seedCatalog = { generated: '2026-08-23', source: 'test', targets: [
    {
      satId: 48274,
      name: 'CSS (TIANHE)',
      line1: '1 48274U 21035A   26234.46683157  .00014340  00000+0  18184-3 0  9999',
      line2: '2 48274  41.4688 279.6646 0001556 255.0784 104.9883 15.59157790303510'
    }
  ] };
  const fetchImpl = createFetchSpy(async (url) => {
    if (url.includes('CATNR=25544')) return okResponse(CELESTRAK_ISS_PAYLOAD);
    throw new TypeError('fetch failed');
  });
  const cache = createTleCache({
    storage, fetchImpl, now: () => NOW, seedCatalog, retry: { sleep: async () => {} }
  });
  const results = await cache.getTracked();
  assert.equal(results.length, 8);
  assert.equal(results[0].satId, 25544);
  assert.equal(results[0].tle.fresh, true, 'ISS fetched live');
  assert.equal(results[1].tle.source, 'seed', 'Tiangong served from seed after failure');
  for (const entry of results.slice(2)) {
    assert.equal(entry.tle, null, 'unreachable target with no seed yields honest null');
  }

  await assert.rejects(
    () => cache.getTle(-1),
    TypeError,
    'invalid catalog numbers must throw'
  );
});

test('clearAllTleCache wipes tracked keys and preserves sibling storage', async () => {
  const { createTleCache, TRACKED_TARGETS } = await import(tleCacheUrl);
  const initial = { nightsky_coords: '{"lat":48.1374}' };
  for (const target of TRACKED_TARGETS) {
    initial[`nightsky_tle_${target.satId}`] = JSON.stringify({ satId: target.satId, attemptedAt: NOW });
  }
  const storage = createMemoryStorage(initial);
  const cache = createTleCache({ storage, fetchImpl: () => okResponse(CELESTRAK_ISS_PAYLOAD), now: () => NOW });
  cache.readCached(25544);
  const { clearAllTleCache } = await import(tleCacheUrl);
  clearAllTleCache(storage);
  const remaining = Object.keys(storage.dump());
  assert.deepEqual(remaining, ['nightsky_coords'], 'only TLE keys must be cleared');
});

test('fallback-tle.json artifact is valid, checksum-clean and SGP4-loadable', async () => {
  const mod = await import(tleCacheUrl);
  const satellite = await import(satelliteUrl);
  const raw = await readFile(fallbackJsonPath, 'utf8');
  assert.ok(raw.length < 8192, `seed catalog must stay tiny, got ${raw.length} bytes`);
  const payload = JSON.parse(raw);
  const parsed = mod.parseSeedCatalog(payload);
  assert.ok(parsed, 'fallback catalog must pass the module schema gate');
  assert.equal(parsed.targets.length, mod.TRACKED_TARGETS.length, 'every tracked target must have a seed');

  const seedIds = new Set(parsed.targets.map((t) => t.satId));
  assert.ok(seedIds.has(25544), 'ISS seed required');
  assert.ok(seedIds.has(48274), 'Tiangong seed required');
  assert.equal(new Set(parsed.targets.map((t) => t.satId)).size, parsed.targets.length, 'satIds must be unique');

  const generated = Date.parse(`${payload.generated}T00:00:00Z`);
  assert.ok(Number.isFinite(generated) && generated >= Date.parse('2026-01-01T00:00:00Z') && generated <= Date.now() + 24 * HOUR, 'generated date must be sane');

  for (const target of parsed.targets) {
    const rec = satellite.twoline2satrec(target.line1, target.line2);
    assert.equal(rec.error, 0, `${target.name} must initialize via twoline2satrec`);
    assert.ok(
      Math.abs(rec.no * 1440 / (2 * Math.PI) - 15.3) < 1.1,
      `${target.name} mean motion should be LEO-plausible`
    );
  }

  assert.match(payload.source, /CelesTrak/);
});
