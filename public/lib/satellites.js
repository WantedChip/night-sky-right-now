import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  ecfToEci,
  eciToEcf,
  ecfToLookAngles,
  geodeticToEcf,
  gstime,
  jday,
  propagate,
  twoline2satrec
} from "./vendor/satellite.js";
import { loadStoredLocation } from "./location.js";
import { validateTleLines, TRACKED_TARGETS, defaultTargetName } from "./tle-cache.js";
import { buildIcsCalendarEvent, downloadIcsFile } from "./export.js";

export const ISS_SATID = 25544;
export const WHERETHEISS_ENDPOINT = "https://api.wheretheiss.at/v1/satellites/25544";
export const POSITION_TICK_MS = 1000;
export const FALLBACK_POLL_MS = 5000;
export const FALLBACK_FETCH_TIMEOUT_MS = 10000;
export const TRACK_MINUTES_BACK = 40;
export const TRACK_MINUTES_AHEAD = 20;
export const TRACK_STEP_SEC = 30;
export const HEADING_PROBE_SEC = 15;
export const EARTH_MEAN_RADIUS_KM = 6371;
export const PASS_HORIZON_HOURS = 48;
export const PASS_STEP_SEC = 10;
export const PASS_MIN_ALT_DEG = 10;
export const PASS_TWILIGHT_SUN_ALT_DEG = -6;
export const PASS_REF_RANGE_KM = 1000;
export const PASS_REF_MAGNITUDE = -2.25;
export const PASS_VISIBLE_MIN_SAMPLES = 2;
export const PASS_TICK_MS = 1000;
export const PASS_RESCAN_INTERVAL_MS = 300000;
export const PASS_RESCAN_MIN_GAP_MS = 30000;
export const TIANGONG_SATID = 48274;
export const HST_SATID = 20580;
export const STARLINK_SATIDS = TRACKED_TARGETS
  .filter((target) => target.satId !== ISS_SATID && target.satId !== TIANGONG_SATID && target.satId !== HST_SATID)
  .map((target) => target.satId);
export const PASS_NAKED_EYE_MAG = 3.5;
export const FLEET_MAX_PASSES_PER_TARGET = 12;
export const SATELLITE_FLEET = [
  { key: "iss", label: "ISS (Zarya)", name: "ISS", satIds: [ISS_SATID] },
  { key: "tiangong", label: "Tiangong (CSS)", name: "Tiangong", satIds: [TIANGONG_SATID] },
  { key: "hst", label: "Hubble (HST)", name: "Hubble", satIds: [HST_SATID] },
  { key: "starlink", label: "Bright Starlink Passes", name: "Starlink", satIds: STARLINK_SATIDS }
];

const MINUTE_MS = 60000;
const HOUR_MS = 3600000;
const TWO_PI = Math.PI * 2;
const AU_KM = 149597870.7;
const BISECTION_ITERATIONS = 32;
const CULMINATION_ITERATIONS = 48;
const MAG_FLOOR = -8;
const MAG_CEILING = 10;
const DEG_PER_RAD = 180 / Math.PI;
const MAP_WIDTH = 720;
const MAP_HEIGHT = 360;

export const WORLD_COASTLINES = [
  [-166, 66, -158, 58, -152, 60, -146, 61, -140, 60, -134, 56, -130, 53, -125, 48, -124, 42, -120, 34, -115, 29, -114, 28, -110, 23, -105, 20, -97, 16, -93, 15, -88, 13, -85, 11, -81, 9, -77, 8, -82, 11, -86, 15, -87, 17, -89, 18, -87, 21, -91, 21, -94, 18, -96, 19, -97, 24, -97, 28, -91, 29, -84, 30, -81, 25, -80, 28, -76, 35, -74, 40, -70, 42, -66, 44, -64, 46, -60, 47, -58, 50, -55, 52, -57, 55, -61, 57, -64, 60, -70, 62, -78, 62, -82, 55, -87, 52, -93, 57, -94, 59, -92, 63, -85, 64, -82, 68, -85, 70, -95, 72, -105, 69, -115, 69, -125, 70, -135, 69, -145, 70, -156, 71, -162, 68],
  [-44, 60, -49, 63, -53, 67, -55, 71, -60, 75, -65, 78, -61, 81, -50, 83, -38, 84, -25, 83, -20, 80, -17, 75, -22, 70, -26, 68, -33, 67, -40, 64],
  [-77, 8, -75, 11, -71, 12, -64, 10, -60, 8, -55, 6, -52, 4, -50, 0, -47, -1, -44, -3, -39, -4, -35, -7, -37, -12, -39, -14, -41, -22, -46, -24, -48, -28, -53, -34, -58, -34, -58, -38, -62, -40, -65, -42, -65, -47, -68, -50, -68, -53, -72, -54, -74, -50, -74, -45, -73, -40, -72, -35, -71, -30, -70, -22, -72, -17, -76, -13, -79, -7, -81, -5, -80, -2, -78, 1, -77, 4],
  [-6, 35, -10, 31, -13, 27, -16, 22, -17, 15, -15, 11, -11, 7, -6, 5, 0, 6, 5, 4, 9, 4, 9, 0, 12, -5, 13, -11, 12, -17, 15, -23, 17, -29, 19, -34, 24, -34, 28, -32, 32, -29, 35, -24, 35, -19, 38, -15, 40, -11, 40, -6, 41, -2, 43, 0, 46, 3, 48, 6, 51, 10, 47, 11, 43, 12, 40, 15, 38, 18, 37, 21, 34, 26, 33, 29, 31, 31, 27, 32, 22, 32, 17, 31, 12, 33, 10, 36, 6, 37, 1, 36, -3, 35],
  [43, -25, 47, -25, 50, -16, 49, -12, 46, -16, 44, -20],
  [-9, 37, -9, 43, -4, 44, -1, 46, -4, 48, -1, 49, 3, 51, 5, 53, 8, 55, 8, 57, 6, 58, 5, 61, 8, 63, 12, 65, 16, 68, 21, 70, 26, 71, 31, 70, 36, 68, 35, 66, 40, 65, 44, 67, 48, 68, 54, 69, 60, 70, 68, 71, 73, 72, 80, 73, 90, 75, 100, 77, 106, 74, 112, 74, 118, 73, 126, 73, 136, 72, 144, 72, 152, 70, 160, 69, 168, 68, 176, 67, 180, 66, 179, 63, 173, 62, 165, 61, 162, 57, 158, 52, 156, 51, 157, 55, 155, 59, 147, 59, 142, 54, 138, 49, 135, 45, 131, 43, 128, 40, 129, 36, 127, 35, 126, 37, 125, 39, 122, 40, 118, 39, 121, 37, 119, 35, 122, 31, 117, 24, 112, 21, 108, 19, 106, 15, 104, 10, 101, 7, 103, 2, 100, 6, 98, 10, 97, 15, 94, 17, 91, 22, 88, 21, 85, 20, 82, 17, 80, 13, 77, 8, 74, 13, 72, 19, 68, 23, 66, 25, 62, 25, 58, 25, 56, 27, 50, 30, 48, 29, 52, 26, 56, 25, 59, 22, 58, 19, 54, 17, 51, 14, 45, 13, 43, 15, 41, 18, 39, 21, 36, 26, 34, 29, 35, 32, 36, 36, 32, 36, 30, 36, 27, 37, 26, 39, 29, 41, 33, 42, 38, 41, 41, 41, 40, 43, 38, 45, 34, 45, 31, 46, 29, 45, 28, 42, 24, 38, 22, 37, 21, 39, 19, 42, 16, 43, 14, 45, 13, 44, 15, 42, 17, 41, 18, 40, 16, 38, 13, 39, 11, 42, 10, 44, 7, 44, 5, 43, 3, 43, 0, 40, -1, 38, -2, 37, -5, 36],
  [114, -22, 113, -26, 115, -34, 119, -35, 124, -33, 129, -32, 132, -32, 136, -35, 139, -36, 141, -38, 146, -39, 150, -37, 153, -32, 153, -27, 151, -24, 149, -20, 146, -18, 143, -14, 142, -11, 140, -17, 136, -12, 132, -11, 129, -14, 126, -14, 122, -17, 118, -20],
  [131, -1, 137, -2, 141, -3, 146, -6, 148, -9, 143, -8, 138, -7, 133, -4],
  [109, 1, 113, 4, 117, 7, 119, 1, 116, -3, 110, -3],
  [95, 5, 99, 3, 103, -1, 105, -5, 102, -4, 97, 1],
  [130, 32, 134, 34, 138, 35, 140, 37, 141, 40, 142, 43, 145, 44, 142, 45, 140, 42, 137, 37, 133, 34],
  [-5, 50, -1, 51, 0, 53, -2, 56, -3, 58, -6, 58, -5, 55, -4, 53],
  [-10, 52, -6, 52, -6, 54, -8, 55, -10, 54],
  [-22, 64, -15, 64, -14, 66, -20, 66, -24, 65],
  [173, -34, 176, -37, 178, -38, 176, -40, 174, -39],
  [172, -40, 174, -42, 171, -45, 167, -46, 166, -45, 170, -43],
  [-85, 22, -79, 22, -74, 20, -77, 20, -82, 22],
  [-180, -72, -160, -76, -140, -75, -120, -74, -100, -73, -85, -72, -70, -68, -60, -64, -55, -70, -45, -78, -30, -76, -15, -71, 0, -70, 20, -70, 40, -68, 60, -67, 80, -67, 100, -66, 120, -66, 140, -67, 160, -69, 175, -71, 180, -72, 180, -90, -180, -90]
];

export function normalizeLongitudeDeg(longitudeDeg) {
  if (!Number.isFinite(longitudeDeg)) return null;
  if (longitudeDeg > -180 && longitudeDeg < 180) return longitudeDeg;
  let lon = (((longitudeDeg + 180) % 360) + 360) % 360 - 180;
  if (lon === -180) lon = 180;
  return lon;
}

export function footprintRadiusKm(altitudeKm) {
  if (!Number.isFinite(altitudeKm) || altitudeKm <= 0) return 0;
  const ratio = EARTH_MEAN_RADIUS_KM / (EARTH_MEAN_RADIUS_KM + altitudeKm);
  if (ratio <= 0 || ratio >= 1) return 0;
  return EARTH_MEAN_RADIUS_KM * Math.acos(ratio);
}

export function projectEquirectangular(latitudeDeg, longitudeDeg, width = MAP_WIDTH, height = MAP_HEIGHT) {
  return {
    x: ((normalizeLongitudeDeg(longitudeDeg) + 180) / 360) * width,
    y: ((90 - latitudeDeg) / 180) * height
  };
}

function jdToDate(julianDate) {
  return new Date(Math.round((julianDate - 2440587.5) * 86400000));
}

