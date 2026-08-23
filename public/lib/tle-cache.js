const KEY_PREFIX = "nightsky_tle_";
export const TLE_TTL_MS = 6 * 60 * 60 * 1000;
export const CELESTRAK_TLE_ENDPOINT = "https://celestrak.org/NORAD/elements/gp.php";
const FETCH_TIMEOUT_MS = 15000;
const TLE_LINE_LENGTH = 69;
const TLE_SOURCES = ["celestrak", "seed"];

export const TRACKED_TARGETS = [
  { satId: 25544, name: "ISS (ZARYA)" },
  { satId: 48274, name: "CSS (TIANHE)" },
  { satId: 48582, name: "STARLINK-2236" },
  { satId: 49139, name: "STARLINK-3057" },
  { satId: 51986, name: "STARLINK-3645" },
  { satId: 52579, name: "STARLINK-3893" },
  { satId: 57156, name: "STARLINK-6137" }
];

function toFiniteOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toTrimmedStringOrNull(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function safeLocalStorage() {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function storageKey(satId) {
  return `${KEY_PREFIX}${Number(satId)}`;
}

function normalizeSatId(value) {
  if (typeof value === "boolean") throw new TypeError(`Invalid NORAD catalog number: ${value}`);
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new TypeError(`Invalid NORAD catalog number: ${value}`);
  return id;
}

export function tleChecksumValid(line) {
  if (typeof line !== "string" || line.length !== TLE_LINE_LENGTH) return false;
  let sum = 0;
  for (let i = 0; i < TLE_LINE_LENGTH - 1; i++) {
    const ch = line[i];
    if (ch >= "0" && ch <= "9") sum += ch.charCodeAt(0) - 48;
    else if (ch === "-") sum += 1;
  }
  const check = Number(line[TLE_LINE_LENGTH - 1]);
  return Number.isInteger(check) && sum % 10 === check;
}

export function validateTleLines(satId, line1, line2) {
  let id;
  try {
    id = normalizeSatId(satId);
  } catch {
    return false;
  }
  return (
    typeof line1 === "string" &&
    typeof line2 === "string" &&
    line1.startsWith("1 ") &&
    line2.startsWith("2 ") &&
    Number.parseInt(line1.slice(2, 7), 10) === id &&
    Number.parseInt(line2.slice(2, 7), 10) === id &&
    tleChecksumValid(line1) &&
    tleChecksumValid(line2)
  );
}

export function parseTleText(text) {
  if (typeof text !== "string") return null;
  const lines = text.split(/\r\n|\n|\r/).map((l) => l.replace(/\s+$/, ""));
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith("1 ") && lines[i + 1].startsWith("2 ")) {
      const rawName = i > 0 ? lines[i - 1].trim() : "";
      return { name: rawName, line1: lines[i], line2: lines[i + 1] };
    }
  }
  return null;
}

export function defaultTargetName(satId) {
  const target = TRACKED_TARGETS.find((t) => t.satId === satId);
  return target ? target.name : `NORAD ${satId}`;
}

export function sanitizeTleRecord(raw, satId) {
  if (!raw || typeof raw !== "object") return null;
  let id;
  try {
    id = normalizeSatId(raw.satId);
  } catch {
    return null;
  }
  if (satId !== undefined && satId !== null && id !== normalizeSatId(satId)) return null;
  const attemptedAt = toFiniteOrNull(raw.attemptedAt);
  const fetchedAt = toFiniteOrNull(raw.fetchedAt);
  const hasLines = validateTleLines(id, raw.line1, raw.line2);
  if (!hasLines) {
    if (!Number.isFinite(attemptedAt)) return null;
    return {
      satId: id,
      name: null,
      line1: null,
      line2: null,
      source: null,
      fetchedAt: null,
      attemptedAt
    };
  }
  const source = TLE_SOURCES.includes(raw.source) ? raw.source : "celestrak";
  const name = toTrimmedStringOrNull(raw.name) ?? defaultTargetName(id);
  return {
    satId: id,
    name,
    line1: raw.line1,
    line2: raw.line2,
    source,
    fetchedAt,
    attemptedAt: attemptedAt === null ? fetchedAt : attemptedAt
  };
}

export function readCachedTle(satId, storage = safeLocalStorage()) {
  if (!storage) return null;
  let rawText = null;
  try {
    rawText = storage.getItem(storageKey(satId));
  } catch {
    return null;
  }
  if (typeof rawText !== "string" || !rawText) return null;
  try {
    return sanitizeTleRecord(JSON.parse(rawText), satId);
  } catch {
    return null;
  }
}

export function writeCachedTle(record, storage = safeLocalStorage()) {
  const clean = sanitizeTleRecord(record);
  if (!clean) throw new TypeError("Invalid TLE cache record");
  storage?.setItem(storageKey(clean.satId), JSON.stringify(clean));
  return clean;
}

