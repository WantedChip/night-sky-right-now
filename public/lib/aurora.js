import { loadStoredLocation } from "./location.js";
import { composeRetryCountdownBadge, fetchWithRetry } from "./network.js";
import { WORLD_COASTLINES } from "./satellites.js";

export const KP_ENDPOINT =
  "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json";
export const OVATION_ENDPOINT =
  "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json";
export const KP_FORECAST_ENDPOINT =
  "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json";
export const RTSW_MAG_ENDPOINT =
  "https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json";
export const RTSW_WIND_ENDPOINT =
  "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json";
export const AURORA_TTL_MS = 15 * 60 * 1000;
export const AURORA_STORAGE_KEY = "nightsky_aurora_data";
export const AURORA_FETCH_TIMEOUT_MS = 8000;
export const AURORA_RETRY_MS = 30000;
export const AURORA_POLL_MS = 60000;
export const AURORA_RECORD_VERSION = 1;
export const ODDS_WINDOW_LAT_DEG = 3;
export const ODDS_WINDOW_LON_DEG = 10;

const NAIVE_UTC_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

const STORM_BANDS = [
  { minKp: 9, code: "g5", level: 5, label: "G5 Extreme Storm", badge: "[ G5 EXTREME STORM ]", short: "G5 EXTREME", alert: true },
  { minKp: 8, code: "g4", level: 4, label: "G4 Severe Storm", badge: "[ G4 SEVERE STORM ]", short: "G4 SEVERE", alert: true },
  { minKp: 7, code: "g3", level: 3, label: "G3 Strong Storm", badge: "[ G3 STRONG STORM ]", short: "G3 STRONG", alert: false },
  { minKp: 6, code: "g2", level: 2, label: "G2 Moderate Storm", badge: "[ G2 MODERATE STORM ]", short: "G2 MODERATE", alert: false },
  { minKp: 5, code: "g1", level: 1, label: "G1 Minor Storm", badge: "[ G1 MINOR STORM ]", short: "G1 MINOR", alert: false },
  { minKp: 4, code: "unsettled", level: 0, label: "Unsettled", badge: "[ UNSETTLED ]", short: "UNSETTLED", alert: false },
  { minKp: 0, code: "quiet", level: 0, label: "Quiet", badge: "[ QUIET ]", short: "QUIET", alert: false }
];

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseNoaaTimestamp(value) {
  if (typeof value !== "string") return NaN;
  const trimmed = value.trim();
  if (NAIVE_UTC_TIMESTAMP.test(trimmed)) return Date.parse(`${trimmed.replace(" ", "T")}Z`);
  return Date.parse(trimmed);
}

export function parseKpIndex(payload) {
  if (!Array.isArray(payload)) {
    throw new TypeError("NOAA planetary K-index payload must be an array.");
  }
  const pairs = [];
  const headerRow = payload.find((row) => Array.isArray(row));
  if (headerRow) {
    const header = headerRow.map((name) => String(name).trim().toLowerCase());
    const timeCol = header.indexOf("time_tag");
    const kpCol = header.findIndex(
      (name) => name === "kp" || name === "kp_index" || name === "estimated_kp"
    );
    if (timeCol === -1 || kpCol === -1) return [];
    for (const row of payload) {
      if (!Array.isArray(row)) continue;
      pairs.push({ tag: row[timeCol], value: row[kpCol] });
    }
  } else {
    for (const row of payload) {
      if (!row || typeof row !== "object") continue;
      pairs.push({ tag: row.time_tag, value: row.Kp ?? row.kp ?? row.estimated_kp });
    }
  }
  const entries = [];
  for (const { tag, value } of pairs) {
    const ms = parseNoaaTimestamp(tag);
    const kp = Number(value);
    if (Number.isFinite(ms) && Number.isFinite(kp) && kp >= 0 && kp <= 9) {
      entries.push({ time: new Date(ms), kp });
    }
  }
  entries.sort((a, b) => a.time.getTime() - b.time.getTime());
  return entries;
}

export function latestKpEntry(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  return entries.reduce((newest, entry) =>
    entry.time.getTime() > newest.time.getTime() ? entry : newest
  );
}

