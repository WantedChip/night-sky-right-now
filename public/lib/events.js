import {
  Body,
  Equator,
  SearchGlobalSolarEclipse,
  SearchLocalSolarEclipse,
  SearchLunarApsis,
  SearchLunarEclipse,
  SearchMaxElongation,
  SearchRelativeLongitude,
  SearchTransit,
  Seasons
} from "./vendor/astronomy-engine.js";

export const TRANSIT_BODIES = ["Mercury", "Venus"];
export const SUPERIOR_PLANETS = ["Mars", "Jupiter", "Saturn"];
export const CONJUNCTION_BODIES = ["Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Moon"];
export const CONJUNCTION_THRESHOLD_DEG = 3;
export const CONJUNCTION_DEFAULT_DAYS = 30;
export const CONJUNCTION_MAX_DAYS = 3660;

const MS_PER_DAY = 86400000;
const OPPOSITION_RELATIVE_LONGITUDE_DEG = 0;
const CONJUNCTION_SCAN_STEP_MS = MS_PER_DAY / 2;
const TERNARY_REFINEMENT_ITERATIONS = 60;
const TERNARY_MIN_SPAN_MS = 250;
const RAD = Math.PI / 180;
const DEG_PER_RA_HOUR = 15;

function normalizeDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError(`Invalid date value: ${value}`);
  }
  return date;
}

function astroTimeToDate(astroTime) {
  return astroTime ? astroTime.date : null;
}

function resolveBodyName(value, allowedNames) {
  const key = String(value ?? "").trim().toLowerCase();
  const match = allowedNames.find((name) => name.toLowerCase() === key);
  if (!match) {
    throw new RangeError(
      `Unsupported body "${value}". Supported bodies: ${allowedNames.join(", ")}.`
    );
  }
  return match;
}

export function angularSeparationDeg(raHoursA, decDegA, raHoursB, decDegB) {
  const deltaRa = (raHoursB - raHoursA) * DEG_PER_RA_HOUR * RAD;
  const sinA = Math.sin(decDegA * RAD);
  const cosA = Math.cos(decDegA * RAD);
  const sinB = Math.sin(decDegB * RAD);
  const cosB = Math.cos(decDegB * RAD);
  const y = (cosB * Math.sin(deltaRa)) ** 2;
  const x = (cosA * sinB - sinA * cosB * Math.cos(deltaRa)) ** 2;
  const denominator = sinA * sinB + cosA * cosB * Math.cos(deltaRa);
  return Math.atan2(Math.sqrt(y + x), denominator) / RAD;
}

function pairSeparationDeg(bodyA, bodyB, ms, observer) {
  const date = new Date(ms);
  const a = Equator(Body[bodyA], date, observer, true, true);
  const b = Equator(Body[bodyB], date, observer, true, true);
  return angularSeparationDeg(a.ra, a.dec, b.ra, b.dec);
}

function refineDipMinimum(bodyA, bodyB, loMs, hiMs, observer) {
  let lo = loMs;
  let hi = hiMs;
  for (let i = 0; i < TERNARY_REFINEMENT_ITERATIONS && hi - lo > TERNARY_MIN_SPAN_MS; i++) {
    const mid1 = lo + (hi - lo) / 3;
    const mid2 = hi - (hi - lo) / 3;
    if (pairSeparationDeg(bodyA, bodyB, mid1, observer) < pairSeparationDeg(bodyA, bodyB, mid2, observer)) {
      hi = mid2;
    } else {
      lo = mid1;
    }
  }
  const bestMs = Math.round((lo + hi) / 2);
  return {
    time: new Date(bestMs),
    separationDegrees: pairSeparationDeg(bodyA, bodyB, bestMs, observer)
  };
}

export function getNextSolarEclipse(date) {
  const time = normalizeDate(date);
  const info = SearchGlobalSolarEclipse(time);
  const peak = astroTimeToDate(info.peak);
  return {
    kind: String(info.kind),
    obscuration: Number.isFinite(info.obscuration) ? info.obscuration : null,
    peak,
    distanceKm: Number.isFinite(info.distance) ? info.distance : null,
    latitude: Number.isFinite(info.latitude) ? info.latitude : null,
    longitude: Number.isFinite(info.longitude) ? info.longitude : null,
    countdownSeconds: (peak.getTime() - time.getTime()) / 1000
  };
}

export function getNextLunarEclipse(date) {
  const time = normalizeDate(date);
  const info = SearchLunarEclipse(time);
  const peak = astroTimeToDate(info.peak);
  return {
    kind: String(info.kind),
    obscuration: info.obscuration,
    peak,
    semiDurationPenumbralMinutes: info.sd_penum,
    semiDurationPartialMinutes: info.sd_partial,
    semiDurationTotalMinutes: info.sd_total,
    countdownSeconds: (peak.getTime() - time.getTime()) / 1000
  };
}

export function getNextTransit(bodyName, date) {
  const name = resolveBodyName(bodyName, TRANSIT_BODIES);
  const info = SearchTransit(Body[name], normalizeDate(date));
  return {
    body: name,
    start: astroTimeToDate(info.start),
    peak: astroTimeToDate(info.peak),
    finish: astroTimeToDate(info.finish),
    separationArcminutes: info.separation
  };
}

