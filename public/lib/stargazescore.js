import { loadStoredLocation } from "./location.js";
import { getBodyPosition, getMoonData, getObserver, getTwilightWindows } from "./astro.js";
import { latitudeAuroraVisible } from "./aurora.js";
import { interpolateAt } from "./skyclarity.js";

export const CLOUD_WEIGHT = 0.4;
export const MOON_WEIGHT = 0.3;
export const TWILIGHT_WEIGHT = 0.2;
export const BORTLE_WEIGHT = 0.1;
export const DEFAULT_BORTLE_CLASS = 5;
export const EXCELLENT_MIN_SCORE = 80;
export const GOOD_MIN_SCORE = 60;
export const FAIR_MIN_SCORE = 40;
export const IDEAL_MAX_CLOUD_PCT = 25;
export const OBSCURED_MIN_CLOUD_PCT = 70;
export const ASTRO_DARK_SUN_ALT_DEG = -18;
export const NAUTICAL_DARK_SUN_ALT_DEG = -12;
export const CIVIL_DARK_SUN_ALT_DEG = -6;
export const OUTLOOK_PROBE_MAX = 31;
export const STARGAZE_POLL_MS = 60000;
export const OFFLINE_MODE_LABEL =
  "Offline Mode: Weather data unavailable \u2014 calculated purely from astronomical darkness";

const MINUTE_MS = 60000;
const DAY_MS = 86400000;

const EMOJI_GREEN = "\u{1F7E9}";
const EMOJI_AMBER = "\u{1F7E0}";
const EMOJI_RED = "\u{1F534}";

const VERDICT_LADDER = [
  { min: EXCELLENT_MIN_SCORE, code: "excellent", verdict: "EXCELLENT OBSERVING TONIGHT" },
  { min: GOOD_MIN_SCORE, code: "good", verdict: "GOOD" },
  { min: FAIR_MIN_SCORE, code: "fair", verdict: "FAIR" },
  { min: 0, code: "poor", verdict: "POOR" }
];

const BORTLE_ANCHORS = [
  { cls: 1, score: 100 },
  { cls: 5, score: 50 },
  { cls: 9, score: 10 }
];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function moonDarknessScore(illuminationFraction, moonAltitudeDeg) {
  if (!Number.isFinite(illuminationFraction) || !Number.isFinite(moonAltitudeDeg)) {
    return null;
  }
  const illumination = clamp(illuminationFraction, 0, 1);
  const altitudeFactor = Math.max(0, Math.sin((moonAltitudeDeg * Math.PI) / 180));
  return 100 * (1 - illumination * altitudeFactor);
}

export function twilightScore(sunAltitudeDeg) {
  if (!Number.isFinite(sunAltitudeDeg)) return null;
  if (sunAltitudeDeg < ASTRO_DARK_SUN_ALT_DEG) return 100;
  if (sunAltitudeDeg < NAUTICAL_DARK_SUN_ALT_DEG) return 60;
  if (sunAltitudeDeg < CIVIL_DARK_SUN_ALT_DEG) return 20;
  return 0;
}

export function twilightBandName(sunAltitudeDeg) {
  if (!Number.isFinite(sunAltitudeDeg)) return null;
  if (sunAltitudeDeg < ASTRO_DARK_SUN_ALT_DEG) return "DARK";
  if (sunAltitudeDeg < NAUTICAL_DARK_SUN_ALT_DEG) return "NAUTICAL";
  if (sunAltitudeDeg < CIVIL_DARK_SUN_ALT_DEG) return "CIVIL";
  return "DAY";
}

export function bortleScore(bortleClass = DEFAULT_BORTLE_CLASS) {
  const value = Number.isFinite(bortleClass) ? bortleClass : DEFAULT_BORTLE_CLASS;
  if (value <= BORTLE_ANCHORS[0].cls) return BORTLE_ANCHORS[0].score;
  for (let index = 1; index < BORTLE_ANCHORS.length; index++) {
    const upper = BORTLE_ANCHORS[index];
    const lower = BORTLE_ANCHORS[index - 1];
    if (value <= upper.cls) {
      const fraction = (value - lower.cls) / (upper.cls - lower.cls);
      return lower.score + (upper.score - lower.score) * fraction;
    }
  }
  return BORTLE_ANCHORS[BORTLE_ANCHORS.length - 1].score;
}

