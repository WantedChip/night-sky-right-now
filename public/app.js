import {
  classifyOpticalAid,
  getBodyPosition,
  getConstellationFor,
  getExtendedVisibleBodies,
  getJupiterMoons,
  getObserver,
  getMoonData,
  getSolarElongation,
  getTwilightWindows,
  getMoonRiseSet,
  getMoonTransit,
  getNextMoonPhases,
  getVisibleBodies,
  getStarRiseSet
} from "./lib/astro.js";
import { createSkyView, equatorialToHorizontal, SCOTOPIC_MODE_CLASS } from "./lib/skyview.js";
import { createTimeControl } from "./lib/timecontrol.js";
import {
  getLocalSolarEclipse,
  getNextLunarApsis,
  getNextLunarEclipse,
  getNextMaxElongation,
  getNextSolarEclipse,
  getSeasonEvents,
  getUpcomingConjunctions,
  getUpcomingOppositions
} from "./lib/events.js";
import { loadStoredLocation } from "./lib/location.js";
import { createTleCache, TRACKED_TARGETS, storageKey as tleStorageKey } from "./lib/tle-cache.js";
import {
  createIssTracker,
  createIssPassPlanner,
  createSatelliteFleet
} from "./lib/satellites.js";
import {
  createAuroraFeed,
  createSolarWindForecastFeed,
  createSpaceWeatherCard
} from "./lib/aurora.js";
import { createSkyClarityFeed, createSkyClarityCard } from "./lib/skyclarity.js";
import { createStargazeScoreCard, loadBortleClass } from "./lib/stargazescore.js";
import {
  buildShareUrl,
  createWakeLockController,
  parseShareParams
} from "./lib/export.js";
import {
  alphaHeadingToFacingBearing,
  createOrientationController
} from "./lib/orientation.js";
import {
  clearScotopicPreference,
  applyScotopicMode
} from "./lib/scotopic.js";

const REFRESH_INTERVAL_MS = 30000;
const MINUTE_MS = 60000;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;
const EVENT_LIST_HORIZON_DAYS = 400;
const EVENT_LIST_MAX_ITEMS = 5;
const SHOWER_CATALOG_RETRY_MS = 60000;

const OVERLAY_PREF_KEY = "nightsky_settings";
const SCOTOPIC_STORAGE_KEY = "nightsky_scotopic";