export function getUpcomingConjunctions(date, observer, daysAhead = CONJUNCTION_DEFAULT_DAYS) {
  const startTime = normalizeDate(date);
  if (!observer || typeof observer !== "object") {
    throw new TypeError("getUpcomingConjunctions requires an astronomy-engine Observer instance.");
  }
  if (!Number.isFinite(daysAhead) || daysAhead <= 0 || daysAhead > CONJUNCTION_MAX_DAYS) {
    throw new RangeError(
      `daysAhead must be a finite number between 1 and ${CONJUNCTION_MAX_DAYS}, got ${daysAhead}.`
    );
  }
  const startMs = startTime.getTime();
  const endMs = startMs + daysAhead * MS_PER_DAY;
  const events = [];
  for (let i = 0; i < CONJUNCTION_BODIES.length; i++) {
    for (let j = i + 1; j < CONJUNCTION_BODIES.length; j++) {
      const bodyA = CONJUNCTION_BODIES[i];
      const bodyB = CONJUNCTION_BODIES[j];
      let below = pairSeparationDeg(bodyA, bodyB, startMs, observer) < CONJUNCTION_THRESHOLD_DEG;
      let dipStartMs = startMs;
      for (let ms = startMs + CONJUNCTION_SCAN_STEP_MS; ; ms += CONJUNCTION_SCAN_STEP_MS) {
        const clippedMs = Math.min(ms, endMs);
        const separation = pairSeparationDeg(bodyA, bodyB, clippedMs, observer);
        if (!below && separation < CONJUNCTION_THRESHOLD_DEG) {
          below = true;
          dipStartMs = clippedMs - CONJUNCTION_SCAN_STEP_MS;
        } else if (below && separation >= CONJUNCTION_THRESHOLD_DEG) {
          below = false;
          events.push({ bodyA, bodyB, ...refineDipMinimum(bodyA, bodyB, dipStartMs, clippedMs, observer) });
        }
        if (clippedMs >= endMs) break;
      }
      if (below) {
        events.push({ bodyA, bodyB, ...refineDipMinimum(bodyA, bodyB, dipStartMs, endMs, observer) });
      }
    }
  }
  return events.sort((a, b) => a.time.getTime() - b.time.getTime());
}

export function getUpcomingOppositions(date, bodyNames = SUPERIOR_PLANETS) {
  const time = normalizeDate(date);
  const requested = Array.isArray(bodyNames) ? bodyNames : [bodyNames];
  if (requested.length === 0) {
    throw new RangeError("getUpcomingOppositions requires at least one planet.");
  }
  return requested
    .map((name) => resolveBodyName(name, SUPERIOR_PLANETS))
    .map((name) => ({
      body: name,
      time: astroTimeToDate(
        SearchRelativeLongitude(Body[name], OPPOSITION_RELATIVE_LONGITUDE_DEG, time)
      )
    }))
    .sort((a, b) => a.time.getTime() - b.time.getTime());
}

export function getLocalSolarEclipse(date, observer) {
  const time = normalizeDate(date);
  if (!observer || typeof observer !== "object") return null;
  try {
    const info = SearchLocalSolarEclipse(time, observer);
    if (!info || !info.peak || !info.peak.time) return null;
    const peak = astroTimeToDate(info.peak.time);
    return {
      kind: String(info.kind || "partial"),
      obscuration: Number.isFinite(info.obscuration) ? info.obscuration : null,
      peak,
      peakAltitude: Number.isFinite(info.peak.altitude) ? info.peak.altitude : null,
      start: info.partial_begin ? astroTimeToDate(info.partial_begin.time) : null,
      finish: info.partial_end ? astroTimeToDate(info.partial_end.time) : null,
      countdownSeconds: (peak.getTime() - time.getTime()) / 1000
    };
  } catch {
    return null;
  }
}

export function getNextLunarApsis(date) {
  const time = normalizeDate(date);
  try {
    const info = SearchLunarApsis(time);
    if (!info || !info.time) return null;
    const at = astroTimeToDate(info.time);
    return {
      kind: info.kind === 0 ? "perigee" : "apogee",
      distanceKm: Number.isFinite(info.dist_km) ? Math.round(info.dist_km) : null,
      time: at,
      countdownSeconds: (at.getTime() - time.getTime()) / 1000
    };
  } catch {
    return null;
  }
}

export function getNextMaxElongation(bodyName, date) {
  const name = resolveBodyName(bodyName, TRANSIT_BODIES);
  try {
    const info = SearchMaxElongation(Body[name], normalizeDate(date));
    if (!info || !info.time) return null;
    return {
      body: name,
      visibility: String(info.visibility || "evening"),
      elongationDeg: Number.isFinite(info.elongation) ? info.elongation : null,
      time: astroTimeToDate(info.time),
      countdownSeconds: (astroTimeToDate(info.time).getTime() - normalizeDate(date).getTime()) / 1000
    };
  } catch {
    return null;
  }
}

export function getSeasonEvents(year) {
  if (!Number.isSafeInteger(year)) {
    throw new TypeError(`getSeasonEvents requires a safe integer year, got ${year}.`);
  }
  const info = Seasons(year);
  return {
    marchEquinox: astroTimeToDate(info.mar_equinox),
    juneSolstice: astroTimeToDate(info.jun_solstice),
    septemberEquinox: astroTimeToDate(info.sep_equinox),
    decemberSolstice: astroTimeToDate(info.dec_solstice)
  };
}