export function classifyStorm(kp) {
  if (!Number.isFinite(kp)) return null;
  const band = STORM_BANDS.find((candidate) => kp >= candidate.minKp);
  return { ...band };
}

export function requiredKpForLatitude(latitudeDeg) {
  if (!Number.isFinite(latitudeDeg)) return null;
  const absolute = Math.min(Math.abs(latitudeDeg), 90);
  const raw = 3 + (55 - absolute) * 0.3;
  return Math.min(9, Math.max(0, Math.round(raw * 100) / 100));
}

export function latitudeAuroraVisible(kpValue, latitudeDeg) {
  const required = requiredKpForLatitude(latitudeDeg);
  if (!Number.isFinite(kpValue) || required === null) return false;
  return kpValue >= required;
}

export function sanitizeOvationCoordinates(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const clean = [];
  for (const cell of raw) {
    if (!Array.isArray(cell) || cell.length < 3) continue;
    const lon = Number(cell[0]);
    const lat = Number(cell[1]);
    const prob = Number(cell[2]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(prob)) continue;
    if (lon < 0 || lon >= 360 || lat < -90 || lat > 90 || prob < 0 || prob > 100) continue;
    clean.push([lon, lat, prob]);
  }
  return clean.length ? clean : null;
}

export function ovationOddsNear(
  coordinates,
  latitudeDeg,
  longitudeDeg,
  windowLatDeg = ODDS_WINDOW_LAT_DEG,
  windowLonDeg = ODDS_WINDOW_LON_DEG
) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) return null;
  if (!Number.isFinite(latitudeDeg) || !Number.isFinite(longitudeDeg)) return null;
  const lat = Math.max(-90, Math.min(90, latitudeDeg));
  const lon = ((longitudeDeg % 360) + 360) % 360;
  let best = -1;
  for (const cell of coordinates) {
    if (!Array.isArray(cell) || cell.length < 3) continue;
    if (Math.abs(cell[1] - lat) > windowLatDeg) continue;
    let dLon = Math.abs(cell[0] - lon);
    if (dLon > 180) dLon = 360 - dLon;
    if (dLon > windowLonDeg) continue;
    const prob = Number(cell[2]);
    if (Number.isFinite(prob) && prob > best) best = prob;
  }
  return best >= 0 ? best : null;
}