export function readOverlayPreference(storage) {
  try {
    const raw = storage.getItem(OVERLAY_PREF_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    return typeof parsed?.asterisms === "boolean" ? parsed.asterisms : true;
  } catch {
    return true;
  }
}

export function writeOverlayPreference(storage, enabled) {
  try {
    let settings = {};
    const raw = storage.getItem(OVERLAY_PREF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") settings = parsed;
    }
    settings.asterisms = Boolean(enabled);
    storage.setItem(OVERLAY_PREF_KEY, JSON.stringify(settings));
  } catch {
  }
}

export function readScotopicPreference(storage) {
  try {
    return storage.getItem(SCOTOPIC_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeScotopicPreference(storage, enabled) {
  try {
    storage.setItem(SCOTOPIC_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
  }
}

const TWILIGHT_SEGMENTS = [
  { key: "day", label: "Day", todayKey: "sunrise", nextKey: null, endFromToday: "civilDusk" },
  { key: "civil", label: "Civil twilight", todayKey: "civilDusk", endFromToday: "nauticalDusk" },
  { key: "nautical", label: "Nautical twilight", todayKey: "nauticalDusk", endFromToday: "astronomicalDusk" },
  { key: "astro", label: "Astronomical darkness", todayKey: "astronomicalDusk", endFromNext: "astronomicalDawn" },
  { key: "dawn", label: "Morning twilight", startFromNext: "astronomicalDawn", endFromNext: "sunrise" }
];

const MOON_PLAIN_PHRASES = {
  "New Moon": "The Moon rides the daylight sky — dark skies all night.",
  "Waxing Crescent": "A slim evening curve low in the west after sunset.",
  "First Quarter": "Half-lit and high in the evening — sharp telescope shadows.",
  "Waxing Gibbous": "More than half lit and bright through the evening.",
  "Full Moon": "Fully lit all night long — it washes out faint stars.",
  "Waning Gibbous": "Bright and late, rising after nightfall.",
  "Third Quarter": "Half-lit, rising near midnight for early risers.",
  "Waning Crescent": "A thin pre-dawn curve in the eastern sky."
};

const MONTH_ABBREVIATIONS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];

export function formatClock(date, timeZone) {
  const options = { hour: "2-digit", minute: "2-digit", hour12: false };
  if (timeZone) options.timeZone = timeZone;
  return new Intl.DateTimeFormat("en-GB", options).format(date);
}

export function formatDateShort(date, timeZone) {
  const options = { day: "2-digit", month: "2-digit" };
  if (timeZone) options.timeZone = timeZone;
  const parts = new Intl.DateTimeFormat("en-GB", options).formatToParts(date);
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  const monthIndex = Number(parts.find((part) => part.type === "month")?.value) - 1;
  const month = MONTH_ABBREVIATIONS[Math.min(Math.max(monthIndex, 0), 11)];
  return `${day} ${month}`;
}

export function formatDurationHM(ms) {
  if (!Number.isFinite(ms)) return "—";
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE_MS));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}H ${String(minutes).padStart(2, "0")}M`;
}

export function formatDurationPlain(ms) {
  if (!Number.isFinite(ms)) return "—";
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE_MS));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return `${hours} h ${String(minutes).padStart(2, "0")} m`;
}

export function formatCountdownDH(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "00D 00H";
  const totalMinutes = Math.floor(ms / MINUTE_MS);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  return `${String(days).padStart(2, "0")}D ${String(hours).padStart(2, "0")}H`;
}

export function formatDegrees(value, decimals = 1) {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "\u2212" : "+";
  return `${sign}${Math.abs(value).toFixed(decimals)}\u00B0`;
}

const COMPASS_OCTANTS = [
  { max: 22.5, label: "north" },
  { max: 67.5, label: "north-east" },
  { max: 112.5, label: "east" },
  { max: 157.5, label: "south-east" },
  { max: 202.5, label: "south" },
  { max: 247.5, label: "south-west" },
  { max: 292.5, label: "west" },
  { max: 337.5, label: "north-west" },
  { max: 360, label: "north" }
];

export function describeCompassDirection(azimuthDeg) {
  if (!Number.isFinite(azimuthDeg)) return null;
  const bearing = ((azimuthDeg % 360) + 360) % 360;
  return COMPASS_OCTANTS.find((octant) => bearing < octant.max).label;
}

export function describeAltitudePhrase(altitudeDeg) {
  if (!Number.isFinite(altitudeDeg)) return null;
  if (altitudeDeg <= 0) return "below the horizon";
  if (altitudeDeg < 8) return "just above the horizon";
  if (altitudeDeg < 25) return "low in the sky";
  if (altitudeDeg < 55) return "halfway up the sky";
  if (altitudeDeg < 75) return "high in the sky";
  return "nearly overhead";
}

export function describeBrightness(visualMagnitude) {
  if (!Number.isFinite(visualMagnitude)) return null;
  if (visualMagnitude <= -2) return "Very Bright";
  if (visualMagnitude <= 0.5) return "Bright";
  if (visualMagnitude <= 2.5) return "Moderately Bright";
  return "Faint";
}

export function formatMagnitudeSigned(visualMagnitude) {
  if (!Number.isFinite(visualMagnitude)) return "—";
  const sign = visualMagnitude < 0 ? "\u2212" : "+";
  return `${sign}${Math.abs(visualMagnitude).toFixed(1)}`;
}

export function formatRAHours(rightAscensionHours) {
  if (!Number.isFinite(rightAscensionHours)) return "—";
  const normalized = ((rightAscensionHours % 24) + 24) % 24;
  let hours = Math.floor(normalized);
  let minutes = Math.round((normalized - hours) * 60);
  if (minutes === 60) {
    minutes = 0;
    hours = (hours + 1) % 24;
  }
  return `${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m`;
}

export function formatDeclination(declinationDeg) {
  if (!Number.isFinite(declinationDeg)) return "—";
  const sign = declinationDeg < 0 ? "\u2212" : "+";
  const absolute = Math.abs(declinationDeg);
  let degrees = Math.floor(absolute);
  let minutes = Math.round((absolute - degrees) * 60);
  if (minutes === 60) {
    minutes = 0;
    degrees += 1;
  }
  return `${sign}${String(degrees).padStart(2, "0")}\u00B0 ${String(minutes).padStart(2, "0")}\u2032`;
}

export function composeTargetPlain(detail) {
  if (!detail) return "";
  const direction = describeCompassDirection(detail.azimuth);
  const altitudePhrase = describeAltitudePhrase(detail.altitude);
  const brightness = describeBrightness(detail.magnitude) || "Naked Eye";
  const aidLabel = detail.opticalAid || classifyOpticalAid({
    magnitude: detail.magnitude,
    bortleClass: Number.isFinite(detail.bortleClass) ? detail.bortleClass : 5,
    elongationDeg: Number.isFinite(detail.elongationDeg) ? detail.elongationDeg : null,
    body: detail.name || detail.body || null,
    sunAltitudeDeg: Number.isFinite(detail.sunAltitudeDeg) ? detail.sunAltitudeDeg : null
  }).label;
  if (detail.altitude <= 0 || !direction || !altitudePhrase) {
    return `${detail.displayName} is below the horizon right now. ${brightness} \u2022 ${aidLabel}.`;
  }
  const constellationSentence = detail.constellation
    ? ` Within ${detail.constellation}.`
    : "";
  return `Look ${direction}, ${altitudePhrase}. ${brightness} \u2022 ${aidLabel}.${constellationSentence}`;
}

export function composeTargetStrip(detail, timeZone = null) {
  if (!detail) return "";
  const clock = (date) => (isDate(date) ? formatClock(date, timeZone) : "\u2014");
  return [
    `AZ ${formatDegrees(detail.azimuth, 1)}`,
    `ALT ${formatDegrees(detail.altitude, 1)}`,
    `RA ${formatRAHours(detail.rightAscension)}`,
    `DEC ${formatDeclination(detail.declination)}`,
    `MAG ${formatMagnitudeSigned(detail.magnitude)}`,
    `RISE ${clock(detail.rise)}`,
    `SET ${clock(detail.set)}`
  ].join(" \u00B7 ");
}

export function composeSelectionAnnouncement(detail) {
  if (!detail) return "";
  const magnitude = formatMagnitudeSigned(detail.magnitude);
  if (detail.altitude <= 0) {
    return `Selected ${detail.displayName}, magnitude ${magnitude} \u2014 currently below the horizon.`;
  }
  const direction = describeCompassDirection(detail.azimuth) || "the sky";
  const altitude = Math.max(0, Math.round(detail.altitude));
  const constellationSuffix = detail.constellation ? ` in ${detail.constellation}` : "";
  return `Selected ${detail.displayName}, magnitude ${magnitude}, altitude ${altitude} degrees ${direction}${constellationSuffix}.`;
}

export const PASS_RISE_ANNOUNCE_WINDOW_MS = 120000;

const SPOKEN_SPACECRAFT_NAMES = [
  { satId: 25544, pattern: /\bISS\b|ZARYA/i, spoken: "International Space Station" },
  { satId: 48274, pattern: /TIANGONG/i, spoken: "Tiangong" }
];

export function composePassRiseAnnouncement(pass) {
  if (!pass || !Number.isFinite(pass.startMs) || !Number.isFinite(pass.startAzimuthDeg)) {
    return "";
  }
  const direction = describeCompassDirection(pass.startAzimuthDeg);
  if (!direction) return "";
  const compacted = direction.replace(/-/g, "");
  const spokenDirection = compacted.charAt(0).toUpperCase() + compacted.slice(1);
  let name = typeof pass.name === "string" && pass.name.trim() ? pass.name.trim() : "Spacecraft";
  const matched = SPOKEN_SPACECRAFT_NAMES.find(
    (entry) => entry.satId === pass.satId || entry.pattern.test(name)
  );
  name = matched ? matched.spoken : name.charAt(0).toUpperCase() + name.slice(1);
  return `${name} rising in ${spokenDirection}.`;
}

export function moonLitPath(phaseAngleDegrees, cx = 48, cy = 48, r = 43) {
  const angle = ((phaseAngleDegrees % 360) + 360) % 360;
  const radians = (angle * Math.PI) / 180;
  const rx = (Math.abs(Math.cos(radians)) * r).toFixed(3);
  const waxing = angle <= 180;
  const gibbous = angle > 90 && angle < 270;
  const limbSweep = waxing ? 1 : 0;
  const terminatorSweep = waxing ? (gibbous ? 1 : 0) : (gibbous ? 0 : 1);
  const top = `${cx} ${cy - r}`;
  const bottom = `${cx} ${cy + r}`;
  return `M ${top} A ${r} ${r} 0 0 ${limbSweep} ${bottom} A ${rx} ${r} 0 0 ${terminatorSweep} ${top} Z`;
}

function isDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime());
}

export function buildTwilightSegments(today, next) {
  const source = { today: today || {}, next: next || {} };
  return TWILIGHT_SEGMENTS.map((def) => ({
    key: def.key,
    label: def.label,
    start: def.startFromNext ? source.next[def.startFromNext] : source.today[def.todayKey],
    end: def.endFromNext ? source.next[def.endFromNext] : source.today[def.endFromToday]
  })).filter((segment) => isDate(segment.start) && isDate(segment.end) && segment.end.getTime() > segment.start.getTime());
}

function resolveTimeZone(timeZone) {
  if (!timeZone) return null;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone }).resolvedOptions();
    return timeZone;
  } catch {
    return null;
  }
}

function localMidnight(date) {
  const anchor = new Date(date);
  anchor.setHours(0, 0, 0, 0);
  return anchor;
}

function computeFollowupWindows(todayWindows, observer) {
  const base = todayWindows.astronomicalDusk || todayWindows.nauticalDusk ||
    todayWindows.civilDusk || todayWindows.sunset || todayWindows.solarNoon;
  const probe = isDate(base)
    ? new Date(base.getTime() + MINUTE_MS)
    : new Date(Date.now() + DAY_MS);
  return getTwilightWindows(probe, observer);
}

function pickNextEvent(current, followup, now) {
  if (isDate(current) && current.getTime() > now.getTime()) return current;
  if (isDate(followup) && followup.getTime() > now.getTime()) return followup;
  return null;
}

const SHOWER_MONTH_KEYS = ["name", "peakMonth", "peakDay", "startWindow", "endWindow", "zhr", "radiant", "velocityKmS", "parentBody", "tips"];

function requireMonthDay(value, label, index) {
  if (!value || typeof value !== "object" ||
      !Number.isInteger(value.month) || value.month < 1 || value.month > 12 ||
      !Number.isInteger(value.day) || value.day < 1 || value.day > 31) {
    throw new TypeError(`Meteor shower ${index}: ${label} must be {month: 1-12, day: 1-31}.`);
  }
  return { month: value.month, day: value.day };
}

function validateShower(entry, index) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new TypeError(`Meteor shower ${index} must be an object.`);
  }
  for (const key of SHOWER_MONTH_KEYS) {
    if (!(key in entry)) {
      throw new TypeError(`Meteor shower ${index} is missing required field "${key}".`);
    }
  }
  if (typeof entry.name !== "string" || !entry.name.trim()) {
    throw new TypeError(`Meteor shower ${index}: name must be a non-empty string.`);
  }
  if (!Number.isInteger(entry.peakMonth) || entry.peakMonth < 1 || entry.peakMonth > 12 ||
      !Number.isInteger(entry.peakDay) || entry.peakDay < 1 || entry.peakDay > 31) {
    throw new TypeError(`Meteor shower ${index}: peakMonth/peakDay out of range.`);
  }
  const peakHourUtc = Number.isFinite(entry.peakHourUtc) ? entry.peakHourUtc : 0;
  if (peakHourUtc < 0 || peakHourUtc >= 24) {
    throw new TypeError(`Meteor shower ${index}: peakHourUtc must be in [0, 24).`);
  }
  const startWindow = requireMonthDay(entry.startWindow, "startWindow", index);
  const endWindow = requireMonthDay(entry.endWindow, "endWindow", index);
  if (!Number.isFinite(entry.zhr) || entry.zhr <= 0) {
    throw new TypeError(`Meteor shower ${index}: zhr must be a positive number.`);
  }
  if (!entry.radiant || typeof entry.radiant !== "object" ||
      typeof entry.radiant.constellation !== "string" || !entry.radiant.constellation.trim() ||
      !Number.isFinite(entry.radiant.raDeg) || entry.radiant.raDeg < 0 || entry.radiant.raDeg >= 360 ||
      !Number.isFinite(entry.radiant.decDeg) || entry.radiant.decDeg < -90 || entry.radiant.decDeg > 90) {
    throw new TypeError(`Meteor shower ${index}: radiant needs constellation, raDeg [0,360) and decDeg [-90,90].`);
  }
  if (!Number.isFinite(entry.velocityKmS) || entry.velocityKmS <= 0) {
    throw new TypeError(`Meteor shower ${index}: velocityKmS must be a positive number.`);
  }
  if (typeof entry.parentBody !== "string" || !entry.parentBody.trim()) {
    throw new TypeError(`Meteor shower ${index}: parentBody must be a non-empty string.`);
  }
  let tips = [];
  if (Array.isArray(entry.tips)) {
    tips = entry.tips.map((tip, tipIndex) => {
      if (typeof tip !== "string" || !tip.trim()) {
        throw new TypeError(`Meteor shower ${index}: tip ${tipIndex} must be a non-empty string.`);
      }
      return tip;
    });
  } else {
    throw new TypeError(`Meteor shower ${index}: tips must be an array of strings.`);
  }
  return {
    name: entry.name.trim(),
    peakMonth: entry.peakMonth,
    peakDay: entry.peakDay,
    peakHourUtc,
    startWindow,
    endWindow,
    zhr: entry.zhr,
    radiant: {
      constellation: entry.radiant.constellation.trim(),
      raDeg: entry.radiant.raDeg,
      decDeg: entry.radiant.decDeg
    },
    velocityKmS: entry.velocityKmS,
    parentBody: entry.parentBody.trim(),
    tips
  };
}

export function parseShowerCalendar(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("Meteor shower calendar payload must be an object.");
  }
  if (!Array.isArray(payload.showers) || payload.showers.length === 0) {
    throw new TypeError("Meteor shower calendar requires a non-empty showers array.");
  }
  return payload.showers.map(validateShower);
}

function monthDayKey(monthDay) {
  return monthDay.month * 100 + monthDay.day;
}

export function showerOccurrence(shower, startYear) {
  const windowStartMs = Date.UTC(startYear, shower.startWindow.month - 1, shower.startWindow.day);
  const crossesNewYear = monthDayKey(shower.endWindow) < monthDayKey(shower.startWindow);
  const windowEndExclusiveMs = Date.UTC(
    startYear + (crossesNewYear ? 1 : 0),
    shower.endWindow.month - 1,
    shower.endWindow.day + 1
  );
  const peakCrossesNewYear =
    monthDayKey({ month: shower.peakMonth, day: shower.peakDay }) < monthDayKey(shower.startWindow);
  const peakMs = Date.UTC(
    startYear + (peakCrossesNewYear ? 1 : 0),
    shower.peakMonth - 1,
    shower.peakDay,
    shower.peakHourUtc
  );
  return { windowStartMs, windowEndExclusiveMs, peakMs };
}

export function resolveShowerState(showers, nowMs) {
  if (!Array.isArray(showers) || showers.length === 0) {
    throw new TypeError("resolveShowerState requires a non-empty showers array.");
  }
  if (!Number.isFinite(nowMs)) {
    throw new TypeError("resolveShowerState requires a finite nowMs timestamp.");
  }
  const year = new Date(nowMs).getUTCFullYear();
  let active = null;
  let featured = null;
  for (const shower of showers) {
    for (let y = year - 1; y <= year + 1; y++) {
      const occurrence = { shower, ...showerOccurrence(shower, y) };
      const withinWindow =
        nowMs >= occurrence.windowStartMs && nowMs < occurrence.windowEndExclusiveMs;
      if (withinWindow &&
          (!active ||
            occurrence.shower.zhr > active.shower.zhr ||
            (occurrence.shower.zhr === active.shower.zhr && occurrence.peakMs < active.peakMs))) {
        active = occurrence;
      }
      if (occurrence.peakMs > nowMs && (!featured || occurrence.peakMs < featured.peakMs)) {
        featured = occurrence;
      }
    }
  }
  if (!featured) {
    return { active: null, featured: null, featuredActive: false, fadingActive: null };
  }
  const featuredActive = nowMs >= featured.windowStartMs && nowMs < featured.windowEndExclusiveMs;
  const fadingActive = active && !featuredActive ? active : null;
  return { active, featured, featuredActive, fadingActive };
}

export function translateZhr(zhr) {
  if (!Number.isFinite(zhr) || zhr <= 0) {
    throw new TypeError("translateZhr requires a positive finite ZHR value.");
  }
  const rounded = Math.round(zhr);
  const intensityBand =
    rounded >= 100 ? "major display" :
    rounded >= 50 ? "strong display" :
    rounded >= 15 ? "moderate display" : "modest display";
  return { phrase: `Up to ${rounded} per hour`, perHourLabel: `${rounded}/hr`, intensityBand };
}

export function formatPeakCountdownWords(deltaMs) {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return "now";
  const hours = deltaMs / HOUR_MS;
  if (hours < 24) return "within hours";
  if (hours < 48) return "tomorrow";
  return `in ${Math.floor(hours / 24)} days`;
}

export function composeShowerPlain({
  name,
  deltaMs,
  peakDateLabel,
  ratePhrase,
  adviceText = null,
  featuredActive = false,
  fadingName = null
}) {
  const parts = [];
  if (fadingName) parts.push(`${fadingName} are still active, tapering off.`);
  const countdownWords = formatPeakCountdownWords(deltaMs);
  const lead = featuredActive
    ? `${name} are active now — peak ${countdownWords}`
    : `${name} peak ${countdownWords}`;
  parts.push(`${lead} (${peakDateLabel}).`);
  parts.push(`${ratePhrase} under dark skies.`);
  if (adviceText) parts.push(adviceText);
  return parts.join(" ");
}

export function composeShowerStrip({
  featuredActive = false,
  deltaMs,
  peakLabel,
  raHours,
  decDeg,
  azimuth = null,
  altitude = null
}) {
  const parts = [];
  if (featuredActive) parts.push("ACTIVE NOW");
  parts.push(`COUNTDOWN ${formatCountdownDH(deltaMs)}`);
  parts.push(`PEAK ${peakLabel}`);
  parts.push(`RAD ${formatRAHours(raHours)} ${formatDeclination(decDeg)}`);
  if (Number.isFinite(azimuth) && Number.isFinite(altitude) && altitude > 0) {
    parts.push(`AZ ${formatDegrees(azimuth, 0)} ALT ${formatDegrees(altitude, 0)}`);
  }
  return parts.join(" \u00B7 ");
}

const SEASON_EVENT_LABELS = {
  marchEquinox: "March Equinox",
  juneSolstice: "June Solstice",
  septemberEquinox: "September Equinox",
  decemberSolstice: "December Solstice"
};

const ECLIPSE_KIND_LABELS = {
  penumbral: "Penumbral",
  partial: "Partial",
  annular: "Annular",
  total: "Total"
};

export function eclipseEventLabel(kind, which) {
  const word = ECLIPSE_KIND_LABELS[String(kind ?? "").toLowerCase()];
  if (!word || (which !== "solar" && which !== "lunar")) return null;
  return `${word} ${which === "solar" ? "Solar Eclipse" : "Lunar Eclipse"}`;
}

export function mergeSeasonEvents(currentYearSeasons, nextYearSeasons, nowMs) {
  if (!Number.isFinite(nowMs)) {
    throw new TypeError("mergeSeasonEvents requires a finite nowMs timestamp.");
  }
  const merged = {};
  const sources = [
    currentYearSeasons && typeof currentYearSeasons === "object" ? currentYearSeasons : {},
    nextYearSeasons && typeof nextYearSeasons === "object" ? nextYearSeasons : {}
  ];
  for (const key of Object.keys(SEASON_EVENT_LABELS)) {
    const candidates = sources
      .map((source) => source[key])
      .filter((time) => time instanceof Date && Number.isFinite(time.getTime()));
    if (!candidates.length) continue;
    merged[key] =
      candidates.find((time) => time.getTime() > nowMs) ??
      candidates.reduce((earliest, time) => (time.getTime() < earliest.getTime() ? time : earliest));
  }
  return merged;
}

export function assembleCelestialEvents(
  {
    seasons = {},
    solarEclipse = null,
    lunarEclipse = null,
    oppositions = [],
    conjunctions = [],
    lunarApsis = null,
    elongations = []
  },
  nowMs,
  horizonDays = EVENT_LIST_HORIZON_DAYS
) {
  if (!Number.isFinite(nowMs)) {
    throw new TypeError("assembleCelestialEvents requires a finite nowMs timestamp.");
  }
  const horizonMs = nowMs + horizonDays * DAY_MS;
  const items = [];
  const push = (time, label, kind) => {
    if (time instanceof Date && Number.isFinite(time.getTime()) &&
        time.getTime() > nowMs && time.getTime() <= horizonMs) {
      items.push({ label, time, kind });
    }
  };
  for (const [key, label] of Object.entries(SEASON_EVENT_LABELS)) {
    push(seasons?.[key] ?? null, label, "season");
  }
  if (solarEclipse && solarEclipse.peak instanceof Date) {
    const pct = Number.isFinite(solarEclipse.obscuration)
      ? ` (${Math.round(solarEclipse.obscuration * 100)}% local)`
      : "";
    push(
      solarEclipse.peak,
      (eclipseEventLabel(solarEclipse.kind, "solar") || "Solar Eclipse") + pct,
      "eclipse-solar"
    );
  }
  if (lunarEclipse && lunarEclipse.peak instanceof Date) {
    push(lunarEclipse.peak, eclipseEventLabel(lunarEclipse.kind, "lunar") || "Lunar Eclipse", "eclipse-lunar");
  }
  if (Array.isArray(oppositions)) {
    for (const opposition of oppositions) {
      if (opposition && typeof opposition.body === "string") {
        push(opposition.time, `${opposition.body} Opposition`, "opposition");
      }
    }
  }
  if (Array.isArray(conjunctions)) {
    for (const conj of conjunctions.slice(0, 3)) {
      if (conj && conj.bodyA && conj.bodyB) {
        const sep = Number.isFinite(conj.separationDegrees)
          ? ` (${conj.separationDegrees.toFixed(1)}\u00B0)`
          : "";
        push(conj.time, `${conj.bodyA}–${conj.bodyB} Conjunction${sep}`, "conjunction");
      }
    }
  }
  if (lunarApsis && lunarApsis.time instanceof Date) {
    const label = lunarApsis.kind === "perigee" ? "Lunar Perigee (Supermoon)" : "Lunar Apogee (Micromoon)";
    push(lunarApsis.time, label, "lunar-apsis");
  }
  if (Array.isArray(elongations)) {
    for (const el of elongations) {
      if (el && el.body && el.time instanceof Date) {
        const deg = Number.isFinite(el.elongationDeg) ? ` (${Math.round(el.elongationDeg)}\u00B0)` : "";
        push(el.time, `${el.body} Greatest ${el.visibility === "morning" ? "Morning" : "Evening"} Elongation${deg}`, "elongation");
      }
    }
  }
  items.sort((a, b) => a.time.getTime() - b.time.getTime());
  return items.slice(0, EVENT_LIST_MAX_ITEMS).map((item) => ({
    ...item,
    countdownMs: item.time.getTime() - nowMs
  }));
}

function createDashboard(doc, options = {}) {
  const byId = (id) => doc.getElementById(id);
  const els = {
    sunrise: byId("sunrise-value"),
    sunset: byId("sunset-value"),
    astroDusk: byId("darkness-start-value"),
    astroDawn: byId("darkness-end-value"),
    twilightBar: byId("twilight-bar"),
    darkWindowPlain: byId("dark-window-plain"),
    twilightStrip: byId("twilight-strip"),
    moonIllum: byId("moon-illum-value"),
    moonPhaseName: byId("moon-phase-name"),
    moonLitPath: byId("moon-lit-path"),
    moonrise: byId("moonrise-value"),
    moonset: byId("moonset-value"),
    moonPeak: byId("moon-peak-alt"),
    fullChip: byId("next-full-chip"),
    newChip: byId("next-new-chip"),
    moonPlain: byId("moon-plain"),
    moonStrip: byId("moon-phase-strip"),
    meteorPlain: byId("meteor-plain"),
    nextShower: byId("next-shower"),
    showerPeak: byId("shower-peak"),
    showerZhr: byId("shower-zhr"),
    meteorStrip: byId("meteor-strip"),
    eventsList: byId("events-list")
  };

  const required = Object.values(els);
  if (required.some((el) => !el)) return null;

  const win = doc.defaultView;
  const opts = (options && options.dashboard) ? options.dashboard : (options || {});
  const getTime = typeof opts.getTime === "function" ? opts.getTime : () => new Date();
  const isFrozen = typeof opts.isFrozen === "function" ? opts.isFrozen : () => false;
  const onRadiantChange = typeof opts.onRadiantChange === "function" ? opts.onRadiantChange : () => {};
  const segments = Array.from(els.twilightBar.querySelectorAll(".twilight-seg"));
  const standby = new Map();
  for (const [key, el] of Object.entries(els)) {
    if (el === els.twilightBar || el === els.eventsList) continue;
    standby.set(el, {
      text: el.textContent,
      title: el.getAttribute("title"),
      path: el.hasAttribute("d") ? el.getAttribute("d") : null
    });
  }
  const standbyBarLabel = els.twilightBar.getAttribute("aria-label");
  const standbyEventsHtml = els.eventsList.innerHTML;

  const state = {
    observer: null,
    timeZone: null,
    showers: null,
    showersFailedAtMs: 0,
    lastRadiantKey: "\u0000unset"
  };

  let loadingShowers = false;
  let destroyed = false;

  function emitRadiant(marker) {
    const key = marker ? `${marker.name}|${marker.raDeg}|${marker.decDeg}` : "null";
    if (key === state.lastRadiantKey) return;
    state.lastRadiantKey = key;
    try {
      onRadiantChange(marker);
    } catch {
    }
  }

  function loadShowers() {
    if (destroyed || state.showers || loadingShowers) return;
    const now = Date.now();
    if (state.showersFailedAtMs && now - state.showersFailedAtMs < SHOWER_CATALOG_RETRY_MS) return;
    loadingShowers = true;
    fetch(new URL("./data/meteor-showers.json", import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error(`Shower catalog HTTP ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        loadingShowers = false;
        if (destroyed) return;
        state.showers = parseShowerCalendar(payload);
        state.showersFailedAtMs = 0;
        update(getTime());
      })
      .catch(() => {
        loadingShowers = false;
        if (destroyed) return;
        state.showersFailedAtMs = Date.now();
        if (!state.observer) renderStandbyCards();
        else els.meteorPlain.textContent = "Shower calendar unavailable — retrying shortly.";
      });
  }

  function setClock(el, date) {
    el.textContent = date ? formatClock(date, state.timeZone) : "\u2014";
    el.title = date ? date.toISOString() : "";
  }

  function renderStandby() {
    for (const [el, snapshot] of standby) {
      el.textContent = snapshot.text;
      if (snapshot.title !== null) el.setAttribute("title", snapshot.title);
      if (snapshot.path !== null) el.setAttribute("d", snapshot.path);
    }
    els.twilightBar.setAttribute("aria-label", standbyBarLabel);
    els.eventsList.innerHTML = standbyEventsHtml;
    for (const segment of segments) {
      segment.removeAttribute("style");
      segment.hidden = false;
      segment.classList.remove("is-now");
    }
  }

  function renderSunCard(now) {
    const today = getTwilightWindows(localMidnight(now), state.observer);
    const next = computeFollowupWindows(today, state.observer);

    setClock(els.sunrise, pickNextEvent(today.sunrise, next.sunrise, now));
    setClock(els.sunset, pickNextEvent(today.sunset, next.sunset, now));
    setClock(els.astroDusk, today.astronomicalDusk);
    setClock(els.astroDawn, next.astronomicalDawn);

    const visibleSegments = buildTwilightSegments(today, next);
    const segmentByKey = new Map(visibleSegments.map((segment) => [segment.key, segment]));
    for (const segmentEl of segments) {
      const segment = segmentByKey.get(segmentEl.dataset.stage);
      segmentEl.classList.remove("is-now");
      if (!segment) {
        segmentEl.hidden = true;
        continue;
      }
      segmentEl.hidden = false;
      segmentEl.style.flexGrow = String((segment.end.getTime() - segment.start.getTime()) / HOUR_MS);
      segmentEl.style.flexBasis = "0";
      const started = segment.start.getTime() <= now.getTime();
      const notEnded = now.getTime() < segment.end.getTime();
      if (started && notEnded) segmentEl.classList.add("is-now");
    }

    const describe = (key) => {
      const segment = segmentByKey.get(key);
      return segment ? formatDurationHM(segment.end.getTime() - segment.start.getTime()) : "\u2014";
    };
    els.twilightStrip.textContent =
      `DAY ${describe("day")} \u00B7 CIVIL ${describe("civil")} \u00B7 NAUTICAL ${describe("nautical")} ` +
      `\u00B7 DARK ${describe("astro")}`;
    els.twilightBar.setAttribute(
      "aria-label",
      visibleSegments.length
        ? `Tonight's twilight timeline: ${visibleSegments
            .map((segment) =>
              `${segment.label} ${formatDurationPlain(segment.end.getTime() - segment.start.getTime())}`)
            .join(", ")}.`
        : standbyBarLabel
    );

    const astro = segmentByKey.get("astro");
    if (astro) {
      const duration = astro.end.getTime() - astro.start.getTime();
      const active = astro.start.getTime() <= now.getTime() && now.getTime() < astro.end.getTime();
      els.darkWindowPlain.textContent = active
        ? `True darkness lasts ${formatDurationPlain(duration)} tonight — and it has begun.`
        : `True darkness lasts ${formatDurationPlain(duration)} tonight.`;
    } else if (!isDate(today.sunset) && !isDate(today.civilDusk)) {
      els.darkWindowPlain.textContent = "Polar conditions — the Sun never dips deep enough tonight.";
    } else {
      els.darkWindowPlain.textContent =
        "The Sun stays within 18\u00B0 of the horizon — no true astronomical darkness tonight.";
    }
  }

  function renderMoonCard(now) {
    const moon = getMoonData(now, state.observer);
    const riseSet = getMoonRiseSet(now, state.observer);
    const transit = getMoonTransit(now, state.observer);
    const phases = getNextMoonPhases(now);

    const illumPercent = (moon.illuminationFraction * 100).toFixed(1);
    els.moonIllum.textContent = `${illumPercent}%`;
    els.moonPhaseName.textContent = moon.phaseName;
    els.moonLitPath.setAttribute("d", moonLitPath(moon.phaseAngleDegrees));

    setClock(els.moonrise, riseSet.rise);
    setClock(els.moonset, riseSet.set);
    els.moonPeak.textContent = isDate(transit.time) ? formatDegrees(transit.altitude) : "\u2014";

    const chipText = (label, target) => target
      ? `${label} ${formatCountdownDH(target.getTime() - now.getTime())}`
      : `${label} \u2014`;
    els.fullChip.textContent = chipText("FULL MOON", phases.fullMoon);
    els.newChip.textContent = chipText("NEW MOON", phases.newMoon);
    if (phases.fullMoon) {
      els.fullChip.title =
        `${formatDateShort(phases.fullMoon, state.timeZone)} at ${formatClock(phases.fullMoon, state.timeZone)} local time`;
    }
    if (phases.newMoon) {
      els.newChip.title =
        `${formatDateShort(phases.newMoon, state.timeZone)} at ${formatClock(phases.newMoon, state.timeZone)} local time`;
    }

    const upNow = moon.altitude > 0;
    const phrase = MOON_PLAIN_PHRASES[moon.phaseName] || "";
    els.moonPlain.textContent = `${phrase} ${upNow ? "Up in the sky right now." : "Below the horizon right now."}`;

    els.moonStrip.textContent =
      `PHASE ${illumPercent}% \u00B7 AGE ${Number.isFinite(moon.ageDays) ? `${moon.ageDays.toFixed(1)}D` : "\u2014"} ` +
      `\u00B7 ALT ${formatDegrees(moon.altitude)} \u00B7 AZ ${formatDegrees(moon.azimuth, 0)}`;
  }

  function radiantHorizontalFor(raDeg, decDeg, now) {
    if (!state.observer) return null;
    try {
      return equatorialToHorizontal(raDeg, decDeg, now, state.observer);
    } catch {
      return null;
    }
  }

  function composeRadiantAdvice(raDeg, decDeg, now) {
    const horizontal = radiantHorizontalFor(raDeg, decDeg, now);
    if (horizontal && horizontal.altitude > 0) {
      const direction = describeCompassDirection(horizontal.azimuth);
      const altitudePhrase = describeAltitudePhrase(horizontal.altitude);
      if (direction && altitudePhrase) return `Look toward the ${direction}, ${altitudePhrase}.`;
    }
    if (state.observer) {
      try {
        const riseSet = getStarRiseSet(raDeg / 15, decDeg, now, state.observer);
        if (riseSet.rise instanceof Date) {
          return `Its radiant rises at ${formatClock(riseSet.rise, state.timeZone)}.`;
        }
        return "Its radiant stays below the horizon tonight.";
      } catch {
        return null;
      }
    }
    return null;
  }

  function renderCelestialEventList(now) {
    const pieces = { seasons: {}, solarEclipse: null, lunarEclipse: null, oppositions: [] };
    try {
      pieces.seasons = mergeSeasonEvents(
        getSeasonEvents(now.getUTCFullYear()),
        getSeasonEvents(now.getUTCFullYear() + 1),
        now.getTime()
      );
    } catch {
    }
    try {
      pieces.solarEclipse = getLocalSolarEclipse(now, state.observer) || getNextSolarEclipse(now);
    } catch {
      try { pieces.solarEclipse = getNextSolarEclipse(now); } catch {}
    }
    try {
      pieces.lunarEclipse = getNextLunarEclipse(now);
    } catch {
    }
    try {
      pieces.oppositions = getUpcomingOppositions(now);
    } catch {
    }
    try {
      pieces.conjunctions = getUpcomingConjunctions(now, state.observer, 60);
    } catch {
    }
    try {
      pieces.lunarApsis = getNextLunarApsis(now);
    } catch {
    }
    try {
      pieces.elongations = [
        getNextMaxElongation("Mercury", now),
        getNextMaxElongation("Venus", now)
      ].filter(Boolean);
    } catch {
    }
    const items = assembleCelestialEvents(pieces, now.getTime());
    els.eventsList.textContent = "";
    if (!items.length) {
      const empty = doc.createElement("li");
      empty.className = "empty-note";
      empty.textContent = "No notable celestial events within the next year.";
      els.eventsList.appendChild(empty);
      return;
    }
    for (const item of items) {
      const row = doc.createElement("li");
      const nameSpan = doc.createElement("span");
      nameSpan.className = "event-name";
      nameSpan.textContent = item.label;
      const countdownSpan = doc.createElement("span");
      countdownSpan.className = "event-countdown telemetry-normal";
      countdownSpan.textContent =
        `${formatCountdownDH(item.countdownMs)} \u00B7 ${formatDateShort(item.time, state.timeZone)}`;
      row.title = item.time.toISOString();
      row.append(nameSpan, countdownSpan);
      els.eventsList.appendChild(row);
    }
  }

  function renderEventsCard(now) {
    if (!state.showers) {
      loadShowers();
      return;
    }
    const resolved = resolveShowerState(state.showers, now.getTime());
    if (!resolved.featured) {
      els.meteorPlain.textContent = "No meteor shower calendar entries could be resolved.";
      emitRadiant(null);
      return;
    }
    const featured = resolved.featured;
    const shower = featured.shower;
    const rate = translateZhr(shower.zhr);
    const deltaMs = featured.peakMs - now.getTime();
    const peakDate = new Date(featured.peakMs);
    const peakLabel = `${formatDateShort(peakDate, state.timeZone)} ${formatClock(peakDate, state.timeZone)}`;
    const fadingName = resolved.fadingActive ? resolved.fadingActive.shower.name : null;

    const peakMoon = (() => {
      try {
        const m = getMoonData(peakDate, state.observer);
        const pct = Math.round(m.illuminationFraction * 100);
        if (pct >= 75) return ` Moon interference: high (${pct}% lit).`;
        if (pct >= 40) return ` Moon interference: moderate (${pct}% lit).`;
        return ` Moon interference: low (${pct}% lit).`;
      } catch {
        return "";
      }
    })();
    els.meteorPlain.textContent = composeShowerPlain({
      name: shower.name,
      deltaMs,
      peakDateLabel: formatDateShort(peakDate, state.timeZone),
      ratePhrase: rate.phrase,
      adviceText: composeRadiantAdvice(shower.radiant.raDeg, shower.radiant.decDeg, now) + peakMoon,
      featuredActive: resolved.featuredActive,
      fadingName
    });
    els.meteorPlain.title = shower.tips.join(" ");
    els.nextShower.textContent = `${shower.name} \u00B7 ${resolved.featuredActive ? "ACTIVE" : "INCOMING"}`;
    els.showerPeak.textContent = peakLabel;
    els.showerPeak.title = peakDate.toISOString();
    els.showerZhr.textContent = `${rate.perHourLabel} IDEAL`;

    const horizontal = radiantHorizontalFor(shower.radiant.raDeg, shower.radiant.decDeg, now);
    els.meteorStrip.textContent = composeShowerStrip({
      featuredActive: resolved.featuredActive,
      deltaMs,
      peakLabel,
      raHours: shower.radiant.raDeg / 15,
      decDeg: shower.radiant.decDeg,
      azimuth: horizontal ? horizontal.azimuth : null,
      altitude: horizontal ? horizontal.altitude : null
    });

    renderCelestialEventList(now);

    if (resolved.active) {
      emitRadiant({
        name: resolved.active.shower.name,
        raDeg: resolved.active.shower.radiant.raDeg,
        decDeg: resolved.active.shower.radiant.decDeg
      });
    } else {
      emitRadiant(null);
    }
  }

  function renderStandbyCards() {
    renderStandby();
    emitRadiant(null);
  }

  function update(now = null) {
    if (!state.observer) {
      renderStandbyCards();
      return;
    }
    const moment = isDate(now) ? now : new Date();
    try {
      renderSunCard(moment);
    } catch {
      renderSunFailure();
    }
    try {
      renderMoonCard(moment);
    } catch {
      renderMoonFailure();
    }
    try {
      renderEventsCard(moment);
    } catch {
      renderEventsFailure();
    }
  }

  function renderSunFailure() {
    els.darkWindowPlain.textContent = "Solar telemetry is unavailable right now — retrying shortly.";
  }

  function renderMoonFailure() {
    els.moonPlain.textContent = "Lunar telemetry is unavailable right now — retrying shortly.";
  }

  function renderEventsFailure() {
    els.meteorPlain.textContent = "Celestial event telemetry is unavailable right now — retrying shortly.";
  }

  function applyLocation(record) {
    if (!record || typeof record !== "object") {
      state.observer = null;
      state.timeZone = null;
      renderStandbyCards();
      return;
    }
    try {
      state.observer = getObserver(
        record.lat,
        record.lon,
        Number.isFinite(record.elevation) ? record.elevation : 0
      );
    } catch {
      state.observer = null;
      state.timeZone = null;
      renderStandbyCards();
      return;
    }
    state.timeZone = resolveTimeZone(record.timezone);
    update();
  }

  const onLocationChange = (event) => applyLocation(event.detail);
  win.addEventListener("locationchange", onLocationChange);
  const intervalId = win.setInterval(() => {
    if (doc?.hidden === true) return;
    if (!isFrozen()) update(getTime());
  }, REFRESH_INTERVAL_MS);
  loadShowers();
  applyLocation(loadStoredLocation());

  return {
    update,
    applyLocation,
    destroy() {
      destroyed = true;
      if (typeof win.clearInterval === "function") win.clearInterval(intervalId);
      if (typeof win.removeEventListener === "function") {
        win.removeEventListener("locationchange", onLocationChange);
      }
    }
  };
}