function isValidDate(date) {
  return date instanceof Date && Number.isFinite(date.getTime());
}

export function createSatrec(line1, line2) {
  if (typeof line1 !== "string" || typeof line2 !== "string") return null;
  try {
    const satrec = twoline2satrec(line1, line2);
    if (!satrec || !Number.isFinite(satrec.jdsatepoch)) return null;
    const orbitalFinite = [
      satrec.no,
      satrec.ecco,
      satrec.inclo,
      satrec.nodeo,
      satrec.argpo,
      satrec.mo,
      satrec.bstar
    ].every(Number.isFinite);
    if (!orbitalFinite) return null;
    const probe = propagate(satrec, jdToDate(satrec.jdsatepoch));
    if (!probe || !probe.position || !probe.velocity || satrec.error) return null;
    const vectorsFinite = [
      probe.position.x,
      probe.position.y,
      probe.position.z,
      probe.velocity.x,
      probe.velocity.y,
      probe.velocity.z
    ].every(Number.isFinite);
    if (!vectorsFinite) return null;
    return satrec;
  } catch {
    return null;
  }
}

export function propagateToGeodetic(satrec, date) {
  if (!satrec || !isValidDate(date)) return null;
  try {
    const gmst = gstime(date);
    const result = propagate(satrec, date);
    if (!result || !result.position || !result.velocity || satrec.error) return null;
    const { position, velocity } = result;
    const geo = eciToGeodetic(position, gmst);
    const latitudeDeg = degreesLat(geo.latitude);
    const longitudeDeg = degreesLong(geo.longitude);
    const altitudeKm = geo.height;
    const speedKmS = Math.hypot(velocity.x, velocity.y, velocity.z);
    if (![latitudeDeg, longitudeDeg, altitudeKm, speedKmS].every(Number.isFinite)) return null;
    return {
      latitudeDeg,
      longitudeDeg: normalizeLongitudeDeg(longitudeDeg),
      altitudeKm,
      speedKmS,
      speedKmH: speedKmS * 3600,
      footprintRadiusKm: footprintRadiusKm(altitudeKm),
      headingDeg: groundHeadingDeg(satrec, date),
      source: "sgp4"
    };
  } catch {
    return null;
  }
}

export function groundHeadingDeg(satrec, date, probeSeconds = HEADING_PROBE_SEC) {
  const from = propagateToPositionOnly(satrec, date);
  const to = propagateToPositionOnly(satrec, new Date(date.getTime() + probeSeconds * 1000));
  if (!from || !to) return null;
  return initialBearingDeg(from.latitudeDeg, from.longitudeDeg, to.latitudeDeg, to.longitudeDeg);
}

function propagateToPositionOnly(satrec, date) {
  if (!satrec || !isValidDate(date)) return null;
  try {
    const gmst = gstime(date);
    const result = propagate(satrec, date);
    if (!result || !result.position || satrec.error) return null;
    const geo = eciToGeodetic(result.position, gmst);
    const latitudeDeg = degreesLat(geo.latitude);
    const longitudeDeg = normalizeLongitudeDeg(degreesLong(geo.longitude));
    if (!Number.isFinite(latitudeDeg) || !Number.isFinite(longitudeDeg)) return null;
    return { latitudeDeg, longitudeDeg };
  } catch {
    return null;
  }
}

export function initialBearingDeg(lat1Deg, lon1Deg, lat2Deg, lon2Deg) {
  const lat1 = lat1Deg / DEG_PER_RAD;
  const lat2 = lat2Deg / DEG_PER_RAD;
  const deltaLon = (lon2Deg - lon1Deg) / DEG_PER_RAD;
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
  if (y === 0 && x === 0) return 0;
  const bearing = Math.atan2(y, x) * DEG_PER_RAD;
  return (bearing % 360 + 360) % 360;
}

export function sampleGroundTrack(
  satrec,
  date,
  {
    minutesBack = TRACK_MINUTES_BACK,
    minutesAhead = TRACK_MINUTES_AHEAD,
    stepSec = TRACK_STEP_SEC
  } = {}
) {
  if (!satrec || !isValidDate(date)) return [];
  const startMs = date.getTime() - minutesBack * MINUTE_MS;
  const endMs = date.getTime() + minutesAhead * MINUTE_MS;
  const stepMs = Math.max(1, Math.round(stepSec * 1000));
  const samples = [];
  for (let t = startMs; t <= endMs; t += stepMs) {
    const point = propagateToPositionOnly(satrec, new Date(t));
    if (point) samples.push({ timeMs: t, ...point });
  }
  return samples;
}

export function splitTrackSegments(points, maxLonJumpDeg = 180) {
  if (!Array.isArray(points)) return [];
  const segments = [];
  let current = [];
  let previous = null;
  for (const point of points) {
    if (
      previous &&
      Math.abs(point.longitudeDeg - previous.longitudeDeg) > maxLonJumpDeg &&
      current.length
    ) {
      segments.push(current);
      current = [];
    }
    current.push(point);
    previous = point;
  }
  if (current.length) segments.push(current);
  return segments;
}

export function observerGd(latDeg, lonDeg, elevationKm = 0) {
  if (!Number.isFinite(latDeg) || latDeg < -90 || latDeg > 90) return null;
  if (!Number.isFinite(lonDeg)) return null;
  const heightKm = Number.isFinite(elevationKm) ? elevationKm : 0;
  return {
    latitude: latDeg / DEG_PER_RAD,
    longitude: normalizeLongitudeDeg(lonDeg) / DEG_PER_RAD,
    height: heightKm
  };
}

export function sunStateKm(date) {
  if (!isValidDate(date)) return null;
  try {
    const julianDate = jday(date);
    const centuries = (julianDate - 2451545) / 36525;
    let meanLongitudeDeg = (280.46 + 36000.772 * centuries) % 360;
    if (meanLongitudeDeg < 0) meanLongitudeDeg += 360;
    let meanAnomalyDeg = (357.528 + 35999.0503 * centuries) % 360;
    if (meanAnomalyDeg < 0) meanAnomalyDeg += 360;
    const meanAnomalyRad = meanAnomalyDeg / DEG_PER_RAD;
    const eclipticLongitudeRad =
      (meanLongitudeDeg +
        1.915 * Math.sin(meanAnomalyRad) +
        0.02 * Math.sin(2 * meanAnomalyRad)) /
      DEG_PER_RAD;
    const obliquityRad = (23.439 - 0.013 * centuries) / DEG_PER_RAD;
    const distanceAu =
      1.00014 - 0.01671 * Math.cos(meanAnomalyRad) - 0.00014 * Math.cos(2 * meanAnomalyRad);
    const radiusKm = distanceAu * AU_KM;
    const x = radiusKm * Math.cos(eclipticLongitudeRad);
    const y = radiusKm * Math.cos(obliquityRad) * Math.sin(eclipticLongitudeRad);
    const z = radiusKm * Math.sin(obliquityRad) * Math.sin(eclipticLongitudeRad);
    if (![x, y, z].every(Number.isFinite)) return null;
    let rightAscensionDeg = Math.atan2(y, x) * DEG_PER_RAD;
    rightAscensionDeg = ((rightAscensionDeg % 360) + 360) % 360;
    const declinationDeg =
      Math.asin(Math.max(-1, Math.min(1, z / radiusKm))) * DEG_PER_RAD;
    return { x, y, z, rightAscensionDeg, declinationDeg };
  } catch {
    return null;
  }
}

export function satelliteSunlit(positionKm, sunPositionKm) {
  if (
    !positionKm || !sunPositionKm ||
    ![positionKm.x, positionKm.y, positionKm.z].every(Number.isFinite) ||
    ![sunPositionKm.x, sunPositionKm.y, sunPositionKm.z].every(Number.isFinite)
  ) {
    return null;
  }
  const dot =
    positionKm.x * sunPositionKm.x +
    positionKm.y * sunPositionKm.y +
    positionKm.z * sunPositionKm.z;
  if (dot >= 0) return true;
  const sunLengthSq =
    sunPositionKm.x * sunPositionKm.x +
    sunPositionKm.y * sunPositionKm.y +
    sunPositionKm.z * sunPositionKm.z;
  const alongSq = (dot * dot) / sunLengthSq;
  const radiusSq =
    positionKm.x * positionKm.x +
    positionKm.y * positionKm.y +
    positionKm.z * positionKm.z;
  const perpendicularSq = radiusSq - alongSq;
  return perpendicularSq >= EARTH_MEAN_RADIUS_KM * EARTH_MEAN_RADIUS_KM;
}

export function sunAltitudeDeg(date, gd) {
  if (!isValidDate(date) || !gd || !Number.isFinite(gd.latitude) || !Number.isFinite(gd.longitude)) {
    return null;
  }
  try {
    const sun = sunStateKm(date);
    if (!sun) return null;
    const lst = gstime(date) + gd.longitude;
    let hourAngle = lst - sun.rightAscensionDeg / DEG_PER_RAD;
    hourAngle %= TWO_PI;
    if (hourAngle > Math.PI) hourAngle -= TWO_PI;
    else if (hourAngle < -Math.PI) hourAngle += TWO_PI;
    const decl = sun.declinationDeg / DEG_PER_RAD;
    const sinAltitude =
      Math.sin(gd.latitude) * Math.sin(decl) +
      Math.cos(gd.latitude) * Math.cos(decl) * Math.cos(hourAngle);
    return Math.asin(Math.max(-1, Math.min(1, sinAltitude))) * DEG_PER_RAD;
  } catch {
    return null;
  }
}

export function estimateVisualMagnitude(rangeKm, phaseAngleRad) {
  if (!Number.isFinite(rangeKm) || rangeKm <= 0 || !Number.isFinite(phaseAngleRad)) return null;
  const beta = Math.min(Math.PI, Math.max(0, phaseAngleRad));
  const illum = Math.max(
    (Math.sin(beta) + (Math.PI - beta) * Math.cos(beta)) / Math.PI,
    1e-4
  );
  const magnitude =
    PASS_REF_MAGNITUDE +
    5 * Math.log10(Math.max(rangeKm, 1) / PASS_REF_RANGE_KM) -
    2.5 * Math.log10(illum);
  return Math.min(MAG_CEILING, Math.max(MAG_FLOOR, magnitude));
}

function observerEciKm(gd, gmst) {
  return ecfToEci(geodeticToEcf(gd), gmst);
}

function phaseAngleRad(satKm, obsKm, sunKm) {
  const aX = sunKm.x - satKm.x;
  const aY = sunKm.y - satKm.y;
  const aZ = sunKm.z - satKm.z;
  const bX = obsKm.x - satKm.x;
  const bY = obsKm.y - satKm.y;
  const bZ = obsKm.z - satKm.z;
  const denominator = Math.hypot(aX, aY, aZ) * Math.hypot(bX, bY, bZ);
  if (!(denominator > 0)) return null;
  const cosine = (aX * bX + aY * bY + aZ * bZ) / denominator;
  return Math.acos(Math.max(-1, Math.min(1, cosine)));
}

