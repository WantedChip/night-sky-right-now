import {
  Body,
  Observer,
  Equator,
  Horizon,
  Illumination,
  MoonPhase,
  SearchMoonPhase,
  SearchRiseSet,
  SearchAltitude,
  SearchHourAngle
} from "./vendor/astronomy-engine.js";

export const SUPPORTED_BODIES = [
  "Sun",
  "Moon",
  "Mercury",
  "Venus",
  "Mars",
  "Jupiter",
  "Saturn"
];

const MOON_PHASE_NAMES = [
  { max: 22.5, name: "New Moon" },
  { max: 67.5, name: "Waxing Crescent" },
  { max: 112.5, name: "First Quarter" },
  { max: 157.5, name: "Waxing Gibbous" },
  { max: 202.5, name: "Full Moon" },
  { max: 247.5, name: "Waning Gibbous" },
  { max: 292.5, name: "Third Quarter" },
  { max: 337.5, name: "Waning Crescent" }
];

const MS_PER_DAY = 86400000;
const SEARCH_LIMIT_DAYS = 1;
const NEW_MOON_SCAN_SPAN_DAYS = 31;
const NEW_MOON_SCAN_STEP_MS = MS_PER_DAY;
const BISECTION_ITERATIONS = 45;
const MOON_RISE_SET_LIMIT_DAYS = 2;
const MOON_PHASE_SEARCH_LIMIT_DAYS = 40;

function forwardDelta(fromDeg, toDeg) {
  let delta = (toDeg - fromDeg) % 360;
  if (delta <= -180) delta += 360;
  else if (delta > 180) delta -= 360;
  return delta;
}

function lastNewMoonBefore(time) {
  const endMs = time.getTime();
  const startMs = endMs - NEW_MOON_SCAN_SPAN_DAYS * MS_PER_DAY;
  let prevMs = startMs;
  let prevRaw = MoonPhase(new Date(prevMs));
  let unwrapped = prevRaw;
  let result = null;
  for (;;) {
    const ms = Math.min(prevMs + NEW_MOON_SCAN_STEP_MS, endMs);
    const raw = MoonPhase(new Date(ms));
    const previousUnwrapped = unwrapped;
    unwrapped += forwardDelta(prevRaw, raw);
    if (Math.floor(unwrapped / 360) > Math.floor(previousUnwrapped / 360)) {
      result = bisectNewMoon(prevMs, ms, prevRaw, previousUnwrapped);
    }
    prevMs = ms;
    prevRaw = raw;
    if (ms >= endMs) break;
  }
  return result;
}

function bisectNewMoon(lowMs, highMs, lowRaw, lowUnwrapped) {
  const boundary = 360 * (Math.floor(lowUnwrapped / 360) + 1);
  let lo = lowMs;
  let hi = highMs;
  for (let i = 0; i < BISECTION_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    const midRaw = MoonPhase(new Date(mid));
    const midUnwrapped = lowUnwrapped + forwardDelta(lowRaw, midRaw);
    if (midUnwrapped < boundary) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return new Date((lo + hi) / 2);
}

function resolveBody(bodyName) {
  const key = String(bodyName ?? "").trim().toLowerCase();
  const match = SUPPORTED_BODIES.find((body) => body.toLowerCase() === key);
  if (!match) {
    throw new RangeError(
      `Unsupported celestial body "${bodyName}". Supported bodies: ${SUPPORTED_BODIES.join(", ")}.`
    );
  }
  return match;
}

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

export function getObserver(lat, lon, elevation = 0) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError(`Latitude ${lat} is out of range. Must be -90..+90.`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new RangeError(`Longitude ${lon} is out of range. Must be -180..+180.`);
  }
  if (!Number.isFinite(elevation)) {
    throw new RangeError(`Elevation ${elevation} must be a finite number of meters.`);
  }
  return new Observer(lat, lon, elevation);
}