export function initDashboard(doc = document, options = {}) {
  return createDashboard(doc, options);
}

function createSkyViewController(doc, options = {}) {
  const win = doc.defaultView;
  const canvas = doc.getElementById("sky-canvas");
  if (!win || !canvas) return null;
  const opts = (options && options.sky) ? options.sky : (options || {});
  const getTime = typeof opts.getTime === "function" ? opts.getTime : () => new Date();
  const isFrozen = typeof opts.isFrozen === "function" ? opts.isFrozen : () => false;
  const byId = (id) => doc.getElementById(id);
  const els = {
    drawer: byId("target-drawer"),
    drawerBackdrop: byId("drawer-backdrop"),
    drawerKind: byId("drawer-kind"),
    drawerTitle: byId("drawer-title"),
    drawerClose: byId("drawer-close"),
    drawerPlain: byId("drawer-plain"),
    drawerStrip: byId("drawer-strip"),
    bodiesList: byId("visible-bodies-list"),
    liveRegion: byId("a11y-live-region")
  };
  const DRAWER_TRANSITION_MS = 260;

  let locationRecord = null;
  let timeZone = null;
  let drawerOpen = false;
  let drawerHideTimer = null;
  let lastTriggerElement = null;
  let onCompassExitHandler = null;

  function setOnCompassExit(handler) {
    onCompassExitHandler = typeof handler === "function" ? handler : null;
  }

  const targetHooks = {
    statusBadge: byId("skyview-status") || byId("sky-status-tag"),
    isSimulating: typeof isFrozen === "function" ? isFrozen : false,
    onTargetSelect(detail) {
      timeZone = resolveTimeZone(locationRecord?.timezone) || timeZone;
      highlightListRow(detail.kind === "body" ? detail.name : null);
      openDrawer(detail);
      announce(composeSelectionAnnouncement(detail));
    },
    onTargetClear() {
      highlightListRow(null);
      closeDrawer();
    },
    onCompassExit() {
      if (typeof onCompassExitHandler === "function") onCompassExitHandler();
    }
  };

  const skyview = createSkyView(canvas, targetHooks);
  const toggleButton = byId("toggle-asterisms") || byId("sky-layers-toggle");

  let overlaysEnabled = readOverlayPreference(safeWindowStorage(win));
  skyview.setOverlaysEnabled(overlaysEnabled);

  function announce(message) {
    if (!els.liveRegion || !message) return;
    els.liveRegion.textContent = "";
    win.setTimeout(() => {
      els.liveRegion.textContent = message;
    }, 30);
  }

  function fillDrawer(detail) {
    const moment = getTime();
    const obs = observerForList();
    let sunAlt = null;
    if (obs) {
      try { sunAlt = getBodyPosition("Sun", moment, obs).altitude; } catch {}
    }
    const elongationDeg =
      detail.kind === "body" && detail.name ? getSolarElongation(detail.name, moment) : null;
    const fullCon =
      !detail.constellation && Number.isFinite(detail.rightAscension) && Number.isFinite(detail.declination)
        ? getConstellationFor(detail.rightAscension, detail.declination)?.name || null
        : detail.constellation;
    const enriched = {
      ...detail,
      constellation: fullCon,
      bortleClass: loadBortleClass(safeWindowStorage(win)),
      elongationDeg,
      sunAltitudeDeg: sunAlt
    };
    els.drawerKind.textContent = `[ ${enriched.kindTag} ]`;
    els.drawerTitle.textContent = enriched.displayName;
    els.drawerPlain.textContent = composeTargetPlain(enriched);
    els.drawerStrip.textContent = composeTargetStrip(enriched, timeZone);

    const moonsStrip = byId("jupiter-moons-strip");
    if (moonsStrip) {
      if (detail.kind === "body" && detail.name === "Jupiter") {
        const moons = getJupiterMoons(moment);
        if (moons && moons.length && typeof doc.createElementNS === "function") {
          const ns = "http://www.w3.org/2000/svg";
          const svg = doc.createElementNS(ns, "svg");
          svg.setAttribute("viewBox", "-120 -18 240 36");
          svg.setAttribute("role", "img");
          svg.setAttribute("aria-label", "Galilean moons positions relative to Jupiter");
          svg.setAttribute("class", "jupiter-moons-svg");
          const jup = doc.createElementNS(ns, "circle");
          jup.setAttribute("cx", "0");
          jup.setAttribute("cy", "0");
          jup.setAttribute("r", "6");
          jup.setAttribute("class", "jm-jupiter");
          svg.appendChild(jup);
          const scale = 32;
          for (const m of moons) {
            const cx = Math.max(-108, Math.min(108, m.x * scale));
            const dot = doc.createElementNS(ns, "circle");
            dot.setAttribute("cx", cx.toFixed(1));
            dot.setAttribute("cy", "0");
            dot.setAttribute("r", "2.4");
            dot.setAttribute("class", "jm-moon");
            svg.appendChild(dot);
            const lbl = doc.createElementNS(ns, "text");
            lbl.setAttribute("x", cx.toFixed(1));
            lbl.setAttribute("y", m.x >= 0 ? "13" : "-9");
            lbl.setAttribute("text-anchor", "middle");
            lbl.setAttribute("class", "jm-label");
            lbl.textContent = m.name[0];
            svg.appendChild(lbl);
          }
          moonsStrip.textContent = "";
          const caption = doc.createElement("span");
          caption.className = "telemetry-normal jm-caption";
          caption.textContent =
            "GALILEAN MOONS: " +
            moons.map((m) => `${m.name[0]} ${m.x >= 0 ? "E" : "W"}`).join(" · ");
          moonsStrip.append(svg, caption);
          moonsStrip.hidden = false;
        } else {
          moonsStrip.hidden = true;
          moonsStrip.textContent = "";
        }
      } else {
        moonsStrip.hidden = true;
        moonsStrip.textContent = "";
      }
    }
  }

  function openDrawer(detail) {
    if (!els.drawer || !els.drawerPlain || !els.drawerStrip || !els.drawerTitle || !els.drawerKind) return;
    fillDrawer(detail);
    if (drawerHideTimer !== null) {
      win.clearTimeout(drawerHideTimer);
      drawerHideTimer = null;
    }
    if (!drawerOpen) {
      lastTriggerElement = doc.activeElement instanceof win.HTMLElement ? doc.activeElement : null;
      drawerOpen = true;
      els.drawer.removeAttribute("hidden");
      if (els.drawerBackdrop) els.drawerBackdrop.removeAttribute("hidden");
      win.requestAnimationFrame(() => {
        win.requestAnimationFrame(() => {
          els.drawer.classList.add("is-open");
          if (els.drawerBackdrop) els.drawerBackdrop.classList.add("is-open");
        });
      });
    }
    if (els.drawerClose) els.drawerClose.disabled = false;
  }

  function closeDrawer() {
    if (!els.drawer || !drawerOpen) return;
    drawerOpen = false;
    if (els.drawerClose) els.drawerClose.disabled = true;
    els.drawer.classList.remove("is-open");
    if (els.drawerBackdrop) els.drawerBackdrop.classList.remove("is-open");
    if (drawerHideTimer !== null) win.clearTimeout(drawerHideTimer);
    drawerHideTimer = win.setTimeout(() => {
      drawerHideTimer = null;
      if (!drawerOpen) {
        els.drawer.setAttribute("hidden", "");
        if (els.drawerBackdrop) els.drawerBackdrop.setAttribute("hidden", "");
      }
    }, DRAWER_TRANSITION_MS);
    if (lastTriggerElement && typeof lastTriggerElement.focus === "function") {
      lastTriggerElement.focus();
    }
    lastTriggerElement = null;
  }

  function highlightListRow(name) {
    if (!els.bodiesList) return;
    for (const row of els.bodiesList.querySelectorAll(".body-row")) {
      const active = row.dataset.body === name;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-pressed", String(active));
    }
  }

  function renderVisibleList(when = null) {
    if (!els.bodiesList) return;
    const moment = isDate(when) ? when : getTime();
    const activeElement = doc.activeElement instanceof win.HTMLElement ? doc.activeElement : null;
    const focusedRow =
      activeElement && typeof els.bodiesList.contains === "function" &&
      els.bodiesList.contains(activeElement) && activeElement.dataset
        ? activeElement
        : null;
    const focusedBody = focusedRow ? focusedRow.dataset.body ?? null : null;
    const focusedIndex = focusedRow
      ? Array.prototype.indexOf.call(els.bodiesList.querySelectorAll(".body-row"), focusedRow)
      : -1;
    const visible = locationRecord
      ? getExtendedVisibleBodies(moment, observerForList())
      : [];
    els.bodiesList.textContent = "";
    if (!visible.length) {
      const empty = doc.createElement("li");
      empty.className = "empty-note";
      empty.textContent = "No naked-eye planets or the Moon are above your horizon right now.";
      els.bodiesList.appendChild(empty);
      return;
    }
    for (const body of visible) {
      const item = doc.createElement("li");
      const row = doc.createElement("button");
      row.type = "button";
      row.className = "body-row";
      row.dataset.body = body.body;
      const direction = describeCompassDirection(body.azimuth) || "the sky";
      const altitude = Math.max(0, Math.round(body.altitude));
      row.setAttribute(
        "aria-label",
        `${body.body}, visual magnitude ${formatMagnitudeSigned(body.visualMagnitude)}, ${altitude} degrees above the ${direction} horizon — select target`
      );
      const nameSpan = doc.createElement("span");
      nameSpan.className = "body-row-name";
      nameSpan.textContent = body.body;
      const subSpan = doc.createElement("span");
      subSpan.className = "body-row-sub";
      subSpan.textContent = `${direction.charAt(0).toUpperCase()}${direction.slice(1)} \u00B7 ${altitude}\u00B0 up`;
      const magSpan = doc.createElement("span");
      magSpan.className = "body-row-mag telemetry";
      magSpan.textContent = `MAG ${formatMagnitudeSigned(body.visualMagnitude)}`;
      row.append(nameSpan, subSpan, magSpan);
      row.addEventListener("click", () => {
        if (!skyview.selectBody(body.body)) {
          announce(`${body.body} has moved below the horizon.`);
          renderVisibleList();
          return;
        }
        lastTriggerElement = row;
      });
      item.appendChild(row);
      els.bodiesList.appendChild(item);
    }
    if (focusedBody !== null) {
      const rows = els.bodiesList.querySelectorAll(".body-row");
      let restored = null;
      for (const row of rows) {
        if (row.dataset.body === focusedBody) {
          restored = row;
          break;
        }
      }
      if (!restored && focusedIndex >= 0) {
        restored = rows[Math.min(focusedIndex, rows.length - 1)] ?? null;
      }
      if (restored && typeof restored.focus === "function") restored.focus();
    }
    highlightListRow(skyview.getSelection()?.name ?? null);
  }

  let cachedObserver = null;
  function observerForList() {
    if (!locationRecord ||
        !Number.isFinite(locationRecord.lat) || !Number.isFinite(locationRecord.lon)) {
      return null;
    }
    try {
      if (!cachedObserver) {
        cachedObserver = getObserver(
          locationRecord.lat,
          locationRecord.lon,
          Number.isFinite(locationRecord.elevation) ? locationRecord.elevation : 0
        );
      }
      return cachedObserver;
    } catch {
      return null;
    }
  }

  const onDrawerCloseClick = () => skyview.clearSelection();
  if (els.drawerClose) {
    els.drawerClose.disabled = false;
    els.drawerClose.addEventListener("click", onDrawerCloseClick);
  }
  const onBackdropClick = () => {
    if (drawerOpen) skyview.clearSelection();
  };
  if (els.drawerBackdrop) {
    els.drawerBackdrop.addEventListener("click", onBackdropClick);
  }
  const onDrawerTransitionEnd = (event) => {
    if (event.target === els.drawer && !drawerOpen) {
      els.drawer.setAttribute("hidden", "");
      if (els.drawerBackdrop) els.drawerBackdrop.setAttribute("hidden", "");
    }
  };
  if (els.drawer) {
    els.drawer.addEventListener("transitionend", onDrawerTransitionEnd);
  }
  const onKeyDown = (event) => {
    if (event.key !== "Escape" || !drawerOpen) return;
    const dialog = byId("location-dialog");
    if (dialog && dialog.open) return;
    event.preventDefault();
    skyview.clearSelection();
  };
  doc.addEventListener("keydown", onKeyDown);
  const onDocumentClick = (event) => {
    if (!drawerOpen || !els.drawer) return;
    const target = event.target;
    if (!target) return;
    if (els.drawer.contains(target)) return;
    const dialog = byId("location-dialog");
    if (dialog && dialog.open) return;
    const scrubberDock = byId("time-scrubber-dock");
    if (scrubberDock && scrubberDock.contains(target)) return;
    if (els.bodiesList && els.bodiesList.contains(target)) return;
    if (target === canvas) return;
    skyview.clearSelection();
  };
  doc.addEventListener("click", onDocumentClick);

  function syncToggleButton() {
    toggleButton.setAttribute("aria-pressed", String(overlaysEnabled));
  }

  const onToggleClick = () => {
    overlaysEnabled = !overlaysEnabled;
    skyview.setOverlaysEnabled(overlaysEnabled);
    writeOverlayPreference(safeWindowStorage(win), overlaysEnabled);
    syncToggleButton();
  };

  if (toggleButton) {
    syncToggleButton();
    toggleButton.addEventListener("click", onToggleClick);
  }

  const CARDINAL_BEARINGS = {
    north: 0,
    east: 90,
    south: 180,
    west: 270
  };

  function dispatchHeadingChange(headingDeg, headingName) {
    const detail = { headingDeg, heading: headingName };
    const evt = typeof win.CustomEvent === "function"
      ? new win.CustomEvent("headingchange", { detail })
      : { type: "headingchange", detail };
    try {
      if (typeof win.dispatchEvent === "function") win.dispatchEvent(evt);
    } catch {}
    try {
      if (typeof doc.dispatchEvent === "function" && doc !== win) doc.dispatchEvent(evt);
    } catch {}
  }

  const cardinalControls = byId("reticle-controls");
  const cardinalButtons = cardinalControls && typeof cardinalControls.querySelectorAll === "function"
    ? Array.from(cardinalControls.querySelectorAll("[data-heading]"))
    : (doc.querySelectorAll ? Array.from(doc.querySelectorAll(".cardinal-controls [data-heading], .reticle-controls [data-heading]")) : []);
  const resetViewButton = byId("reset-view");

  const cardinalListeners = [];
  for (const btn of cardinalButtons) {
    btn.disabled = false;
    const headingKey = btn.dataset?.heading;
    const bearing = CARDINAL_BEARINGS[headingKey];
    if (Number.isFinite(bearing)) {
      const listener = () => {
        if (skyview.getCompassPose()) {
          skyview.setCompassPose(null);
        }
        skyview.setHeading(bearing);
        dispatchHeadingChange(bearing, headingKey);
        announce(`Facing ${headingKey.charAt(0).toUpperCase() + headingKey.slice(1)}`);
      };
      btn.addEventListener("click", listener);
      cardinalListeners.push([btn, listener]);
    }
  }

  let resetViewListener = null;
  if (resetViewButton) {
    resetViewButton.disabled = false;
    resetViewListener = () => {
      if (skyview.getCompassPose()) {
        skyview.setCompassPose(null);
      }
      skyview.clearSelection();
      skyview.setHeading(0);
      dispatchHeadingChange(0, "reset");
      announce("Sky view reset to zenith");
    };
    resetViewButton.addEventListener("click", resetViewListener);
  }

  function applyLocation(record) {
    if (!record || typeof record !== "object" ||
        !Number.isFinite(record.lat) || !Number.isFinite(record.lon)) {
      locationRecord = null;
      cachedObserver = null;
      skyview.setObserver(null);
      skyview.clearSelection();
      renderVisibleList();
      return;
    }
    locationRecord = record;
    cachedObserver = null;
    timeZone = resolveTimeZone(record.timezone);
    try {
      skyview.setObserver(
        getObserver(
          record.lat,
          record.lon,
          Number.isFinite(record.elevation) ? record.elevation : 0
        )
      );
    } catch {
      skyview.setObserver(null);
    }
    skyview.clearSelection();
    renderVisibleList();
  }

  function onIntervalTick() {
    if (isFrozen()) return;
    applyTimeChange(getTime());
  }

  function applyTimeChange(value = null) {
    const moment = isDate(value) ? value : getTime();
    skyview.setTime(moment);
    if (drawerOpen) {
      const detail = skyview.getSelection();
      if (detail) fillDrawer(detail);
      else closeDrawer();
    }
    renderVisibleList(moment);
  }

  const onLocationChange = (event) => applyLocation(event.detail);
  win.addEventListener("locationchange", onLocationChange);
  const intervalId = win.setInterval(() => {
    if (doc?.hidden === true) return;
    onIntervalTick();
  }, REFRESH_INTERVAL_MS);
  applyLocation(loadStoredLocation());
  skyview.setTime(new Date());
  canvas.skyViewController = skyview;
  return {
    ...skyview,
    applyTimeChange,
    setOnCompassExit,
    destroy() {
      if (drawerHideTimer !== null) {
        win.clearTimeout(drawerHideTimer);
        drawerHideTimer = null;
      }
      if (typeof win.clearInterval === "function") win.clearInterval(intervalId);
      if (typeof win.removeEventListener === "function") {
        win.removeEventListener("locationchange", onLocationChange);
      }
      if (typeof doc.removeEventListener === "function") {
        doc.removeEventListener("keydown", onKeyDown);
        doc.removeEventListener("click", onDocumentClick);
      }
      if (els.drawerBackdrop && typeof els.drawerBackdrop.removeEventListener === "function") {
        els.drawerBackdrop.removeEventListener("click", onBackdropClick);
      }
      if (els.drawer && typeof els.drawer.removeEventListener === "function") {
        els.drawer.removeEventListener("transitionend", onDrawerTransitionEnd);
      }
      if (els.drawerClose && typeof els.drawerClose.removeEventListener === "function") {
        els.drawerClose.removeEventListener("click", onDrawerCloseClick);
      }
      if (toggleButton && typeof toggleButton.removeEventListener === "function") {
        toggleButton.removeEventListener("click", onToggleClick);
      }
      for (const [btn, listener] of cardinalListeners) {
        if (btn && typeof btn.removeEventListener === "function") {
          btn.removeEventListener("click", listener);
        }
      }
      if (resetViewButton && resetViewListener && typeof resetViewButton.removeEventListener === "function") {
        resetViewButton.removeEventListener("click", resetViewListener);
      }
      if (typeof skyview.destroy === "function") skyview.destroy();
    }
  };
}