export function clearCachedTle(satId, storage = safeLocalStorage()) {
  try {
    storage?.removeItem(storageKey(satId));
  } catch {}
}

export function clearAllTleCache(storage = safeLocalStorage()) {
  if (!storage) return;
  for (const target of TRACKED_TARGETS) clearCachedTle(target.satId, storage);
}

export function parseSeedCatalog(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.targets)) return null;
  const targets = [];
  for (const entry of payload.targets) {
    const satId = toFiniteOrNull(entry?.satId);
    if (!validateTleLines(satId, entry?.line1, entry?.line2)) continue;
    targets.push({
      satId,
      name: toTrimmedStringOrNull(entry.name) ?? defaultTargetName(satId),
      line1: entry.line1,
      line2: entry.line2
    });
  }
  if (!targets.length) return null;
  return {
    generated: toTrimmedStringOrNull(payload.generated),
    source: toTrimmedStringOrNull(payload.source),
    targets
  };
}

export function createTleCache({
  storage = safeLocalStorage(),
  fetchImpl,
  now = () => Date.now(),
  seedCatalog = null,
  endpoint = CELESTRAK_TLE_ENDPOINT,
  ttlMs = TLE_TTL_MS
} = {}) {
  const doFetch =
    typeof fetchImpl === "function"
      ? fetchImpl
      : typeof globalThis.fetch === "function"
        ? globalThis.fetch.bind(globalThis)
        : null;
  const seeds = new Map();
  const parsedSeeds = parseSeedCatalog(seedCatalog);
  if (parsedSeeds) {
    for (const seed of parsedSeeds.targets) seeds.set(seed.satId, seed);
  }
  const inflight = new Map();

  function finalize(record, fresh, stale) {
    return {
      satId: record.satId,
      name: record.name ?? defaultTargetName(record.satId),
      line1: record.line1,
      line2: record.line2,
      source: record.source,
      fetchedAt: record.fetchedAt ?? null,
      fresh,
      stale
    };
  }

  function serveFallback(id, record) {
    if (record?.line1 && record?.line2) return finalize(record, false, true);
    const seed = seeds.get(id);
    if (seed) {
      return finalize(
        {
          satId: id,
          name: seed.name,
          line1: seed.line1,
          line2: seed.line2,
          source: "seed",
          fetchedAt: null
        },
        false,
        true
      );
    }
    return null;
  }

  async function fetchLive(id, signal) {
    if (!doFetch) throw new Error("fetch unavailable");
    const url = `${endpoint}?CATNR=${encodeURIComponent(String(id))}&FORMAT=TLE`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("CelesTrak request timed out")), FETCH_TIMEOUT_MS);
    const abortForward = () => controller.abort(signal.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener("abort", abortForward, { once: true });
    }
    try {
      const response = await doFetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`CelesTrak request failed with status ${response.status}`);
      const text = await response.text();
      const parsed = parseTleText(text);
      if (!parsed || !validateTleLines(id, parsed.line1, parsed.line2)) {
        throw new Error(`CelesTrak returned unusable TLE data for NORAD ${id}`);
      }
      return parsed;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", abortForward);
    }
  }

  async function getTle(satId, { signal } = {}) {
    const id = normalizeSatId(satId);
    const existing = readCachedTle(id, storage);
    const at = now();
    if (
      existing?.line1 &&
      existing?.line2 &&
      Number.isFinite(existing.fetchedAt) &&
      at - existing.fetchedAt < ttlMs
    ) {
      return finalize(existing, true, false);
    }
    const pending = inflight.get(id);
    if (pending) return pending;
    const lastAttempt = existing?.attemptedAt;
    if (Number.isFinite(lastAttempt) && at - lastAttempt < ttlMs) {
      return serveFallback(id, existing);
    }
    writeCachedTle({ ...existing, satId: id, attemptedAt: at }, storage);
    const task = (async () => {
      try {
        const parsed = await fetchLive(id, signal);
        const stamp = now();
        const record = writeCachedTle(
          {
            satId: id,
            name: parsed.name || defaultTargetName(id),
            line1: parsed.line1,
            line2: parsed.line2,
            source: "celestrak",
            fetchedAt: stamp,
            attemptedAt: stamp
          },
          storage
        );
        return finalize(record, true, false);
      } catch {
        return serveFallback(id, readCachedTle(id, storage));
      }
    })().finally(() => inflight.delete(id));
    inflight.set(id, task);
    return task;
  }

  async function getTracked(options = {}) {
    const results = await Promise.all(TRACKED_TARGETS.map((target) => getTle(target.satId, options)));
    return TRACKED_TARGETS.map((target, index) => ({
      satId: target.satId,
      name: results[index] ? results[index].name : target.name,
      tle: results[index]
    }));
  }

  return {
    getTle,
    getTracked,
    readCached: (satId) => readCachedTle(normalizeSatId(satId), storage),
    seedFor: (satId) => seeds.get(normalizeSatId(satId)) ?? null
  };
}