export function classifyVerdict(score) {
  if (!Number.isFinite(score)) return null;
  const verdict = VERDICT_LADDER.find((band) => score >= band.min);
  return { ...verdict };
}

export function computeStargazeScore({
  cloudCoverPct = null,
  illuminationFraction = null,
  moonAltitudeDeg = null,
  sunAltitudeDeg = null,
  bortleClass = DEFAULT_BORTLE_CLASS
} = {}) {
  const factors = {
    cloud: Number.isFinite(cloudCoverPct) ? clamp(100 - cloudCoverPct, 0, 100) : null,
    moon: moonDarknessScore(illuminationFraction, moonAltitudeDeg),
    twilight: twilightScore(sunAltitudeDeg),
    bortle: bortleScore(bortleClass)
  };
  const components = [
    { weight: CLOUD_WEIGHT, value: factors.cloud },
    { weight: MOON_WEIGHT, value: factors.moon },
    { weight: TWILIGHT_WEIGHT, value: factors.twilight },
    { weight: BORTLE_WEIGHT, value: factors.bortle }
  ];
  let weightedSum = 0;
  let totalWeight = 0;
  for (const component of components) {
    if (component.value === null || !Number.isFinite(component.value)) continue;
    weightedSum += component.value * component.weight;
    totalWeight += component.weight;
  }
  if (totalWeight <= 0) return null;
  const raw = weightedSum / totalWeight;
  const score = clamp(Math.round(raw), 0, 100);
  return {
    score,
    raw,
    complete: factors.cloud !== null && factors.moon !== null && factors.twilight !== null,
    verdict: classifyVerdict(score),
    factors
  };
}

export function sampleCloudAt(samples, whenMs) {
  if (!Array.isArray(samples) || samples.length === 0 || !Number.isFinite(whenMs)) {
    return null;
  }
  const first = samples[0].time.getTime();
  const last = samples[samples.length - 1].time.getTime();
  if (whenMs < first || whenMs > last) return null;
  const view = interpolateAt(samples, whenMs);
  return view && Number.isFinite(view.cloudCover) ? view.cloudCover : null;
}

export function windowCloudOutlook(samples, startMs, endMs) {
  if (
    !Array.isArray(samples) || samples.length === 0 ||
    !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs
  ) {
    return null;
  }
  const duration = endMs - startMs;
  const probes = clamp(Math.ceil(duration / MINUTE_MS) + 1, 2, OUTLOOK_PROBE_MAX);
  let sum = 0;
  let count = 0;
  for (let index = 0; index < probes; index++) {
    const atMs = startMs + (duration * index) / (probes - 1);
    const cloud = sampleCloudAt(samples, atMs);
    if (cloud === null) return null;
    sum += cloud;
    count++;
  }
  return count > 0 ? sum / count : null;
}

export function composePassCloudBadge(cloudPercent) {
  if (!Number.isFinite(cloudPercent)) {
    return { text: "[ CLOUD OUTLOOK UNAVAILABLE ]", cls: "is-unknown" };
  }
  const rounded = Math.round(cloudPercent);
  if (rounded < IDEAL_MAX_CLOUD_PCT) {
    return {
      text: `${EMOJI_GREEN} [ ${rounded}% CLOUDS \u2014 IDEAL VISIBILITY ]`,
      cls: "is-ideal"
    };
  }
  if (rounded <= OBSCURED_MIN_CLOUD_PCT) {
    return {
      text: `${EMOJI_AMBER} [ ${rounded}% CLOUDS \u2014 PARTIALLY VISIBLE ]`,
      cls: "is-partial"
    };
  }
  return {
    text: `${EMOJI_RED} [ ${rounded}% CLOUDS \u2014 OBSCURED BY OVERCAST ]`,
    cls: "is-obscured"
  };
}