export function initSkyView(doc = document, options = {}) {
  return createSkyViewController(doc, options);
}

function announceToRegion(doc, win, message) {
  const region = doc.getElementById("a11y-live-region");
  if (!region || !message) return;
  region.textContent = "";
  win.setTimeout(() => {
    region.textContent = message;
  }, 30);
}

function loadSeedCatalog() {
  return fetch(new URL("./data/fallback-tle.json", import.meta.url)).then((response) => {
    if (!response.ok) throw new Error(`Seed catalog HTTP ${response.status}`);
    return response.json();
  });
}

let seedCatalogPromise = null;

function ensureTleCache() {
  if (!seedCatalogPromise) {
    seedCatalogPromise = loadSeedCatalog()
      .catch(() => null)
      .then((seedCatalog) => createTleCache({ seedCatalog }));
  }
  return seedCatalogPromise;
}

function boundFetch(win) {
  if (typeof win?.fetch === "function") return win.fetch.bind(win);
  if (typeof fetch === "function") return fetch.bind(globalThis);
  return null;
}

function bootstrapIssTracker(doc) {
  if (!doc.getElementById("iss-world-map")) return null;
  return createIssTracker(doc, {
    getTle: async (satId) => (await ensureTleCache()).getTle(satId),
    fetchImpl: boundFetch(doc.defaultView)
  });
}

