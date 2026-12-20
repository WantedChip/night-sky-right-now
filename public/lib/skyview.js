import {
  CombineRotation,
  HorizonFromVector,
  MakeTime,
  RotateVector,
  Rotation_ECL_HOR,
  Rotation_EQD_HOR,
  Rotation_EQJ_EQD,
  Rotation_EQJ_HOR,
  Rotation_GAL_EQJ,
  VectorFromSphere
} from "./vendor/astronomy-engine.js";
import { getBodyPosition, getBodyRiseSet, getMoonData, getStarRiseSet, getZodiacalConstellation, SUPPORTED_BODIES } from "./astro.js";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const FULL_TURN_DEG = 360;
const HALF_TURN_DEG = 180;
const QUARTER_TURN_DEG = 90;
const MAX_DEVICE_PIXEL_RATIO = 3;
const HORIZON_MARGIN_RATIO = 0.115;
const MIN_HORIZON_MARGIN_PX = 26;
const MAX_HORIZON_MARGIN_PX = 48;
const ALTITUDE_RING_DEGREES = [30, 60];
const AZIMUTH_TICK_STEP_DEG = 30;
const CARDINAL_POINTS = [
  { label: "N", azimuth: 0, primary: true },
  { label: "NE", azimuth: 45, primary: false },
  { label: "E", azimuth: 90, primary: true },
  { label: "SE", azimuth: 135, primary: false },
  { label: "S", azimuth: 180, primary: true },
  { label: "SW", azimuth: 225, primary: false },
  { label: "W", azimuth: 270, primary: true },
  { label: "NW", azimuth: 315, primary: false }
];
const CATALOG_FIELDS = ["id", "name", "bayer", "ra", "dec", "mag"];
const CATALOG_RETRY_MS = 5000;
const STAR_FADE_START_ALT_DEG = 3;
const STAR_FADE_END_ALT_DEG = -0.75;
const HALO_MAGNITUDE_LIMIT = 2.2;
const FONT_TELEMETRY = '"JetBrains Mono", ui-monospace, Consolas, monospace';
const FONT_BODY = '"General Sans", ui-sans-serif, system-ui, sans-serif';
const SUN_CORE_RADIUS_PX = 5;
const SUN_CORONA_RADIUS_RATIO = 3.2;
const MOON_DISC_RADIUS_PX = 5.25;
const PLANET_MIN_RADIUS_PX = 2.2;
const PLANET_MAX_RADIUS_PX = 4.6;
const PLANET_GLOW_MAGNITUDE_LIMIT = 1.5;
const PLANET_HALO_ALPHA = 0.12;
const SATURN_RING_LENGTH_RATIO = 1.9;
const SATURN_RING_TILT_RAD = -0.34;
const BRIGHT_LIMB_PROBE_DEG = 0.5;
const MOON_GHOST_ALPHA = 0.16;
const BODY_LABEL_GAP_PX = 7;
const BODY_LABEL_ALPHA = 0.85;
const CONSTELLATION_LINE_ALPHA = 0.25;
const CONSTELLATION_NAME_ALPHA = 0.72;
const CONSTELLATION_FONT_SIZE_PX = 9;
export const TAP_PROXIMITY_RADIUS_PX = 32;
export const TOUCH_SLOP_PX = 10;
export const RETICLE_ANIMATION_MS = 350;
export const TARGET_LOCK_RADIUS_DEG = 15;
export const SKYVIEW_STATUS = Object.freeze({
  STANDBY: "[ STANDBY ]",
  LIVE: "[ LIVE ]",
  SIMULATING: "[ SIMULATING ]",
  SENSOR_COMPASS: "[ SENSOR COMPASS ]"
});
const RETICLE_BRACKET_HALF_PX = 14;
const RETICLE_START_SCALE = 2.6;
const RETICLE_ARM_RATIO = 0.42;
const RETICLE_LABEL_GAP_PX = 8;
const RETICLE_LINE_WIDTH = 2;
const RETICLE_LABEL_ALPHA = 0.95;
const LOCK_CROSSHAIR_SCALE = 1.45;
const LOCK_GLOW_WIDTH_PX = 9;
const LOCK_BRACKET_HALF_PX = 11;
const LOCK_TAG_FONT_SIZE_PX = 11;
const LOCK_TAG_GAP_PX = 12;
const CROSSHAIR_ARM_PX = 16;
const CROSSHAIR_GAP_PX = 7;
const CROSSHAIR_RING_RADIUS_PX = 22;
const VIEWFINDER_PX_PER_DEG_RATIO = 1 / 60;
const VIEWFINDER_OFFSET_LIMIT_RATIO = 1.02;
const HORIZON_LINE_HALF_LENGTH_RATIO = 0.62;
const HORIZON_TICK_HEIGHT_PX = 6;
const HUD_TELEMETRY_ALPHA = 0.9;
const AURORA_CYAN_FALLBACK_RGB = [0, 210, 255];
const RADIANT_BURST_ARM_COUNT = 8;
const RADIANT_BURST_INNER_PX = 3.5;
const RADIANT_BURST_LONG_ARM_PX = 12;
const RADIANT_BURST_SHORT_ARM_PX = 8.5;
const RADIANT_CORE_RADIUS_PX = 2;
const RADIANT_LABEL_GAP_PX = 9;
const RADIANT_LABEL_ALPHA = 0.95;
const PASS_ARC_CORE_WIDTH_PX = 1.6;
const PASS_ARC_GLOW_WIDTH_PX = 5;
const PASS_ARC_GLOW_ALPHA = 0.3;
const PASS_ARC_ALPHA = 0.95;
const PASS_DOT_RADIUS_PX = 1.9;
const PASS_ENDPOINT_RADIUS_PX = 3.2;
const PASS_PEAK_RING_RADIUS_PX = 4.4;
const PASS_PEAK_RING_WIDTH_PX = 1.4;
const PASS_CHECKPOINT_STEP_MS = 60000;
const SPRING_CONTROL_X1 = 0.34;
const SPRING_CONTROL_Y1 = 1.56;
const SPRING_CONTROL_X2 = 0.64;
const SPRING_CONTROL_Y2 = 1;
const SPRING_SOLVER_ITERATIONS = 40;

export function normalizeBearing(degrees) {
  const value = Number(degrees);
  if (!Number.isFinite(value)) return 0;
  const wrapped = value % FULL_TURN_DEG;
  return wrapped < 0 ? wrapped + FULL_TURN_DEG : wrapped;
}

export function projectHorizontal(azimuthDeg, altitudeDeg, centerX, centerY, radius, headingDeg = 0) {
  const zenithDistance = QUARTER_TURN_DEG - altitudeDeg;
  const ringRadius = radius * (zenithDistance / QUARTER_TURN_DEG);
  const screenAngle = (azimuthDeg - headingDeg) * DEG2RAD;
  return {
    x: centerX + ringRadius * Math.sin(screenAngle),
    y: centerY - ringRadius * Math.cos(screenAngle)
  };
}

export function starRadius(visualMagnitude) {
  if (!Number.isFinite(visualMagnitude)) return 1;
  return Math.max(1, 3.5 - 0.5 * visualMagnitude);
}

export function starAlpha(visualMagnitude) {
  if (!Number.isFinite(visualMagnitude)) return 0.22;
  return Math.min(1, Math.max(0.22, 1.15 - 0.16 * visualMagnitude));
}

export function illuminatedFraction(elongationDeg) {
  if (!Number.isFinite(elongationDeg)) return 0;
  const angle = ((elongationDeg % FULL_TURN_DEG) + FULL_TURN_DEG) % FULL_TURN_DEG;
  return (1 - Math.cos(angle * DEG2RAD)) / 2;
}

function cubicBezierAxis(t, c1, c2) {
  const inv = 1 - t;
  return 3 * inv * inv * t * c1 + 3 * inv * t * t * c2 + t * t * t;
}

export function springEase(progress) {
  if (!Number.isFinite(progress)) return 0;
  const clamped = Math.min(1, Math.max(0, progress));
  if (clamped === 0 || clamped === 1) return clamped;
  let low = 0;
  let high = 1;
  for (let i = 0; i < SPRING_SOLVER_ITERATIONS; i++) {
    const mid = (low + high) / 2;
    if (cubicBezierAxis(mid, SPRING_CONTROL_X1, SPRING_CONTROL_X2) < clamped) {
      low = mid;
    } else {
      high = mid;
    }
  }
  const parameter = (low + high) / 2;
  return cubicBezierAxis(parameter, SPRING_CONTROL_Y1, SPRING_CONTROL_Y2);
}

export function pickTapTarget(candidates, x, y, radiusPx = TAP_PROXIMITY_RADIUS_PX) {
  if (!Array.isArray(candidates) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (!Number.isFinite(radiusPx) || radiusPx <= 0) return null;
  let best = null;
  let bestDistanceSq = Infinity;
  for (const candidate of candidates) {
    if (!candidate || !Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) continue;
    if (!Number.isFinite(candidate.magnitude)) continue;
    const dx = candidate.x - x;
    const dy = candidate.y - y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq > radiusPx * radiusPx) continue;
    if (
      !best ||
      candidate.magnitude < best.magnitude ||
      (candidate.magnitude === best.magnitude && distanceSq < bestDistanceSq)
    ) {
      best = candidate;
      bestDistanceSq = distanceSq;
    }
  }
  return best;
}

export function pickTargetLock(candidates, azimuthDeg, altitudeDeg, radiusDeg = TARGET_LOCK_RADIUS_DEG) {
  if (!Array.isArray(candidates)) return null;
  if (!Number.isFinite(azimuthDeg) || !Number.isFinite(altitudeDeg)) return null;
  if (!Number.isFinite(radiusDeg) || radiusDeg <= 0) return null;
  let best = null;
  let bestSeparation = Infinity;
  for (const candidate of candidates) {
    if (!candidate || !Number.isFinite(candidate.azimuth) || !Number.isFinite(candidate.altitude)) continue;
    if (!Number.isFinite(candidate.magnitude)) continue;
    if (candidate.altitude <= STAR_FADE_END_ALT_DEG) continue;
    const separation = angularSeparationDeg(
      azimuthDeg,
      altitudeDeg,
      candidate.azimuth,
      candidate.altitude
    );
    if (separation === null || separation > radiusDeg) continue;
    if (
      !best ||
      separation < bestSeparation ||
      (separation === bestSeparation && candidate.magnitude < best.magnitude)
    ) {
      best = candidate;
      bestSeparation = separation;
    }
  }
  return best;
}

export function angularSeparationDeg(azimuthADeg, altitudeADeg, azimuthBDeg, altitudeBDeg) {
  const a = horizontalVector(Number(azimuthADeg), Number(altitudeADeg));
  const b = horizontalVector(Number(azimuthBDeg), Number(altitudeBDeg));
  if (![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite)) return null;
  const dot = a.x * b.x + a.y * b.y + a.z * b.z;
  return Math.acos(Math.max(-1, Math.min(1, dot))) * RAD2DEG;
}

function describeLockBrightness(magnitude) {
  if (magnitude <= -2) return "Very Bright";
  if (magnitude <= 0.5) return "Bright";
  if (magnitude <= 2.5) return "Moderately Bright";
  return "Faint";
}

export function composeTargetLockTag(name, visualMagnitude) {
  const label = String(name || "").trim().toUpperCase();
  if (!label) return "";
  if (!Number.isFinite(Number(visualMagnitude))) {
    return `\u{1F3AF} TARGET LOCKED: ${label}`;
  }
  return `\u{1F3AF} TARGET LOCKED: ${label} \u2014 ${describeLockBrightness(Number(visualMagnitude))} in View`;
}

