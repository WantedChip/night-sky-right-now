import { loadStoredLocation } from "./location.js";
import { composeRetryCountdownBadge, fetchWithRetry } from "./network.js";

export const OPEN_METEO_FORECAST_ENDPOINT =
  "https://api.open-meteo.com/v1/forecast";
export const SKY_CLARITY_HOURLY_VARIABLES = [
  "cloud_cover",
  "cloud_cover_low",
  "cloud_cover_mid",
  "cloud_cover_high",
  "visibility",
  "relative_humidity_2m"
];
export const SKY_CLARITY_EXTRA_VARIABLES = [
  "temperature_2m",
  "dew_point_2m",
  "wind_speed_10m",
  "wind_gusts_10m",
  "precipitation_probability",
  "wind_speed_250hPa"
];
export const FORECAST_DAYS = 2;
export const SKY_CLARITY_TTL_MS = 3600000;
export const SKY_CLARITY_STORAGE_KEY = "nightsky_weather_data";
export const SKY_CLARITY_FETCH_TIMEOUT_MS = 8000;
export const SKY_CLARITY_RETRY_MS = 30000;
export const SKY_CLARITY_POLL_MS = 60000;
export const SKY_CLARITY_RECORD_VERSION = 1;
export const COORDINATE_MATCH_TOLERANCE_DEG = 0.01;
export const OVERCAST_CLOUD_PCT = 80;
export const PRISTINE_MAX_TOTAL_CLOUD_PCT = 10;
export const PRISTINE_MAX_LOW_CLOUD_PCT = 20;
export const PRISTINE_MAX_MID_CLOUD_PCT = 30;
export const PRISTINE_MIN_VISIBILITY_M = 15000;
export const GOOD_MAX_TOTAL_CLOUD_PCT = 35;
export const GOOD_MAX_LAYER_CLOUD_PCT = 45;
export const CONDENSATION_RH_PCT = 90;

const HOURLY_COLUMNS = [
  { key: "cloud_cover", field: "cloudCover", min: 0, max: 100, required: true },
  { key: "cloud_cover_low", field: "cloudCoverLow", min: 0, max: 100, required: true },
  { key: "cloud_cover_mid", field: "cloudCoverMid", min: 0, max: 100, required: true },
  { key: "cloud_cover_high", field: "cloudCoverHigh", min: 0, max: 100, required: true },
  { key: "visibility", field: "visibilityM", min: 0, max: Number.POSITIVE_INFINITY, required: true },
  { key: "relative_humidity_2m", field: "humidity", min: 0, max: 100, required: true },
  { key: "temperature_2m", field: "temperatureC", min: -90, max: 70, required: false },
  { key: "dew_point_2m", field: "dewPointC", min: -90, max: 60, required: false },
  { key: "wind_speed_10m", field: "windSpeedKmh", min: 0, max: 300, required: false },
  { key: "wind_gusts_10m", field: "windGustKmh", min: 0, max: 400, required: false },
  { key: "precipitation_probability", field: "precipProbPct", min: 0, max: 100, required: false },
  { key: "wind_speed_250hPa", field: "jetStreamKmh", min: 0, max: 500, required: false }
];

const NAIVE_LOCAL_HOUR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

const CLARITY_RATINGS = {
  pristine: { code: "pristine", label: "Pristine", badge: "[ PRISTINE ]" },
  good: { code: "good", label: "Good", badge: "[ GOOD ]" },
  fair: { code: "fair", label: "Fair", badge: "[ FAIR ]" },
  poor: { code: "poor", label: "Poor / Overcast", badge: "[ POOR / OVERCAST ]" }
};

const CLOUD_CONDITION_SENTENCES = {
  pristine:
    "Skies are effectively cloud-free \u2014 pristine conditions for stargazing.",
  good:
    "Mostly clear with scattered thin cloud \u2014 good conditions for observing.",
  fair: "Broken cloud overhead \u2014 expect gaps between the clouds.",
  poor:
    "Overcast skies wash out the faint stars \u2014 only bright planets punch through."
};

const OFFLINE_PLAIN =
  "Weather forecast offline \u2014 showing pure astronomical sky";