function bootstrapSatelliteFleet(doc, onTrajectoryToggle, getTime, onSelectionChange) {
  if (!doc.getElementById("fleet-selector") || !doc.getElementById("iss-world-map")) return null;
  return createSatelliteFleet(doc, {
    getTle: async (satId) => (await ensureTleCache()).getTle(satId),
    fetchImpl: boundFetch(doc.defaultView),
    getTime,
    onTrajectoryToggle,
    onSelectionChange
  });
}

function bootstrapSpaceWeather(doc, getTime) {
  if (!doc.getElementById("card-space-weather")) return null;
  const bound = boundFetch(doc.defaultView);
  const feed = createAuroraFeed({ fetchImpl: bound });
  const proFeed = createSolarWindForecastFeed({ fetchImpl: bound });
  return { card: createSpaceWeatherCard({ doc, feed, proFeed, getTime }), feed, proFeed };
}

function bootstrapSkyClarity(doc, getTime) {
  if (!doc.getElementById("card-sky-clarity")) return null;
  const feed = createSkyClarityFeed({ fetchImpl: boundFetch(doc.defaultView) });
  return { card: createSkyClarityCard({ doc, feed, getTime }), feed };
}

function bootstrapOrientation(doc, skyView, options = {}) {
  if (!skyView || !doc.getElementById("look-up-trigger")) return null;
  const win = doc.defaultView || (typeof window !== "undefined" ? window : globalThis);
  let headingBeforeCompass = null;
  const opts = options || {};
  return createOrientationController(doc, {
    onAnnounce: (message) => announceToRegion(doc, win, message),
    getObserverCoords: () => {
      const rec = loadStoredLocation();
      return rec && Number.isFinite(rec.lat) && Number.isFinite(rec.lon) ? rec : null;
    },
    onReading(reading) {
      if (reading) {
        if (headingBeforeCompass === null) headingBeforeCompass = skyView.getHeading();
        const bearing = alphaHeadingToFacingBearing(reading.alphaHeadingDeg);
        if (bearing !== null) skyView.setHeading(bearing);
        if (typeof skyView.setCompassPose === "function") {
          skyView.setCompassPose({
            pitchDeg: Number.isFinite(reading.pitchDeg) ? reading.pitchDeg : 0,
            rollDeg: Number.isFinite(reading.rollDeg) ? reading.rollDeg : 0
          });
        }
        return;
      }
      if (typeof skyView.setCompassPose === "function") skyView.setCompassPose(null);
      if (headingBeforeCompass !== null) {
        skyView.setHeading(headingBeforeCompass);
        headingBeforeCompass = null;
      }
    },
    ...opts
  });
}