export function validateCompassPose(pose) {
  if (pose === null || pose === undefined) return null;
  if (typeof pose !== "object" || Array.isArray(pose)) {
    throw new TypeError("Compass pose must be an object with pitchDeg and rollDeg, or null.");
  }
  const pitch = Number(pose.pitchDeg);
  const roll = Number(pose.rollDeg);
  if (!Number.isFinite(pitch) || !Number.isFinite(roll)) {
    throw new TypeError("Compass pose pitchDeg and rollDeg must be finite numbers.");
  }
  let wrappedRoll = roll % FULL_TURN_DEG;
  if (wrappedRoll >= HALF_TURN_DEG) wrappedRoll -= FULL_TURN_DEG;
  else if (wrappedRoll < -HALF_TURN_DEG) wrappedRoll += FULL_TURN_DEG;
  return {
    pitchDeg: Math.min(QUARTER_TURN_DEG, Math.max(-QUARTER_TURN_DEG, pitch)),
    rollDeg: wrappedRoll
  };
}

function horizontalVector(azimuthDeg, altitudeDeg) {
  const azimuthRad = azimuthDeg * DEG2RAD;
  const altitudeRad = altitudeDeg * DEG2RAD;
  const cosAltitude = Math.cos(altitudeRad);
  return {
    x: cosAltitude * Math.sin(azimuthRad),
    y: cosAltitude * Math.cos(azimuthRad),
    z: Math.sin(altitudeRad)
  };
}

export function brightLimbUnitVector(moonAzDeg, moonAltDeg, sunAzDeg, sunAltDeg) {
  const moon = horizontalVector(moonAzDeg, moonAltDeg);
  const sun = horizontalVector(sunAzDeg, sunAltDeg);
  const dot = moon.x * sun.x + moon.y * sun.y + moon.z * sun.z;
  let tx = sun.x - dot * moon.x;
  let ty = sun.y - dot * moon.y;
  let tz = sun.z - dot * moon.z;
  const norm = Math.hypot(tx, ty, tz);
  if (norm < 1e-9) return null;
  return { x: tx / norm, y: ty / norm, z: tz / norm };
}

function offsetHorizontal(azimuthDeg, altitudeDeg, unitX, unitY, unitZ, deltaRad) {
  const base = horizontalVector(azimuthDeg, altitudeDeg);
  const cosDelta = Math.cos(deltaRad);
  const sinDelta = Math.sin(deltaRad);
  const x = base.x * cosDelta + unitX * sinDelta;
  const y = base.y * cosDelta + unitY * sinDelta;
  const z = base.z * cosDelta + unitZ * sinDelta;
  return {
    azimuth: normalizeBearing(Math.atan2(x, y) * RAD2DEG),
    altitude: Math.asin(Math.max(-1, Math.min(1, z))) * RAD2DEG
  };
}

function rotateEquatorialToHorizontal(matrix, raDeg, decDeg) {
  const raRad = raDeg * DEG2RAD;
  const decRad = decDeg * DEG2RAD;
  const cosDec = Math.cos(decRad);
  const vx = cosDec * Math.cos(raRad);
  const vy = cosDec * Math.sin(raRad);
  const vz = Math.sin(decRad);
  const hx = matrix[0][0] * vx + matrix[1][0] * vy + matrix[2][0] * vz;
  const hy = matrix[0][1] * vx + matrix[1][1] * vy + matrix[2][1] * vz;
  const hz = matrix[0][2] * vx + matrix[1][2] * vy + matrix[2][2] * vz;
  let azimuth = Math.atan2(-hy, hx) * RAD2DEG;
  if (azimuth < 0) azimuth += FULL_TURN_DEG;
  return { azimuth, altitude: Math.asin(Math.max(-1, Math.min(1, hz))) * RAD2DEG };
}