function validateCoordinates(latitude, longitude) {
  if (
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180
  ) {
    throw new TypeError("Observer coordinates out of range for Open-Meteo forecast.");
  }
}

export function buildForecastUrl(
  latitude,
  longitude,
  endpoint = OPEN_METEO_FORECAST_ENDPOINT
) {
  validateCoordinates(latitude, longitude);
  const allVars = [...SKY_CLARITY_HOURLY_VARIABLES, ...SKY_CLARITY_EXTRA_VARIABLES];
  return (
    `${endpoint}?latitude=${latitude}&longitude=${longitude}` +
    `&hourly=${allVars.join(",")}` +
    `&forecast_days=${FORECAST_DAYS}&timezone=auto`
  );
}

function anchorLocalHour(value, utcOffsetSeconds) {
  if (typeof value !== "string" || !NAIVE_LOCAL_HOUR.test(value)) {
    throw new TypeError(
      `Open-Meteo hourly timestamp must be a timezone-naive local ISO hour, got "${value}".`
    );
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new TypeError(`Open-Meteo hourly timestamp is out of range: "${value}".`);
  }
  return Date.UTC(year, month - 1, day, hour, minute) - utcOffsetSeconds * 1000;
}

function clampFieldValue(value, min, max) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) return null;
  return numeric;
}

function samplesFromSeries(times, seriesByField) {
  const samples = [];
  for (let index = 0; index < times.length; index++) {
    const sample = { time: new Date(times[index]) };
    for (const column of HOURLY_COLUMNS) {
      sample[column.field] = seriesByField[column.field][index];
    }
    samples.push(sample);
  }
  samples.sort((a, b) => a.time.getTime() - b.time.getTime());
  return samples;
}

export function parseHourlySeries(payload) {
  if (!payload || typeof payload !== "object") {
    throw new TypeError("Open-Meteo forecast payload must be an object.");
  }
  const hourly = payload.hourly;
  if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) {
    throw new TypeError("Open-Meteo forecast payload requires a non-empty hourly.time array.");
  }
  const count = hourly.time.length;
  const utcOffsetSeconds = Number.isFinite(payload.utc_offset_seconds)
    ? payload.utc_offset_seconds
    : 0;
  const times = [];
  for (const value of hourly.time) {
    times.push(anchorLocalHour(value, utcOffsetSeconds));
  }
  const seriesByField = {};
  for (const column of HOURLY_COLUMNS) {
    const raw = hourly[column.key];
    if (!Array.isArray(raw) || raw.length !== count) {
      if (column.required) {
        throw new TypeError(
          `Open-Meteo hourly series "${column.key}" is missing or misaligned.`
        );
      }
      seriesByField[column.field] = new Array(count).fill(null);
      continue;
    }
    seriesByField[column.field] = raw.map((value) =>
      clampFieldValue(value, column.min, column.max)
    );
  }
  return samplesFromSeries(times, seriesByField);
}

export function interpolateAt(samples, whenMs) {
  if (!Array.isArray(samples) || samples.length === 0 || !Number.isFinite(whenMs)) {
    return null;
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (whenMs <= first.time.getTime()) {
    return sampleView(first, whenMs);
  }
  if (whenMs >= last.time.getTime()) {
    return sampleView(last, whenMs);
  }
  let low = 0;
  let high = samples.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (samples[mid].time.getTime() <= whenMs) low = mid;
    else high = mid;
  }
  const before = samples[low];
  const after = samples[high];
  const spanMs = after.time.getTime() - before.time.getTime();
  const fraction = spanMs > 0 ? (whenMs - before.time.getTime()) / spanMs : 0;
  const view = { time: new Date(whenMs) };
  for (const column of HOURLY_COLUMNS) {
    const startValue = before[column.field];
    const endValue = after[column.field];
    view[column.field] =
      Number.isFinite(startValue) && Number.isFinite(endValue)
        ? startValue + (endValue - startValue) * fraction
        : null;
  }
  return view;
}

function sampleView(sample, whenMs) {
  const view = { time: new Date(whenMs) };
  for (const column of HOURLY_COLUMNS) {
    view[column.field] = Number.isFinite(sample[column.field])
      ? sample[column.field]
      : null;
  }
  return view;
}