export const SERVICE_WORKER_SCRIPT_URL = "./sw.js";

export function registerServiceWorker(win = window, options = {}) {
  const nav = win && win.navigator;
  if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.register !== "function") {
    return null;
  }
  const opts = (options && options.serviceWorker) ? options.serviceWorker : (options || {});
  const scriptUrl =
    typeof opts.scriptUrl === "string" ? opts.scriptUrl : SERVICE_WORKER_SCRIPT_URL;
  const onSuccess = typeof opts.onSuccess === "function" ? opts.onSuccess : () => {};
  const onError = typeof opts.onError === "function" ? opts.onError : () => {};
  const registerNow = () => {
    nav.serviceWorker.register(scriptUrl, { type: "module" }).then(onSuccess, onError);
  };
  if (win.document && win.document.readyState === "complete") {
    registerNow();
  } else {
    win.addEventListener("load", registerNow);
  }
  return { scriptUrl };
}

export function initOfflineBanner(doc = document, win = doc ? doc.defaultView : null, options = {}) {
  if (!doc || !win) return null;
  const banner = doc.getElementById("offline-banner");
  if (!banner) return null;
  const opts = (options && options.offlineBanner) ? options.offlineBanner : (options || {});
  const onChange = typeof opts.onChange === "function" ? opts.onChange : () => {};
  let lastKnownOnline = null;
  const apply = (online) => {
    const next = Boolean(online);
    if (next === lastKnownOnline) return;
    lastKnownOnline = next;
    if (next) banner.setAttribute("hidden", "");
    else banner.removeAttribute("hidden");
    onChange(next);
  };
  apply(Boolean(win.navigator && win.navigator.onLine));
  const handleOffline = () => apply(false);
  const handleOnline = () => apply(true);
  win.addEventListener("offline", handleOffline);
  win.addEventListener("online", handleOnline);
  return {
    setOnline: apply,
    dispose() {
      win.removeEventListener("offline", handleOffline);
      win.removeEventListener("online", handleOnline);
    }
  };
}

