import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
  propagate,
  twoline2satrec
} from "./vendor/satellite.js";
import { validateTleLines } from "./tle-cache.js";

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

const MINUTE_MS = 60000;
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

export function paintWorldMap(ctx, width, height, { trackSegments = [] } = {}, palette = {}) {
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

  const getTle = typeof options.getTle === "function" ? options.getTle : () => Promise.resolve(null);
  const now = typeof options.now === "function" ? options.now : () => new Date();
  const fetchImpl = typeof options.fetchImpl === "function" ? options.fetchImpl : null;
  const sgp4IntervalMs = options.intervalMs ?? POSITION_TICK_MS;
  const fallbackPollMs = options.fallbackPollMs ?? FALLBACK_POLL_MS;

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
    paintWorldMap(ctx, MAP_WIDTH, MAP_HEIGHT, { trackSegments: splitTrackSegments(state.track) }, resolveMapPalette(readToken));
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