export function classifyClarity(view) {
  if (!view || !Number.isFinite(view.cloudCover)) return null;
  if (view.cloudCover >= OVERCAST_CLOUD_PCT) return { ...CLARITY_RATINGS.poor };
  const layersKnown =
    Number.isFinite(view.cloudCoverLow) && Number.isFinite(view.cloudCoverMid);
  const visibilityClear =
    !Number.isFinite(view.visibilityM) ||
    view.visibilityM >= PRISTINE_MIN_VISIBILITY_M;
  if (
    view.cloudCover <= PRISTINE_MAX_TOTAL_CLOUD_PCT &&
    layersKnown &&
    view.cloudCoverLow <= PRISTINE_MAX_LOW_CLOUD_PCT &&
    view.cloudCoverMid <= PRISTINE_MAX_MID_CLOUD_PCT &&
    visibilityClear
  ) {
    return { ...CLARITY_RATINGS.pristine };
  }
  const layersAcceptable =
    !layersKnown ||
    (view.cloudCoverLow <= GOOD_MAX_LAYER_CLOUD_PCT &&
      view.cloudCoverMid <= GOOD_MAX_LAYER_CLOUD_PCT);
  if (view.cloudCover <= GOOD_MAX_TOTAL_CLOUD_PCT && layersAcceptable) {
    return { ...CLARITY_RATINGS.good };
  }
  return { ...CLARITY_RATINGS.fair };
}

export function estimateDewPointSpread(view) {
  if (!view || !Number.isFinite(view.temperatureC) || !Number.isFinite(view.dewPointC)) {
    return null;
  }
  const spreadC = view.temperatureC - view.dewPointC;
  const risk = spreadC < 2 ? "severe" : spreadC < 4 ? "moderate" : "low";
  return { spreadC: Math.round(spreadC * 10) / 10, risk };
}

export function estimateSeeingFromJetStream(jetStreamKmh, surfaceGustKmh = null) {
  if (!Number.isFinite(jetStreamKmh)) return null;
  const gustPenalty = Number.isFinite(surfaceGustKmh) && surfaceGustKmh > 25 ? 1 : 0;
  let rating;
  if (jetStreamKmh < 55) rating = 5;
  else if (jetStreamKmh < 90) rating = 4;
  else if (jetStreamKmh < 130) rating = 3;
  else if (jetStreamKmh < 175) rating = 2;
  else rating = 1;
  rating = Math.max(1, rating - gustPenalty);
  const labels = { 5: "Excellent", 4: "Good", 3: "Average", 2: "Poor", 1: "Bad" };
  return { rating, label: labels[rating] };
}

export function composeDewSeeingLine(view) {
  const parts = [];
  const dew = estimateDewPointSpread(view);
  if (dew) {
    const riskTag = dew.risk === "severe" ? " (DEW RISK)" : dew.risk === "moderate" ? " (WATCH)" : "";
    parts.push(`DEW SPREAD ${dew.spreadC.toFixed(1)}\u00B0C${riskTag}`);
  }
  const seeing = view ? estimateSeeingFromJetStream(view.jetStreamKmh, view.windGustKmh) : null;
  if (seeing) {
    parts.push(`EST. SEEING ${seeing.rating}/5 ${seeing.label.toUpperCase()}`);
  }
  if (view && Number.isFinite(view.windSpeedKmh)) {
    parts.push(`WIND ${Math.round(view.windSpeedKmh)} KM/H`);
  }
  if (view && Number.isFinite(view.precipProbPct)) {
    parts.push(`PRECIP ${Math.round(view.precipProbPct)}%`);
  }
  return parts.length ? parts.join(" \u00B7 ") : "DEW SPREAD \u2014 \u00B7 EST. SEEING \u2014";
}

