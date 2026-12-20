import {
  Body,
  Constellation,
  Elongation,
  Observer,
  Equator,
  Horizon,
  HorizonFromVector,
  Illumination,
  JupiterMoons,
  MakeTime,
  MoonPhase,
  RotateVector,
  Rotation_EQJ_HOR,
  SearchMoonPhase,
  SearchRiseSet,
  SearchAltitude,
  SearchHourAngle,
  VectorFromSphere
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
export const EXTENDED_BODIES = [...SUPPORTED_BODIES, "Uranus", "Neptune"];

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
const FULL_TURN_DEG = 360;
const SEARCH_LIMIT_DAYS = 1;
const NEW_MOON_SCAN_SPAN_DAYS = 31;
const NEW_MOON_SCAN_STEP_MS = MS_PER_DAY;
const BISECTION_ITERATIONS = 45;
const MOON_RISE_SET_LIMIT_DAYS = 2;
const MOON_PHASE_SEARCH_LIMIT_DAYS = 40;
const BODY_RISE_SET_LIMIT_DAYS = 2;
const SUN_ALTITUDE_SEARCH_LIMIT_DAYS = 3;
const SOLAR_MIDNIGHT_HOUR_ANGLE = 12;
const STAR_HORIZON_ALT_DEG = -0.5667;
const STAR_SCAN_SPAN_MS = MS_PER_DAY;
const STAR_SCAN_STEP_MS = 20 * 60000;
const STAR_BISECTION_ITERATIONS = 24;
const MEAN_OBLIQUITY_DEG = 23.4392911;
const ZODIACAL_CONSTELLATIONS = [
  { name: "Aries", from: 28.46, to: 53.86 },
  { name: "Taurus", from: 53.86, to: 90.44 },
  { name: "Gemini", from: 90.44, to: 118.25 },
  { name: "Cancer", from: 118.25, to: 138.77 },
  { name: "Leo", from: 138.77, to: 174.03 },
  { name: "Virgo", from: 174.03, to: 217.83 },
  { name: "Libra", from: 217.83, to: 241.57 },
  { name: "Scorpius", from: 241.57, to: 248.42 },
  { name: "Ophiuchus", from: 248.42, to: 266.56 },
  { name: "Sagittarius", from: 266.56, to: 300.72 },
  { name: "Capricornus", from: 300.72, to: 329.71 },
  { name: "Aquarius", from: 329.71, to: 352.79 },
  { name: "Pisces", from: 352.79, to: 388.46 }
];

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

function resolveBody(bodyName, allowExtended = false) {
  const key = String(bodyName ?? "").trim().toLowerCase();
  const list = allowExtended ? EXTENDED_BODIES : SUPPORTED_BODIES;
  const match = list.find((body) => body.toLowerCase() === key);
  if (!match) {
    throw new RangeError(
      `Unsupported celestial body "${bodyName}". Supported bodies: ${list.join(", ")}.`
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
  const body = resolveBody(bodyName, true);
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
    rightAscension: position.rightAscension,
    declination: position.declination,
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

export function getSolarMidnight(date, observer) {
  const time = normalizeDate(date);
  return SearchHourAngle(Body.Sun, observer, SOLAR_MIDNIGHT_HOUR_ANGLE, time).time.date;
}

export function getSunAltitudeCrossing(date, observer, altitudeDeg, direction) {
  const time = normalizeDate(date);
  if (!Number.isFinite(altitudeDeg) || altitudeDeg < -90 || altitudeDeg > 90) {
    throw new RangeError(`Invalid altitude threshold: ${altitudeDeg}`);
  }
  const dir = direction < 0 ? -1 : 1;
  return astroTimeToDate(
    SearchAltitude(Body.Sun, observer, dir, time, SUN_ALTITUDE_SEARCH_LIMIT_DAYS, altitudeDeg)
  );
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

function starAltitudeAt(raDeg, decDeg, ms, observer) {
  const time = MakeTime(new Date(ms));
  const vector = VectorFromSphere({ lat: decDeg, lon: raDeg, dist: 1 }, time);
  const horizontal = HorizonFromVector(RotateVector(Rotation_EQJ_HOR(time, observer), vector), null);
  return horizontal.lat;
}

function bisectStarCrossing(raDeg, decDeg, observer, loMs, hiMs) {
  let lo = loMs;
  let hi = hiMs;
  const leftBelow = starAltitudeAt(raDeg, decDeg, loMs, observer) < STAR_HORIZON_ALT_DEG;
  for (let i = 0; i < STAR_BISECTION_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    const midBelow = starAltitudeAt(raDeg, decDeg, mid, observer) < STAR_HORIZON_ALT_DEG;
    if (midBelow === leftBelow) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return new Date((lo + hi) / 2);
}

export function getBodyRiseSet(bodyName, date, observer) {
  const body = resolveBody(bodyName, true);
  const time = normalizeDate(date);
  const rise = astroTimeToDate(SearchRiseSet(body, observer, +1, time, BODY_RISE_SET_LIMIT_DAYS));
  const set = astroTimeToDate(SearchRiseSet(body, observer, -1, time, BODY_RISE_SET_LIMIT_DAYS));
  return { rise, set };
}

export function getStarRiseSet(rightAscensionHours, declinationDeg, date, observer) {
  if (!Number.isFinite(rightAscensionHours) || !Number.isFinite(declinationDeg)) {
    throw new TypeError("getStarRiseSet requires finite right ascension and declination values.");
  }
  const raDeg = ((rightAscensionHours * 15) % FULL_TURN_DEG + FULL_TURN_DEG) % FULL_TURN_DEG;
  const startMs = normalizeDate(date).getTime();
  let prevMs = startMs;
  let prevUp = starAltitudeAt(raDeg, declinationDeg, startMs, observer) >= STAR_HORIZON_ALT_DEG;
  const result = { rise: null, set: null };
  for (let ms = startMs + STAR_SCAN_STEP_MS; ms <= startMs + STAR_SCAN_SPAN_MS; ms += STAR_SCAN_STEP_MS) {
    const up = starAltitudeAt(raDeg, declinationDeg, ms, observer) >= STAR_HORIZON_ALT_DEG;
    if (up !== prevUp) {
      const crossing = bisectStarCrossing(raDeg, declinationDeg, observer, prevMs, ms);
      if (prevUp && !result.set) result.set = crossing;
      else if (!prevUp && !result.rise) result.rise = crossing;
      prevUp = up;
    }
    prevMs = ms;
    if (result.rise && result.set) break;
  }
  return result;
}

export function eclipticLongitudeOfDate(rightAscensionHours, declinationDeg) {
  if (!Number.isFinite(rightAscensionHours) || !Number.isFinite(declinationDeg)) {
    throw new TypeError("eclipticLongitudeOfDate requires finite RA and Dec values.");
  }
  const raRad = (rightAscensionHours * 15) * Math.PI / 180;
  const decRad = declinationDeg * Math.PI / 180;
  const obliquityRad = MEAN_OBLIQUITY_DEG * Math.PI / 180;
  const sinLon = Math.sin(raRad) * Math.cos(obliquityRad) + Math.tan(decRad) * Math.sin(obliquityRad);
  const cosLon = Math.cos(raRad);
  const lonDeg = Math.atan2(sinLon, cosLon) * 180 / Math.PI;
  return ((lonDeg % FULL_TURN_DEG) + FULL_TURN_DEG) % FULL_TURN_DEG;
}

export function getZodiacalConstellation(rightAscensionHours, declinationDeg) {
  const longitude = eclipticLongitudeOfDate(rightAscensionHours, declinationDeg);
  const wrapped = longitude < ZODIACAL_CONSTELLATIONS[0].from ? longitude + FULL_TURN_DEG : longitude;
  const match = ZODIACAL_CONSTELLATIONS.find(
    (segment) => wrapped >= segment.from && wrapped < segment.to
  );
  return match ? match.name : null;
}

export function getConstellationFor(rightAscensionHours, declinationDeg) {
  if (!Number.isFinite(rightAscensionHours) || !Number.isFinite(declinationDeg)) return null;
  try {
    const info = Constellation(rightAscensionHours, declinationDeg);
    return info && info.name ? { name: info.name, symbol: info.symbol } : null;
  } catch {
    return null;
  }
}

export function getSolarElongation(bodyName, date) {
  const body = resolveBody(bodyName, true);
  if (body === "Sun") return 0;
  try {
    const info = Elongation(body, normalizeDate(date));
    return info && Number.isFinite(info.elongation) ? info.elongation : null;
  } catch {
    return null;
  }
}

export function getJupiterMoons(date) {
  try {
    const info = JupiterMoons(normalizeDate(date));
    if (!info) return null;
    const toEntry = (name, moon) => ({
      name,
      x: Number.isFinite(moon?.x) ? moon.x : 0,
      y: Number.isFinite(moon?.y) ? moon.y : 0,
      z: Number.isFinite(moon?.z) ? moon.z : 0
    });
    return [
      toEntry("Io", info.io),
      toEntry("Europa", info.europa),
      toEntry("Ganymede", info.ganymede),
      toEntry("Callisto", info.callisto)
    ];
  } catch {
    return null;
  }
}

export function getExtendedVisibleBodies(date, observer) {
  return EXTENDED_BODIES
    .map((name) => getBodyPosition(name, date, observer))
    .filter((position) => position.altitude > 0)
    .sort((a, b) => a.visualMagnitude - b.visualMagnitude);
}

export function classifyOpticalAid({
  magnitude = null,
  bortleClass = 5,
  elongationDeg = null,
  body = null,
  sunAltitudeDeg = null
} = {}) {
  if (body === "Sun") return { tier: "filter", label: "Certified Solar Filter Only" };
  if (
    body !== "Moon" &&
    body !== "Sun" &&
    Number.isFinite(elongationDeg) &&
    elongationDeg < 12
  ) {
    return { tier: "glare", label: "Lost in Solar Glare" };
  }
  const safeBortle = Number.isFinite(bortleClass) ? Math.min(9, Math.max(1, bortleClass)) : 5;
  const baseLimit = 6.5 - (safeBortle - 1) * 0.4;
  const twilightPenalty =
    Number.isFinite(sunAltitudeDeg) && sunAltitudeDeg > -6
      ? 5.0
      : Number.isFinite(sunAltitudeDeg) && sunAltitudeDeg > -12
        ? 2.0
        : 0;
  const nakedLimit = baseLimit - twilightPenalty;
  if (!Number.isFinite(magnitude)) return { tier: "naked", label: "Naked Eye" };
  if (magnitude <= nakedLimit) return { tier: "naked", label: "Naked Eye" };
  if (magnitude <= nakedLimit + 3.0) return { tier: "binoculars", label: "Binoculars Recommended" };
  return { tier: "telescope", label: "Telescope Recommended" };
}