export function composeAuroraCloudBadge({
  activity = "unknown",
  latitudeDeg = null,
  cloudPercent = null
} = {}) {
  if (activity === "unknown") {
    return { text: "[ SPACE WEATHER UNAVAILABLE ]", cls: "is-unknown" };
  }
  if (activity === "quiet") {
    return { text: "[ AURORA BELOW YOUR LATITUDE ]", cls: "is-dim" };
  }
  const pole = Number.isFinite(latitudeDeg) && latitudeDeg < 0 ? "SOUTHERN" : "NORTHERN";
  if (!Number.isFinite(cloudPercent)) {
    return { text: "[ CLOUD OUTLOOK UNAVAILABLE ]", cls: "is-unknown" };
  }
  const rounded = Math.round(cloudPercent);
  if (rounded < IDEAL_MAX_CLOUD_PCT) {
    return { text: `${EMOJI_GREEN} [ CLEAR ${pole} HORIZON ]`, cls: "is-ideal" };
  }
  if (rounded <= OBSCURED_MIN_CLOUD_PCT) {
    return {
      text: `${EMOJI_AMBER} [ ${rounded}% CLOUDS \u2014 PARTIALLY VISIBLE ]`,
      cls: "is-partial"
    };
  }
  return { text: `${EMOJI_RED} [ ${pole} HORIZON OVERCAST ]`, cls: "is-obscured" };
}

export function formatAmPmClock(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "\u2014";
  try {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    }).format(date);
  } catch {
    return "\u2014";
  }
}

export function composeScorePlain({
  illuminationFraction = null,
  moonAltitudeDeg = null,
  moonPhaseName = null,
  cloudPercent = null,
  darknessUntilLabel = null,
  offlineMode = false
} = {}) {
  const parts = [];
  if (Number.isFinite(illuminationFraction) && Number.isFinite(moonAltitudeDeg)) {
    const percent = Math.round(clamp(illuminationFraction, 0, 1) * 100);
    const descriptor =
      typeof moonPhaseName === "string" && moonPhaseName.trim()
        ? moonPhaseName.trim().toLowerCase().replace(/\s*moon$/i, "")
        : "lit";
    const position = moonAltitudeDeg > 0 ? "above the horizon" : "below the horizon";
    parts.push(`Moon is ${percent}% ${descriptor} ${position}`);
  }
  if (Number.isFinite(cloudPercent)) {
    parts.push(`skies ${Math.round(cloudPercent)}% clouds`);
  } else if (offlineMode === true) {
    parts.push(OFFLINE_MODE_LABEL);
  } else {
    parts.push("cloud outlook unavailable");
  }
  if (typeof darknessUntilLabel === "string" && darknessUntilLabel.trim()) {
    parts.push(`true darkness until ${darknessUntilLabel.trim()}`);
  }
  return parts.join(", ") + ".";
}

export function composeScoreStrip({
  score = null,
  illuminationFraction = null,
  sunAltitudeDeg = null,
  cloudPercent = null,
  bortleClass = null
} = {}) {
  return [
    `SCORE ${Number.isFinite(score) ? score : "\u2014"}`,
    `MOON ${
      Number.isFinite(illuminationFraction)
        ? `${Math.round(clamp(illuminationFraction, 0, 1) * 100)}%`
        : "\u2014"
    }`,
    `TWILIGHT ${twilightBandName(sunAltitudeDeg) ?? "\u2014"}`,
    `CLOUDS ${Number.isFinite(cloudPercent) ? `${Math.round(cloudPercent)}%` : "\u2014%"}`,
    `BORTLE ${Number.isFinite(bortleClass) ? Math.round(bortleClass) : "\u2014"}`
  ].join(" \u00B7 ");
}

export function composeScoreMeterLabel(score) {
  const verdict = classifyVerdict(score);
  const verdictText = verdict ? verdict.verdict.toLowerCase() : "unrated";
  const shown = Number.isFinite(score) ? score : "\u2014";
  return `Stargaze score ${shown} of 100 \u2014 ${verdictText}.`;
}

function hideBadge(el) {
  el.hidden = true;
  el.textContent = "";
  el.className = "hud-tag pass-badge";
}