export function condensationState(samples, whenMs, threshold = CONDENSATION_RH_PCT) {
  if (!Array.isArray(samples) || samples.length === 0 || !Number.isFinite(whenMs)) {
    return null;
  }
  const current = interpolateAt(samples, whenMs);
  const currentDew = estimateDewPointSpread(current);
  if (
    (currentDew && currentDew.spreadC < 2) ||
    (current && Number.isFinite(current.humidity) && current.humidity >= threshold)
  ) {
    return { active: true, at: null };
  }
  for (const sample of samples) {
    if (sample.time.getTime() <= whenMs) continue;
    const dew = estimateDewPointSpread(sample);
    if (
      (dew && dew.spreadC < 2) ||
      (Number.isFinite(sample.humidity) && sample.humidity >= threshold)
    ) {
      return { active: false, at: sample.time };
    }
  }
  return null;
}

const MINUTE_MS = 60000;

export function formatWallClockAmPm(value, utcOffsetSeconds = 0) {
  const ms = value instanceof Date ? value.getTime() : value;
  if (!Number.isFinite(ms)) return "\u2014";
  const totalMinutes = Math.floor((ms + utcOffsetSeconds * 1000) / MINUTE_MS);
  const hourOfDay = ((Math.floor(totalMinutes / 60) % 24) + 24) % 24;
  const minute = ((totalMinutes % 60) + 60) % 60;
  const suffix = hourOfDay < 12 ? "AM" : "PM";
  const display = hourOfDay % 12 === 0 ? 12 : hourOfDay % 12;
  return `${String(display).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export function formatCloudPercent(value) {
  return Number.isFinite(value) ? `${Math.round(value)}%` : "\u2014";
}

export function formatVisibility(meters) {
  return Number.isFinite(meters) ? `${(meters / 1000).toFixed(1)} km` : "\u2014";
}

export function formatVisibilityCompact(meters) {
  return Number.isFinite(meters) ? `${(meters / 1000).toFixed(1)}KM` : "\u2014KM";
}

function stripPercent(value) {
  return Number.isFinite(value) ? `${Math.round(value)}%` : "\u2014%";
}

export function composeClarityStrip({
  cloudCover = null,
  humidity = null,
  cloudCoverLow = null,
  cloudCoverMid = null,
  cloudCoverHigh = null,
  visibilityM = null
} = {}) {
  return [
    `CLOUDS ${stripPercent(cloudCover)}`,
    `HUMIDITY ${stripPercent(humidity)}`,
    `LOW ${stripPercent(cloudCoverLow)}`,
    `MID ${stripPercent(cloudCoverMid)}`,
    `HIGH ${stripPercent(cloudCoverHigh)}`,
    `VIS ${formatVisibilityCompact(visibilityM)}`
  ].join(" \u00B7 ");
}

export function composeLayersAriaLabel({
  cloudCoverLow = null,
  cloudCoverMid = null,
  cloudCoverHigh = null
} = {}) {
  return `Cloud layers: low ${stripPercent(cloudCoverLow)}, mid ${stripPercent(cloudCoverMid)}, high ${stripPercent(cloudCoverHigh)}.`;
}

export function composeCondensationSentence(condensation, utcOffsetSeconds = 0) {
  if (!condensation) return null;
  if (condensation.active) {
    return "Lens condensation likely right now \u2014 shield your optics between targets.";
  }
  if (condensation.at instanceof Date && Number.isFinite(condensation.at.getTime())) {
    return `Lens condensation risk after ${formatWallClockAmPm(condensation.at, utcOffsetSeconds)}.`;
  }
  return null;
}

export function composeClarityPlain({
  ratingCode = null,
  cloudCover = null,
  condensation = null,
  utcOffsetSeconds = 0
} = {}) {
  const parts = [];
  const sentence = ratingCode ? CLOUD_CONDITION_SENTENCES[ratingCode] : null;
  parts.push(sentence || `Total cloud cover reads ${stripPercent(cloudCover)} right now.`);
  const warning = composeCondensationSentence(condensation, utcOffsetSeconds);
  if (warning) parts.push(warning);
  return parts.join(" ");
}

function safeLocalStorage() {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function createFetchJson(fetchImpl, retryOptions = null) {
  if (typeof fetchImpl !== "function") return null;
  return async function fetchJson(url) {
    const response = await fetchWithRetry(fetchImpl, url, {
      timeoutMs: SKY_CLARITY_FETCH_TIMEOUT_MS,
      label: "Open-Meteo forecast",
      ...(retryOptions && typeof retryOptions === "object" ? retryOptions : {})
    });
    return await response.json();
  };
}

function coordsMatch(record, latitude, longitude) {
  return (
    Math.abs(record.latitude - latitude) <= COORDINATE_MATCH_TOLERANCE_DEG &&
    Math.abs(record.longitude - longitude) <= COORDINATE_MATCH_TOLERANCE_DEG
  );
}

function recordFromSamples(fetchedAt, latitude, longitude, utcOffsetSeconds, samples) {
  const record = {
    fetchedAt,
    latitude,
    longitude,
    utcOffsetSeconds,
    times: samples.map((sample) => sample.time.getTime())
  };
  for (const column of HOURLY_COLUMNS) {
    record[column.field] = samples.map((sample) =>
      Number.isFinite(sample[column.field]) ? sample[column.field] : null
    );
  }
  return record;
}

function serializeRecord(record) {
  return JSON.stringify({ version: SKY_CLARITY_RECORD_VERSION, ...record });
}

function deserializeRecord(rawText) {
  try {
    const raw = JSON.parse(rawText);
    if (
      !raw ||
      typeof raw !== "object" ||
      raw.version !== SKY_CLARITY_RECORD_VERSION ||
      !Number.isFinite(raw.fetchedAt) ||
      !Number.isFinite(raw.utcOffsetSeconds)
    ) {
      return null;
    }
    validateCoordinates(raw.latitude, raw.longitude);
    if (!Array.isArray(raw.times) || raw.times.length === 0) return null;
    const times = [];
    for (let index = 0; index < raw.times.length; index++) {
      const ms = Number(raw.times[index]);
      if (!Number.isFinite(ms)) return null;
      if (times.length && ms <= times[times.length - 1]) return null;
      times.push(ms);
    }
    const seriesByField = {};
    for (const column of HOURLY_COLUMNS) {
      const rawSeries = raw[column.field];
      if (!Array.isArray(rawSeries) || rawSeries.length !== times.length) {
        if (column.required) return null;
        seriesByField[column.field] = new Array(times.length).fill(null);
        continue;
      }
      seriesByField[column.field] = rawSeries.map((value) =>
        value === null ? null : clampFieldValue(value, column.min, column.max)
      );
    }
    return {
      fetchedAt: raw.fetchedAt,
      latitude: raw.latitude,
      longitude: raw.longitude,
      utcOffsetSeconds: raw.utcOffsetSeconds,
      ...seriesArrays(times, seriesByField)
    };
  } catch {
    return null;
  }
}

function seriesArrays(times, seriesByField) {
  const record = { times };
  for (const column of HOURLY_COLUMNS) {
    record[column.field] = seriesByField[column.field];
  }
  return record;
}

function snapshotOf(record, source) {
  const seriesByField = {};
  for (const column of HOURLY_COLUMNS) {
    seriesByField[column.field] = record[column.field];
  }
  return {
    source,
    fetchedAt: record.fetchedAt,
    latitude: record.latitude,
    longitude: record.longitude,
    utcOffsetSeconds: record.utcOffsetSeconds,
    samples: samplesFromSeries(record.times, seriesByField)
  };
}

export function createSkyClarityFeed({
  fetchImpl,
  storage = safeLocalStorage(),
  now = () => Date.now(),
  ttlMs = SKY_CLARITY_TTL_MS,
  endpoint = OPEN_METEO_FORECAST_ENDPOINT,
  retry = null
} = {}) {
  const fetchJson = createFetchJson(fetchImpl, retry);
  let memory = null;
  let inflight = null;

  function readStored() {
    if (!storage) return null;
    let text = null;
    try {
      text = storage.getItem(SKY_CLARITY_STORAGE_KEY);
    } catch {
      return null;
    }
    if (typeof text !== "string" || !text) return null;
    return deserializeRecord(text);
  }

  function persist(record) {
    if (!storage) return;
    try {
      storage.setItem(SKY_CLARITY_STORAGE_KEY, serializeRecord(record));
    } catch {
    }
  }

  function freshCachedRecord(latitude, longitude) {
    if (!memory) {
      const stored = readStored();
      if (stored) memory = stored;
    }
    if (memory && coordsMatch(memory, latitude, longitude)) {
      if (now() - memory.fetchedAt < ttlMs) return memory;
      return null;
    }
    return null;
  }

  function staleCachedRecord(latitude, longitude) {
    if (memory && coordsMatch(memory, latitude, longitude)) return memory;
    const stored = readStored();
    if (stored && coordsMatch(stored, latitude, longitude)) return stored;
    return null;
  }

  async function fetchLive(latitude, longitude) {
    if (!fetchJson) throw new Error("fetch unavailable");
    const payload = await fetchJson(buildForecastUrl(latitude, longitude, endpoint));
    const samples = parseHourlySeries(payload);
    return recordFromSamples(
      now(),
      latitude,
      longitude,
      Number.isFinite(payload.utc_offset_seconds) ? payload.utc_offset_seconds : 0,
      samples
    );
  }

  function getWeather(latitude, longitude) {
    validateCoordinates(latitude, longitude);
    const cached = freshCachedRecord(latitude, longitude);
    if (cached) {
      return Promise.resolve(snapshotOf(cached, "cache"));
    }
    if (inflight && inflight.latitude === latitude && inflight.longitude === longitude) {
      return inflight.promise;
    }
    const entry = { latitude, longitude };
    const prior = inflight;
    entry.promise = (async () => {
      if (prior) {
        try {
          await prior.promise;
        } catch {
        }
      }
      const rechecked = freshCachedRecord(latitude, longitude);
      if (rechecked) return snapshotOf(rechecked, "cache");
      try {
        const record = await fetchLive(latitude, longitude);
        memory = record;
        persist(record);
        return snapshotOf(record, "live");
      } catch (error) {
        const stale = staleCachedRecord(latitude, longitude);
        if (stale) return snapshotOf(stale, "stale");
        throw error instanceof Error ? error : new Error("Open-Meteo forecast unavailable");
      }
    })().finally(() => {
      if (inflight === entry) inflight = null;
    });
    inflight = entry;
    return entry.promise;
  }

  return { getWeather };
}

export function createSkyClarityCard({
  doc,
  feed,
  getTime = () => new Date(),
  pollMs = SKY_CLARITY_POLL_MS,
  retryAfterFailureMs = SKY_CLARITY_RETRY_MS
} = {}) {
  if (!doc || !feed) return null;
  const win = doc.defaultView;
  if (!win) return null;
  const byId = (id) => doc.getElementById(id);
  const els = {
    plain: byId("clarity-plain"),
    cloud: byId("cloud-cover"),
    visibility: byId("visibility"),
    strip: byId("clarity-strip"),
    badge: byId("clarity-badge"),
    layers: byId("clarity-layers"),
    lowFill: byId("clarity-low"),
    lowValue: byId("clarity-low-value"),
    midFill: byId("clarity-mid"),
    midValue: byId("clarity-mid-value"),
    highFill: byId("clarity-high"),
    highValue: byId("clarity-high-value")
  };
  if (Object.values(els).some((el) => !el)) return null;
  const timelineEl = byId("clarity-timeline");
  const dewSeeingEl = byId("clarity-dew-seeing");

  const standby = new Map();
  for (const [key, el] of Object.entries(els)) {
    standby.set(key, {
      text: el.textContent,
      title: el.getAttribute("title"),
      hidden: el.hidden === true,
      width: el.style && typeof el.style === "object" ? el.style.width ?? "" : ""
    });
  }

  const state = { observer: null, snapshot: null, destroyed: false, requestToken: 0 };

  let retryTimerId = null;

  function clearRetryTimer() {
    if (retryTimerId !== null) {
      win.clearTimeout(retryTimerId);
      retryTimerId = null;
    }
  }

  function armRetry() {
    if (retryTimerId !== null) return;
    retryTimerId = win.setTimeout(() => {
      retryTimerId = null;
      tick();
    }, retryAfterFailureMs);
  }

  function setLayer(fillEl, valueEl, percent) {
    const clamped = Number.isFinite(percent)
      ? Math.min(100, Math.max(0, Math.round(percent)))
      : 0;
    fillEl.style.width = `${clamped}%`;
    valueEl.textContent = formatCloudPercent(percent);
  }

  function renderView() {
    const momentMs = getTime().getTime();
    const view = interpolateAt(state.snapshot.samples, momentMs);
    const rating = classifyClarity(view);
    const condensation = condensationState(state.snapshot.samples, momentMs);
    els.badge.hidden = false;
    if (state.snapshot.source === "stale") {
      els.badge.className = "hud-tag pass-badge is-stale";
      els.badge.textContent = "[ STALE FEED ]";
    } else if (rating) {
      els.badge.className = `hud-tag pass-badge is-${rating.code}`;
      els.badge.textContent = rating.badge;
    } else {
      els.badge.className = "hud-tag pass-badge is-offline";
      els.badge.textContent = "[ NO DATA ]";
    }
    els.plain.textContent = composeClarityPlain({
      ratingCode: rating ? rating.code : null,
      cloudCover: view ? view.cloudCover : null,
      condensation,
      utcOffsetSeconds: state.snapshot.utcOffsetSeconds
    });
    els.cloud.textContent = formatCloudPercent(view ? view.cloudCover : null);
    const clockLabel = formatWallClockAmPm(momentMs, state.snapshot.utcOffsetSeconds);
    els.cloud.setAttribute("title", `Total cloud cover at ${clockLabel} local forecast time`);
    els.visibility.textContent = formatVisibility(view ? view.visibilityM : null);
    els.layers.setAttribute("aria-label", composeLayersAriaLabel(view || {}));
    setLayer(els.lowFill, els.lowValue, view ? view.cloudCoverLow : null);
    setLayer(els.midFill, els.midValue, view ? view.cloudCoverMid : null);
    setLayer(els.highFill, els.highValue, view ? view.cloudCoverHigh : null);
    els.strip.textContent = composeClarityStrip(view || {});
    if (dewSeeingEl) dewSeeingEl.textContent = composeDewSeeingLine(view || {});
    renderTimeline(momentMs);
  }

  function renderTimeline(activeMs) {
    if (!timelineEl || !state.snapshot || !Array.isArray(state.snapshot.samples)) return;
    if (typeof doc.createElement !== "function") return;
    const samples = state.snapshot.samples;
    const startIdx = Math.max(
      0,
      samples.findIndex((s) => s.time.getTime() >= activeMs - 3600000)
    );
    const slice = samples.slice(startIdx, startIdx + 24);
    timelineEl.textContent = "";
    const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : timelineEl;
    const utcOff = state.snapshot.utcOffsetSeconds || 0;
    for (const sample of slice) {
      const ms = sample.time.getTime();
      const cloud = Number.isFinite(sample.cloudCover) ? Math.round(sample.cloudCover) : null;
      const rating = classifyClarity(sample);
      const btn = doc.createElement("button");
      btn.type = "button";
      const isSelected = Math.abs(ms - activeMs) < 30 * 60000;
      btn.className = `timeline-hour${rating ? ` is-${rating.code}` : ""}${isSelected ? " is-active" : ""}`;
      btn.dataset.timeMs = String(ms);
      const totalMins = Math.floor((ms + utcOff * 1000) / MINUTE_MS);
      const hr = ((Math.floor(totalMins / 60) % 24) + 24) % 24;
      const hrLabel = String(hr).padStart(2, "0");
      const bar = doc.createElement("span");
      bar.className = "timeline-bar";
      bar.style.height = `${cloud === null ? 0 : Math.max(8, cloud)}%`;
      const lbl = doc.createElement("span");
      lbl.className = "timeline-label";
      lbl.textContent = hrLabel;
      btn.setAttribute(
        "aria-label",
        `${formatWallClockAmPm(ms, utcOff)}: ${cloud === null ? "no data" : `${cloud}% cloud cover`}`
      );
      btn.setAttribute("title", `${formatWallClockAmPm(ms, utcOff)} — ${cloud === null ? "—" : `${cloud}% clouds`}`);
      btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
      btn.appendChild(bar);
      btn.appendChild(lbl);
      frag.appendChild(btn);
    }
    if (frag !== timelineEl) timelineEl.appendChild(frag);
  }

  function onTimelineClick(event) {
    if (!timelineEl || state.destroyed) return;
    const target = event && event.target && typeof event.target.closest === "function"
      ? event.target.closest("button[data-time-ms]")
      : null;
    if (!target) return;
    const ms = Number(target.dataset.timeMs);
    if (!Number.isFinite(ms)) return;
    win.dispatchEvent(
      new win.CustomEvent("timeselectrequest", { detail: { targetTime: new Date(ms) } })
    );
  }

  function renderUnavailable() {
    els.badge.hidden = false;
    els.badge.className = "hud-tag pass-badge is-degraded";
    els.badge.textContent = composeRetryCountdownBadge("CLOUD FORECAST", retryAfterFailureMs);
    els.plain.textContent = OFFLINE_PLAIN;
    els.cloud.textContent = "\u2014";
    els.cloud.removeAttribute("title");
    els.visibility.textContent = "\u2014";
    els.layers.setAttribute("aria-label", "Cloud layer breakdown unavailable.");
    setLayer(els.lowFill, els.lowValue, null);
    setLayer(els.midFill, els.midValue, null);
    setLayer(els.highFill, els.highValue, null);
    els.strip.textContent = composeClarityStrip({});
    if (dewSeeingEl) dewSeeingEl.textContent = "DEW SPREAD \u2014 \u00B7 EST. SEEING \u2014";
    if (timelineEl) timelineEl.textContent = "";
  }

  function restoreStandby() {
    for (const [key, el] of Object.entries(els)) {
      const snapshot = standby.get(key);
      el.textContent = snapshot.text;
      if (snapshot.title !== null) el.setAttribute("title", snapshot.title);
      else el.removeAttribute("title");
      el.hidden = snapshot.hidden;
      if (el.style && typeof el.style === "object") el.style.width = "";
    }
    if (dewSeeingEl) dewSeeingEl.textContent = "DEW SPREAD \u2014 \u00B7 EST. SEEING \u2014";
    if (timelineEl) timelineEl.textContent = "";
  }

  function refresh() {
    if (state.destroyed) return;
    clearRetryTimer();
    if (!state.observer) return;
    const token = ++state.requestToken;
    feed
      .getWeather(state.observer.lat, state.observer.lon)
      .then((snapshot) => {
        if (state.destroyed || token !== state.requestToken) return;
        state.snapshot = snapshot;
        renderView();
      })
      .catch(() => {
        if (state.destroyed || token !== state.requestToken) return;
        renderUnavailable();
        armRetry();
      });
  }

  function applyLocation(record) {
    if (
      !record ||
      typeof record !== "object" ||
      !Number.isFinite(record.lat) ||
      !Number.isFinite(record.lon)
    ) {
      state.requestToken += 1;
      state.observer = null;
      state.snapshot = null;
      restoreStandby();
      return;
    }
    const changed =
      !state.observer ||
      state.observer.lat !== record.lat ||
      state.observer.lon !== record.lon;
    if (changed) state.snapshot = null;
    state.observer = { lat: record.lat, lon: record.lon };
    refresh();
  }

  function applyTimeChange(moment = null) {
    if (!state.observer || !state.snapshot) return;
    const ms = moment instanceof Date ? moment.getTime() : moment;
    if (!Number.isFinite(ms)) return;
    renderView();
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
  if (timelineEl && typeof timelineEl.addEventListener === "function") {
    timelineEl.addEventListener("click", onTimelineClick);
  }

  applyLocation(loadStoredLocation());

  return {
    refresh,
    applyLocation,
    applyTimeChange,
    destroy() {
      state.destroyed = true;
      clearRetryTimer();
      win.clearInterval(intervalId);
      win.removeEventListener("locationchange", onLocationChange);
      if (timelineEl && typeof timelineEl.removeEventListener === "function") {
        timelineEl.removeEventListener("click", onTimelineClick);
      }
    },
    getTime
  };
}