function samplePassPoint(satrec, date, gd) {
  if (!satrec || !isValidDate(date)) return null;
  try {
    const gmst = gstime(date);
    const result = propagate(satrec, date);
    if (!result || !result.position || satrec.error) return null;
    const position = result.position;
    if (![position.x, position.y, position.z].every(Number.isFinite)) return null;
    const look = ecfToLookAngles(gd, eciToEcf(position, gmst));
    const azimuthDeg = ((look.azimuth * DEG_PER_RAD) % 360 + 360) % 360;
    const altitudeDeg = look.elevation * DEG_PER_RAD;
    const rangeKm = look.rangeSat;
    if (![azimuthDeg, altitudeDeg, rangeKm].every(Number.isFinite)) return null;
    const sun = sunStateKm(date);
    if (!sun) return null;
    const sunlit = satelliteSunlit(position, sun);
    const sunAltDeg = sunAltitudeDeg(date, gd);
    const observer = observerEciKm(gd, gmst);
    const beta = phaseAngleRad(position, observer, sun);
    if (sunlit === null || sunAltDeg === null || beta === null) return null;
    return {
      timeMs: date.getTime(),
      azimuthDeg,
      altitudeDeg,
      rangeKm,
      sunlit,
      sunAltDeg,
      magnitude: estimateVisualMagnitude(rangeKm, beta)
    };
  } catch {
    return null;
  }
}

function sampleAltitudeOnly(satrec, dateMs, gd) {
  try {
    const date = new Date(dateMs);
    const result = propagate(satrec, date);
    if (!result || !result.position || satrec.error) return null;
    const look = ecfToLookAngles(gd, eciToEcf(result.position, gstime(date)));
    const altitudeDeg = look.elevation * DEG_PER_RAD;
    return Number.isFinite(altitudeDeg) ? altitudeDeg : null;
  } catch {
    return null;
  }
}