export function formatUtcClock(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "\u2014";
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes}Z`;
}

export function formatUtcDayClock(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "\u2014";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = MONTHS_SHORT[date.getUTCMonth()];
  return `${day} ${month} ${formatUtcClock(date)}`;
}

export function formatKpHero(kp) {
  return Number.isFinite(kp) ? `Kp ${kp.toFixed(2)}` : "Kp \u2014";
}

export function composeKpPlain({ visible, latitudeKnown, latitudeDeg = null }) {
  if (!latitudeKnown) {
    return "Set your location to see whether aurora reaches your sky.";
  }
  const pole = latitudeDeg !== null && latitudeDeg < 0 ? "southern" : "northern";
  return visible
    ? `Aurora reaches your latitude \u2014 look toward the ${pole} horizon under dark skies.`
    : "Activity below your horizon \u2014 the auroral oval lies beyond your latitude tonight.";
}

export function composeKpStrip({ kp, storm, oddsPercent, forecastTime }) {
  const parts = [`KP ${Number.isFinite(kp) ? kp.toFixed(2) : "\u2014"}`];
  parts.push(storm && storm.short ? storm.short : "CLASS \u2014");
  parts.push(Number.isFinite(oddsPercent) ? `ODDS ${Math.round(oddsPercent)}%` : "ODDS \u2014");
  if (forecastTime instanceof Date && Number.isFinite(forecastTime.getTime())) {
    parts.push(`FCST ${formatUtcClock(forecastTime)}`);
  }
  return parts.join(" \u00B7 ");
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
      timeoutMs: AURORA_FETCH_TIMEOUT_MS,
      label: "NOAA SWPC",
      ...(retryOptions && typeof retryOptions === "object" ? retryOptions : {})
    });
    return await response.json();
  };
}

function serializeRecord(record) {
  return JSON.stringify({
    version: AURORA_RECORD_VERSION,
    fetchedAt: record.fetchedAt,
    kp: record.kpEntries.map((entry) => [entry.time.toISOString(), entry.kp]),
    observationTime:
      record.observationTime instanceof Date ? record.observationTime.toISOString() : null,
    forecastTime:
      record.forecastTime instanceof Date ? record.forecastTime.toISOString() : null,
    coordinates: record.coordinates ?? null
  });
}

function deserializeRecord(rawText) {
  try {
    const raw = JSON.parse(rawText);
    if (
      !raw ||
      typeof raw !== "object" ||
      raw.version !== AURORA_RECORD_VERSION ||
      !Number.isFinite(raw.fetchedAt) ||
      !Array.isArray(raw.kp)
    ) {
      return null;
    }
    const kpEntries = parseKpIndex(
      raw.kp.map((pair) => ({ time_tag: pair[0], Kp: pair[1] }))
    );
    if (!kpEntries.length) return null;
    const observationTime =
      typeof raw.observationTime === "string" &&
      Number.isFinite(parseNoaaTimestamp(raw.observationTime))
        ? new Date(parseNoaaTimestamp(raw.observationTime))
        : null;
    const forecastTime =
      typeof raw.forecastTime === "string" &&
      Number.isFinite(parseNoaaTimestamp(raw.forecastTime))
        ? new Date(parseNoaaTimestamp(raw.forecastTime))
        : null;
    return {
      fetchedAt: raw.fetchedAt,
      kpEntries,
      observationTime,
      forecastTime,
      coordinates: sanitizeOvationCoordinates(raw.coordinates)
    };
  } catch {
    return null;
  }
}

function snapshotOf(record, source) {
  const latest = latestKpEntry(record.kpEntries);
  return {
    source,
    fetchedAt: record.fetchedAt,
    kpEntries: record.kpEntries,
    kp: latest ? latest.kp : null,
    kpTime: latest ? latest.time : null,
    storm: latest ? classifyStorm(latest.kp) : null,
    observationTime: record.observationTime,
    forecastTime: record.forecastTime,
    coordinates: record.coordinates ?? null
  };
}

export function createAuroraFeed({
  fetchImpl,
  storage = safeLocalStorage(),
  now = () => Date.now(),
  ttlMs = AURORA_TTL_MS,
  retry = null
} = {}) {
  const fetchJson = createFetchJson(fetchImpl, retry);
  let memory = null;
  let inflight = null;

  function readStored() {
    if (!storage) return null;
    let text = null;
    try {
      text = storage.getItem(AURORA_STORAGE_KEY);
    } catch {
      return null;
    }
    if (typeof text !== "string" || !text) return null;
    return deserializeRecord(text);
  }

  function persist(record) {
    if (!storage) return;
    try {
      storage.setItem(AURORA_STORAGE_KEY, serializeRecord(record));
    } catch {
    }
  }

  async function fetchLive() {
    if (!fetchJson) throw new Error("fetch unavailable");
    const outcomes = await Promise.allSettled([
      fetchJson(KP_ENDPOINT),
      fetchJson(OVATION_ENDPOINT)
    ]);
    if (outcomes[0].status !== "fulfilled") {
      throw outcomes[0].reason instanceof Error
        ? outcomes[0].reason
        : new Error("NOAA SWPC Kp feed unavailable");
    }
    const kpEntries = parseKpIndex(outcomes[0].value);
    if (!kpEntries.length) {
      throw new Error("NOAA SWPC returned unusable planetary K-index data");
    }
    let observationTime = null;
    let forecastTime = null;
    let coordinates = null;
    if (outcomes[1].status === "fulfilled") {
      const payload = outcomes[1].value;
      const observation = payload && typeof payload === "object" ? payload["Observation Time"] : null;
      const forecast = payload && typeof payload === "object" ? payload["Forecast Time"] : null;
      if (typeof observation === "string" && Number.isFinite(Date.parse(observation))) {
        observationTime = new Date(observation);
      }
      if (typeof forecast === "string" && Number.isFinite(Date.parse(forecast))) {
        forecastTime = new Date(forecast);
      }
      coordinates = sanitizeOvationCoordinates(payload && typeof payload === "object" ? payload.coordinates : null);
    }
    return { fetchedAt: now(), kpEntries, observationTime, forecastTime, coordinates };
  }

  function getSpaceWeather() {
    const atMs = now();
    if (memory && atMs - memory.fetchedAt < ttlMs) {
      return Promise.resolve(snapshotOf(memory, "cache"));
    }
    if (!memory) {
      const stored = readStored();
      if (stored) {
        memory = stored;
        if (atMs - stored.fetchedAt < ttlMs) {
          return Promise.resolve(snapshotOf(memory, "cache"));
        }
      }
    }
    if (inflight) return inflight;
    const task = (async () => {
      try {
        memory = await fetchLive();
        persist(memory);
        return snapshotOf(memory, "live");
      } catch (error) {
        if (memory) return snapshotOf(memory, "stale");
        throw error;
      }
    })();
    const guarded = task.finally(() => {
      inflight = null;
    });
    inflight = guarded;
    return guarded;
  }

  return { getSpaceWeather };
}

export function parseSolarWindMag(payload) {
  if (!Array.isArray(payload) || payload.length === 0) return null;
  for (let i = payload.length - 1; i >= 0; i--) {
    const row = payload[i];
    if (!row || typeof row !== "object") continue;
    const bz = Number(row.bz_gsm);
    const bt = Number(row.bt);
    if (Number.isFinite(bz) && Number.isFinite(bt)) {
      const ms = parseNoaaTimestamp(row.time_tag);
      return {
        bzGsm: Math.round(bz * 10) / 10,
        bt: Math.round(bt * 10) / 10,
        time: Number.isFinite(ms) ? new Date(ms) : null
      };
    }
  }
  return null;
}

export function parseSolarWindPlasma(payload) {
  if (!Array.isArray(payload) || payload.length === 0) return null;
  for (let i = payload.length - 1; i >= 0; i--) {
    const row = payload[i];
    if (!row || typeof row !== "object") continue;
    const speed = Number(row.proton_speed);
    const density = Number(row.proton_density);
    if (Number.isFinite(speed) && speed > 0) {
      const ms = parseNoaaTimestamp(row.time_tag);
      return {
        speedKms: Math.round(speed),
        density: Number.isFinite(density) ? Math.round(density * 10) / 10 : null,
        time: Number.isFinite(ms) ? new Date(ms) : null
      };
    }
  }
  return null;
}

export function paintOvationOvalMap(ctx, width, height, coordinates, observer = null, isScotopic = false) {
  if (!ctx || typeof ctx.clearRect !== "function") return false;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.fillStyle = isScotopic ? "#120406" : "#0b101b";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = isScotopic ? "rgba(180, 60, 60, 0.3)" : "rgba(120, 145, 190, 0.25)";
  ctx.lineWidth = 0.8;
  for (const outline of WORLD_COASTLINES) {
    ctx.beginPath();
    for (let i = 0; i < outline.length; i += 2) {
      const x = ((outline[i] + 180) / 360) * width;
      const y = ((90 - outline[i + 1]) / 180) * height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  if (Array.isArray(coordinates)) {
    for (const cell of coordinates) {
      if (!Array.isArray(cell) || cell.length < 3) continue;
      const prob = cell[2];
      if (prob < 10) continue;
      const lon = cell[0] > 180 ? cell[0] - 360 : cell[0];
      const lat = cell[1];
      const x = ((lon + 180) / 360) * width;
      const y = ((90 - lat) / 180) * height;
      const alpha = Math.min(0.85, prob / 100);
      if (isScotopic) {
        ctx.fillStyle = `rgba(255, 80, 80, ${alpha.toFixed(2)})`;
      } else if (prob >= 60) {
        ctx.fillStyle = `rgba(255, 180, 64, ${alpha.toFixed(2)})`;
      } else {
        ctx.fillStyle = `rgba(46, 230, 140, ${alpha.toFixed(2)})`;
      }
      ctx.fillRect(x - 1, y - 1, 2.6, 2.6);
    }
  }
  if (observer && Number.isFinite(observer.lat) && Number.isFinite(observer.lon)) {
    const ox = ((observer.lon + 180) / 360) * width;
    const oy = ((90 - observer.lat) / 180) * height;
    ctx.beginPath();
    ctx.arc(ox, oy, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = isScotopic ? "#ff9999" : "#f5c65c";
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = isScotopic ? "#330808" : "#080a10";
    ctx.stroke();
  }
  ctx.restore();
  return true;
}

export function createSolarWindForecastFeed({ fetchImpl, now = () => Date.now(), retry = null } = {}) {
  const fetchJson = createFetchJson(fetchImpl, retry);
  let cache = null;
  const TTL_MS = 10 * 60 * 1000;
  return {
    async getProTelemetry() {
      if (cache && now() - cache.fetchedAt < TTL_MS) return cache;
      if (!fetchJson) return null;
      const outcomes = await Promise.allSettled([
        fetchJson(RTSW_MAG_ENDPOINT),
        fetchJson(RTSW_WIND_ENDPOINT),
        fetchJson(KP_FORECAST_ENDPOINT)
      ]);
      const mag = outcomes[0].status === "fulfilled" ? parseSolarWindMag(outcomes[0].value) : null;
      const plasma = outcomes[1].status === "fulfilled" ? parseSolarWindPlasma(outcomes[1].value) : null;
      const forecast = outcomes[2].status === "fulfilled" ? parseKpIndex(outcomes[2].value) : [];
      if (!mag && !plasma && !forecast.length) return cache;
      cache = { fetchedAt: now(), mag, plasma, forecast };
      return cache;
    }
  };
}

export function createSpaceWeatherCard({
  doc,
  feed,
  proFeed = null,
  pollMs = AURORA_POLL_MS,
  getTime = () => new Date(),
  retryAfterFailureMs = AURORA_RETRY_MS
} = {}) {
  if (!doc || !feed) return null;
  const win = doc.defaultView;
  if (!win) return null;
  const byId = (id) => doc.getElementById(id);
  const els = {
    hero: byId("kp-value"),
    badge: byId("kp-badge"),
    plain: byId("kp-plain"),
    odds: byId("aurora-odds"),
    updated: byId("kp-updated"),
    strip: byId("kp-strip")
  };
  if (Object.values(els).some((el) => !el)) return null;
  const solarWindEl = byId("solar-wind-strip");
  const kpChartEl = byId("kp-forecast-chart");
  const ovalCanvas = byId("aurora-oval-map");
  const ovalCtx = ovalCanvas && typeof ovalCanvas.getContext === "function" ? ovalCanvas.getContext("2d") : null;

  const standby = new Map();
  for (const [key, el] of Object.entries(els)) {
    standby.set(key, el.textContent);
  }

  const state = { observer: null, data: null, destroyed: false };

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

  function currentOdds(data) {
    if (!state.observer || !data.coordinates) return null;
    return ovationOddsNear(data.coordinates, state.observer.lat, state.observer.lon);
  }

  function renderBadge(data) {
    els.badge.hidden = false;
    if (data.source === "stale") {
      els.badge.className = "hud-tag pass-badge is-stale";
      els.badge.textContent = "[ STALE FEED ]";
      return;
    }
    const storm = data.storm;
    els.badge.className = `hud-tag pass-badge${storm ? ` is-${storm.code}` : ""}`;
    els.badge.textContent = storm ? storm.badge : "[ UNAVAILABLE ]";
  }

  function renderPlain(data) {
    const latitudeKnown = Boolean(state.observer);
    const visible = latitudeKnown ? latitudeAuroraVisible(data.kp, state.observer.lat) : false;
    els.plain.textContent = composeKpPlain({
      visible,
      latitudeKnown,
      latitudeDeg: state.observer ? state.observer.lat : null
    });
  }

  function render(data) {
    const odds = currentOdds(data);
    els.hero.textContent = formatKpHero(data.kp);
    renderBadge(data);
    renderPlain(data);
    els.odds.textContent = odds === null ? "\u2014" : `${Math.round(odds)}%`;
    const fetched = new Date(data.fetchedAt);
    els.updated.textContent = formatUtcDayClock(fetched);
    els.updated.title = fetched.toISOString();
    els.strip.textContent = composeKpStrip({
      kp: data.kp,
      storm: data.storm,
      oddsPercent: odds,
      forecastTime: data.forecastTime
    });
    if (ovalCtx && data.coordinates) {
      const isScotopic = Boolean(doc?.body?.classList?.contains?.("scotopic-mode"));
      paintOvationOvalMap(
        ovalCtx,
        ovalCanvas.width || 360,
        ovalCanvas.height || 180,
        data.coordinates,
        state.observer,
        isScotopic
      );
    }
  }

  function renderPro(pro) {
    if (!pro) return;
    if (solarWindEl) {
      const parts = [];
      if (pro.mag) {
        const bzAlert = pro.mag.bzGsm <= -5 ? " (SOUTHWARD WATCH)" : "";
        parts.push(`BZ ${pro.mag.bzGsm > 0 ? "+" : ""}${pro.mag.bzGsm} nT${bzAlert}`);
        parts.push(`BT ${pro.mag.bt} nT`);
      }
      if (pro.plasma) {
        parts.push(`WIND ${pro.plasma.speedKms} KM/S`);
        if (Number.isFinite(pro.plasma.density)) parts.push(`DENSITY ${pro.plasma.density}/cm\u00B3`);
      }
      solarWindEl.textContent = parts.length ? parts.join(" \u00B7 ") : "BZ \u2014 \u00B7 BT \u2014 \u00B7 WIND \u2014";
    }
    if (kpChartEl && Array.isArray(pro.forecast) && pro.forecast.length && typeof doc.createElement === "function") {
      kpChartEl.textContent = "";
      const upcoming = pro.forecast.slice(-16);
      for (const entry of upcoming) {
        const bar = doc.createElement("span");
        const storm = classifyStorm(entry.kp);
        bar.className = `kp-bar${storm ? ` is-${storm.code}` : ""}`;
        bar.style.height = `${Math.max(10, Math.round((entry.kp / 9) * 100))}%`;
        const lbl = `${formatUtcDayClock(entry.time)}: Kp ${entry.kp.toFixed(1)}`;
        bar.setAttribute("title", lbl);
        bar.setAttribute("aria-label", lbl);
        kpChartEl.appendChild(bar);
      }
    }
  }

  function renderUnavailable() {
    els.hero.textContent = formatKpHero(null);
    els.badge.hidden = false;
    els.badge.className = "hud-tag pass-badge is-degraded";
    els.badge.textContent = composeRetryCountdownBadge("SPACE WEATHER", retryAfterFailureMs);
    els.plain.textContent = "Space weather link unavailable \u2014 retrying shortly.";
    els.odds.textContent = "\u2014";
    els.updated.textContent = "\u2014";
    els.updated.removeAttribute("title");
    els.strip.textContent = composeKpStrip({
      kp: null,
      storm: null,
      oddsPercent: null,
      forecastTime: null
    });
  }

  function refresh() {
    if (state.destroyed) return;
    clearRetryTimer();
    feed
      .getSpaceWeather()
      .then((data) => {
        if (state.destroyed) return;
        state.data = data;
        render(data);
      })
      .catch(() => {
        if (state.destroyed) return;
        renderUnavailable();
        armRetry();
      });
    if (proFeed) {
      proFeed
        .getProTelemetry()
        .then((pro) => {
          if (state.destroyed || !pro) return;
          renderPro(pro);
        })
        .catch(() => {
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
      state.observer = null;
    } else {
      state.observer = { lat: record.lat, lon: record.lon };
    }
    if (state.data) render(state.data);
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
  refresh();

  return {
    refresh,
    applyLocation,
    destroy() {
      state.destroyed = true;
      clearRetryTimer();
      win.clearInterval(intervalId);
      win.removeEventListener("locationchange", onLocationChange);
    },
    getTime
  };
}