export const CLEAR_DATA_BUTTON_ID = "clear-data-btn";

export function clearAllSavedData(storage, win) {
  try {
    clearScotopicPreference(storage);
    if (storage && typeof storage.clear === "function") {
      storage.clear();
    } else if (storage && typeof storage.removeItem === "function") {
      const keys = [
        "nightsky_coords",
        "nightsky_settings",
        "nightsky_scotopic",
        "nightsky_weather_data",
        "nightsky_aurora_data",
        ...TRACKED_TARGETS.map((target) => tleStorageKey(target.satId))
      ];
      for (const k of keys) {
        try {
          storage.removeItem(k);
        } catch {
        }
      }
    }
  } catch {
  }
  if (win && win.caches && typeof win.caches.keys === "function") {
    try {
      win.caches.keys().then((names) => {
        for (const name of names) {
          if (typeof name === "string" && name.includes("runtime")) {
            win.caches.delete(name).catch(() => {});
          }
        }
      }).catch(() => {});
    } catch {
    }
  }
  if (win && win.location && typeof win.location.reload === "function") {
    try {
      win.location.reload();
    } catch {
    }
  }
}

function safeWindowStorage(win) {
  try {
    return win && win.localStorage ? win.localStorage : null;
  } catch {
    return null;
  }
}

export function initClearDataButton(doc = document, win = doc ? doc.defaultView : null, options = {}) {
  if (!doc) return null;
  const button = doc.getElementById(CLEAR_DATA_BUTTON_ID);
  if (!button) return null;
  const opts = (options && options.clearData) ? options.clearData : (options || {});
  const storage = opts.storage !== undefined ? opts.storage : safeWindowStorage(win);
  const handleClear = () => {
    if (typeof opts.onClear === "function") {
      opts.onClear();
      return;
    }
    clearAllSavedData(storage, win);
  };
  button.addEventListener("click", handleClear);
  return {
    dispose() {
      button.removeEventListener("click", handleClear);
    }
  };
}

export function initScotopicToggle(doc = document, win = doc ? doc.defaultView : null, options = {}) {
  if (!doc || !win || !doc.body) return null;
  const button = doc.getElementById("scotopic-toggle");
  if (!button) return null;
  const opts = (options && options.scotopic) ? options.scotopic : (options || {});
  const storage = opts.storage !== undefined ? opts.storage : safeWindowStorage(win);
  let active = false;
  function render() {
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.classList.toggle("is-active", active);
  }
  function apply(value, persist) {
    active = Boolean(value);
    doc.body.classList.toggle(SCOTOPIC_MODE_CLASS, active);
    applyScotopicMode(doc, active);
    render();
    if (persist) writeScotopicPreference(storage, active);
  }
  const handleClick = () => apply(!active, true);
  button.addEventListener("click", handleClick);
  button.disabled = false;
  apply(readScotopicPreference(storage), false);
  return {
    get isActive() {
      return active;
    },
    set(enabled) {
      apply(Boolean(enabled), true);
    },
    dispose() {
      button.removeEventListener("click", handleClick);
      apply(false, false);
      button.disabled = true;
    }
  };
}

export function initGlobalErrorBoundary(win = window, options = {}) {
  if (!win || typeof win.addEventListener !== "function") return null;
  const opts = (options && options.errorBoundary) ? options.errorBoundary : (options || {});
  const onError = typeof opts.onError === "function" ? opts.onError : null;
  const stats = { errors: 0, rejections: 0, lastMessage: null };
  function warn(message) {
    if (typeof console !== "undefined" && console && typeof console.warn === "function") {
      console.warn(message);
    }
  }
  function describeReason(reason) {
    if (reason instanceof Error) return reason.message || String(reason);
    if (typeof reason === "string" && reason.trim()) return reason.trim();
    return String(reason ?? "unknown cause");
  }
  function notify(kind, message) {
    stats.lastMessage = message;
    warn(`[ Error Boundary ] ${kind} contained \u2014 dashboard modules keep running. Cause: ${message}`);
    if (onError) {
      try {
        onError({ kind, message });
      } catch {
      }
    }
  }
  const handleError = (event) => {
    stats.errors += 1;
    notify("runtime error", describeReason(event?.error ?? event?.message));
  };
  const handleRejection = (event) => {
    stats.rejections += 1;
    notify("unhandled rejection", describeReason(event?.reason));
  };
  win.addEventListener("error", handleError);
  win.addEventListener("unhandledrejection", handleRejection);
  return {
    stats: () => ({ ...stats }),
    dispose() {
      win.removeEventListener("error", handleError);
      win.removeEventListener("unhandledrejection", handleRejection);
    }
  };
}

export function isNetworkOffline(win = window) {
  return Boolean(win && win.navigator && win.navigator.onLine === false);
}

export function initStickyHeaderObserver(doc, win) {
  if (!doc || !win) return null;
  const header =
    (typeof doc.querySelector === "function" && doc.querySelector(".app-header")) ||
    (typeof doc.getElementById === "function" && doc.getElementById("app-header")) ||
    null;
  if (!header) return null;

  const updateHeaderHeight = () => {
    try {
      const height =
        (typeof header.getBoundingClientRect === "function" && header.getBoundingClientRect().height) ||
        header.offsetHeight ||
        64;
      if (doc.documentElement && typeof doc.documentElement.style?.setProperty === "function") {
        doc.documentElement.style.setProperty("--header-actual-height", `${Math.round(height)}px`);
      }
    } catch {
      // safe fallback
    }
  };

  updateHeaderHeight();

  let resizeObserver = null;
  if (typeof win.ResizeObserver === "function") {
    try {
      resizeObserver = new win.ResizeObserver(() => updateHeaderHeight());
      resizeObserver.observe(header);
    } catch {
      resizeObserver = null;
    }
  }

  const onResize = () => updateHeaderHeight();
  if (typeof win.addEventListener === "function") {
    win.addEventListener("resize", onResize);
  }

  return {
    update: updateHeaderHeight,
    destroy: () => {
      if (resizeObserver && typeof resizeObserver.disconnect === "function") {
        try { resizeObserver.disconnect(); } catch {}
      }
      if (typeof win.removeEventListener === "function") {
        win.removeEventListener("resize", onResize);
      }
    }
  };
}