function bisectCrossing(satrec, gd, loMs, hiMs, thresholdDeg, rising) {
  let lo = loMs;
  let hi = hiMs;
  for (let i = 0; i < BISECTION_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    const altitude = sampleAltitudeOnly(satrec, mid, gd);
    if (altitude === null) return null;
    if (rising ? altitude < thresholdDeg : altitude > thresholdDeg) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function refineCulmination(satrec, gd, riseMs, setMs) {
  let lo = riseMs;
  let hi = setMs;
  for (let i = 0; i < CULMINATION_ITERATIONS && hi - lo > 1; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const a1 = sampleAltitudeOnly(satrec, m1, gd);
    const a2 = sampleAltitudeOnly(satrec, m2, gd);
    if (a1 === null || a2 === null) break;
    if (a1 < a2) lo = m1;
    else hi = m2;
  }
  return (lo + hi) / 2;
}

export function classifyPassSamples(samples, twilightSunAltDeg = PASS_TWILIGHT_SUN_ALT_DEG) {
  if (!Array.isArray(samples)) throw new TypeError("Pass samples must be an array.");
  if (!samples.length) return null;
  let good = 0;
  let daylight = 0;
  let eclipseDark = 0;
  let lit = 0;
  for (const sample of samples) {
    if (!sample || typeof sample !== "object" ||
        typeof sample.sunlit !== "boolean" || !Number.isFinite(sample.sunAltDeg)) {
      throw new TypeError("Each pass sample requires boolean sunlit and finite sunAltDeg.");
    }
    const darkEnough = sample.sunAltDeg < twilightSunAltDeg;
    if (sample.sunlit) lit++;
    if (!darkEnough) daylight++;
    else if (!sample.sunlit) eclipseDark++;
    else good++;
  }
  const total = samples.length;
  return {
    visibility:
      good >= PASS_VISIBLE_MIN_SAMPLES ? "visible" : daylight >= eclipseDark ? "daylight" : "eclipsed",
    visibleFraction: good / total,
    sunlitFraction: lit / total
  };
}

function buildPass(satrec, gd, runPoints, belowMs, minAltDeg, stepMs) {
  if (runPoints.length < 2) return null;
  const riseLo = runPoints[0].timeMs - stepMs;
  const riseHi = runPoints[0].timeMs;
  const setLo = runPoints[runPoints.length - 1].timeMs;
  const setHi = belowMs;
  const riseBelow = sampleAltitudeOnly(satrec, riseLo, gd);
  const setAbove = sampleAltitudeOnly(satrec, setLo, gd);
  const setBelow = sampleAltitudeOnly(satrec, setHi, gd);
  if (
    riseBelow === null || setAbove === null || setBelow === null ||
    !(riseBelow < minAltDeg) || !(setAbove >= minAltDeg) || !(setBelow < minAltDeg)
  ) {
    return null;
  }
  const startMs = bisectCrossing(satrec, gd, riseLo, riseHi, minAltDeg, true);
  const endMs = bisectCrossing(satrec, gd, setLo, setHi, minAltDeg, false);
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  const peakMs = refineCulmination(satrec, gd, startMs, endMs);
  const samples = [];
  for (let t = Math.round(startMs); t < endMs; t += stepMs) {
    const point = samplePassPoint(satrec, new Date(t), gd);
    if (point) samples.push(point);
  }
  const endpoint = samplePassPoint(satrec, new Date(endMs), gd);
  if (endpoint) samples.push(endpoint);
  if (samples.length < 2) return null;
  let classification;
  try {
    classification = classifyPassSamples(samples);
  } catch {
    return null;
  }
  if (!classification) return null;
  const peakPoint = samplePassPoint(satrec, new Date(peakMs), gd) || samples[0];
  let peakMagnitude = Infinity;
  for (const sample of samples) {
    const darkEnough = sample.sunAltDeg < PASS_TWILIGHT_SUN_ALT_DEG;
    if (sample.sunlit && darkEnough) peakMagnitude = Math.min(peakMagnitude, sample.magnitude);
  }
  if (!Number.isFinite(peakMagnitude)) {
    for (const sample of samples) peakMagnitude = Math.min(peakMagnitude, sample.magnitude);
  }
  return {
    startMs,
    endMs,
    peakMs,
    startAzimuthDeg: samples[0].azimuthDeg,
    endAzimuthDeg: samples[samples.length - 1].azimuthDeg,
    peakAzimuthDeg: peakPoint.azimuthDeg,
    peakAltitudeDeg: peakPoint.altitudeDeg,
    durationSec: (endMs - startMs) / 1000,
    visibility: classification.visibility,
    visibleFraction: classification.visibleFraction,
    sunlitFraction: classification.sunlitFraction,
    peakMagnitude,
    samples: samples.map(({ timeMs, azimuthDeg, altitudeDeg }) => ({ timeMs, azimuthDeg, altitudeDeg }))
  };
}

export function findSatellitePasses(
  satrec,
  observer,
  {
    startDate,
    hoursAhead = PASS_HORIZON_HOURS,
    stepSec = PASS_STEP_SEC,
    minAltDeg = PASS_MIN_ALT_DEG,
    maxPasses = 0
  } = {}
) {
  if (!satrec) return [];
  const start = isValidDate(startDate) ? startDate : new Date();
  const gd = observerGd(observer?.latDeg, observer?.lonDeg, observer?.elevationKm);
  if (!gd) return [];
  const stepMs = Math.max(1000, Math.round(stepSec * 1000));
  const endMs = start.getTime() + hoursAhead * HOUR_MS;
  const first = samplePassPoint(satrec, start, gd);
  if (!first) return [];
  const passes = [];
  let inRun = false;
  let prevAbove = first.altitudeDeg >= minAltDeg;
  let runPoints = [];
  for (let t = start.getTime() + stepMs; t <= endMs; t += stepMs) {
    const point = samplePassPoint(satrec, new Date(t), gd);
    if (!point) continue;
    const above = point.altitudeDeg >= minAltDeg;
    if (!inRun && above && !prevAbove) {
      inRun = true;
      runPoints = [point];
    } else if (inRun && above) {
      runPoints.push(point);
    } else if (inRun && !above) {
      const pass = buildPass(satrec, gd, runPoints, t, minAltDeg, stepMs);
      if (pass) passes.push(pass);
      inRun = false;
      runPoints = [];
      if (maxPasses > 0 && passes.length >= maxPasses) break;
    }
    prevAbove = above;
  }
  return passes;
}

const HEADING_OCTANTS = [
  { max: 22.5, label: "north" },
  { max: 67.5, label: "north-east" },
  { max: 112.5, label: "east" },
  { max: 157.5, label: "south-east" },
  { max: 202.5, label: "south" },
  { max: 247.5, label: "south-west" },
  { max: 292.5, label: "west" },
  { max: 337.5, label: "north-west" },
  { max: 360.01, label: "north" }
];

export function describeHeadingOctant(headingDeg) {
  if (!Number.isFinite(headingDeg)) return null;
  const bearing = ((headingDeg % 360) + 360) % 360;
  return HEADING_OCTANTS.find((octant) => bearing < octant.max).label;
}

function formatThousands(value) {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatLatitude(latitudeDeg) {
  if (!Number.isFinite(latitudeDeg)) return "\u2014";
  const hemisphere = latitudeDeg < 0 ? "S" : "N";
  return `${Math.abs(latitudeDeg).toFixed(1)}\u00B0 ${hemisphere}`;
}

export function formatLongitude(longitudeDeg) {
  if (!Number.isFinite(longitudeDeg)) return "\u2014";
  const normalized = normalizeLongitudeDeg(longitudeDeg);
  const hemisphere = normalized < 0 ? "W" : "E";
  return `${Math.abs(normalized).toFixed(1)}\u00B0 ${hemisphere}`;
}

function formatSignedDegrees(value, decimals = 1) {
  const sign = value < 0 ? "\u2212" : "+";
  return `${sign}${Math.abs(value).toFixed(decimals)}\u00B0`;
}

export function composeIssStrip(position) {
  if (!position || !Number.isFinite(position.latitudeDeg)) {
    return "LAT \u2014 \u00B7 LON \u2014 \u00B7 ALT \u2014 KM \u00B7 SPD \u2014";
  }
  return [
    `LAT ${formatSignedDegrees(position.latitudeDeg)}`,
    `LON ${formatSignedDegrees(position.longitudeDeg)}`,
    `ALT ${formatThousands(position.altitudeKm)} KM`,
    `SPD ${formatThousands(position.speedKmH)} KM/H`
  ].join(" \u00B7 ");
}

export function composeIssPlain(position) {
  if (!position || !Number.isFinite(position.altitudeKm) || !Number.isFinite(position.speedKmH)) {
    return "Station position unavailable right now.";
  }
  const altitude = Math.round(position.altitudeKm);
  const speed = formatThousands(position.speedKmH);
  const octant = describeHeadingOctant(position.headingDeg);
  if (octant) {
    return `The ISS is ${altitude} km above Earth, tracking ${octant} at roughly ${speed} km/h.`;
  }
  return `The ISS is ${altitude} km above Earth, moving at roughly ${speed} km/h.`;
}

export async function fetchIssLivePosition(
  fetchImpl,
  endpoint = WHERETHEISS_ENDPOINT,
  timeoutMs = FALLBACK_FETCH_TIMEOUT_MS
) {
  if (typeof fetchImpl !== "function") return null;
  let timer = null;
  try {
    const attempt = Promise.resolve(fetchImpl(endpoint));
    const result =
      Number.isFinite(timeoutMs) && timeoutMs > 0
        ? await Promise.race([
            attempt,
            new Promise((_resolve, reject) => {
              timer = setTimeout(() => reject(new Error("WhereTheISS request timed out")), timeoutMs);
            })
          ])
        : await attempt;
    if (!result || !result.ok) return null;
    return sanitizeLivePosition(await result.json());
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function sanitizeLivePosition(payload) {
  if (!payload || typeof payload !== "object") return null;
  const latitudeDeg = Number(payload.latitude);
  const longitudeDeg = Number(payload.longitude);
  const altitudeKm = Number(payload.altitude);
  const speedKmH = Number(payload.velocity);
  if (
    !Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90 ||
    !Number.isFinite(longitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180 ||
    !Number.isFinite(altitudeKm) || altitudeKm <= 0 || altitudeKm > 2000 ||
    !Number.isFinite(speedKmH) || speedKmH <= 0 || speedKmH > 50000
  ) {
    return null;
  }
  return {
    latitudeDeg,
    longitudeDeg: normalizeLongitudeDeg(longitudeDeg),
    altitudeKm,
    speedKmS: speedKmH / 3600,
    speedKmH,
    footprintRadiusKm: footprintRadiusKm(altitudeKm),
    headingDeg: Number.isFinite(Number(payload.heading)) ? Number(payload.heading) : null,
    source: "wheretheiss"
  };
}

export function resolveMapPalette(readToken) {
  const read = (name, fallback) => {
    try {
      const value = readToken ? readToken(name) : null;
      return typeof value === "string" && value.trim() ? value.trim() : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    land: read("--color-surface-elevated", "#161b28"),
    coast: read("--color-border-default", "#2a334a"),
    graticule: read("--color-border-subtle", "#1f2637"),
    track: read("--color-orbit-cyan", "#38bdf8")
  };
}

export function subsolarPoint(date) {
  const d = date instanceof Date ? date : new Date(date);
  const ms = d.getTime();
  if (!Number.isFinite(ms)) return null;
  const daysSinceJ2000 = ms / 86400000 - 10957.5;
  const meanLon = ((280.46 + 0.9856474 * daysSinceJ2000) % 360 + 360) % 360;
  const meanAnom = (((357.528 + 0.9856003 * daysSinceJ2000) % 360) + 360) % 360;
  const anomRad = meanAnom / DEG_PER_RAD;
  const eclLon = meanLon + 1.915 * Math.sin(anomRad) + 0.02 * Math.sin(2 * anomRad);
  const eclRad = eclLon / DEG_PER_RAD;
  const obliqRad = (23.439 - 0.0000004 * daysSinceJ2000) / DEG_PER_RAD;
  const latDeg = Math.asin(Math.sin(obliqRad) * Math.sin(eclRad)) * DEG_PER_RAD;
  const raDeg = Math.atan2(Math.cos(obliqRad) * Math.sin(eclRad), Math.cos(eclRad)) * DEG_PER_RAD;
  const gmstDeg = ((280.46061837 + 360.98564736629 * daysSinceJ2000) % 360 + 360) % 360;
  let lonDeg = ((raDeg - gmstDeg) % 360 + 540) % 360 - 180;
  if (!Number.isFinite(lonDeg)) lonDeg = 0;
  return { latDeg, lonDeg };
}

export function paintWorldMap(
  ctx,
  width,
  height,
  { trackSegments = [], terminatorDate = null } = {},
  palette = {}
) {
  if (!ctx || typeof ctx.clearRect !== "function") return false;
  const colors = { ...resolveMapPalette(null), ...palette };
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.strokeStyle = colors.graticule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lon = -150; lon <= 150; lon += 30) {
    const x = projectEquirectangular(0, lon, width, height).x;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = projectEquirectangular(lat, 0, width, height).y;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.fillStyle = colors.land;
  ctx.strokeStyle = colors.coast;
  ctx.lineWidth = 1;
  for (const outline of WORLD_COASTLINES) {
    ctx.beginPath();
    for (let i = 0; i < outline.length; i += 2) {
      const { x, y } = projectEquirectangular(outline[i + 1], outline[i], width, height);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = colors.track;
  ctx.lineWidth = 1.5;
  for (const segment of trackSegments) {
    if (!Array.isArray(segment) || segment.length < 2) continue;
    ctx.beginPath();
    let started = false;
    for (const point of segment) {
      const { x, y } = projectEquirectangular(point.latitudeDeg, point.longitudeDeg, width, height);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (terminatorDate) {
    const sun = subsolarPoint(terminatorDate);
    if (sun) {
      const decRad = sun.latDeg / DEG_PER_RAD;
      const tanDec = Math.tan(decRad);
      const isSafe = Math.abs(tanDec) > 0.01;
      ctx.beginPath();
      const southIsNight = sun.latDeg >= 0;
      const startY = southIsNight ? height : 0;
      ctx.moveTo(0, startY);
      for (let lon = -180; lon <= 180; lon += 10) {
        const haRad = (lon - sun.lonDeg) / DEG_PER_RAD;
        const termLat = isSafe
          ? Math.atan(-Math.cos(haRad) / tanDec) * DEG_PER_RAD
          : Math.cos(haRad) >= 0 ? -89 : 89;
        const { x, y } = projectEquirectangular(termLat, lon, width, height);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, startY);
      ctx.closePath();
      ctx.fillStyle = "rgba(4, 6, 12, 0.42)";
      ctx.fill();
    }
  }
  ctx.restore();
  return true;
}

export function createIssTracker(doc, options = {}) {
  const win = doc?.defaultView;
  const canvas = doc?.getElementById("iss-world-map");
  const beacon = doc?.getElementById("iss-beacon");
  const els = {
    plain: doc?.getElementById("iss-plain"),
    strip: doc?.getElementById("iss-strip"),
    latitude: doc?.getElementById("iss-latitude"),
    longitude: doc?.getElementById("iss-longitude"),
    altitude: doc?.getElementById("iss-altitude"),
    speed: doc?.getElementById("iss-speed"),
    sourceTag: doc?.getElementById("iss-source-tag")
  };
  if (!win || !canvas || !beacon || Object.values(els).some((el) => !el)) return null;
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;

  const opts = options || {};
  const getTle = typeof opts.getTle === "function" ? opts.getTle : () => Promise.resolve(null);
  const now = typeof opts.now === "function" ? opts.now : () => new Date();
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : null;
  const sgp4IntervalMs = opts.intervalMs ?? POSITION_TICK_MS;
  const fallbackPollMs = opts.fallbackPollMs ?? FALLBACK_POLL_MS;

  const state = {
    destroyed: false,
    mode: "standby",
    satrec: null,
    position: null,
    track: [],
    timerId: null,
    tickMs: 0,
    fetching: false
  };

  function isHidden() {
    try {
      return doc.hidden === true;
    } catch {
      return false;
    }
  }

  function stopTicker() {
    if (state.timerId !== null && typeof win.clearInterval === "function") {
      win.clearInterval(state.timerId);
    }
    state.timerId = null;
  }

  function startTicker(ms) {
    stopTicker();
    if (state.destroyed || !(ms > 0) || typeof win.setInterval !== "function") return;
    state.tickMs = ms;
    state.timerId = win.setInterval(() => tick(), ms);
  }

  function tick() {
    if (state.destroyed || isHidden()) return;
    if (state.mode === "sgp4") return tickSgp4();
    if (state.mode === "fallback") return tickFallback();
    return undefined;
  }

  function tickSgp4() {
    const moment = now();
    const position = propagateToGeodetic(state.satrec, moment);
    if (!position) {
      enterFallback("Live SGP4 propagation failed \u2014 switching to the backup position feed.");
      return;
    }
    state.position = position;
    state.track = sampleGroundTrack(state.satrec, moment);
    render();
  }

  async function tickFallback() {
    if (state.fetching) return;
    state.fetching = true;
    try {
      const position = await fetchIssLivePosition(fetchImpl);
      if (state.destroyed) return;
      if (!position) {
        if (!state.position) {
          renderMessage(
            "The live position feed is unreachable right now \u2014 retrying shortly.",
            "[ OFFLINE ]"
          );
        }
        return;
      }
      state.position = position;
      state.track = [];
      render();
    } finally {
      state.fetching = false;
    }
  }

  function enterFallback(message) {
    state.mode = "fallback";
    state.satrec = null;
    state.track = [];
    startTicker(fallbackPollMs);
    if (message) renderMessage(message, "[ LIVE FEED ]");
    return Promise.resolve(tick());
  }

  function renderMessage(message, tagText) {
    els.plain.textContent = message;
    if (tagText) els.sourceTag.textContent = tagText;
  }

  function render() {
    const position = state.position;
    els.plain.textContent = composeIssPlain(position);
    els.strip.textContent = composeIssStrip(position);
    els.latitude.textContent = formatLatitude(position.latitudeDeg);
    els.longitude.textContent = formatLongitude(position.longitudeDeg);
    els.altitude.textContent = `${formatThousands(position.altitudeKm)} km`;
    els.speed.textContent = `${formatThousands(position.speedKmH)} km/h`;
    els.sourceTag.textContent = position.source === "wheretheiss" ? "[ LIVE FEED ]" : "[ SGP4 ]";
    const xPct = ((position.longitudeDeg + 180) / 360) * 100;
    const yPct = ((90 - position.latitudeDeg) / 180) * 100;
    beacon.style.left = `${xPct}%`;
    beacon.style.top = `${yPct}%`;
    beacon.hidden = false;
    paintWorldMap(ctx, MAP_WIDTH, MAP_HEIGHT, { trackSegments: splitTrackSegments(state.track), terminatorDate: now() }, resolveMapPalette(readToken));
  }

  function readToken(name) {
    if (typeof win.getComputedStyle !== "function") return null;
    return win.getComputedStyle(canvas).getPropertyValue(name) || null;
  }

  async function initialize() {
    let record = null;
    try {
      record = await getTle(ISS_SATID);
    } catch {
      record = null;
    }
    if (state.destroyed) return;
    const linesValid = Boolean(
      record &&
      validateTleLines(ISS_SATID, record.line1, record.line2)
    );
    const satrec = linesValid ? createSatrec(record.line1, record.line2) : null;
    if (satrec) {
      state.mode = "sgp4";
      state.satrec = satrec;
      els.sourceTag.textContent = "[ SGP4 ]";
      startTicker(sgp4IntervalMs);
      tick();
      return;
    }
    renderMessage(
      "Cached orbital elements are unusable \u2014 falling back to the live position feed.",
      "[ LIVE FEED ]"
    );
    await enterFallback(null);
  }

  function onVisibilityChange() {
    if (state.destroyed) return;
    if (isHidden()) stopTicker();
    else {
      tick();
      startTicker(state.tickMs || (state.mode === "fallback" ? fallbackPollMs : sgp4IntervalMs));
    }
  }

  if (typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  const whenReady = initialize();

  return {
    whenReady,
    tick,
    refresh: () => tick(),
    getSatrec: () => state.satrec,
    getState: () => ({ mode: state.mode, position: state.position, trackLength: state.track.length }),
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      stopTicker();
      if (typeof doc.removeEventListener === "function") {
        doc.removeEventListener("visibilitychange", onVisibilityChange);
      }
    }
  };
}

const COMPASS_SHORT_OCTANTS = [
  { max: 22.5, label: "N" },
  { max: 67.5, label: "NE" },
  { max: 112.5, label: "E" },
  { max: 157.5, label: "SE" },
  { max: 202.5, label: "S" },
  { max: 247.5, label: "SW" },
  { max: 292.5, label: "W" },
  { max: 337.5, label: "NW" },
  { max: 360.01, label: "N" }
];

export function describeCompassShort(azimuthDeg) {
  if (!Number.isFinite(azimuthDeg)) return null;
  const bearing = ((azimuthDeg % 360) + 360) % 360;
  return COMPASS_SHORT_OCTANTS.find((octant) => bearing < octant.max).label;
}

export function formatPassCountdown(deltaMs) {
  if (!Number.isFinite(deltaMs)) return "\u2014";
  const totalSeconds = Math.max(0, Math.floor(deltaMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  if (totalSeconds < 3600) {
    return `${Math.floor(totalSeconds / 60)}m ${String(totalSeconds % 60).padStart(2, "0")}s`;
  }
  if (totalSeconds < 86400) {
    return `${Math.floor(totalSeconds / 3600)}h ${String(Math.floor(totalSeconds / 60) % 60).padStart(2, "0")}m`;
  }
  return `${Math.floor(totalSeconds / 86400)}d ${String(Math.floor(totalSeconds / 3600) % 24).padStart(2, "0")}h`;
}

export function composePassPlain(pass) {
  if (!pass ||
      !Number.isFinite(pass.startAzimuthDeg) ||
      !Number.isFinite(pass.endAzimuthDeg) ||
      !Number.isFinite(pass.peakAzimuthDeg) ||
      !Number.isFinite(pass.peakAltitudeDeg)) {
    return "Flyover details appear once a pass is predicted.";
  }
  const rise = describeHeadingOctant(pass.startAzimuthDeg);
  const peakDir = describeHeadingOctant(pass.peakAzimuthDeg);
  const set = describeHeadingOctant(pass.endAzimuthDeg);
  if (!rise || !peakDir || !set) return "Flyover details appear once a pass is predicted.";
  return `Rises ${rise}, peaks ${Math.round(pass.peakAltitudeDeg)}\u00B0 high toward the ${peakDir}, sets ${set}.`;
}

export function defaultPassClock(date) {
  if (!isValidDate(date)) return "\u2014";
  try {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  } catch {
    return "\u2014";
  }
}

function signedNumber(value, decimals = 1) {
  if (!Number.isFinite(value)) return "\u2014";
  const sign = value < 0 ? "\u2212" : "+";
  return `${sign}${Math.abs(value).toFixed(decimals)}`;
}

export function composePassStrip(pass, formatClock = defaultPassClock) {
  if (!pass || !Number.isFinite(pass.startMs)) {
    return "RISE \u2014 \u00B7 PEAK \u2014 \u00B7 SET \u2014 \u00B7 MAG \u2014";
  }
  const clock = (ms) => {
    const formatted = formatClock(new Date(ms));
    return typeof formatted === "string" && formatted ? formatted : "\u2014";
  };
  return [
    `RISE ${clock(pass.startMs)} AZ ${Math.round(pass.startAzimuthDeg)}\u00B0`,
    `PEAK ${clock(pass.peakMs)} ${signedNumber(pass.peakAltitudeDeg, 0)}\u00B0`,
    `SET ${clock(pass.endMs)} AZ ${Math.round(pass.endAzimuthDeg)}\u00B0`,
    `MAG ${signedNumber(pass.peakMagnitude, 1)}`
  ].join(" \u00B7 ");
}

const PASS_BADGE_TEXT = {
  visible: "[ VISIBLE TO NAKED EYE ]",
  daylight: "[ DAYLIGHT PASS ]",
  eclipsed: "[ IN EARTH SHADOW ]"
};

export function passBadgeText(visibility) {
  return Object.prototype.hasOwnProperty.call(PASS_BADGE_TEXT, visibility)
    ? PASS_BADGE_TEXT[visibility]
    : null;
}

export function selectDisplayPass(passes, nowMs, options = {}) {
  if (!Array.isArray(passes) || !Number.isFinite(nowMs)) return null;
  const preferNakedEye = Boolean(options.preferNakedEye);
  let fallback = null;
  let firstVisible = null;
  for (const pass of passes) {
    if (!pass || !Number.isFinite(pass.endMs) || pass.endMs <= nowMs) continue;
    if (!fallback) fallback = pass;
    if (!firstVisible && pass.visibility === "visible") firstVisible = pass;
    if (preferNakedEye ? passIsNakedEye(pass) : pass.visibility === "visible") return pass;
  }
  if (preferNakedEye && firstVisible) return firstVisible;
  return fallback;
}

export function createIssPassPlanner(doc, options = {}) {
  const win = doc?.defaultView;
  const els = {
    nextPass: doc?.getElementById("iss-next-pass"),
    maxAlt: doc?.getElementById("iss-max-alt"),
    duration: doc?.getElementById("iss-duration"),
    plain: doc?.getElementById("iss-pass-plain"),
    badge: doc?.getElementById("iss-pass-badge"),
    strip: doc?.getElementById("iss-pass-strip"),
    button: doc?.getElementById("iss-show-pass")
  };
  if (!win || Object.values(els).some((el) => !el)) return null;
  const opts = options || {};
  const getSatrec =
    typeof opts.getSatrec === "function" ? opts.getSatrec : () => Promise.resolve(null);
  const now = typeof opts.now === "function" ? opts.now : () => new Date();
  const getTime = typeof opts.getTime === "function" ? opts.getTime : now;
  const formatClock =
    typeof opts.formatClock === "function" ? opts.formatClock : defaultPassClock;
  const onTrajectoryToggle =
    typeof opts.onTrajectoryToggle === "function" ? opts.onTrajectoryToggle : null;
  const onSelectionChange =
    typeof opts.onSelectionChange === "function" ? opts.onSelectionChange : null;
  const rescanIntervalMs = Number.isFinite(opts.rescanIntervalMs)
    ? opts.rescanIntervalMs
    : PASS_RESCAN_INTERVAL_MS;

  const STANDBY_PLAIN = "Flyover predictions appear once your location is set.";
  const STANDBY_STRIP = "RISE \u2014 \u00B7 PEAK \u2014 \u00B7 SET \u2014 \u00B7 MAG \u2014";

  function emitSelection(selected) {
    if (!onSelectionChange) return;
    try {
      onSelectionChange(selected ?? null);
    } catch {
    }
  }

  const state = {
    destroyed: false,
    lastScanAttemptMs: 0,
    scanKey: "",
    observer: null,
    passes: [],
    selected: null,
    showOnChart: false
  };
  let scanPromise = null;

  function hideBadge() {
    els.badge.hidden = true;
    els.badge.textContent = "";
    els.badge.className = "hud-tag pass-badge";
  }

  function resetRows() {
    els.nextPass.textContent = "\u2014";
    els.nextPass.title = "";
    els.maxAlt.textContent = "\u2014";
    els.duration.textContent = "\u2014";
    els.strip.textContent = STANDBY_STRIP;
    hideBadge();
    emitSelection(null);
    els.button.disabled = true;
    els.button.setAttribute("aria-pressed", String(state.showOnChart));
  }

  function applySelection(selected, momentMs) {
    if (!selected) {
      resetRows();
      els.plain.textContent = "No ISS flyover above 10\u00B0 is predicted here within the next 48 hours.";
      return;
    }
    let lead = "\u2014";
    let clockText = "\u2014";
    if (momentMs < selected.startMs) {
      lead = `In ${formatPassCountdown(selected.startMs - momentMs)}`;
      clockText = formatClock(new Date(selected.startMs)) ?? "\u2014";
    } else if (momentMs < selected.endMs) {
      lead = "Underway now";
    }
    els.nextPass.textContent = lead === "\u2014" ? "\u2014" : clockText === "\u2014" ? lead : `${lead} \u00B7 ${clockText}`;
    els.nextPass.title = new Date(selected.startMs).toISOString();
    els.maxAlt.textContent = `${Math.round(selected.peakAltitudeDeg)}\u00B0`;
    els.duration.textContent = formatPassCountdown(selected.durationSec * 1000);
    els.plain.textContent = composePassPlain(selected);
    els.strip.textContent = composePassStrip(selected, formatClock);
    const badgeText = passBadgeText(selected.visibility);
    els.badge.textContent = badgeText ?? "";
    els.badge.className = `hud-tag pass-badge is-${selected.visibility}`;
    els.badge.hidden = !badgeText;
    const upcomingList = doc?.getElementById("iss-upcoming-passes");
    if (upcomingList && typeof doc.createElement === "function") {
      upcomingList.textContent = "";
      const list = (state.passes[state.activeKey] || [])
        .filter((p) => p && Number.isFinite(p.endMs) && p.endMs > momentMs)
        .slice(0, 5);
      for (const pass of list) {
        const li = doc.createElement("li");
        li.className = "pass-list-item";
        const meta = doc.createElement("span");
        meta.className = "telemetry-normal";
        const tLabel = formatClock(new Date(pass.startMs)) ?? "—";
        const magText = Number.isFinite(pass.peakMagnitude) ? ` · mag ${pass.peakMagnitude.toFixed(1)}` : "";
        const prefixText = multiTarget ? `${pass.name} — ` : "";
        meta.textContent = `${prefixText}${tLabel} · max ${Math.round(pass.peakAltitudeDeg)}°${magText}`;
        li.appendChild(meta);
        const icsBtn = doc.createElement("button");
        icsBtn.type = "button";
        icsBtn.className = "btn btn-sm pass-ics-btn";
        icsBtn.textContent = "+ .ics";
        icsBtn.setAttribute("aria-label", `Export ${pass.name || displayNameFor(state.activeKey)} pass at ${tLabel} to calendar`);
        icsBtn.addEventListener("click", () => {
          try {
            const ics = buildIcsCalendarEvent({
              title: `${pass.name || displayNameFor(state.activeKey)} Flyover (max ${Math.round(pass.peakAltitudeDeg)}°)`,
              description: composePassPlain(pass),
              startDate: new Date(pass.startMs),
              endDate: new Date(pass.endMs)
            });
            downloadIcsFile(`nightsky-pass-${pass.satId}-${Math.round(pass.startMs / 1000)}.ics`, ics, doc);
          } catch {
          }
        });
        li.appendChild(icsBtn);
        upcomingList.appendChild(li);
      }
    }
    emitSelection(selected);
    els.button.disabled = false;
    els.button.setAttribute("aria-pressed", String(state.showOnChart));
  }

  function syncTrajectory() {
    if (!onTrajectoryToggle) return;
    const payload =
      state.showOnChart && state.selected
        ? { name: "ISS", satId: ISS_SATID, track: state.selected.samples }
        : null;
    try {
      onTrajectoryToggle(payload);
    } catch {
    }
  }

  function performScan(force = false) {
    if (state.destroyed || !state.observer) return Promise.resolve();
    if (scanPromise) return scanPromise;
    const momentMs = getTime().getTime();
    if (!force && momentMs - state.lastScanAttemptMs < PASS_RESCAN_MIN_GAP_MS) {
      return Promise.resolve();
    }
    state.lastScanAttemptMs = momentMs;
    const keyAtStart = state.scanKey;
    scanPromise = (async () => {
      try {
        const satrec = await Promise.resolve(getSatrec());
        if (state.destroyed) return;
        if (!satrec) {
          state.passes = [];
          state.selected = null;
          resetRows();
          els.plain.textContent = "Orbital elements are unavailable \u2014 flyover predictions paused.";
          syncTrajectory();
          return;
        }
        const passes = findSatellitePasses(
          satrec,
          {
            latDeg: state.observer.latDeg,
            lonDeg: state.observer.lonDeg,
            elevationKm: state.observer.elevationKm
          },
          { startDate: new Date(momentMs) }
        );
        if (state.destroyed || keyAtStart !== state.scanKey) return;
        state.passes = passes;
        state.selected = selectDisplayPass(passes, momentMs);
        applySelection(state.selected, momentMs);
        syncTrajectory();
      } catch {
        if (!state.destroyed) {
          resetRows();
          els.plain.textContent = "Flyover prediction failed \u2014 retrying shortly.";
        }
      } finally {
        scanPromise = null;
      }
    })();
    return scanPromise;
  }

  function needsScan(momentMs) {
    if (!state.observer) return false;
    if (!state.passes.length) return true;
    const last = state.passes[state.passes.length - 1];
    if (last && last.endMs <= momentMs) return true;
    if (state.selected && state.selected.endMs <= momentMs) return true;
    return momentMs - state.lastScanAttemptMs >= rescanIntervalMs;
  }

  function tick() {
    if (state.destroyed) return;
    if (doc.hidden === true) return;
    const momentMs = getTime().getTime();
    if (!state.observer) return;
    if (needsScan(momentMs)) performScan(false);
    if (state.selected) applySelection(state.selected, momentMs);
  }

  function applyLocation(record) {
    const lat = Number(record?.lat);
    const lon = Number(record?.lon);
    const valid = Number.isFinite(lat) && Number.isFinite(lon);
    const elevation = Number.isFinite(Number(record?.elevation)) ? Number(record.elevation) : 0;
    const key = valid ? `${lat},${lon},${elevation}` : "";
    if (key === state.scanKey) return;
    state.scanKey = key;
    state.passes = [];
    state.selected = null;
    state.showOnChart = false;
    if (!valid) {
      state.observer = null;
      renderStandbyCard();
      syncTrajectory();
      return;
    }
    state.observer = { latDeg: lat, lonDeg: lon, elevationKm: elevation / 1000 };
    resetRows();
    els.plain.textContent = "Scanning the next 48 hours for flyovers\u2026";
    performScan(true);
  }

  function renderStandbyCard() {
    resetRows();
    els.plain.textContent = STANDBY_PLAIN;
  }

  function onButtonClick() {
    if (els.button.disabled) return;
    state.showOnChart = !state.showOnChart;
    els.button.setAttribute("aria-pressed", String(state.showOnChart));
    syncTrajectory();
  }

  function onLocationChange(event) {
    if (state.destroyed) return;
    applyLocation(event?.detail);
  }

  let timerId = null;

  function startTicker() {
    stopTicker();
    if (state.destroyed || doc?.hidden === true || typeof win.setInterval !== "function") return;
    timerId = win.setInterval(tick, PASS_TICK_MS);
  }

  function stopTicker() {
    if (timerId !== null && typeof win.clearInterval === "function") {
      win.clearInterval(timerId);
    }
    timerId = null;
  }

  function onVisibilityChange() {
    if (state.destroyed) return;
    if (doc?.hidden === true) {
      stopTicker();
    } else {
      tick();
      startTicker();
    }
  }

  els.button.addEventListener("click", onButtonClick);
  if (typeof win?.addEventListener === "function") {
    win.addEventListener("locationchange", onLocationChange);
  }
  if (doc && doc !== win && typeof doc.addEventListener === "function") {
    doc.addEventListener("locationchange", onLocationChange);
  }
  if (typeof doc?.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  startTicker();

  renderStandbyCard();
  applyLocation(loadStoredLocation());

  return {
    tick,
    applyLocation,
    refresh: () => performScan(true),
    getState: () => ({
      observerPresent: Boolean(state.observer),
      passCount: state.passes.length,
      selectedVisibility: state.selected ? state.selected.visibility : null,
      showOnChart: state.showOnChart,
      scanning: Boolean(scanPromise)
    }),
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      stopTicker();
      if (typeof win?.removeEventListener === "function") {
        win.removeEventListener("locationchange", onLocationChange);
      }
      if (doc && doc !== win && typeof doc.removeEventListener === "function") {
        doc.removeEventListener("locationchange", onLocationChange);
      }
      if (typeof doc?.removeEventListener === "function") {
        doc.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (typeof els.button.removeEventListener === "function") {
        els.button.removeEventListener("click", onButtonClick);
      }
    }
  };
}

export function passIsNakedEye(pass, maxMagnitude = PASS_NAKED_EYE_MAG) {
  if (!pass || typeof pass !== "object") return false;
  if (pass.visibility !== "visible") return false;
  if (!Number.isFinite(pass.peakMagnitude)) return false;
  return pass.peakMagnitude <= maxMagnitude;
}

export function formatSignedMagnitude(value, decimals = 1) {
  if (!Number.isFinite(value)) return "\u2014";
  const sign = value < 0 ? "\u2212" : "+";
  return `${sign}${Math.abs(value).toFixed(decimals)}`;
}

export function composeFleetPlain(position, displayName) {
  if (!position || !Number.isFinite(position.altitudeKm) || !Number.isFinite(position.speedKmH)) {
    return "Live position unavailable right now.";
  }
  const altitude = Math.round(position.altitudeKm);
  const speed = formatThousands(position.speedKmH);
  const octant = describeHeadingOctant(position.headingDeg);
  const who =
    typeof displayName === "string" && displayName.trim() ? displayName.trim() : "The spacecraft";
  if (octant) {
    return `${who} is ${altitude} km above Earth, tracking ${octant} at roughly ${speed} km/h.`;
  }
  return `${who} is ${altitude} km above Earth, moving at roughly ${speed} km/h.`;
}

export function findFleetPasses(targets, observer, options = {}) {
  if (!Array.isArray(targets)) return [];
  const usable = targets.filter(
    (target) =>
      target &&
      typeof target === "object" &&
      Number.isInteger(target.satId) &&
      target.satrec
  );
  if (!usable.length) return [];
  const merged = [];
  for (const target of usable) {
    const found = findSatellitePasses(target.satrec, observer, options);
    for (const pass of found) {
      merged.push({
        ...pass,
        satId: target.satId,
        name:
          typeof target.name === "string" && target.name.trim()
            ? target.name
            : defaultTargetName(target.satId)
      });
    }
  }
  merged.sort((a, b) => a.startMs - b.startMs);
  return merged;
}

export function createSatelliteFleet(doc, options = {}) {
  const win = doc?.defaultView;
  const container = doc?.getElementById("fleet-selector");
  const canvas = doc?.getElementById("iss-world-map");
  const beacon = doc?.getElementById("iss-beacon");
  const els = {
    plain: doc?.getElementById("iss-plain"),
    strip: doc?.getElementById("iss-strip"),
    latitude: doc?.getElementById("iss-latitude"),
    longitude: doc?.getElementById("iss-longitude"),
    altitude: doc?.getElementById("iss-altitude"),
    speed: doc?.getElementById("iss-speed"),
    sourceTag: doc?.getElementById("iss-source-tag"),
    nextPass: doc?.getElementById("iss-next-pass"),
    maxAlt: doc?.getElementById("iss-max-alt"),
    duration: doc?.getElementById("iss-duration"),
    passPlain: doc?.getElementById("iss-pass-plain"),
    badge: doc?.getElementById("iss-pass-badge"),
    passStrip: doc?.getElementById("iss-pass-strip"),
    button: doc?.getElementById("iss-show-pass")
  };
  if (!win || !canvas || !beacon || !container || Object.values(els).some((el) => !el)) return null;

  const fleetByKey = new Map(SATELLITE_FLEET.map((entry) => [entry.key, entry]));
  const chipKeyOf = (el) => {
    const key = el?.dataset?.fleetKey ?? el?.getAttribute?.("data-fleet-key");
    return fleetByKey.has(key) ? key : null;
  };
  const chips = [];
  if (typeof container.querySelectorAll === "function") {
    for (const el of Array.from(container.querySelectorAll("[data-fleet-key]"))) {
      const key = chipKeyOf(el);
      if (key && !chips.some((chip) => chip.key === key)) chips.push({ key, el, handler: null });
    }
  }
  if (chips.length < 2) return null;

  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  const opts = options || {};
  const getTle = typeof opts.getTle === "function" ? opts.getTle : () => Promise.resolve(null);
  const now = typeof opts.now === "function" ? opts.now : () => new Date();
  const getTime = typeof opts.getTime === "function" ? opts.getTime : now;
  const formatClock =
    typeof opts.formatClock === "function" ? opts.formatClock : defaultPassClock;
  const onTrajectoryToggle =
    typeof opts.onTrajectoryToggle === "function" ? opts.onTrajectoryToggle : null;
  const onSelectionChange =
    typeof opts.onSelectionChange === "function" ? opts.onSelectionChange : null;
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : null;
  const rescanIntervalMs = Number.isFinite(opts.rescanIntervalMs)
    ? opts.rescanIntervalMs
    : PASS_RESCAN_INTERVAL_MS;

  const STANDBY_PLAIN = "Flyover predictions appear once your location is set.";
  const STANDBY_STRIP = "RISE \u2014 \u00B7 PEAK \u2014 \u00B7 SET \u2014 \u00B7 MAG \u2014";
  const POSITION_STRIP_STANDBY = "LAT \u2014 \u00B7 LON \u2014 \u00B7 ALT \u2014 KM \u00B7 SPD \u2014";

  const state = {
    destroyed: false,
    activeKey: chips[0].key,
    observer: null,
    scanKey: "",
    targetsReady: false,
    targets: new Map(),
    passes: {},
    selections: {},
    showOnChart: false,
    mode: "standby",
    position: null,
    track: [],
    fallbackMode: false,
    fallbackNextPollAtMs: 0,
    fetchingFallback: false,
    lastScanAttemptMs: 0,
    groupChoiceId: null
  };
  let scanPromise = null;

  function activeEntry() {
    return fleetByKey.get(state.activeKey);
  }

  function targetRecord(satId) {
    return state.targets.get(satId) ?? null;
  }

  function groupReady(key) {
    const entry = fleetByKey.get(key);
    return Boolean(entry && entry.satIds.some((satId) => targetRecord(satId)?.satrec));
  }

  function liveCandidates() {
    const entry = activeEntry();
    if (!entry) return [];
    const candidates = [];
    for (const satId of entry.satIds) {
      const record = targetRecord(satId);
      if (record?.satrec) candidates.push(record);
    }
    if (entry.satIds.length > 1 && state.groupChoiceId !== null) {
      const preferred = candidates.findIndex((record) => record.satId === state.groupChoiceId);
      if (preferred > 0) {
        const chosen = candidates.splice(preferred, 1)[0];
        candidates.unshift(chosen);
      }
    }
    return candidates;
  }

  function displayNameFor(key) {
    const entry = fleetByKey.get(key);
    if (!entry) return "The spacecraft";
    if (entry.satIds.length === 1) return entry.name;
    const chosen = state.groupChoiceId !== null ? targetRecord(state.groupChoiceId) : null;
    return chosen?.name ?? entry.label;
  }

  function readToken(name) {
    if (typeof win.getComputedStyle !== "function") return null;
    return win.getComputedStyle(canvas).getPropertyValue(name) || null;
  }

  function renderMessage(message, tagText) {
    els.plain.textContent = message;
    if (tagText) els.sourceTag.textContent = tagText;
  }

  function renderPosition(tagText, plainText) {
    const position = state.position;
    els.plain.textContent = plainText;
    els.strip.textContent = composeIssStrip(position);
    els.latitude.textContent = formatLatitude(position.latitudeDeg);
    els.longitude.textContent = formatLongitude(position.longitudeDeg);
    els.altitude.textContent = `${formatThousands(position.altitudeKm)} km`;
    els.speed.textContent = `${formatThousands(position.speedKmH)} km/h`;
    els.sourceTag.textContent = tagText;
    const xPct = ((position.longitudeDeg + 180) / 360) * 100;
    const yPct = ((90 - position.latitudeDeg) / 180) * 100;
    beacon.style.left = `${xPct}%`;
    beacon.style.top = `${yPct}%`;
    beacon.hidden = false;
    paintWorldMap(
      ctx,
      MAP_WIDTH,
      MAP_HEIGHT,
      { trackSegments: splitTrackSegments(state.track), terminatorDate: getTime() },
      resolveMapPalette(readToken)
    );
  }

  function renderPositionStandby(message, tagText) {
    state.position = null;
    state.track = [];
    beacon.hidden = true;
    els.strip.textContent = POSITION_STRIP_STANDBY;
    els.latitude.textContent = "\u2014";
    els.longitude.textContent = "\u2014";
    els.altitude.textContent = "\u2014";
    els.speed.textContent = "\u2014";
    paintWorldMap(ctx, MAP_WIDTH, MAP_HEIGHT, {}, resolveMapPalette(readToken));
    renderMessage(message, tagText);
  }

  function hideBadge() {
    els.badge.hidden = true;
    els.badge.textContent = "";
    els.badge.className = "hud-tag pass-badge";
  }

  function emitSelection(selected) {
    if (!onSelectionChange) return;
    try {
      onSelectionChange(selected ?? null);
    } catch {
    }
  }

  function resetPassRows() {
    els.nextPass.textContent = "\u2014";
    els.nextPass.title = "";
    els.maxAlt.textContent = "\u2014";
    els.duration.textContent = "\u2014";
    els.passStrip.textContent = STANDBY_STRIP;
    const upcomingList = doc?.getElementById("iss-upcoming-passes");
    if (upcomingList) {
      upcomingList.textContent = "";
      if (state.observer && state.targetsReady && typeof doc.createElement === "function") {
        const empty = doc.createElement("li");
        empty.className = "empty-note";
        empty.textContent = "No upcoming passes above 10\u00B0 in the next 48 hours.";
        upcomingList.appendChild(empty);
      }
    }
    hideBadge();
    emitSelection(null);
    els.button.disabled = true;
    els.button.setAttribute("aria-pressed", String(state.showOnChart));
  }

  function badgeFor(pass) {
    if (!pass) return null;
    if (pass.visibility === "daylight") {
      return { text: passBadgeText("daylight"), cls: "is-daylight" };
    }
    if (pass.visibility === "eclipsed") {
      return { text: passBadgeText("eclipsed"), cls: "is-eclipsed" };
    }
    if (passIsNakedEye(pass)) {
      return { text: passBadgeText("visible"), cls: "is-visible" };
    }
    return {
      text: `[ VISIBLE \u00B7 MAG ${formatSignedMagnitude(pass.peakMagnitude)} ]`,
      cls: "is-dim"
    };
  }

  function noPassCopy() {
    const entry = activeEntry();
    if (!groupReady(state.activeKey)) {
      return "Orbital elements are unavailable \u2014 flyover predictions paused.";
    }
    if (!state.observer) return STANDBY_PLAIN;
    if (scanPromise) {
      return `Scanning the next 48 hours for ${entry.label} flyovers\u2026`;
    }
    return entry.satIds.length > 1
      ? `No bright ${entry.name} flyovers above 10\u00B0 are predicted here within the next 48 hours.`
      : `No ${entry.name} flyover above 10\u00B0 is predicted here within the next 48 hours.`;
  }

  function applyPassRows(momentMs) {
    const selected = state.selections[state.activeKey] ?? null;
    if (!selected) {
      resetPassRows();
      els.passPlain.textContent = noPassCopy();
      return;
    }
    const multiTarget = activeEntry().satIds.length > 1;
    const prefix = multiTarget ? `${selected.name} \u00B7 ` : "";
    let lead = "\u2014";
    let clockText = "\u2014";
    if (momentMs < selected.startMs) {
      lead = `In ${formatPassCountdown(selected.startMs - momentMs)}`;
      clockText = formatClock(new Date(selected.startMs)) ?? "\u2014";
    } else if (momentMs < selected.endMs) {
      lead = "Underway now";
    }
    els.nextPass.textContent =
      clockText === "\u2014" ? `${prefix}${lead}` : `${prefix}${lead} \u00B7 ${clockText}`;
    els.nextPass.title = new Date(selected.startMs).toISOString();
    els.maxAlt.textContent = `${Math.round(selected.peakAltitudeDeg)}\u00B0`;
    els.duration.textContent = formatPassCountdown(selected.durationSec * 1000);
    els.passPlain.textContent = `${displayNameFor(state.activeKey)}: ${composePassPlain(selected)}`;
    els.passStrip.textContent = composePassStrip(selected, formatClock);
    const badge = badgeFor(selected);
    els.badge.textContent = badge?.text ?? "";
    els.badge.className = `hud-tag pass-badge${badge?.cls ? ` ${badge.cls}` : ""}`;
    els.badge.hidden = !badge;
    const upcomingList = doc?.getElementById("iss-upcoming-passes");
    if (upcomingList && typeof doc.createElement === "function") {
      upcomingList.textContent = "";
      const list = (state.passes[state.activeKey] || [])
        .filter((p) => p && Number.isFinite(p.endMs) && p.endMs > momentMs)
        .slice(0, 5);
      for (const pass of list) {
        const li = doc.createElement("li");
        li.className = "pass-list-item";
        const meta = doc.createElement("span");
        meta.className = "telemetry-normal";
        const tLabel = formatClock(new Date(pass.startMs)) ?? "—";
        const magText = Number.isFinite(pass.peakMagnitude) ? ` · mag ${pass.peakMagnitude.toFixed(1)}` : "";
        const prefixText = multiTarget ? `${pass.name} — ` : "";
        meta.textContent = `${prefixText}${tLabel} · max ${Math.round(pass.peakAltitudeDeg)}°${magText}`;
        li.appendChild(meta);
        const icsBtn = doc.createElement("button");
        icsBtn.type = "button";
        icsBtn.className = "btn btn-sm pass-ics-btn";
        icsBtn.textContent = "+ .ics";
        icsBtn.setAttribute("aria-label", `Export ${pass.name || displayNameFor(state.activeKey)} pass at ${tLabel} to calendar`);
        icsBtn.addEventListener("click", () => {
          try {
            const ics = buildIcsCalendarEvent({
              title: `${pass.name || displayNameFor(state.activeKey)} Flyover (max ${Math.round(pass.peakAltitudeDeg)}°)`,
              description: composePassPlain(pass),
              startDate: new Date(pass.startMs),
              endDate: new Date(pass.endMs)
            });
            downloadIcsFile(`nightsky-pass-${pass.satId}-${Math.round(pass.startMs / 1000)}.ics`, ics, doc);
          } catch {
          }
        });
        li.appendChild(icsBtn);
        upcomingList.appendChild(li);
      }
    }
    emitSelection(selected);
    els.button.disabled = false;
    els.button.setAttribute("aria-pressed", String(state.showOnChart));
  }

  function syncChips() {
    for (const chip of chips) {
      const activeChip = chip.key === state.activeKey;
      chip.el.setAttribute("aria-pressed", String(activeChip));
      if (typeof chip.el.classList?.toggle === "function") {
        chip.el.classList.toggle("is-active", activeChip);
      }
    }
  }

  function syncTrajectory() {
    if (!onTrajectoryToggle) return;
    const selected = state.selections[state.activeKey] ?? null;
    const payload =
      state.showOnChart && selected
        ? { name: selected.name, satId: selected.satId, track: selected.samples }
        : null;
    try {
      onTrajectoryToggle(payload);
    } catch {
    }
  }

  async function initialize() {
    const ids = [...new Set(SATELLITE_FLEET.flatMap((entry) => entry.satIds))];
    const records = await Promise.all(
      ids.map(async (satId) => {
        try {
          return await getTle(satId);
        } catch {
          return null;
        }
      })
    );
    if (state.destroyed) return;
    ids.forEach((satId, index) => {
      const record = records[index];
      const linesValid = Boolean(record && validateTleLines(satId, record.line1, record.line2));
      state.targets.set(satId, {
        satId,
        name: linesValid ? record.name ?? defaultTargetName(satId) : null,
        satrec: linesValid ? createSatrec(record.line1, record.line2) : null
      });
    });
    state.targetsReady = true;
    tick();
  }

  function yieldToBrowser() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  function performScan(force = false) {
    if (state.destroyed || !state.observer || !state.targetsReady) return Promise.resolve();
    if (scanPromise) return scanPromise;
    const momentMs = getTime().getTime();
    if (!force && momentMs - state.lastScanAttemptMs < PASS_RESCAN_MIN_GAP_MS) {
      return Promise.resolve();
    }
    state.lastScanAttemptMs = momentMs;
    const keyAtStart = state.scanKey;
    scanPromise = (async () => {
      try {
        const observerSpec = {
          latDeg: state.observer.latDeg,
          lonDeg: state.observer.lonDeg,
          elevationKm: state.observer.elevationKm
        };
        const startDate = new Date(momentMs);
        const collected = {};
        for (const entry of SATELLITE_FLEET) {
          const merged = [];
          for (const satId of entry.satIds) {
            const record = targetRecord(satId);
            if (!record?.satrec) continue;
            const found = findSatellitePasses(record.satrec, observerSpec, {
              startDate,
              maxPasses: FLEET_MAX_PASSES_PER_TARGET
            });
            for (const pass of found) {
              merged.push({ ...pass, satId, name: record.name });
            }
            await yieldToBrowser();
            if (state.destroyed || keyAtStart !== state.scanKey) return;
          }
          merged.sort((a, b) => a.startMs - b.startMs);
          collected[entry.key] = merged;
        }
        if (state.destroyed || keyAtStart !== state.scanKey) return;
        state.passes = collected;
        for (const entry of SATELLITE_FLEET) {
          state.selections[entry.key] = selectDisplayPass(collected[entry.key], momentMs, {
            preferNakedEye: true
          });
        }
        applyPassRows(getTime().getTime());
        syncTrajectory();
      } catch {
        if (!state.destroyed) {
          resetPassRows();
          els.passPlain.textContent = "Flyover prediction failed \u2014 retrying shortly.";
        }
      } finally {
        scanPromise = null;
      }
    })();
    return scanPromise;
  }

  function needsScan(momentMs) {
    if (!state.observer || !state.targetsReady) return false;
    const active = state.passes[state.activeKey];
    if (!active || !active.length) return true;
    const last = active[active.length - 1];
    if (last && last.endMs <= momentMs) return true;
    const selected = state.selections[state.activeKey];
    if (selected && selected.endMs <= momentMs) return true;
    return momentMs - state.lastScanAttemptMs >= rescanIntervalMs;
  }

  async function pollFallback() {
    if (state.fetchingFallback) return;
    state.fetchingFallback = true;
    try {
      const position = await fetchIssLivePosition(fetchImpl);
      if (state.destroyed) return;
      if (!position) {
        state.fallbackNextPollAtMs = now().getTime() + FALLBACK_POLL_MS;
        if (!state.position) {
          renderMessage(
            "The live position feed is unreachable right now \u2014 retrying shortly.",
            "[ OFFLINE ]"
          );
        }
        return;
      }
      state.position = position;
      state.mode = "fallback";
      state.track = [];
      renderPosition("[ LIVE FEED ]", composeFleetPlain(position, displayNameFor("iss")));
    } finally {
      state.fetchingFallback = false;
    }
  }

  function tick() {
    if (state.destroyed) return;
    if (doc.hidden === true) return;
    const moment = getTime();
    if (!isValidDate(moment)) return;
    const momentMs = moment.getTime();
    if (state.observer && needsScan(momentMs)) performScan(false);

    if (state.activeKey === "iss" && state.fallbackMode) {
      if (!state.fetchingFallback && now().getTime() >= state.fallbackNextPollAtMs) pollFallback();
      applyPassRows(momentMs);
      return;
    }

    let rendered = false;
    for (const candidate of liveCandidates()) {
      const position = propagateToGeodetic(candidate.satrec, moment);
      if (!position) continue;
      state.position = position;
      state.groupChoiceId = activeEntry().satIds.length > 1 ? candidate.satId : null;
      state.mode = "sgp4";
      state.track = sampleGroundTrack(candidate.satrec, moment);
      renderPosition("[ SGP4 ]", composeFleetPlain(position, displayNameFor(state.activeKey)));
      rendered = true;
      break;
    }
    if (!rendered) {
      if (state.activeKey === "iss" && targetRecord(ISS_SATID)?.satrec) {
        state.mode = "fallback";
        enterIssFallback(
          "Live SGP4 propagation failed \u2014 switching to the backup position feed."
        );
      } else if (state.targetsReady && !groupReady(state.activeKey)) {
        state.mode = "unavailable";
        renderPositionStandby(
          `Orbital elements for ${activeEntry().label} are unavailable right now \u2014 live tracking paused.`,
          "[ UNAVAILABLE ]"
        );
      } else {
        state.mode = "standby";
        renderPositionStandby(
          "Waiting for orbital elements to compute the spacecraft's position.",
          "[ STANDBY ]"
        );
      }
    }
    applyPassRows(momentMs);
  }

  function setTarget(key) {
    if (state.destroyed || !fleetByKey.has(key) || key === state.activeKey) return;
    state.activeKey = key;
    state.fallbackMode = false;
    state.fallbackNextPollAtMs = 0;
    syncChips();
    tick();
    syncTrajectory();
  }

  function enterIssFallback(message) {
    state.fallbackMode = true;
    state.fallbackNextPollAtMs = now().getTime();
    if (message) renderMessage(message, "[ LIVE FEED ]");
    pollFallback();
  }

  function onButtonClick() {
    if (els.button.disabled) return;
    state.showOnChart = !state.showOnChart;
    els.button.setAttribute("aria-pressed", String(state.showOnChart));
    syncTrajectory();
  }

  function onLocationChange(event) {
    if (state.destroyed) return;
    applyLocation(event?.detail);
  }

  function applyLocation(record) {
    const lat = Number(record?.lat);
    const lon = Number(record?.lon);
    const valid = Number.isFinite(lat) && Number.isFinite(lon);
    const elevation = Number.isFinite(Number(record?.elevation)) ? Number(record.elevation) : 0;
    const key = valid ? `${lat},${lon},${elevation}` : "";
    if (key === state.scanKey) return;
    state.scanKey = key;
    state.passes = {};
    state.selections = {};
    state.showOnChart = false;
    if (!valid) {
      state.observer = null;
      resetPassRows();
      els.passPlain.textContent = STANDBY_PLAIN;
      syncTrajectory();
      return;
    }
    state.observer = { latDeg: lat, lonDeg: lon, elevationKm: elevation / 1000 };
    resetPassRows();
    els.button.setAttribute("aria-pressed", "false");
    els.passPlain.textContent = `Scanning the next 48 hours for ${activeEntry().label} flyovers\u2026`;
    performScan(true);
  }

  for (const chip of chips) {
    chip.handler = () => setTarget(chip.key);
    if (typeof chip.el.addEventListener === "function") {
      chip.el.addEventListener("click", chip.handler);
    }
  }
  let timerId = null;

  function startTicker() {
    stopTicker();
    if (state.destroyed || doc?.hidden === true || typeof win.setInterval !== "function") return;
    timerId = win.setInterval(tick, PASS_TICK_MS);
  }

  function stopTicker() {
    if (timerId !== null && typeof win.clearInterval === "function") {
      win.clearInterval(timerId);
    }
    timerId = null;
  }

  function onVisibilityChange() {
    if (state.destroyed) return;
    if (doc?.hidden === true) {
      stopTicker();
    } else {
      tick();
      startTicker();
    }
  }

  els.button.addEventListener("click", onButtonClick);
  if (typeof win?.addEventListener === "function") {
    win.addEventListener("locationchange", onLocationChange);
  }
  if (doc && doc !== win && typeof doc.addEventListener === "function") {
    doc.addEventListener("locationchange", onLocationChange);
  }
  if (typeof doc?.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  startTicker();

  syncChips();
  renderPositionStandby(
    "Waiting for orbital elements to compute the spacecraft's position.",
    "[ STANDBY ]"
  );
  resetPassRows();
  els.passPlain.textContent = STANDBY_PLAIN;
  applyLocation(loadStoredLocation());

  const initPromise = initialize();

  return {
    whenReady: initPromise,
    tick,
    refresh: () => performScan(true),
    applyLocation,
    setTarget,
    getSelection: () => state.selections[state.activeKey] ?? null,
    getState: () => ({
      activeKey: state.activeKey,
      mode: state.mode,
      targetsReady: state.targetsReady,
      readyGroups: SATELLITE_FLEET.filter((entry) => groupReady(entry.key)).map((entry) => entry.key),
      positionPresent: Boolean(state.position),
      observerPresent: Boolean(state.observer),
      passCount: (state.passes[state.activeKey] ?? []).length,
      selectedVisibility: state.selections[state.activeKey]?.visibility ?? null,
      nakedEyeSelected: passIsNakedEye(state.selections[state.activeKey]),
      showOnChart: state.showOnChart,
      scanning: Boolean(scanPromise),
      fallbackMode: state.fallbackMode
    }),
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      stopTicker();
      if (typeof win?.removeEventListener === "function") {
        win.removeEventListener("locationchange", onLocationChange);
      }
      if (doc && doc !== win && typeof doc.removeEventListener === "function") {
        doc.removeEventListener("locationchange", onLocationChange);
      }
      if (typeof doc?.removeEventListener === "function") {
        doc.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (typeof els.button.removeEventListener === "function") {
        els.button.removeEventListener("click", onButtonClick);
      }
      for (const chip of chips) {
        if (chip.handler && typeof chip.el.removeEventListener === "function") {
          chip.el.removeEventListener("click", chip.handler);
        }
      }
    }
  };
}
