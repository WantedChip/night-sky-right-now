import {
  getObserver,
  getMoonData,
  getTwilightWindows,
  getMoonRiseSet,
  getMoonTransit,
  getNextMoonPhases,
  getVisibleBodies
} from "./lib/astro.js";
import { createSkyView } from "./lib/skyview.js";
import { createTimeControl } from "./lib/timecontrol.js";
import { loadStoredLocation } from "./lib/location.js";

const REFRESH_INTERVAL_MS = 30000;
const MINUTE_MS = 60000;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;

const OVERLAY_PREF_KEY = "nightsky_settings";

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
  if (detail.altitude <= 0 || !direction || !altitudePhrase) {
    return `${detail.displayName} is below the horizon right now. ${brightness} \u2022 Naked Eye.`;
  }
  const constellationSentence = detail.constellation
    ? ` Within ${detail.constellation}.`
    : "";
  return `Look ${direction}, ${altitudePhrase}. ${brightness} \u2022 Naked Eye.${constellationSentence}`;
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
  return `Selected ${detail.displayName}, magnitude ${magnitude}, altitude ${altitude} degrees ${direction}.`;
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
    moonStrip: byId("moon-phase-strip")
  };

  const required = Object.values(els);
  if (required.some((el) => !el)) return null;

  const win = doc.defaultView;
  const getTime = typeof options.getTime === "function" ? options.getTime : () => new Date();
  const isFrozen = typeof options.isFrozen === "function" ? options.isFrozen : () => false;
  const segments = Array.from(els.twilightBar.querySelectorAll(".twilight-seg"));
  const standby = new Map();
  for (const [key, el] of Object.entries(els)) {
    if (el === els.twilightBar) continue;
    standby.set(el, {
      text: el.textContent,
      title: el.getAttribute("title"),
      path: el.hasAttribute("d") ? el.getAttribute("d") : null
    });
  }
  const standbyBarLabel = els.twilightBar.getAttribute("aria-label");

  const state = { observer: null, timeZone: null };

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

  function renderStandbyCards() {
    renderStandby();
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
  }

  function renderSunFailure() {
    els.darkWindowPlain.textContent = "Solar telemetry is unavailable right now — retrying shortly.";
  }

  function renderMoonFailure() {
    els.moonPlain.textContent = "Lunar telemetry is unavailable right now — retrying shortly.";
  }

  function applyLocation(record) {
    if (!record || typeof record !== "object") {
      state.observer = null;
      state.timeZone = null;
      renderStandby();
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
      renderStandby();
      return;
    }
    state.timeZone = resolveTimeZone(record.timezone);
    update();
  }

  win.addEventListener("locationchange", (event) => applyLocation(event.detail));
  win.setInterval(() => {
    if (!isFrozen()) update(getTime());
  }, REFRESH_INTERVAL_MS);
  applyLocation(loadStoredLocation());

  return { update, applyLocation };
}

export function initDashboard(doc = document, options = {}) {
  return createDashboard(doc, options);
}