export function initApp(doc = document, options = {}) {
  const win = doc ? doc.defaultView : null;
  if (!win) return null;

  const opts = options || {};

  let timeControl = null;
  let sky = null;
  const getTime = () => (timeControl ? timeControl.getTargetTime() : new Date());
  const isFrozen = () => Boolean(timeControl && timeControl.isSimulating());

  const dashboard = doc.getElementById("card-sun-twilight")
    ? initDashboard(doc, {
        getTime,
        isFrozen,
        onRadiantChange: (marker) => {
          if (sky) sky.setRadiant(marker);
        },
        ...((opts.dashboard && typeof opts.dashboard === "object") ? opts.dashboard : {})
      })
    : null;
  sky = doc.getElementById("sky-canvas")
    ? initSkyView(doc, {
        getTime,
        isFrozen,
        ...((opts.sky && typeof opts.sky === "object") ? opts.sky : {})
      })
    : null;
  const onPassTrajectory = (payload) => {
    if (sky) sky.setPassTrack(payload ? payload.track : null);
  };
  let issTracker = null;
  let issPassPlanner = null;
  let satelliteFleet = null;
  let stargazeScore = null;
  const spaceWeatherBundle = bootstrapSpaceWeather(doc, getTime);
  const spaceWeather = spaceWeatherBundle ? spaceWeatherBundle.card : null;
  const skyClarityBundle = bootstrapSkyClarity(doc, getTime);
  const skyClarity = skyClarityBundle ? skyClarityBundle.card : null;
  if (doc.getElementById("card-stargaze-score") && skyClarityBundle) {
    stargazeScore = createStargazeScoreCard({
      doc,
      weatherFeed: skyClarityBundle.feed,
      auroraFeed: spaceWeatherBundle ? spaceWeatherBundle.feed : null,
      getTime,
      isOffline: () => isNetworkOffline(win)
    });
  }
  let trackedRisePass = null;
  let lastRiseAnnouncedKey = null;
  function maybeAnnouncePassRise() {
    if (doc?.hidden === true) return;
    const pass = trackedRisePass;
    if (!pass || !Number.isFinite(pass.startMs)) return;
    const nowMs = Date.now();
    if (nowMs < pass.startMs || nowMs > pass.startMs + PASS_RISE_ANNOUNCE_WINDOW_MS) return;
    const key = `${Number.isFinite(pass.satId) ? pass.satId : 0}|${pass.startMs}`;
    if (key === lastRiseAnnouncedKey) return;
    lastRiseAnnouncedKey = key;
    announceToRegion(doc, win, composePassRiseAnnouncement(pass));
  }
  const emitSelectedPass = (pass) => {
    trackedRisePass = pass;
    if (stargazeScore) stargazeScore.setSelectedPass(pass);
    maybeAnnouncePassRise();
  };
  if (doc.getElementById("fleet-selector")) {
    satelliteFleet = bootstrapSatelliteFleet(doc, onPassTrajectory, getTime, emitSelectedPass);
  } else {
    issTracker = bootstrapIssTracker(doc);
    if (doc.getElementById("iss-next-pass")) {
      issPassPlanner = createIssPassPlanner(doc, {
        getSatrec: () => Promise.resolve(issTracker ? issTracker.getSatrec() : null),
        getTime,
        onTrajectoryToggle: onPassTrajectory,
        onSelectionChange: emitSelectedPass
      });
    }
  }
  timeControl = createTimeControl(doc, {
    onAnnounce: (message) => announceToRegion(doc, win, message),
    ...((opts.timeControl && typeof opts.timeControl === "object") ? opts.timeControl : {})
  });
  if (timeControl && sky && typeof sky.setSimulating === "function") {
    sky.setSimulating(Boolean(timeControl.isSimulating()));
  }
  const orientation = bootstrapOrientation(
    doc,
    sky,
    opts.orientation && typeof opts.orientation === "object" ? opts.orientation : {}
  );
  if (sky && typeof sky.setOnCompassExit === "function") {
    sky.setOnCompassExit(() => {
      if (orientation) orientation.deactivate();
    });
  }

  let cachedObserver = null;
  function applyLocationToTimeControl(record) {
    if (!timeControl) return;
    if (!record || typeof record !== "object" ||
        !Number.isFinite(record.lat) || !Number.isFinite(record.lon)) {
      cachedObserver = null;
      timeControl.setObserver(null);
      timeControl.setTimeZone(null);
      return;
    }
    cachedObserver = null;
    timeControl.setTimeZone(resolveTimeZone(record.timezone));
    try {
      cachedObserver = getObserver(
        record.lat,
        record.lon,
        Number.isFinite(record.elevation) ? record.elevation : 0
      );
    } catch {
      cachedObserver = null;
    }
    timeControl.setObserver(cachedObserver);
  }

  const onLocationChange = (event) => applyLocationToTimeControl(event.detail);
  win.addEventListener("locationchange", onLocationChange);
  applyLocationToTimeControl(loadStoredLocation());

  let onTimeChange = null;
  if (timeControl) {
    onTimeChange = (event) => {
      const detail = event.detail || {};
      const moment = detail.targetTime instanceof Date &&
        Number.isFinite(detail.targetTime.getTime())
        ? detail.targetTime
        : getTime();
      if (sky) {
        if (typeof sky.setSimulating === "function") {
          sky.setSimulating(Boolean(detail.simulated));
        }
        sky.applyTimeChange(moment);
      }
      if (dashboard) dashboard.update(moment);
      if (skyClarity) skyClarity.applyTimeChange(moment);
      if (stargazeScore) stargazeScore.applyTimeChange(moment);
    };
    win.addEventListener("timechange", onTimeChange);
  }

  const passRiseIntervalId = win.setInterval(() => {
    if (!isFrozen()) maybeAnnouncePassRise();
  }, REFRESH_INTERVAL_MS);

  const offlineBanner = initOfflineBanner(doc, win, options);
  const serviceWorker = registerServiceWorker(win, options);
  const errorBoundary = initGlobalErrorBoundary(win, options);
  const scotopic = initScotopicToggle(doc, win);
  const stickyHeader = initStickyHeaderObserver(doc, win);
  const clearData = initClearDataButton(doc, win, options);
  const wakeLock = createWakeLockController(doc, win);
  const wakeLockBtn = doc.getElementById("wake-lock-btn");
  const onWakeLockClick = async () => {
    const res = await wakeLock.toggle();
    if (wakeLockBtn) {
      wakeLockBtn.setAttribute("aria-pressed", String(res.active));
      wakeLockBtn.textContent = res.active ? "[ Awake: ON ]" : "[ Stay Awake ]";
    }
    announceToRegion(
      doc,
      win,
      res.active
        ? "Screen wake lock enabled."
        : res.supported
          ? "Screen wake lock released."
          : "Screen wake lock is not supported in this browser mode."
    );
  };
  if (wakeLockBtn) {
    if (!wakeLock.isSupported()) {
      wakeLockBtn.disabled = true;
      wakeLockBtn.title = "Screen Wake Lock is not supported in this browser.";
    } else {
      wakeLockBtn.addEventListener("click", onWakeLockClick);
    }
  }

  const shareSkyBtn = doc.getElementById("share-sky-btn");
  const onShareSkyClick = async () => {
    const loc = loadStoredLocation();
    const sel = sky && typeof sky.getSelection === "function" ? sky.getSelection() : null;
    const url = buildShareUrl({
      baseUrl: win.location ? win.location.href : "https://nightsky.local/",
      lat: loc ? loc.lat : null,
      lon: loc ? loc.lon : null,
      timeMs: isFrozen() ? getTime().getTime() : null,
      target: sel ? sel.name : null,
      scotopic: Boolean(doc.body && doc.body.classList && doc.body.classList.contains(SCOTOPIC_MODE_CLASS))
    });
    const nav = win.navigator;
    if (nav && typeof nav.share === "function") {
      try {
        await nav.share({ title: "Night Sky Right Now", url });
        return;
      } catch {
      }
    }
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === "function") {
      try {
        await nav.clipboard.writeText(url);
        announceToRegion(doc, win, "Shareable sky link copied to clipboard.");
        if (shareSkyBtn) {
          shareSkyBtn.textContent = "[ Link Copied ]";
          win.setTimeout(() => { shareSkyBtn.textContent = "[ Share Sky ]"; }, 1800);
        }
        return;
      } catch {
      }
    }
    announceToRegion(doc, win, "Unable to copy share link in this browser.");
  };
  if (shareSkyBtn) shareSkyBtn.addEventListener("click", onShareSkyClick);

  try {
    const shared = win.location ? parseShareParams(win.location.search) : null;
    if (shared) {
      if (shared.scotopic) {
        applyScotopicMode(doc, true);
      }
      if (shared.timeMs && timeControl && typeof timeControl.jumpToDate === "function") {
        timeControl.jumpToDate(new Date(shared.timeMs));
      }
    }
  } catch {
  }

  function destroy() {
    if (typeof win.clearInterval === "function") win.clearInterval(passRiseIntervalId);
    if (typeof win.removeEventListener === "function") {
      win.removeEventListener("locationchange", onLocationChange);
      if (onTimeChange) win.removeEventListener("timechange", onTimeChange);
    }
    if (dashboard && typeof dashboard.destroy === "function") dashboard.destroy();
    if (sky && typeof sky.destroy === "function") sky.destroy();
    if (timeControl && typeof timeControl.destroy === "function") timeControl.destroy();
    if (issTracker && typeof issTracker.destroy === "function") issTracker.destroy();
    if (issPassPlanner && typeof issPassPlanner.destroy === "function") issPassPlanner.destroy();
    if (satelliteFleet && typeof satelliteFleet.destroy === "function") satelliteFleet.destroy();
    if (spaceWeather && typeof spaceWeather.destroy === "function") spaceWeather.destroy();
    if (skyClarity && typeof skyClarity.destroy === "function") skyClarity.destroy();
    if (stargazeScore && typeof stargazeScore.destroy === "function") stargazeScore.destroy();
    if (orientation && typeof orientation.destroy === "function") orientation.destroy();
    if (offlineBanner && typeof offlineBanner.dispose === "function") offlineBanner.dispose();
    if (errorBoundary && typeof errorBoundary.dispose === "function") errorBoundary.dispose();
    if (scotopic && typeof scotopic.dispose === "function") scotopic.dispose();
    if (stickyHeader && typeof stickyHeader.destroy === "function") stickyHeader.destroy();
    if (clearData && typeof clearData.dispose === "function") clearData.dispose();
    if (wakeLockBtn) wakeLockBtn.removeEventListener("click", onWakeLockClick);
    if (shareSkyBtn) shareSkyBtn.removeEventListener("click", onShareSkyClick);
    if (wakeLock && typeof wakeLock.destroy === "function") wakeLock.destroy();
  }

  const app = { dashboard, sky, timeControl, issTracker, issPassPlanner, satelliteFleet, spaceWeather, skyClarity, stargazeScore, orientation, offlineBanner, serviceWorker, errorBoundary, scotopic };
  app.stickyHeader = stickyHeader;
  app.clearData = clearData;
  app.destroy = destroy;
  return app;
}

if (
  typeof document !== "undefined" &&
  (document.getElementById("card-sun-twilight") ||
    document.getElementById("sky-canvas") ||
    document.getElementById("time-scrubber-dock"))
) {
  initApp(document);
}