export function getBodyPosition(bodyName, date, observer) {
  const body = resolveBody(bodyName);
  const time = normalizeDate(date);
  const equatorial = Equator(body, time, observer, true, true);
  const horizontal = Horizon(time, observer, equatorial.ra, equatorial.dec, "normal");
  const { mag } = Illumination(body, time);
  return {
    body,
    azimuth: horizontal.azimuth,
    altitude: horizontal.altitude,
    rightAscension: equatorial.ra,
    declination: equatorial.dec,
    visualMagnitude: mag
  };
}

export function moonPhaseName(elongationDegrees) {
  const angle = ((elongationDegrees % 360) + 360) % 360;
  const segment = MOON_PHASE_NAMES.find((entry) => angle < entry.max);
  return segment ? segment.name : "New Moon";
}

export function getMoonData(date, observer) {
  const time = normalizeDate(date);
  const elongation = MoonPhase(time);
  const illuminationInfo = Illumination(Body.Moon, time);
  const lastNewMoon = lastNewMoonBefore(time);
  const position = getBodyPosition("Moon", time, observer);
  return {
    illuminationFraction: illuminationInfo.phase_fraction,
    phaseAngleDegrees: elongation,
    phaseName: moonPhaseName(elongation),
    ageDays: lastNewMoon ? (time.getTime() - lastNewMoon.getTime()) / MS_PER_DAY : null,
    azimuth: position.azimuth,
    altitude: position.altitude,
    visualMagnitude: position.visualMagnitude
  };
}

export function getTwilightWindows(date, observer) {
  const time = normalizeDate(date);
  const solarNoon = SearchHourAngle(Body.Sun, observer, 0, time).time;
  const morningStart = solarNoon.AddDays(-SEARCH_LIMIT_DAYS);
  const duskCrossing = (altitude) =>
    astroTimeToDate(SearchAltitude(Body.Sun, observer, -1, solarNoon, SEARCH_LIMIT_DAYS, altitude));
  const dawnCrossing = (altitude) =>
    astroTimeToDate(SearchAltitude(Body.Sun, observer, +1, morningStart, SEARCH_LIMIT_DAYS, altitude));
  return {
    solarNoon: astroTimeToDate(solarNoon),
    sunrise: astroTimeToDate(SearchRiseSet(Body.Sun, observer, +1, morningStart, SEARCH_LIMIT_DAYS)),
    sunset: astroTimeToDate(SearchRiseSet(Body.Sun, observer, -1, solarNoon, SEARCH_LIMIT_DAYS)),
    civilDawn: dawnCrossing(-6),
    civilDusk: duskCrossing(-6),
    nauticalDawn: dawnCrossing(-12),
    nauticalDusk: duskCrossing(-12),
    astronomicalDawn: dawnCrossing(-18),
    astronomicalDusk: duskCrossing(-18)
  };
}

export function getVisibleBodies(date, observer) {
  return SUPPORTED_BODIES
    .map((name) => getBodyPosition(name, date, observer))
    .filter((position) => position.altitude > 0)
    .sort((a, b) => a.visualMagnitude - b.visualMagnitude);
}

export function getMoonRiseSet(date, observer) {
  const time = normalizeDate(date);
  const rise = astroTimeToDate(SearchRiseSet(Body.Moon, observer, +1, time, MOON_RISE_SET_LIMIT_DAYS));
  const set = astroTimeToDate(SearchRiseSet(Body.Moon, observer, -1, time, MOON_RISE_SET_LIMIT_DAYS));
  return { rise, set };
}

export function getMoonTransit(date, observer) {
  const time = normalizeDate(date);
  const transit = SearchHourAngle(Body.Moon, observer, 0, time);
  const peak = getBodyPosition("Moon", transit.time.date, observer);
  return { time: transit.time.date, altitude: peak.altitude };
}

export function getNextMoonPhases(date) {
  const time = normalizeDate(date);
  return {
    fullMoon: astroTimeToDate(SearchMoonPhase(180, time, MOON_PHASE_SEARCH_LIMIT_DAYS)),
    newMoon: astroTimeToDate(SearchMoonPhase(0, time, MOON_PHASE_SEARCH_LIMIT_DAYS))
  };
}