function createSkyViewController(doc, options = {}) {
  const win = doc.defaultView;
  const canvas = doc.getElementById("sky-canvas");
  if (!win || !canvas) return null;
  const getTime = typeof options.getTime === "function" ? options.getTime : () => new Date();
  const isFrozen = typeof options.isFrozen === "function" ? options.isFrozen : () => false;
  const byId = (id) => doc.getElementById(id);
  const els = {
    drawer: byId("target-drawer"),
    drawerKind: byId("drawer-kind"),
    drawerTitle: byId("drawer-title"),
    drawerClose: byId("drawer-close"),
    drawerPlain: byId("drawer-plain"),
    drawerStrip: byId("drawer-strip"),
    bodiesList: byId("visible-bodies-list"),
    liveRegion: byId("a11y-live-region")
  };
  const DRAWER_TRANSITION_MS = 260;

  const targetHooks = {
    onTargetSelect(detail) {
      timeZone = resolveTimeZone(locationRecord?.timezone) || timeZone;
      highlightListRow(detail.kind === "body" ? detail.name : null);
      openDrawer(detail);
      announce(composeSelectionAnnouncement(detail));
    },
    onTargetClear() {
      highlightListRow(null);
      closeDrawer();
    }
  };

  const skyview = createSkyView(canvas, targetHooks);
  const toggleButton = byId("sky-layers-toggle");

  let overlaysEnabled = readOverlayPreference(win.localStorage || {
    getItem: () => null,
    setItem: () => {}
  });
  skyview.setOverlaysEnabled(overlaysEnabled);

  let locationRecord = null;
  let timeZone = null;
  let drawerOpen = false;
  let drawerHideTimer = null;
  let lastTriggerElement = null;

  function announce(message) {
    if (!els.liveRegion || !message) return;
    els.liveRegion.textContent = "";
    win.setTimeout(() => {
      els.liveRegion.textContent = message;
    }, 30);
  }

  function fillDrawer(detail) {
    els.drawerKind.textContent = `[ ${detail.kindTag} ]`;
    els.drawerTitle.textContent = detail.displayName;
    els.drawerPlain.textContent = composeTargetPlain(detail);
    els.drawerStrip.textContent = composeTargetStrip(detail, timeZone);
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
      win.requestAnimationFrame(() => {
        win.requestAnimationFrame(() => els.drawer.classList.add("is-open"));
      });
    }
    if (els.drawerClose) els.drawerClose.disabled = false;
  }

  function closeDrawer() {
    if (!els.drawer || !drawerOpen) return;
    drawerOpen = false;
    if (els.drawerClose) els.drawerClose.disabled = true;
    els.drawer.classList.remove("is-open");
    if (drawerHideTimer !== null) win.clearTimeout(drawerHideTimer);
    drawerHideTimer = win.setTimeout(() => {
      drawerHideTimer = null;
      if (!drawerOpen) els.drawer.setAttribute("hidden", "");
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
    const visible = locationRecord
      ? getVisibleBodies(moment, observerForList())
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

  if (els.drawerClose) {
    els.drawerClose.disabled = false;
    els.drawerClose.addEventListener("click", () => skyview.clearSelection());
  }
  if (els.drawer) {
    els.drawer.addEventListener("transitionend", (event) => {
      if (event.target === els.drawer && !drawerOpen) {
        els.drawer.setAttribute("hidden", "");
      }
    });
  }
  doc.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !drawerOpen) return;
    const dialog = byId("location-dialog");
    if (dialog && dialog.open) return;
    event.preventDefault();
    skyview.clearSelection();
  });

  function syncToggleButton() {
    toggleButton.setAttribute("aria-pressed", String(overlaysEnabled));
  }

  if (toggleButton) {
    syncToggleButton();
    toggleButton.addEventListener("click", () => {
      overlaysEnabled = !overlaysEnabled;
      skyview.setOverlaysEnabled(overlaysEnabled);
      writeOverlayPreference(win.localStorage, overlaysEnabled);
      syncToggleButton();
    });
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

  win.addEventListener("locationchange", (event) => applyLocation(event.detail));
  win.setInterval(onIntervalTick, REFRESH_INTERVAL_MS);
  applyLocation(loadStoredLocation());
  skyview.setTime(new Date());
  canvas.skyViewController = skyview;
  return {
    ...skyview,
    applyTimeChange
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

export function initApp(doc = document) {
  const win = doc.defaultView;
  if (!win) return null;

  let timeControl = null;
  const getTime = () => (timeControl ? timeControl.getTargetTime() : new Date());
  const isFrozen = () => Boolean(timeControl && timeControl.isSimulating());

  const dashboard = doc.getElementById("card-sun-twilight")
    ? initDashboard(doc, { getTime, isFrozen })
    : null;
  const sky = doc.getElementById("sky-canvas") ? initSkyView(doc, { getTime, isFrozen }) : null;
  timeControl = createTimeControl(doc, {
    onAnnounce: (message) => announceToRegion(doc, win, message)
  });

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

  win.addEventListener("locationchange", (event) => applyLocationToTimeControl(event.detail));
  applyLocationToTimeControl(loadStoredLocation());

  if (timeControl) {
    win.addEventListener("timechange", (event) => {
      const detail = event.detail || {};
      const moment = detail.targetTime instanceof Date &&
        Number.isFinite(detail.targetTime.getTime())
        ? detail.targetTime
        : getTime();
      if (sky) sky.applyTimeChange(moment);
      if (dashboard) dashboard.update(moment);
    });
  }

  return { dashboard, sky, timeControl };
}

if (
  typeof document !== "undefined" &&
  (document.getElementById("card-sun-twilight") ||
    document.getElementById("sky-canvas") ||
    document.getElementById("time-scrubber-dock"))
) {
  initApp(document);
}