export function createStargazeScoreCard({
  doc,
  weatherFeed,
  auroraFeed = null,
  getTime = () => new Date(),
  pollMs = STARGAZE_POLL_MS,
  isOffline = () => false
} = {}) {
  if (!doc || !weatherFeed) return null;
  const win = doc.defaultView;
  if (!win) return null;
  const byId = (id) => doc.getElementById(id);
  const els = {
    hero: byId("score-hero-value"),
    verdict: byId("score-verdict"),
    meter: byId("score-meter"),
    meterFill: byId("score-meter-fill"),
    plain: byId("score-plain"),
    strip: byId("score-strip")
  };
  if (Object.values(els).some((el) => !el)) return null;
  const passBadge = byId("iss-cloud-badge");
  const auroraBadge = byId("aurora-cloud-badge");

  const standby = new Map();
  for (const [key, el] of Object.entries(els)) {
    standby.set(key, {
      text: el.textContent,
      title: el.getAttribute("title"),
      ariaLabel: el.getAttribute("aria-label"),
      width: el.style && typeof el.style === "object" ? el.style.width ?? "" : ""
    });
  }

  const state = {
    record: null,
    snapshot: null,
    aurora: null,
    selectedPass: null,
    passBadgeKey: "",
    auroraBadgeKey: ""
  };

  function momentMs() {
    const moment = getTime();
    return moment instanceof Date && Number.isFinite(moment.getTime())
      ? moment.getTime()
      : null;
  }

  function observerFor() {
    if (!state.record) return null;
    try {
      return getObserver(
        state.record.lat,
        state.record.lon,
        Number.isFinite(state.record.elevation) ? state.record.elevation : 0
      );
    } catch {
      return null;
    }
  }

  function localMidnight(ms) {
    const date = new Date(ms);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }

  function darknessLabelFor(nowMs, observer) {
    try {
      let dawn =
        getTwilightWindows(new Date(localMidnight(nowMs)), observer).astronomicalDawn;
      if (!(dawn instanceof Date) || dawn.getTime() <= nowMs) {
        dawn = getTwilightWindows(new Date(localMidnight(nowMs) + DAY_MS), observer)
          .astronomicalDawn;
      }
      if (dawn instanceof Date && dawn.getTime() > nowMs) return formatAmPmClock(dawn);
    } catch {
    }
    return null;
  }

  function renderFailure() {
    els.plain.textContent = "Sky telemetry is unavailable right now \u2014 retrying shortly.";
  }

  function renderScore() {
    const nowMs = momentMs();
    const observer = observerFor();
    if (nowMs === null || !observer) return;
    let sunAltitude = null;
    let moon = null;
    try {
      sunAltitude = getBodyPosition("Sun", new Date(nowMs), observer).altitude;
    } catch {
    }
    try {
      moon = getMoonData(new Date(nowMs), observer);
    } catch {
    }
    if (sunAltitude === null && !moon) {
      renderFailure();
      return;
    }
    const illuminationFraction = moon ? moon.illuminationFraction : null;
    const moonAltitudeDeg = moon ? moon.altitude : null;
    const moonPhaseName = moon ? moon.phaseName : null;
    const cloudPercent = state.snapshot
      ? sampleCloudAt(state.snapshot.samples, nowMs)
      : null;
    const result = computeStargazeScore({
      cloudCoverPct: cloudPercent,
      illuminationFraction,
      moonAltitudeDeg,
      sunAltitudeDeg: sunAltitude
    });
    els.hero.textContent = result ? String(result.score) : "\u2014";
    if (result) {
      els.verdict.hidden = false;
      els.verdict.className = `hud-tag pass-badge score-verdict is-${result.verdict.code}`;
      els.verdict.textContent = `[ ${result.verdict.verdict} ]`;
      els.meterFill.style.width = `${result.score}%`;
      els.meterFill.className = `score-meter-fill is-${result.verdict.code}`;
      els.meter.setAttribute("aria-label", composeScoreMeterLabel(result.score));
    } else {
      els.verdict.hidden = true;
      els.meter.setAttribute("aria-label", composeScoreMeterLabel(null));
    }
    els.plain.textContent = composeScorePlain({
      illuminationFraction,
      moonAltitudeDeg,
      moonPhaseName,
      cloudPercent,
      darknessUntilLabel: darknessLabelFor(nowMs, observer),
      offlineMode: !Number.isFinite(cloudPercent) && isOffline() === true
    });
    els.strip.textContent = composeScoreStrip({
      score: result ? result.score : null,
      illuminationFraction,
      sunAltitudeDeg: sunAltitude,
      cloudPercent,
      bortleClass: DEFAULT_BORTLE_CLASS
    });
  }

  function renderPassBadge() {
    if (!passBadge) return;
    const pass = state.selectedPass;
    if (!pass) {
      if (state.passBadgeKey !== "") {
        state.passBadgeKey = "";
        hideBadge(passBadge);
      }
      return;
    }
    const outlook =
      state.snapshot &&
      Number.isFinite(pass.startMs) &&
      Number.isFinite(pass.endMs)
        ? windowCloudOutlook(state.snapshot.samples, pass.startMs, pass.endMs)
        : null;
    const composed = composePassCloudBadge(outlook);
    const key = `${pass.startMs}|${pass.endMs}|${composed.text}`;
    if (key === state.passBadgeKey) return;
    state.passBadgeKey = key;
    passBadge.hidden = false;
    passBadge.className = `hud-tag pass-badge ${composed.cls}`;
    passBadge.textContent = composed.text;
  }

  function renderAuroraBadge() {
    if (!auroraBadge) return;
    const nowMs = momentMs();
    if (!state.record || nowMs === null) {
      if (state.auroraBadgeKey !== "") {
        state.auroraBadgeKey = "";
        hideBadge(auroraBadge);
      }
      return;
    }
    const kp = state.aurora && Number.isFinite(state.aurora.kp) ? state.aurora.kp : null;
    const activity =
      kp === null
        ? "unknown"
        : latitudeAuroraVisible(kp, state.record.lat)
          ? "visible"
          : "quiet";
    const cloudPercent = state.snapshot
      ? sampleCloudAt(state.snapshot.samples, nowMs)
      : null;
    const composed = composeAuroraCloudBadge({
      activity,
      latitudeDeg: state.record.lat,
      cloudPercent
    });
    if (composed.text === state.auroraBadgeKey) return;
    state.auroraBadgeKey = composed.text;
    auroraBadge.hidden = false;
    auroraBadge.className = `hud-tag pass-badge ${composed.cls}`;
    auroraBadge.textContent = composed.text;
  }

  function renderAll() {
    renderScore();
    renderPassBadge();
    renderAuroraBadge();
  }

  function restoreStandby() {
    for (const [key, el] of Object.entries(els)) {
      const snapshot = standby.get(key);
      el.textContent = snapshot.text;
      if (snapshot.title !== null) el.setAttribute("title", snapshot.title);
      else el.removeAttribute("title");
      if (snapshot.ariaLabel !== null) el.setAttribute("aria-label", snapshot.ariaLabel);
      else el.removeAttribute("aria-label");
      if (el.style && typeof el.style === "object") el.style.width = "";
    }
    els.verdict.hidden = true;
    if (passBadge) {
      state.passBadgeKey = "";
      hideBadge(passBadge);
    }
    if (auroraBadge) {
      state.auroraBadgeKey = "";
      hideBadge(auroraBadge);
    }
  }

  function refresh() {
    if (!state.record) return;
    weatherFeed
      .getWeather(state.record.lat, state.record.lon)
      .then((snapshot) => {
        state.snapshot = snapshot;
        renderAll();
      })
      .catch(() => {
        state.snapshot = null;
        renderAll();
      });
    if (auroraFeed) {
      auroraFeed
        .getSpaceWeather()
        .then((data) => {
          state.aurora = data;
          renderAuroraBadge();
        })
        .catch(() => {
          state.aurora = null;
          renderAuroraBadge();
        });
    }
  }

  function applyLocation(record) {
    if (
      !record ||
      typeof record !== "object" ||
      !Number.isFinite(record.lat) ||
      !Number.isFinite(record.lon)
    ) {
      state.record = null;
      state.snapshot = null;
      state.aurora = null;
      restoreStandby();
      return;
    }
    state.record = { lat: record.lat, lon: record.lon, elevation: record.elevation };
    refresh();
  }

  function applyTimeChange(moment = null) {
    if (!state.record) return;
    const ms = moment instanceof Date ? moment.getTime() : moment;
    if (!Number.isFinite(ms)) return;
    renderAll();
  }

  function setSelectedPass(pass) {
    state.selectedPass = pass && typeof pass === "object" ? pass : null;
    renderPassBadge();
  }

  function tick() {
    if (doc.hidden) return;
    refresh();
  }

  function onLocationChange(event) {
    applyLocation(event && event.detail ? event.detail : null);
  }

  const intervalId = win.setInterval(tick, pollMs);
  win.addEventListener("locationchange", onLocationChange);

  applyLocation(loadStoredLocation());

  return {
    refresh,
    applyLocation,
    applyTimeChange,
    setSelectedPass,
    destroy() {
      win.clearInterval(intervalId);
      win.removeEventListener("locationchange", onLocationChange);
    },
    getTime
  };
}