export function equatorialToHorizontal(raDeg, decDeg, date, observer) {
  const time = MakeTime(date instanceof Date ? date : new Date(date));
  const combined = CombineRotation(Rotation_EQJ_EQD(time), Rotation_EQD_HOR(time, observer));
  return rotateEquatorialToHorizontal(combined.rot, raDeg, decDeg);
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function parseHexColor(hex, fallback) {
  const raw = String(hex || "").trim();
  const match = /^#([0-9a-f]{6})$/i.exec(raw) || /^#([0-9a-f]{3})$/i.exec(raw);
  if (!match) return fallback;
  const digits = match[1];
  const full = digits.length === 3
    ? digits.split("").map((ch) => ch + ch).join("")
    : digits;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}

function rgba(components, alpha) {
  return `rgba(${components[0]}, ${components[1]}, ${components[2]}, ${alpha})`;
}

export const SCOTOPIC_MODE_CLASS = "scotopic-mode";

const SCOTOPIC_LUMA_WEIGHTS = [0.2126, 0.7152, 0.0722];
const SCOTOPIC_CRIMSON_RGB = [255, 164, 164];
const SCOTOPIC_PALETTE_CHANNELS = [
  ["void", null],
  ["card", null],
  ["borderSubtle", null],
  ["borderDefault", null],
  ["textPrimary", "primaryRgb"],
  ["textSecondary", null],
  ["textMuted", "mutedRgb"],
  ["textFaint", "faintRgb"],
  ["gold", "goldRgb"],
  ["amber", "amberRgb"],
  ["orange", "orangeRgb"],
  ["orbitCyan", "orbitCyanRgb"],
  ["auroraCyan", "auroraCyanRgb"]
];

export function isScotopicModeActive(body) {
  return Boolean(
    body &&
    typeof body.classList !== "undefined" &&
    typeof body.classList.contains === "function" &&
    body.classList.contains(SCOTOPIC_MODE_CLASS)
  );
}

function scotopicRelativeLuminance(components) {
  let luma = 0;
  for (let i = 0; i < 3; i++) {
    const channel = Number(components[i]);
    luma += SCOTOPIC_LUMA_WEIGHTS[i] * (Number.isFinite(channel) ? clamp(channel, 0, 255) : 0);
  }
  return luma / 255;
}

export function scotopicCrimsonComponents(components) {
  if (!Array.isArray(components) || components.length < 3) {
    throw new TypeError("Scotopic crimson projection requires an RGB component array.");
  }
  const crimsonLuma = scotopicRelativeLuminance(SCOTOPIC_CRIMSON_RGB);
  const scale = clamp(scotopicRelativeLuminance(components) / crimsonLuma, 0, 1);
  return [
    Math.round(SCOTOPIC_CRIMSON_RGB[0] * scale),
    Math.round(SCOTOPIC_CRIMSON_RGB[1] * scale),
    Math.round(SCOTOPIC_CRIMSON_RGB[2] * scale)
  ];
}

function componentsToHex(components) {
  return `#${components.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function applyScotopicPalette(palette) {
  if (!palette || typeof palette !== "object" || Array.isArray(palette)) {
    throw new TypeError("Scotopic palette projection requires a resolved palette object.");
  }
  const projected = { ...palette };
  for (const [key, rgbKey] of SCOTOPIC_PALETTE_CHANNELS) {
    const fallback = Array.isArray(projected[rgbKey]) ? projected[rgbKey] : null;
    const source = parseHexColor(projected[key], fallback);
    if (!source || source.length < 3) continue;
    const crimson = scotopicCrimsonComponents(source);
    projected[key] = componentsToHex(crimson);
    if (rgbKey) projected[rgbKey] = crimson;
  }
  return projected;
}

function validateCatalogPayload(payload) {
  if (!payload || !Array.isArray(payload.fields) || !Array.isArray(payload.stars)) {
    throw new TypeError("Star catalog payload is missing fields/stars arrays.");
  }
  if (payload.fields.join(",") !== CATALOG_FIELDS.join(",")) {
    throw new TypeError(`Unexpected star catalog field order: ${payload.fields.join(",")}`);
  }
  return payload.stars.length;
}

export function parseCatalog(payload) {
  const count = validateCatalogPayload(payload);
  const rows = payload.stars;
  const catalog = {
    count,
    ids: new Int32Array(count),
    names: new Array(count),
    bayers: new Array(count),
    rightAscensions: new Float64Array(count),
    declinations: new Float64Array(count),
    magnitudes: new Float32Array(count),
    azimuths: new Float32Array(count),
    altitudes: new Float32Array(count),
    unitX: new Float32Array(count),
    unitY: new Float32Array(count),
    radii: new Float32Array(count),
    alphas: new Float32Array(count)
  };
  for (let i = 0; i < count; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== CATALOG_FIELDS.length) {
      throw new TypeError(`Star catalog row ${i} is malformed.`);
    }
    catalog.ids[i] = row[0] | 0;
    catalog.names[i] = typeof row[1] === "string" ? row[1] : "";
    catalog.bayers[i] = typeof row[2] === "string" ? row[2] : "";
    catalog.rightAscensions[i] = Number(row[3]);
    catalog.declinations[i] = Number(row[4]);
    const mag = Number(row[5]);
    catalog.magnitudes[i] = mag;
    catalog.radii[i] = starRadius(mag);
    catalog.alphas[i] = starAlpha(mag);
  }
  return catalog;
}

function readPalette(doc, win) {
  const style = doc.body ? win.getComputedStyle(doc.body) : null;
  const token = (name, fallback) => {
    const value = style ? style.getPropertyValue(name).trim() : "";
    return value || fallback;
  };
  const palette = {
    void: token("--color-bg-void", "#080a10"),
    card: token("--color-surface-card", "#10141e"),
    borderSubtle: token("--color-border-subtle", "#1f2637"),
    borderDefault: token("--color-border-default", "#2a334a"),
    textPrimary: token("--color-text-primary", "#f1f5f9"),
    textSecondary: token("--color-text-secondary", "#cbd5e1"),
    textMuted: token("--color-text-muted", "#94a3b8"),
    textFaint: token("--color-text-faint", "#64748b"),
    gold: token("--color-celestial-gold", "#f3c969"),
    amber: token("--color-celestial-amber", "#e5b842"),
    orange: token("--color-radiant-orange", "#fb923c"),
    orbitCyan: token("--color-orbit-cyan", "#38bdf8"),
    auroraCyan: token("--color-aurora-cyan", "#00d2ff")
  };
  palette.goldRgb = parseHexColor(palette.gold, [243, 201, 105]);
  palette.amberRgb = parseHexColor(palette.amber, [229, 184, 66]);
  palette.orangeRgb = parseHexColor(palette.orange, [251, 146, 60]);
  palette.orbitCyanRgb = parseHexColor(palette.orbitCyan, [56, 189, 248]);
  palette.auroraCyanRgb = parseHexColor(palette.auroraCyan, AURORA_CYAN_FALLBACK_RGB);
  palette.primaryRgb = parseHexColor(palette.textPrimary, [241, 245, 249]);
  palette.faintRgb = parseHexColor(palette.textFaint, [100, 116, 139]);
  palette.mutedRgb = parseHexColor(palette.textMuted, [148, 163, 184]);
  if (isScotopicModeActive(doc.body)) {
    return applyScotopicPalette(palette);
  }
  return palette;
}

export function linkConstellationStars(catalog, payload) {
  if (!catalog || !(catalog.ids instanceof Int32Array) || !Number.isFinite(catalog.count)) {
    throw new TypeError("linkConstellationStars requires a parsed star catalog.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("Constellation payload must be an object keyed by IAU abbreviation.");
  }
  const indexOf = new Map();
  for (let i = 0; i < catalog.count; i++) {
    indexOf.set(catalog.ids[i], i);
  }
  const groups = [];
  let skipped = 0;
  for (const [abbr, entry] of Object.entries(payload)) {
    if (!entry || !Array.isArray(entry.lines)) continue;
    const indices = [];
    for (const pair of entry.lines) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const indexA = indexOf.get(pair[0] | 0);
      const indexB = indexOf.get(pair[1] | 0);
      if (indexA === undefined || indexB === undefined) {
        skipped++;
        continue;
      }
      indices.push(indexA, indexB);
    }
    const name = String(entry.name || abbr).trim().toUpperCase();
    groups.push({ abbr, name, indices, centroidX: 0, centroidY: 0, anchorCount: 0 });
  }
  return { groups, skipped };
}

function fillCircle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

export function validateRadiantMarker(marker) {
  if (marker === null || marker === undefined) return null;
  if (typeof marker !== "object" || Array.isArray(marker)) {
    throw new TypeError("Radiant marker must be an object with name, raDeg and decDeg, or null.");
  }
  const name = typeof marker.name === "string" ? marker.name.trim() : "";
  if (!name) throw new TypeError("Radiant marker requires a non-empty name string.");
  if (!Number.isFinite(marker.raDeg) || marker.raDeg < 0 || marker.raDeg >= FULL_TURN_DEG) {
    throw new TypeError("Radiant marker raDeg must be a finite number in [0, 360).");
  }
  if (!Number.isFinite(marker.decDeg) || marker.decDeg < -QUARTER_TURN_DEG || marker.decDeg > QUARTER_TURN_DEG) {
    throw new TypeError("Radiant marker decDeg must be a finite number in [-90, 90].");
  }
  return { name, raDeg: marker.raDeg, decDeg: marker.decDeg };
}

export function validatePassTrack(track) {
  if (track === null || track === undefined) return null;
  if (!Array.isArray(track)) throw new TypeError("Pass track must be an array of points or null.");
  if (track.length < 2) throw new TypeError("Pass track requires at least two points.");
  const clean = [];
  let previousMs = -Infinity;
  for (const point of track) {
    if (!point || typeof point !== "object" || Array.isArray(point)) {
      throw new TypeError("Each pass-track point must be an object with timeMs, azimuth and altitude.");
    }
    const timeMs = Number(point.timeMs);
    if (!Number.isFinite(timeMs) || timeMs < 0) {
      throw new TypeError("Pass-track timeMs must be a non-negative finite number.");
    }
    if (timeMs <= previousMs) throw new TypeError("Pass-track times must be strictly increasing.");
    previousMs = timeMs;
    const azimuthRaw = Number(point.azimuth);
    if (!Number.isFinite(azimuthRaw)) throw new TypeError("Pass-track azimuth must be a finite number.");
    const azimuth = normalizeBearing(azimuthRaw);
    const altitude = Number(point.altitude);
    if (!Number.isFinite(altitude) || altitude < -QUARTER_TURN_DEG || altitude > QUARTER_TURN_DEG) {
      throw new TypeError("Pass-track altitude must be a finite number in [-90, 90].");
    }
    clean.push({ timeMs, azimuth, altitude });
  }
  return clean;
}

export function createSkyView(canvas, hooks = {}) {
  if (!canvas || typeof canvas.getContext !== "function") {
    throw new TypeError("createSkyView requires an HTMLCanvasElement.");
  }
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  const ctx = canvas.getContext("2d");

  const state = {
    destroyed: false,
    dirty: true,
    frameId: null,
    observer: null,
    timeMs: Date.now(),
    isSimulating: Boolean(hooks && (hooks.isSimulating === true || (typeof hooks.isSimulating === "function" && hooks.isSimulating()))),
    headingDeg: 0,
    astroDirty: true,
    catalog: null,
    catalogStatus: "idle",
    lastCatalogAttemptMs: 0,
    showOverlays: true,
    bodies: [],
    constellationData: null,
    constellationStatus: "idle",
    lastConstellationAttemptMs: 0,
    constellationLinks: null,
    starConstellations: null,
    dsoCatalog: null,
    dsoStatus: "idle",
    zoom: 1,
    selection: null,
    reticle: { active: false, startMs: 0, fromX: 0, fromY: 0 },
    reducedMotion: false,
    radiant: null,
    radiantHorizontal: null,
    passTrack: null,
    compass: { active: false, pitchDeg: 0, rollDeg: 0, exitRequested: false }
  };

  const layout = {
    cssWidth: 0,
    cssHeight: 0,
    pixelRatio: 1,
    centerX: 0,
    centerY: 0,
    radius: 0,
    laidOut: false
  };

  const pointer = {
    active: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0,
    travelSq: 0,
    panning: false
  };
  const pinchPoints = new Map();
  let lastPinchDist = 0;
  const scratch = {
    x: new Float32Array(0),
    y: new Float32Array(0),
    magnitude: new Float32Array(0),
    altitude: new Float32Array(0),
    radius: new Float32Array(0),
    alpha: new Float32Array(0)
  };
  const passScratch = {
    x: new Float32Array(256),
    y: new Float32Array(256),
    timeMs: new Float64Array(256)
  };
  let resizeObserver = null;
  let themeObserver = null;
  let reducedMotionQuery = null;
  let cachedPalette = null;

  let badgeEl = (hooks && hooks.statusBadge) || null;
  function resolveBadgeEl() {
    if (badgeEl) return badgeEl;
    if (hooks && hooks.statusBadge) {
      badgeEl = hooks.statusBadge;
      return badgeEl;
    }
    if (doc && typeof doc.getElementById === "function") {
      badgeEl = doc.getElementById("skyview-status") || doc.getElementById("sky-status-tag");
    }
    return badgeEl;
  }

  function computeStatusBadge() {
    if (state.compass.active) {
      return { text: SKYVIEW_STATUS.SENSOR_COMPASS, code: "sensor-compass" };
    }
    if (!state.observer) {
      return { text: SKYVIEW_STATUS.STANDBY, code: "standby" };
    }
    if (state.isSimulating) {
      return { text: SKYVIEW_STATUS.SIMULATING, code: "simulating" };
    }
    return { text: SKYVIEW_STATUS.LIVE, code: "live" };
  }

  function normalizeStatusText(status) {
    if (typeof status !== "string") return null;
    const clean = status.trim().toUpperCase().replace(/[\[\]]/g, "").trim();
    if (clean === "LIVE") return { text: SKYVIEW_STATUS.LIVE, code: "live" };
    if (clean === "SIMULATING" || clean === "SIMULATION") return { text: SKYVIEW_STATUS.SIMULATING, code: "simulating" };
    if (clean === "SENSOR COMPASS" || clean === "COMPASS" || clean === "SENSOR") return { text: SKYVIEW_STATUS.SENSOR_COMPASS, code: "sensor-compass" };
    if (clean === "STANDBY") return { text: SKYVIEW_STATUS.STANDBY, code: "standby" };
    return { text: `[ ${clean} ]`, code: clean.toLowerCase().replace(/\s+/g, "-") };
  }

  function updateStatusBadge(statusOverride) {
    let resolved = null;
    if (typeof statusOverride === "boolean") {
      state.isSimulating = statusOverride;
      resolved = computeStatusBadge();
    } else if (typeof statusOverride === "string" && statusOverride.trim()) {
      resolved = normalizeStatusText(statusOverride);
      if (resolved.code === "simulating") state.isSimulating = true;
      else if (resolved.code === "live") state.isSimulating = false;
      else if (resolved.code === "sensor-compass") state.compass.active = true;
      else if (resolved.code === "standby") {
        state.isSimulating = false;
        state.compass.active = false;
      }
    } else {
      resolved = computeStatusBadge();
    }

    const el = resolveBadgeEl();
    if (el) {
      el.textContent = resolved.text;
      if (el.dataset) el.dataset.status = resolved.code;
      el.className = `hud-tag pass-badge is-${resolved.code}`;
    }

    if (typeof hooks.onStatusChange === "function") {
      hooks.onStatusChange(resolved.text, resolved.code);
    }

    return resolved.text;
  }

  function getStatusBadge() {
    const el = resolveBadgeEl();
    if (el && typeof el.textContent === "string" && el.textContent.trim()) {
      return el.textContent.trim();
    }
    return computeStatusBadge().text;
  }

  function setSimulating(flag) {
    state.isSimulating = Boolean(flag);
    return updateStatusBadge();
  }

  function isSimulating() {
    return Boolean(state.isSimulating);
  }

  function acquireScratch(count) {
    if (scratch.x.length < count) {
      scratch.x = new Float32Array(count);
      scratch.y = new Float32Array(count);
      scratch.magnitude = new Float32Array(count);
      scratch.altitude = new Float32Array(count);
      scratch.radius = new Float32Array(count);
      scratch.alpha = new Float32Array(count);
    }
    return scratch;
  }

  function acquirePassScratch(count) {
    if (passScratch.x.length < count) {
      passScratch.x = new Float32Array(count);
      passScratch.y = new Float32Array(count);
      passScratch.timeMs = new Float64Array(count);
    }
    return passScratch;
  }

  function getPalette() {
    if (!cachedPalette) {
      cachedPalette = readPalette(doc, win);
    }
    return cachedPalette;
  }

  function invalidatePalette() {
    cachedPalette = null;
    markDirty();
  }

  function markDirty() {
    if (state.destroyed) return;
    cachedPalette = null;
    state.dirty = true;
    scheduleFrame();
  }

  function scheduleFrame() {
    if (state.destroyed || state.frameId !== null || doc?.hidden === true) return;
    state.frameId = win.requestAnimationFrame(onFrame);
  }

  function onFrame() {
    state.frameId = null;
    if (state.destroyed || !state.dirty) return;
    state.dirty = false;
    render();
  }

  function ensureCatalog() {
    if (state.catalogStatus === "ready" || state.catalogStatus === "loading") return;
    const now = Date.now();
    if (state.lastCatalogAttemptMs && now - state.lastCatalogAttemptMs < CATALOG_RETRY_MS) return;
    state.lastCatalogAttemptMs = now;
    state.catalogStatus = "loading";
    markDirty();
    fetch(new URL("../data/stars.json", import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error(`Star catalog HTTP ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        if (state.destroyed) return;
        state.catalog = parseCatalog(payload);
        state.catalogStatus = "ready";
        state.astroDirty = true;
        relinkConstellations();
        markDirty();
      })
      .catch(() => {
        if (state.destroyed) return;
        state.catalogStatus = "error";
        markDirty();
      });
  }

  function ensureDsos() {
    if (state.dsoStatus === "ready" || state.dsoStatus === "loading") return;
    state.dsoStatus = "loading";
    fetch(new URL("../data/dsos.json", import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error(`DSO catalog HTTP ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        if (state.destroyed) return;
        const rows = payload && Array.isArray(payload.objects) ? payload.objects : [];
        state.dsoCatalog = rows.filter(
          (row) => row && typeof row.id === "string" && Number.isFinite(row.ra) && Number.isFinite(row.dec)
        );
        state.dsoStatus = "ready";
        markDirty();
      })
      .catch(() => {
        if (state.destroyed) return;
        state.dsoStatus = "error";
      });
  }

  function ensureConstellations() {
    if (state.constellationStatus === "ready" || state.constellationStatus === "loading") return;
    const now = Date.now();
    if (state.lastConstellationAttemptMs && now - state.lastConstellationAttemptMs < CATALOG_RETRY_MS) return;
    state.lastConstellationAttemptMs = now;
    state.constellationStatus = "loading";
    fetch(new URL("../data/constellations.json", import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error(`Constellation data HTTP ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        if (state.destroyed) return;
        state.constellationData = payload;
        state.constellationStatus = "ready";
        relinkConstellations();
        markDirty();
      })
      .catch(() => {
        if (state.destroyed) return;
        state.constellationStatus = "error";
      });
  }

  function relinkConstellations() {
    state.constellationLinks =
      state.catalog && state.constellationData
        ? linkConstellationStars(state.catalog, state.constellationData)
        : null;
    if (state.constellationLinks && state.catalog) {
      const map = new Map();
      for (const group of state.constellationLinks.groups) {
        for (const index of group.indices) {
          if (!map.has(index)) map.set(index, group.name);
        }
      }
      state.starConstellations = map;
    } else {
      state.starConstellations = null;
    }
  }

  function recomputeAstro() {
    const catalog = state.catalog;
    let combined = null;
    if (state.observer) {
      const time = MakeTime(new Date(state.timeMs));
      combined = CombineRotation(
        Rotation_EQJ_EQD(time),
        Rotation_EQD_HOR(time, state.observer)
      ).rot;
    }
    if (catalog && combined) {
      const { rightAscensions, declinations, azimuths, altitudes, unitX, unitY } = catalog;
      for (let i = 0; i < catalog.count; i++) {
        const horizontal = rotateEquatorialToHorizontal(
          combined,
          rightAscensions[i],
          declinations[i]
        );
        const az = horizontal.azimuth;
        const alt = horizontal.altitude;
        azimuths[i] = az;
        altitudes[i] = alt;
        const normR = (QUARTER_TURN_DEG - alt) / QUARTER_TURN_DEG;
        const azRad = az * DEG2RAD;
        unitX[i] = normR * Math.sin(azRad);
        unitY[i] = -normR * Math.cos(azRad);
      }
    }
    if (state.radiant && combined) {
      state.radiantHorizontal = rotateEquatorialToHorizontal(
        combined,
        state.radiant.raDeg,
        state.radiant.decDeg
      );
    } else {
      state.radiantHorizontal = null;
    }
    recomputeBodies();
    state.astroDirty = false;
  }

  function recomputeBodies() {
    if (!state.observer) {
      state.bodies = [];
      return;
    }
    const date = new Date(state.timeMs);
    try {
      const snapshot = [];
      for (const name of SUPPORTED_BODIES) {
        if (name === "Moon") {
          const moon = getMoonData(date, state.observer);
          snapshot.push({
            name,
            azimuth: moon.azimuth,
            altitude: moon.altitude,
            magnitude: moon.visualMagnitude,
            elongationDeg: moon.phaseAngleDegrees,
            rightAscension: moon.rightAscension,
            declination: moon.declination
          });
        } else {
          const position = getBodyPosition(name, date, state.observer);
          snapshot.push({
            name,
            azimuth: position.azimuth,
            altitude: position.altitude,
            magnitude: position.visualMagnitude,
            elongationDeg: null,
            rightAscension: position.rightAscension,
            declination: position.declination
          });
        }
      }
      state.bodies = snapshot;
    } catch {
      state.bodies = [];
    }
  }

  function syncSize() {
    if (state.destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const pixelRatio = clamp(win.devicePixelRatio || 1, 1, MAX_DEVICE_PIXEL_RATIO);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    const backingWidth = Math.max(1, Math.round(width * pixelRatio));
    const backingHeight = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }
    layout.cssWidth = width;
    layout.cssHeight = height;
    layout.pixelRatio = pixelRatio;
    markDirty();
  }

  function resolveLayout(palette) {
    const centerX = layout.cssWidth / 2;
    const centerY = layout.cssHeight / 2;
    const margin = clamp(
      Math.min(layout.cssWidth, layout.cssHeight) * HORIZON_MARGIN_RATIO,
      MIN_HORIZON_MARGIN_PX,
      MAX_HORIZON_MARGIN_PX
    );
    const rawRadius = Math.min(layout.cssWidth, layout.cssHeight) / 2 - margin;
    layout.centerX = centerX;
    layout.centerY = centerY;
    layout.radius = Math.max(rawRadius, 8);
    layout.laidOut = rawRadius > 8;
    return { cx: centerX, cy: centerY, radius: layout.radius, margin, palette };
  }

  function drawBackdrop(view) {
    const { cx, cy, radius, palette } = view;
    const voidRgb = parseHexColor(palette.void, [8, 10, 16]);
    const cardRgb = parseHexColor(palette.card, [16, 20, 30]);
    const sunBody = state.bodies.find((b) => b && b.body === "Sun");
    const sunAlt = sunBody && Number.isFinite(sunBody.altitude) ? sunBody.altitude : -25;
    const isScotopic = Boolean(doc?.body?.classList?.contains?.("scotopic-mode"));
    let centerRgb = cardRgb;
    let edgeRgb = voidRgb;
    if (!isScotopic && sunAlt > -18) {
      const t = clamp((sunAlt + 18) / 28, 0, 1);
      centerRgb = [
        Math.round(cardRgb[0] + (52 - cardRgb[0]) * t),
        Math.round(cardRgb[1] + (88 - cardRgb[1]) * t),
        Math.round(cardRgb[2] + (132 - cardRgb[2]) * t)
      ];
      edgeRgb = [
        Math.round(voidRgb[0] + (28 - voidRgb[0]) * t),
        Math.round(voidRgb[1] + (44 - voidRgb[1]) * t),
        Math.round(voidRgb[2] + (74 - voidRgb[2]) * t)
      ];
    }
    const gradient = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius);
    gradient.addColorStop(0, rgba(centerRgb, 0.92));
    gradient.addColorStop(0.65, rgba(edgeRgb, 0.96));
    gradient.addColorStop(1, rgba(edgeRgb, 1));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawGreatCircle(view, rotMatrix, color, lineWidth, alpha, dash = null, widthEnvelope = false) {
    const { cx, cy, radius } = view;
    const steps = 72;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = alpha;
    if (dash && typeof ctx.setLineDash === "function") ctx.setLineDash(dash);
    ctx.beginPath();
    let drawing = false;
    const time = MakeTime(new Date(state.timeMs));
    for (let i = 0; i <= steps; i++) {
      const lonDeg = (i / steps) * FULL_TURN_DEG;
      const vec = VectorFromSphere({ lat: 0, lon: lonDeg, dist: 1 }, time);
      const hor = HorizonFromVector(RotateVector(rotMatrix, vec), null);
      if (hor.lat < -2) {
        drawing = false;
        continue;
      }
      const pt = projectHorizontal(hor.azimuth, Math.max(0, hor.lat), cx, cy, radius, state.headingDeg);
      if (!drawing) {
        ctx.moveTo(pt.x, pt.y);
        drawing = true;
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    ctx.stroke();
    if (widthEnvelope && typeof ctx.setLineDash === "function") {
      ctx.setLineDash([]);
      ctx.globalAlpha = alpha * 0.45;
      ctx.lineWidth = lineWidth * 1.9;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMilkyWayAndEcliptic(view) {
    if (!state.observer) return;
    const { palette } = view;
    const time = MakeTime(new Date(state.timeMs));
    const isScotopic = Boolean(doc?.body?.classList?.contains?.("scotopic-mode"));
    try {
      const galToHor = CombineRotation(Rotation_GAL_EQJ(), Rotation_EQJ_HOR(time, state.observer));
      const mwColor = isScotopic ? rgba(palette.mutedRgb, 0.35) : "rgba(180, 200, 240, 0.22)";
      drawGreatCircle(view, galToHor, mwColor, Math.max(12, view.radius * 0.085), 0.28, null, true);
    } catch {
    }
    try {
      const eclToHor = Rotation_ECL_HOR(time, state.observer);
      const eclColor = isScotopic ? palette.gold : "rgba(245, 198, 92, 0.42)";
      drawGreatCircle(view, eclToHor, eclColor, 1, 0.55, [4, 5], false);
    } catch {
    }
  }

  function drawDsos(view) {
    if (!state.observer || !Array.isArray(state.dsoCatalog) || !state.dsoCatalog.length) return;
    const { cx, cy, radius, palette } = view;
    const time = MakeTime(new Date(state.timeMs));
    const eqjToHor = Rotation_EQJ_HOR(time, state.observer);
    const invZoom = 1 / Math.max(1, state.zoom);
    ctx.save();
    ctx.strokeStyle = rgba(palette.auroraCyanRgb, 0.72);
    ctx.fillStyle = rgba(palette.auroraCyanRgb, 0.78);
    ctx.lineWidth = 1.1 * invZoom;
    ctx.font = `500 ${Math.max(8, 9 * invZoom)}px ${FONT_TELEMETRY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const dso of state.dsoCatalog) {
      const vec = VectorFromSphere({ lat: dso.dec, lon: dso.ra * 15, dist: 1 }, time);
      const hor = HorizonFromVector(RotateVector(eqjToHor, vec), null);
      if (hor.lat <= 1) continue;
      const pt = projectHorizontal(hor.azimuth, hor.lat, cx, cy, radius, state.headingDeg);
      const r = (dso.mag <= 4 ? 4.2 : 3.2) * invZoom;
      ctx.beginPath();
      if (dso.type === "galaxy") {
        if (typeof ctx.ellipse === "function") {
          ctx.ellipse(pt.x, pt.y, r * 1.45, r * 0.7, -0.45, 0, Math.PI * 2);
        } else {
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        }
        ctx.stroke();
      } else if (dso.type === "globular") {
        ctx.moveTo(pt.x, pt.y - r);
        ctx.lineTo(pt.x + r, pt.y);
        ctx.lineTo(pt.x, pt.y + r);
        ctx.lineTo(pt.x - r, pt.y);
        ctx.closePath();
        ctx.stroke();
      } else if (dso.type === "nebula") {
        ctx.rect(pt.x - r, pt.y - r, r * 2, r * 2);
        ctx.stroke();
      } else {
        if (typeof ctx.setLineDash === "function") ctx.setLineDash([2, 2]);
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.stroke();
        if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);
      }
      if (state.zoom >= 1.35 || dso.mag <= 3.8) {
        ctx.fillText(dso.id, pt.x + r + 3 * invZoom, pt.y);
      }
    }
    ctx.restore();
  }

  function clipToHorizon(view, draw) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(view.cx, view.cy, view.radius, 0, Math.PI * 2);
    ctx.clip();
    draw();
    ctx.restore();
  }

  function drawAltitudeRings(view) {
    const { cx, cy, radius, palette } = view;
    ctx.strokeStyle = palette.borderSubtle;
    ctx.lineWidth = 1;
    for (const altitude of ALTITUDE_RING_DEGREES) {
      const ringRadius = radius * ((QUARTER_TURN_DEG - altitude) / QUARTER_TURN_DEG);
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawZenithMarker(view) {
    const { cx, cy, palette } = view;
    ctx.strokeStyle = palette.textFaint;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy);
    ctx.lineTo(cx + 6, cy);
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx, cy + 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawAzimuthTicks(view) {
    const { cx, cy, radius, palette } = view;
    for (let azimuth = 0; azimuth < FULL_TURN_DEG; azimuth += AZIMUTH_TICK_STEP_DEG) {
      const screenAngle = (azimuth - state.headingDeg) * DEG2RAD;
      const sinAngle = Math.sin(screenAngle);
      const cosAngle = -Math.cos(screenAngle);
      const primary = azimuth % 90 === 0;
      const tickLength = primary ? 14 : 8;
      const inner = radius - tickLength;
      ctx.strokeStyle = primary ? palette.textMuted : palette.textFaint;
      ctx.globalAlpha = primary ? 0.95 : 0.7;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + inner * sinAngle, cy + inner * cosAngle);
      ctx.lineTo(cx + radius * sinAngle, cy + radius * cosAngle);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawStars(view) {
    const catalog = state.catalog;
    if (!catalog || !state.observer) return;
    const { cx, cy, radius, palette } = view;
    const { altitudes, magnitudes, unitX, unitY, radii, alphas } = catalog;
    const scratch = acquireScratch(catalog.count);
    let visible = 0;
    const headingRad = state.headingDeg * DEG2RAD;
    const cosH = Math.cos(headingRad);
    const sinH = Math.sin(headingRad);
    const rCosH = radius * cosH;
    const rSinH = radius * sinH;
    const maxDistSq = (radius + 2) * (radius + 2);

    for (let i = 0; i < catalog.count; i++) {
      const altitude = altitudes[i];
      if (altitude < STAR_FADE_END_ALT_DEG) continue;
      const ux = unitX[i];
      const uy = unitY[i];
      const px = ux * rCosH + uy * rSinH;
      const py = uy * rCosH - ux * rSinH;
      if (px * px + py * py > maxDistSq) continue;
      scratch.x[visible] = cx + px;
      scratch.y[visible] = cy + py;
      scratch.magnitude[visible] = magnitudes[i];
      scratch.altitude[visible] = altitude;
      scratch.radius[visible] = radii[i];
      scratch.alpha[visible] = alphas[i];
      visible++;
    }

    ctx.fillStyle = palette.gold;
    ctx.globalAlpha = 0.15;
    ctx.beginPath();
    let hasHalos = false;
    for (let i = 0; i < visible; i++) {
      if (scratch.magnitude[i] >= HALO_MAGNITUDE_LIMIT) continue;
      const hr = scratch.radius[i] * 3.1;
      ctx.moveTo(scratch.x[i] + hr, scratch.y[i]);
      ctx.arc(scratch.x[i], scratch.y[i], hr, 0, Math.PI * 2);
      hasHalos = true;
    }
    if (hasHalos) ctx.fill();

    ctx.fillStyle = palette.textPrimary;
    const fadeSpan = STAR_FADE_START_ALT_DEG - STAR_FADE_END_ALT_DEG;
    for (let i = 0; i < visible; i++) {
      const alt = scratch.altitude[i];
      const fade = alt >= STAR_FADE_START_ALT_DEG
        ? 1
        : alt <= STAR_FADE_END_ALT_DEG
          ? 0
          : (alt - STAR_FADE_END_ALT_DEG) / fadeSpan;
      ctx.globalAlpha = scratch.alpha[i] * (0.55 + 0.45 * fade);
      fillCircle(ctx, scratch.x[i], scratch.y[i], scratch.radius[i]);
    }
    ctx.globalAlpha = 1;
  }

  const PLANET_COLOR_KEYS = {
    Mercury: "faintRgb",
    Venus: "primaryRgb",
    Mars: "orangeRgb",
    Jupiter: "goldRgb",
    Saturn: "amberRgb"
  };

  function findSnapshotBody(name) {
    for (const body of state.bodies) {
      if (body.name === name) return body;
    }
    return null;
  }

  function starDisplayName(index) {
    const catalog = state.catalog;
    if (!catalog) return "";
    const proper = catalog.names[index];
    if (proper) return proper;
    const bayer = catalog.bayers[index];
    if (bayer) return bayer;
    return `HR ${catalog.ids[index]}`;
  }

  function glyphRadius(body) {
    if (body.name === "Moon") return MOON_DISC_RADIUS_PX;
    if (body.name === "Sun") return SUN_CORE_RADIUS_PX;
    return clamp(starRadius(body.magnitude), PLANET_MIN_RADIUS_PX, PLANET_MAX_RADIUS_PX);
  }

  function drawSun(view, point) {
    const { palette } = view;
    const coronaRadius = SUN_CORE_RADIUS_PX * SUN_CORONA_RADIUS_RATIO;
    const corona = ctx.createRadialGradient(
      point.x,
      point.y,
      SUN_CORE_RADIUS_PX * 0.4,
      point.x,
      point.y,
      coronaRadius
    );
    corona.addColorStop(0, rgba(palette.goldRgb, 0.38));
    corona.addColorStop(1, rgba(palette.goldRgb, 0));
    ctx.fillStyle = corona;
    fillCircle(ctx, point.x, point.y, coronaRadius);
    ctx.fillStyle = palette.gold;
    fillCircle(ctx, point.x, point.y, SUN_CORE_RADIUS_PX);
  }

  function drawMoon(view, point, body) {
    const { palette } = view;
    const radiusPx = MOON_DISC_RADIUS_PX;
    const elongation = Number.isFinite(body.elongationDeg)
      ? ((body.elongationDeg % FULL_TURN_DEG) + FULL_TURN_DEG) % FULL_TURN_DEG
      : 0;
    const elongationRad = elongation * DEG2RAD;
    const terminatorRx = radiusPx * Math.abs(Math.cos(elongationRad));
    ctx.fillStyle = rgba(palette.faintRgb, MOON_GHOST_ALPHA);
    fillCircle(ctx, point.x, point.y, radiusPx);
    let tilt = 0;
    const sun = findSnapshotBody("Sun");
    if (sun) {
      const limb = brightLimbUnitVector(body.azimuth, body.altitude, sun.azimuth, sun.altitude);
      if (limb) {
        const probe = offsetHorizontal(
          body.azimuth,
          body.altitude,
          limb.x,
          limb.y,
          limb.z,
          BRIGHT_LIMB_PROBE_DEG * DEG2RAD
        );
        const probePoint = projectHorizontal(
          probe.azimuth,
          probe.altitude,
          view.cx,
          view.cy,
          view.radius,
          state.headingDeg
        );
        const dirX = probePoint.x - point.x;
        const dirY = probePoint.y - point.y;
        if (dirX * dirX + dirY * dirY > 1e-6) tilt = Math.atan2(dirY, dirX);
      }
    }
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(tilt);
    ctx.beginPath();
    ctx.arc(0, 0, radiusPx, -Math.PI / 2, Math.PI / 2, false);
    ctx.ellipse(0, 0, terminatorRx, radiusPx, 0, Math.PI / 2, -Math.PI / 2, Math.cos(elongationRad) >= 0);
    ctx.closePath();
    ctx.fillStyle = palette.gold;
    ctx.fill();
    ctx.restore();
  }

  function drawPlanet(view, point, body) {
    const { palette } = view;
    const rgb = palette[PLANET_COLOR_KEYS[body.name]] || palette.primaryRgb;
    const color = rgba(rgb, 1);
    const radiusPx = clamp(starRadius(body.magnitude), PLANET_MIN_RADIUS_PX, PLANET_MAX_RADIUS_PX);
    if (body.magnitude <= PLANET_GLOW_MAGNITUDE_LIMIT) {
      ctx.globalAlpha = PLANET_HALO_ALPHA;
      ctx.fillStyle = color;
      fillCircle(ctx, point.x, point.y, radiusPx * 2.6);
      ctx.globalAlpha = 1;
    }
    if (body.name === "Saturn") {
      const halfLength = radiusPx * SATURN_RING_LENGTH_RATIO;
      const tiltX = Math.cos(SATURN_RING_TILT_RAD) * halfLength;
      const tiltY = Math.sin(SATURN_RING_TILT_RAD) * halfLength;
      ctx.strokeStyle = rgba(palette.amberRgb, 0.85);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(point.x - tiltX, point.y - tiltY);
      ctx.lineTo(point.x + tiltX, point.y + tiltY);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    fillCircle(ctx, point.x, point.y, radiusPx);
  }

  function drawBodies(view) {
    if (!state.observer || !state.bodies.length) return;
    const { cx, cy, radius } = view;
    for (const body of state.bodies) {
      if (body.altitude <= STAR_FADE_END_ALT_DEG) continue;
      const point = projectHorizontal(body.azimuth, body.altitude, cx, cy, radius, state.headingDeg);
      const dx = point.x - cx;
      const dy = point.y - cy;
      if (dx * dx + dy * dy > (radius + 6) * (radius + 6)) continue;
      if (body.name === "Sun") drawSun(view, point);
      else if (body.name === "Moon") drawMoon(view, point, body);
      else drawPlanet(view, point, body);
    }
  }

  function drawRadiant(view) {
    const radiant = state.radiant;
    const horizontal = state.radiantHorizontal;
    if (!radiant || !horizontal || !state.observer) return;
    if (horizontal.altitude <= STAR_FADE_END_ALT_DEG) return;
    const { cx, cy, radius, palette } = view;
    const point = projectHorizontal(
      horizontal.azimuth,
      horizontal.altitude,
      cx,
      cy,
      radius,
      state.headingDeg
    );
    ctx.strokeStyle = rgba(palette.orangeRgb, 0.9);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let arm = 0; arm < RADIANT_BURST_ARM_COUNT; arm++) {
      const angle = (arm / RADIANT_BURST_ARM_COUNT) * Math.PI * 2 + Math.PI / RADIANT_BURST_ARM_COUNT;
      const outer = arm % 2 === 0 ? RADIANT_BURST_LONG_ARM_PX : RADIANT_BURST_SHORT_ARM_PX;
      ctx.moveTo(
        point.x + Math.cos(angle) * RADIANT_BURST_INNER_PX,
        point.y + Math.sin(angle) * RADIANT_BURST_INNER_PX
      );
      ctx.lineTo(
        point.x + Math.cos(angle) * outer,
        point.y + Math.sin(angle) * outer
      );
    }
    ctx.stroke();
    ctx.fillStyle = rgba(palette.orangeRgb, 1);
    fillCircle(ctx, point.x, point.y, RADIANT_CORE_RADIUS_PX);
    ctx.font = `600 10px ${FONT_TELEMETRY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = rgba(palette.orangeRgb, RADIANT_LABEL_ALPHA);
    ctx.fillText(
      `${radiant.name.toUpperCase()} RADIANT`,
      point.x,
      point.y + RADIANT_BURST_LONG_ARM_PX + RADIANT_LABEL_GAP_PX
    );
  }

  function drawPassTrack(view) {
    const track = state.passTrack;
    if (!track || !layout.laidOut) return;
    const { cx, cy, radius } = view;
    const scratch = acquirePassScratch(track.length);
    let projectedCount = 0;
    let peakIndex = -1;
    let peakAltitude = -Infinity;
    for (let i = 0; i < track.length; i++) {
      const point = track[i];
      if (point.altitude <= STAR_FADE_END_ALT_DEG) continue;
      const p = projectHorizontal(point.azimuth, point.altitude, cx, cy, radius, state.headingDeg);
      scratch.x[projectedCount] = p.x;
      scratch.y[projectedCount] = p.y;
      scratch.timeMs[projectedCount] = point.timeMs;
      if (point.altitude > peakAltitude) {
        peakAltitude = point.altitude;
        peakIndex = projectedCount;
      }
      projectedCount++;
    }
    if (projectedCount < 2) return;
    const cyan = view.palette.orbitCyanRgb;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(scratch.x[0], scratch.y[0]);
    for (let i = 1; i < projectedCount; i++) {
      ctx.lineTo(scratch.x[i], scratch.y[i]);
    }
    ctx.strokeStyle = rgba(cyan, PASS_ARC_GLOW_ALPHA);
    ctx.lineWidth = PASS_ARC_GLOW_WIDTH_PX;
    ctx.stroke();
    ctx.strokeStyle = rgba(cyan, PASS_ARC_ALPHA);
    ctx.lineWidth = PASS_ARC_CORE_WIDTH_PX;
    ctx.stroke();
    ctx.fillStyle = rgba(cyan, PASS_ARC_ALPHA);
    fillCircle(ctx, scratch.x[0], scratch.y[0], PASS_ENDPOINT_RADIUS_PX);
    const lastIndex = projectedCount - 1;
    fillCircle(ctx, scratch.x[lastIndex], scratch.y[lastIndex], PASS_ENDPOINT_RADIUS_PX);
    let checkpointMs = scratch.timeMs[0] + PASS_CHECKPOINT_STEP_MS;
    for (let i = 1; i < lastIndex; i++) {
      if (scratch.timeMs[i] >= checkpointMs) {
        fillCircle(ctx, scratch.x[i], scratch.y[i], PASS_DOT_RADIUS_PX);
        while (checkpointMs <= scratch.timeMs[i]) checkpointMs += PASS_CHECKPOINT_STEP_MS;
      }
    }
    if (peakIndex > 0 && peakIndex < lastIndex) {
      ctx.strokeStyle = rgba(cyan, PASS_ARC_ALPHA);
      ctx.lineWidth = PASS_PEAK_RING_WIDTH_PX;
      ctx.beginPath();
      ctx.arc(
        scratch.x[peakIndex],
        scratch.y[peakIndex],
        PASS_PEAK_RING_RADIUS_PX,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
  }

  function drawBodyLabels(view) {
    if (!state.observer || !state.bodies.length) return;
    const { cx, cy, radius, palette } = view;
    ctx.font = `600 10px ${FONT_TELEMETRY}`;
    ctx.fillStyle = rgba(palette.primaryRgb, BODY_LABEL_ALPHA);
    ctx.textBaseline = "middle";
    for (const body of state.bodies) {
      if (body.altitude <= STAR_FADE_END_ALT_DEG) continue;
      const point = projectHorizontal(body.azimuth, body.altitude, cx, cy, radius, state.headingDeg);
      const dx = point.x - cx;
      const dy = point.y - cy;
      if (dx * dx + dy * dy > (radius - 6) * (radius - 6)) continue;
      const gap = glyphRadius(body) + BODY_LABEL_GAP_PX;
      if (point.x <= cx) {
        ctx.textAlign = "left";
        ctx.fillText(body.name.toUpperCase(), point.x + gap, point.y);
      } else {
        ctx.textAlign = "right";
        ctx.fillText(body.name.toUpperCase(), point.x - gap, point.y);
      }
    }
  }

  function drawConstellationLayer(view) {
    if (!state.observer) return;
    const links = state.constellationLinks;
    const catalog = state.catalog;
    if (!links || !catalog || !links.groups.length) return;
    const { cx, cy, radius, palette } = view;
    const { altitudes, unitX, unitY } = catalog;
    const limitSq = (radius + 2) * (radius + 2);
    const headingRad = state.headingDeg * DEG2RAD;
    const cosH = Math.cos(headingRad);
    const sinH = Math.sin(headingRad);
    const rCosH = radius * cosH;
    const rSinH = radius * sinH;

    ctx.strokeStyle = rgba(palette.faintRgb, CONSTELLATION_LINE_ALPHA);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const group of links.groups) {
      const indices = group.indices;
      let sumX = 0;
      let sumY = 0;
      let anchors = 0;
      for (let p = 0; p < indices.length; p += 2) {
        const indexA = indices[p];
        const indexB = indices[p + 1];
        const altitudeA = altitudes[indexA];
        const altitudeB = altitudes[indexB];
        if (altitudeA <= STAR_FADE_END_ALT_DEG || altitudeB <= STAR_FADE_END_ALT_DEG) continue;
        const uxA = unitX[indexA];
        const uyA = unitY[indexA];
        const pxA = uxA * rCosH + uyA * rSinH;
        const pyA = uyA * rCosH - uxA * rSinH;
        const uxB = unitX[indexB];
        const uyB = unitY[indexB];
        const pxB = uxB * rCosH + uyB * rSinH;
        const pyB = uyB * rCosH - uxB * rSinH;
        if (pxA * pxA + pyA * pyA > limitSq && pxB * pxB + pyB * pyB > limitSq) continue;
        const xA = cx + pxA;
        const yA = cy + pyA;
        const xB = cx + pxB;
        const yB = cy + pyB;
        ctx.moveTo(xA, yA);
        ctx.lineTo(xB, yB);
        sumX += xA + xB;
        sumY += yA + yB;
        anchors += 2;
      }
      group.centroidX = anchors ? sumX / anchors : 0;
      group.centroidY = anchors ? sumY / anchors : 0;
      group.anchorCount = anchors;
    }
    ctx.stroke();

    ctx.font = `500 ${CONSTELLATION_FONT_SIZE_PX}px ${FONT_TELEMETRY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = rgba(palette.faintRgb, CONSTELLATION_NAME_ALPHA);
    const supportsLetterSpacing = "letterSpacing" in ctx;
    if (supportsLetterSpacing) ctx.letterSpacing = "1px";
    const innerLimitSq = (radius - 10) * (radius - 10);
    for (const group of links.groups) {
      if (!group.anchorCount) continue;
      const dx = group.centroidX - cx;
      const dy = group.centroidY - cy;
      if (dx * dx + dy * dy > innerLimitSq) continue;
      ctx.fillText(group.name, group.centroidX, group.centroidY);
    }
    if (supportsLetterSpacing) ctx.letterSpacing = "0px";
  }

  function nowMs() {
    return typeof win.performance?.now === "function" ? win.performance.now() : Date.now();
  }

  function resolveSelectionCore(selection) {
    if (!selection) return null;
    if (selection.kind === "body") {
      const body = findSnapshotBody(selection.name);
      if (!body) return null;
      const kindTag =
        body.name === "Sun" ? "SUN" : body.name === "Moon" ? "MOON" : "PLANET";
      return {
        kind: "body",
        kindTag,
        name: body.name,
        displayName: body.name,
        azimuth: body.azimuth,
        altitude: body.altitude,
        magnitude: body.magnitude,
        rightAscension: Number.isFinite(body.rightAscension) ? body.rightAscension : null,
        declination: Number.isFinite(body.declination) ? body.declination : null
      };
    }
    if (selection.kind === "star") {
      const catalog = state.catalog;
      if (!catalog || !Number.isInteger(selection.index) || selection.index < 0 || selection.index >= catalog.count) {
        return null;
      }
      const index = selection.index;
      return {
        kind: "star",
        kindTag: "STAR",
        index,
        name: `HR ${catalog.ids[index]}`,
        displayName: starDisplayName(index),
        azimuth: catalog.azimuths[index],
        altitude: catalog.altitudes[index],
        magnitude: catalog.magnitudes[index],
        rightAscension: catalog.rightAscensions[index] / 15,
        declination: catalog.declinations[index]
      };
    }
    return null;
  }

  function resolveConstellation(core) {
    if (!core || !Number.isFinite(core.rightAscension) || !Number.isFinite(core.declination)) return null;
    if (core.kind === "body") {
      try {
        return getZodiacalConstellation(core.rightAscension, core.declination);
      } catch {
        return null;
      }
    }
    return state.starConstellations?.get(core.index) || null;
  }

  function resolveRiseSet(core) {
    if (!core || !state.observer) return { rise: null, set: null };
    try {
      if (core.kind === "body") {
        return getBodyRiseSet(core.name, new Date(state.timeMs), state.observer);
      }
      const catalog = state.catalog;
      const index = core.index;
      return getStarRiseSet(
        catalog.rightAscensions[index] / 15,
        catalog.declinations[index],
        new Date(state.timeMs),
        state.observer
      );
    } catch {
      return { rise: null, set: null };
    }
  }

  function buildTargetDetail() {
    const core = resolveSelectionCore(state.selection);
    if (!core) return null;
    const riseSet = resolveRiseSet(core);
    return {
      ...core,
      constellation: resolveConstellation(core),
      rise: riseSet.rise instanceof Date ? riseSet.rise : null,
      set: riseSet.set instanceof Date ? riseSet.set : null,
      timeMs: state.timeMs
    };
  }

  function hitTest(x, y) {
    if (!layout.laidOut || !state.observer) return null;
    if (state.astroDirty) recomputeAstro();
    const cx = layout.centerX;
    const cy = layout.centerY;
    const radius = layout.radius;
    const headingRad = state.headingDeg * DEG2RAD;
    const cosH = Math.cos(headingRad);
    const sinH = Math.sin(headingRad);
    const rCosH = radius * cosH;
    const rSinH = radius * sinH;
    const maxCenterDistSq = (radius + 2) * (radius + 2);
    const tapRadiusSq = TAP_PROXIMITY_RADIUS_PX * TAP_PROXIMITY_RADIUS_PX;

    let bestStar = null;
    let bestStarDistSq = Infinity;
    const catalog = state.catalog;
    if (catalog) {
      const { altitudes, unitX, unitY, magnitudes } = catalog;
      for (let i = 0; i < catalog.count; i++) {
        const altitude = altitudes[i];
        if (altitude <= STAR_FADE_END_ALT_DEG) continue;
        const px = unitX[i] * rCosH + unitY[i] * rSinH;
        const py = unitY[i] * rCosH - unitX[i] * rSinH;
        if (px * px + py * py > maxCenterDistSq) continue;
        const starX = cx + px;
        const starY = cy + py;
        const dx = starX - x;
        const dy = starY - y;
        const distSq = dx * dx + dy * dy;
        if (distSq > tapRadiusSq) continue;
        const mag = magnitudes[i];
        if (!bestStar || mag < bestStar.magnitude || (mag === bestStar.magnitude && distSq < bestStarDistSq)) {
          bestStar = {
            kind: "star",
            index: i,
            x: starX,
            y: starY,
            magnitude: mag
          };
          bestStarDistSq = distSq;
        }
      }
    }

    let bestBody = null;
    let bestBodyDistSq = Infinity;
    const bodyMaxCenterSq = (radius + 6) * (radius + 6);
    for (const body of state.bodies) {
      if (body.altitude <= STAR_FADE_END_ALT_DEG) continue;
      const point = projectHorizontal(body.azimuth, body.altitude, cx, cy, radius, state.headingDeg);
      const dxCenter = point.x - cx;
      const dyCenter = point.y - cy;
      if (dxCenter * dxCenter + dyCenter * dyCenter > bodyMaxCenterSq) continue;
      const dx = point.x - x;
      const dy = point.y - y;
      const distSq = dx * dx + dy * dy;
      if (distSq > tapRadiusSq) continue;
      if (!bestBody || body.magnitude < bestBody.magnitude || (body.magnitude === bestBody.magnitude && distSq < bestBodyDistSq)) {
        bestBody = {
          kind: "body",
          name: body.name,
          x: point.x,
          y: point.y,
          magnitude: body.magnitude
        };
        bestBodyDistSq = distSq;
      }
    }

    if (bestStar && bestBody) {
      if (bestBody.magnitude < bestStar.magnitude || (bestBody.magnitude === bestStar.magnitude && bestBodyDistSq < bestStarDistSq)) {
        return bestBody;
      }
      return bestStar;
    }
    return bestBody || bestStar || null;
  }

  function selectionScreenPoint(selection) {
    const core = resolveSelectionCore(selection);
    if (!core) return null;
    return projectHorizontal(
      core.azimuth,
      core.altitude,
      layout.centerX,
      layout.centerY,
      layout.radius,
      state.headingDeg
    );
  }

  function applySelection(candidate) {
    const previousPoint = state.selection ? selectionScreenPoint(state.selection) : null;
    state.selection = candidate.kind === "body"
      ? { kind: "body", name: candidate.name }
      : { kind: "star", index: candidate.index };
    const target = selectionScreenPoint(state.selection);
    if (target) {
      state.reticle.active = true;
      state.reticle.startMs = nowMs();
      state.reticle.fromX = previousPoint ? previousPoint.x : target.x;
      state.reticle.fromY = previousPoint ? previousPoint.y : target.y;
    }
    markDirty();
  }

  function selectBody(name) {
    if (typeof name !== "string" || !state.observer) return false;
    if (state.astroDirty) recomputeAstro();
    const requested = String(name).trim().toLowerCase();
    const body = state.bodies.find((entry) => entry.name.toLowerCase() === requested);
    if (!body || body.altitude <= STAR_FADE_END_ALT_DEG) return false;
    applySelection({ kind: "body", name: body.name });
    const detail = buildTargetDetail();
    if (detail && typeof hooks.onTargetSelect === "function") hooks.onTargetSelect(detail);
    return true;
  }

  function clearSelection(notify = true) {
    const had = Boolean(state.selection);
    state.selection = null;
    state.reticle.active = false;
    if (had) markDirty();
    if (notify && typeof hooks.onTargetClear === "function") hooks.onTargetClear();
  }

  function getSelection() {
    return state.selection ? buildTargetDetail() : null;
  }

  function handleTap(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const rawY = clientY - rect.top;
    const zoom = Math.max(1, state.zoom);
    const x = layout.centerX + (rawX - layout.centerX) / zoom;
    const y = layout.centerY + (rawY - layout.centerY) / zoom;
    const hit = hitTest(x, y);
    if (!hit) {
      clearSelection();
      return;
    }
    applySelection(hit);
    const detail = buildTargetDetail();
    if (detail && typeof hooks.onTargetSelect === "function") hooks.onTargetSelect(detail);
  }

  function strokeCornerBrackets(x, y, half, arm) {
    ctx.beginPath();
    for (const [signX, signY] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const cornerX = x + signX * half;
      const cornerY = y + signY * half;
      ctx.moveTo(cornerX - signX * arm, cornerY);
      ctx.lineTo(cornerX, cornerY);
      ctx.lineTo(cornerX, cornerY - signY * arm);
    }
    ctx.stroke();
  }

  function drawReticle(view) {
    const core = resolveSelectionCore(state.selection);
    if (!core || core.altitude <= STAR_FADE_END_ALT_DEG || !layout.laidOut) return;
    const { cx, cy, radius, palette } = view;
    const target = projectHorizontal(
      core.azimuth,
      core.altitude,
      cx,
      cy,
      radius,
      state.headingDeg
    );
    let x = target.x;
    let y = target.y;
    let half = RETICLE_BRACKET_HALF_PX;
    if (state.reticle.active) {
      const duration = state.reducedMotion ? 0 : RETICLE_ANIMATION_MS;
      const progress = duration === 0 ? 1 : clamp((nowMs() - state.reticle.startMs) / duration, 0, 1);
      const eased = springEase(progress);
      x = state.reticle.fromX + (target.x - state.reticle.fromX) * eased;
      y = state.reticle.fromY + (target.y - state.reticle.fromY) * eased;
      half = RETICLE_BRACKET_HALF_PX * RETICLE_START_SCALE +
        (RETICLE_BRACKET_HALF_PX - RETICLE_BRACKET_HALF_PX * RETICLE_START_SCALE) * eased;
      if (progress >= 1) {
        state.reticle.active = false;
      } else {
        markDirty();
      }
    }
    ctx.strokeStyle = view.palette.gold;
    ctx.lineWidth = RETICLE_LINE_WIDTH;
    strokeCornerBrackets(x, y, half, half * RETICLE_ARM_RATIO);
    const label = `${core.displayName.toUpperCase()} \u00B7 MAG ${formatReticleMagnitude(core.magnitude)}`;
    ctx.font = `600 10px ${FONT_TELEMETRY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = rgba(palette.goldRgb, RETICLE_LABEL_ALPHA);
    ctx.fillText(label, x, y - half - RETICLE_LABEL_GAP_PX);
  }

  function formatReticleMagnitude(magnitude) {
    if (!Number.isFinite(magnitude)) return "\u2014";
    const sign = magnitude < 0 ? "\u2212" : "+";
    return `${sign}${Math.abs(magnitude).toFixed(1)}`;
  }

  function formatSignedDegrees(value) {
    const safe = Number.isFinite(value) ? value : 0;
    const sign = safe < 0 ? "\u2212" : "+";
    return `${sign}${Math.abs(safe).toFixed(1)}\u00B0`;
  }

  function resolveTargetLock(azimuthDeg, altitudeDeg) {
    let lock = pickTargetLock(state.bodies, azimuthDeg, altitudeDeg);
    if (lock) {
      return {
        kind: "body",
        name: lock.name,
        azimuth: lock.azimuth,
        altitude: lock.altitude,
        magnitude: lock.magnitude
      };
    }
    if (state.catalog) {
      const catalog = state.catalog;
      let bestIndex = -1;
      let bestSeparation = Infinity;
      let bestMagnitude = Infinity;
      for (let i = 0; i < catalog.count; i++) {
        const altitude = catalog.altitudes[i];
        if (altitude <= STAR_FADE_END_ALT_DEG) continue;
        const separation = angularSeparationDeg(
          azimuthDeg,
          altitudeDeg,
          catalog.azimuths[i],
          altitude
        );
        if (separation === null || separation > TARGET_LOCK_RADIUS_DEG) continue;
        const magnitude = catalog.magnitudes[i];
        if (
          bestIndex < 0 ||
          separation < bestSeparation ||
          (separation === bestSeparation && magnitude < bestMagnitude)
        ) {
          bestIndex = i;
          bestSeparation = separation;
          bestMagnitude = magnitude;
        }
      }
      if (bestIndex >= 0) {
        return {
          kind: "star",
          index: bestIndex,
          name: starDisplayName(bestIndex),
          azimuth: catalog.azimuths[bestIndex],
          altitude: catalog.altitudes[bestIndex],
          magnitude: bestMagnitude
        };
      }
    }
    return null;
  }

  function drawCrosshairPath(cx, cy, arm, gap, ringRadius) {
    ctx.beginPath();
    ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(cx + dx * gap, cy + dy * gap);
      ctx.lineTo(cx + dx * (gap + arm), cy + dy * (gap + arm));
    }
  }

  function drawHorizonLevelLine(view) {
    const { cx, cy, radius, palette } = view;
    const pxPerDeg = radius * VIEWFINDER_PX_PER_DEG_RATIO;
    const pitch = clamp(state.compass.pitchDeg, -QUARTER_TURN_DEG, QUARTER_TURN_DEG);
    const offsetY = clamp(
      pitch * pxPerDeg,
      -radius * VIEWFINDER_OFFSET_LIMIT_RATIO,
      radius * VIEWFINDER_OFFSET_LIMIT_RATIO
    );
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-state.compass.rollDeg * DEG2RAD);
    const halfLength = radius * HORIZON_LINE_HALF_LENGTH_RATIO;
    ctx.strokeStyle = rgba(palette.mutedRgb, 0.55);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-halfLength, offsetY);
    ctx.lineTo(halfLength, offsetY);
    ctx.stroke();
    ctx.beginPath();
    for (const sign of [-1, 1]) {
      ctx.moveTo(sign * halfLength, offsetY - HORIZON_TICK_HEIGHT_PX);
      ctx.lineTo(sign * halfLength, offsetY + HORIZON_TICK_HEIGHT_PX);
    }
    ctx.stroke();
    ctx.font = `500 10px ${FONT_TELEMETRY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = rgba(palette.mutedRgb, HUD_TELEMETRY_ALPHA);
    ctx.fillText(
      `HORIZON ${formatSignedDegrees(state.compass.pitchDeg)}`,
      -halfLength,
      offsetY - HORIZON_TICK_HEIGHT_PX - 8
    );
    ctx.restore();
  }

  function drawLockBracket(view, lock) {
    if (!layout.laidOut) return;
    const point = projectHorizontal(
      lock.azimuth,
      lock.altitude,
      view.cx,
      view.cy,
      view.radius,
      state.headingDeg
    );
    const dx = point.x - view.cx;
    const dy = point.y - view.cy;
    if (dx * dx + dy * dy > (view.radius + 6) * (view.radius + 6)) return;
    ctx.strokeStyle = rgba(view.palette.auroraCyanRgb, 0.9);
    ctx.lineWidth = 1.5;
    strokeCornerBrackets(point.x, point.y, LOCK_BRACKET_HALF_PX, LOCK_BRACKET_HALF_PX * RETICLE_ARM_RATIO);
  }

  function drawViewfinderHud(view) {
    if (!state.compass.active || !layout.laidOut || !state.observer) return;
    const { cx, cy, radius, palette } = view;
    const pointingAzimuth = state.headingDeg;
    const pointingAltitude = clamp(state.compass.pitchDeg, -QUARTER_TURN_DEG, QUARTER_TURN_DEG);

    drawHorizonLevelLine(view);

    const lock = resolveTargetLock(pointingAzimuth, pointingAltitude);
    const scale = lock ? LOCK_CROSSHAIR_SCALE : 1;
    const arm = CROSSHAIR_ARM_PX * scale;
    const gap = CROSSHAIR_GAP_PX * scale;
    const ringRadius = CROSSHAIR_RING_RADIUS_PX * scale;

    if (lock) {
      ctx.strokeStyle = rgba(palette.auroraCyanRgb, 0.28);
      ctx.lineWidth = LOCK_GLOW_WIDTH_PX;
      drawCrosshairPath(cx, cy, arm, gap, ringRadius);
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(palette.auroraCyanRgb, 0.95);
    ctx.lineWidth = 1.5;
    drawCrosshairPath(cx, cy, arm, gap, ringRadius);
    ctx.stroke();
    ctx.fillStyle = rgba(palette.auroraCyanRgb, 0.95);
    fillCircle(ctx, cx, cy, 1.6);

    ctx.font = `500 11px ${FONT_TELEMETRY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = rgba(palette.faintRgb, HUD_TELEMETRY_ALPHA);
    ctx.fillText(
      `AZ ${pointingAzimuth.toFixed(1)}\u00B0 \u00B7 ALT ${formatSignedDegrees(pointingAltitude)}`,
      cx,
      cy + ringRadius + LOCK_TAG_GAP_PX
    );

    if (lock) {
      drawLockBracket(view, lock);
      ctx.font = `600 ${LOCK_TAG_FONT_SIZE_PX}px ${FONT_TELEMETRY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = rgba(palette.auroraCyanRgb, RETICLE_LABEL_ALPHA);
      ctx.fillText(
        composeTargetLockTag(lock.name, lock.magnitude),
        cx,
        cy - ringRadius - LOCK_TAG_GAP_PX
      );
    }
  }

  function drawSkyContent(view) {
    if (state.astroDirty) recomputeAstro();
    clipToHorizon(view, () => {
      drawBackdrop(view);
      const zoomed = state.zoom > 1.001;
      if (zoomed) {
        ctx.save();
        ctx.translate(view.cx, view.cy);
        ctx.scale(state.zoom, state.zoom);
        ctx.translate(-view.cx, -view.cy);
      }
      drawAltitudeRings(view);
      drawMilkyWayAndEcliptic(view);
      drawZenithMarker(view);
      if (state.showOverlays) drawConstellationLayer(view);
      if (state.showOverlays) drawDsos(view);
      drawStars(view);
      drawBodies(view);
      drawRadiant(view);
      drawPassTrack(view);
      if (state.showOverlays) drawBodyLabels(view);
      if (zoomed) ctx.restore();
      drawAzimuthTicks(view);
    });
    if (state.zoom > 1.02) {
      ctx.save();
      ctx.font = `600 10px ${FONT_TELEMETRY}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = rgba(view.palette.mutedRgb, 0.85);
      ctx.fillText(`ZOOM ${state.zoom.toFixed(1)}\u00D7`, layout.cssWidth - 10, layout.cssHeight - 8);
      ctx.restore();
    }
  }

  function drawHorizonRing(view) {
    const { cx, cy, radius, palette } = view;
    ctx.strokeStyle = palette.borderDefault;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawCardinalLabels(view) {
    const { cx, cy, radius, palette } = view;
    const gap = Math.min(view.margin - 6, 20);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const cardinal of CARDINAL_POINTS) {
      const screenAngle = (cardinal.azimuth - state.headingDeg) * DEG2RAD;
      const x = cx + (radius + gap) * Math.sin(screenAngle);
      const y = cy - (radius + gap) * Math.cos(screenAngle);
      if (cardinal.primary) {
        ctx.font = `600 13px ${FONT_TELEMETRY}`;
        ctx.fillStyle = cardinal.azimuth === 0 ? palette.gold : palette.textSecondary;
      } else {
        ctx.font = `500 10px ${FONT_TELEMETRY}`;
        ctx.fillStyle = palette.textMuted;
        ctx.globalAlpha = 0.85;
      }
      ctx.fillText(cardinal.label, x, y);
      ctx.globalAlpha = 1;
    }
  }

  function drawHint(text, subText, palette, cx, cy) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (subText) {
      ctx.font = `600 11px ${FONT_TELEMETRY}`;
      ctx.fillStyle = palette.textFaint;
      ctx.fillText(subText, cx, cy - 11);
    }
    if (text) {
      ctx.font = `400 13px ${FONT_BODY}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(text, cx, subText ? cy + 11 : cy);
    }
  }

  function drawStatusHint(view) {
    if (!state.observer) {
      drawHint("Set your location to plot tonight's sky.", "[ AWAITING OBSERVER ]", view.palette, view.cx, view.cy);
      return;
    }
    if (state.catalogStatus === "loading") {
      drawHint(null, "[ LOADING STARFIELD ]", view.palette, view.cx, view.cy);
    } else if (state.catalogStatus === "error") {
      drawHint(null, "[ STAR CATALOG UNAVAILABLE ]", view.palette, view.cx, view.cy);
    }
  }

  function render() {
    if (layout.cssWidth <= 0 || layout.cssHeight <= 0) return false;
    const palette = getPalette();
    const view = resolveLayout(palette);
    ctx.setTransform(layout.pixelRatio, 0, 0, layout.pixelRatio, 0, 0);
    ctx.clearRect(0, 0, layout.cssWidth, layout.cssHeight);
    drawSkyContent(view);
    drawHorizonRing(view);
    drawCardinalLabels(view);
    drawStatusHint(view);
    drawReticle(view);
    drawViewfinderHud(view);
    return true;
  }

  function setZoom(level) {
    const next = clamp(Number(level) || 1, 1, 3);
    if (Math.abs(next - state.zoom) < 0.01) return state.zoom;
    state.zoom = Math.round(next * 100) / 100;
    markDirty();
    return state.zoom;
  }

  function getZoom() {
    return state.zoom;
  }

  function handleWheel(event) {
    if (!event || !layout.laidOut) return;
    if (typeof event.preventDefault === "function") event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    setZoom(state.zoom * factor);
  }

  function handleDoubleClick() {
    if (state.zoom > 1.02) setZoom(1);
  }

  function handlePointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.pointerType === "touch") {
      pinchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinchPoints.size === 2) {
        const pts = [...pinchPoints.values()];
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pointer.active = false;
        return;
      }
    }
    pointer.active = true;
    pointer.pointerId = event.pointerId;
    pointer.startX = event.clientX;
    pointer.startY = event.clientY;
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    pointer.travelSq = 0;
    pointer.panning = false;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
    }
  }

  function handlePointerMove(event) {
    if (pinchPoints.has(event.pointerId)) {
      pinchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinchPoints.size === 2) {
        const pts = [...pinchPoints.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (lastPinchDist > 8 && dist > 8) {
          setZoom(state.zoom * (dist / lastPinchDist));
        }
        lastPinchDist = dist;
        return;
      }
    }
    if (!pointer.active || event.pointerId !== pointer.pointerId) return;
    const deltaX = event.clientX - pointer.lastX;
    const deltaY = event.clientY - pointer.lastY;
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    pointer.travelSq += deltaX * deltaX + deltaY * deltaY;
    if (!pointer.panning) {
      if (pointer.travelSq <= TOUCH_SLOP_PX * TOUCH_SLOP_PX) return;
      pointer.panning = true;
      canvas.classList.add("is-panning");
    }
    if (state.compass.active) return;
    if (deltaX === 0 || layout.cssWidth <= 0) return;
    const degreesPerPixel = HALF_TURN_DEG / Math.max(layout.cssWidth, 320);
    state.headingDeg = normalizeBearing(state.headingDeg - deltaX * degreesPerPixel);
    markDirty();
  }

  function handlePointerEnd(event) {
    if (pinchPoints.has(event.pointerId)) {
      pinchPoints.delete(event.pointerId);
      if (pinchPoints.size < 2) lastPinchDist = 0;
    }
    if (!pointer.active || event.pointerId !== pointer.pointerId) return;
    const wasTap = !pointer.panning && event.type === "pointerup";
    const tapX = event.clientX;
    const tapY = event.clientY;
    pointer.active = false;
    pointer.pointerId = -1;
    pointer.panning = false;
    canvas.classList.remove("is-panning");
    if (canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    if (wasTap) {
      if (state.compass.active) {
        requestCompassExit();
        return;
      }
      handleTap(tapX, tapY);
    }
  }

  function setObserver(observer) {
    if (state.observer === observer) return;
    state.observer = observer || null;
    state.astroDirty = true;
    clearSelection(false);
    if (state.observer) ensureCatalog();
    updateStatusBadge();
    markDirty();
  }

  function setTime(value) {
    const ms = value instanceof Date ? value.getTime() : Number(value);
    if (!Number.isFinite(ms)) return;
    if (ms === state.timeMs) return;
    state.timeMs = ms;
    state.astroDirty = true;
    ensureCatalog();
    ensureConstellations();
    markDirty();
  }

  function setHeading(degrees) {
    const heading = normalizeBearing(degrees);
    if (heading === state.headingDeg) return;
    state.headingDeg = heading;
    markDirty();
    if (typeof hooks.onHeadingChange === "function") {
      hooks.onHeadingChange(heading);
    }
  }

  function getHeading() {
    return state.headingDeg;
  }

  function setCompassPose(pose) {
    const validated = validateCompassPose(pose);
    if (validated === null && !state.compass.active) return;
    if (validated === null) {
      state.compass.active = false;
      state.compass.exitRequested = false;
      updateStatusBadge();
      markDirty();
      return;
    }
    state.compass.active = true;
    state.compass.exitRequested = false;
    state.compass.pitchDeg = validated.pitchDeg;
    state.compass.rollDeg = validated.rollDeg;
    updateStatusBadge();
    markDirty();
  }

  function getCompassPose() {
    if (!state.compass.active) return null;
    return { pitchDeg: state.compass.pitchDeg, rollDeg: state.compass.rollDeg };
  }

  function requestCompassExit() {
    if (!state.compass.active || state.compass.exitRequested) return;
    state.compass.exitRequested = true;
    state.compass.active = false;
    updateStatusBadge();
    if (typeof hooks.onCompassExit === "function") hooks.onCompassExit();
  }

  function setRadiant(marker) {
    const validated = validateRadiantMarker(marker);
    if (validated && state.radiant &&
        validated.name === state.radiant.name &&
        validated.raDeg === state.radiant.raDeg &&
        validated.decDeg === state.radiant.decDeg) {
      return;
    }
    state.radiant = validated;
    state.radiantHorizontal = null;
    state.astroDirty = true;
    markDirty();
  }

  function getRadiant() {
    if (!state.radiant) return null;
    const horizontal = state.astroDirty ? null : state.radiantHorizontal;
    return {
      name: state.radiant.name,
      raDeg: state.radiant.raDeg,
      decDeg: state.radiant.decDeg,
      azimuth: horizontal ? horizontal.azimuth : null,
      altitude: horizontal ? horizontal.altitude : null
    };
  }

  function setPassTrack(track) {
    const validated = validatePassTrack(track);
    if (validated === null && state.passTrack === null) return;
    state.passTrack = validated;
    markDirty();
  }

  function getPassTrack() {
    return state.passTrack ? state.passTrack.map((point) => ({ ...point })) : null;
  }

  function setOverlaysEnabled(enabled) {
    const value = Boolean(enabled);
    if (value === state.showOverlays) return;
    state.showOverlays = value;
    markDirty();
  }

  function getOverlaysEnabled() {
    return state.showOverlays;
  }

  function project(azimuthDeg, altitudeDeg) {
    if (!layout.laidOut) return null;
    return projectHorizontal(
      azimuthDeg,
      altitudeDeg,
      layout.centerX,
      layout.centerY,
      layout.radius,
      state.headingDeg
    );
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    if (state.frameId !== null) {
      win.cancelAnimationFrame(state.frameId);
      state.frameId = null;
    }
    if (resizeObserver) resizeObserver.disconnect();
    if (themeObserver) themeObserver.disconnect();
    if (reducedMotionQuery) {
      if (typeof reducedMotionQuery.removeEventListener === "function") {
        reducedMotionQuery.removeEventListener("change", onReducedMotionChange);
      } else if (typeof reducedMotionQuery.removeListener === "function") {
        reducedMotionQuery.removeListener(onReducedMotionChange);
      }
    }
    reducedMotionQuery = null;
    win.removeEventListener("resize", onWindowResize);
    if (typeof doc.removeEventListener === "function") {
      doc.removeEventListener("visibilitychange", onVisibilityChange);
    }
    canvas.removeEventListener("pointerdown", handlePointerDown);
    canvas.removeEventListener("pointermove", handlePointerMove);
    canvas.removeEventListener("pointerup", handlePointerEnd);
    canvas.removeEventListener("pointercancel", handlePointerEnd);
    canvas.removeEventListener("lostpointercapture", handlePointerEnd);
    canvas.removeEventListener("wheel", handleWheel);
    canvas.removeEventListener("dblclick", handleDoubleClick);
  }

  function onVisibilityChange() {
    if (state.destroyed) return;
    if (doc?.hidden === true) {
      if (state.frameId !== null) {
        win.cancelAnimationFrame(state.frameId);
        state.frameId = null;
      }
    } else if (state.dirty) {
      scheduleFrame();
    }
  }

  function onReducedMotionChange(event) {
    state.reducedMotion = event.matches;
    markDirty();
  }

  function onWindowResize() {
    syncSize();
  }

  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerEnd);
  canvas.addEventListener("pointercancel", handlePointerEnd);
  canvas.addEventListener("lostpointercapture", handlePointerEnd);
  canvas.addEventListener("wheel", handleWheel, { passive: false });
  canvas.addEventListener("dblclick", handleDoubleClick);
  win.addEventListener("resize", onWindowResize);
  if (typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  if (typeof win.ResizeObserver === "function") {
    resizeObserver = new win.ResizeObserver(syncSize);
    resizeObserver.observe(canvas.parentElement || canvas);
  }
  if (typeof win.matchMedia === "function") {
    reducedMotionQuery = win.matchMedia("(prefers-reduced-motion: reduce)");
    state.reducedMotion = Boolean(reducedMotionQuery.matches);
    if (typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", onReducedMotionChange);
    } else if (typeof reducedMotionQuery.addListener === "function") {
      reducedMotionQuery.addListener(onReducedMotionChange);
    }
  }
  if (typeof win.MutationObserver === "function" && doc.body) {
    themeObserver = new win.MutationObserver(markDirty);
    themeObserver.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  }
  if (doc.fonts && typeof doc.fonts.ready === "object" && doc.fonts.ready.then) {
    doc.fonts.ready.then(markDirty);
  }

  syncSize();
  ensureCatalog();
  ensureConstellations();
  ensureDsos();
  updateStatusBadge();

  return {
    setObserver,
    setTime,
    setHeading,
    getHeading,
    setZoom,
    getZoom,
    setCompassPose,
    getCompassPose,
    setOverlaysEnabled,
    getOverlaysEnabled,
    setRadiant,
    getRadiant,
    setPassTrack,
    getPassTrack,
    selectBody,
    clearSelection,
    getSelection,
    project,
    updateStatusBadge,
    setStatusBadge: updateStatusBadge,
    getStatusBadge,
    getStatus: getStatusBadge,
    setSimulating,
    isSimulating,
    markDirty,
    destroy
  };
}
