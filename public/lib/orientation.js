import { applyDeclination, computeMagneticDeclination } from "./wmm.js";

export const COMPASS_BUTTON_LABEL = "[ 🧭 Look Up ]";
export const COMPASS_ACTIVE_LABEL = "[ 🧭 Exit Compass ]";
export const ORIENTATION_UNSUPPORTED_MESSAGE =
  "Orientation sensor not available on this device. Drag canvas to explore.";
export const ORIENTATION_DENIED_MESSAGE =
  "Sensor access denied. Enable in Safari settings or use touch drag.";
export const ORIENTATION_UNAVAILABLE_MESSAGE =
  "Orientation sensor unavailable on this device — manual cardinal buttons active.";
export const STREAM_TIMEOUT_MS = 1500;
export const TOAST_DURATION_MS = 4200;
export const TOAST_LEAVE_MS = 220;
export const MAX_VISIBLE_TOASTS = 3;
export const EMA_SMOOTHING_ALPHA = 0.15;

const FULL_TURN_DEG = 360;
const HALF_TURN_DEG = 180;
const HORIZONTAL_BETA_DEG = 90;
const PITCH_LIMIT_DEG = 90;

export function normalizeBearing(degrees) {
  const value = Number(degrees);
  if (!Number.isFinite(value)) return null;
  return ((value % FULL_TURN_DEG) + FULL_TURN_DEG) % FULL_TURN_DEG;
}

export function alphaHeadingToFacingBearing(alphaHeadingDeg) {
  const alpha = Number(alphaHeadingDeg);
  if (!Number.isFinite(alpha)) return null;
  return normalizeBearing(FULL_TURN_DEG - alpha);
}

export function clampElevationPitch(betaDegrees) {
  if (betaDegrees === null || betaDegrees === undefined) return null;
  const beta = Number(betaDegrees);
  if (!Number.isFinite(beta)) return null;
  return Math.min(PITCH_LIMIT_DEG, Math.max(-PITCH_LIMIT_DEG, HORIZONTAL_BETA_DEG - beta));
}

export function clampRollDegrees(gammaDegrees) {
  if (gammaDegrees === null || gammaDegrees === undefined) return null;
  const gamma = Number(gammaDegrees);
  if (!Number.isFinite(gamma)) return null;
  return Math.min(PITCH_LIMIT_DEG, Math.max(-PITCH_LIMIT_DEG, gamma));
}

export function shortestAngularDelta(fromDegrees, toDegrees) {
  const from = Number(fromDegrees);
  const to = Number(toDegrees);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  let delta = (to - from) % FULL_TURN_DEG;
  if (delta > HALF_TURN_DEG) delta -= FULL_TURN_DEG;
  else if (delta <= -HALF_TURN_DEG) delta += FULL_TURN_DEG;
  return delta === 0 ? 0 : delta;
}

function resolveAlpha(alpha) {
  const numeric = Number(alpha);
  if (!Number.isFinite(numeric)) return EMA_SMOOTHING_ALPHA;
  return Math.min(1, Math.max(0, numeric));
}

export function emaSmoothAngle(previousDegrees, currentDegrees, alpha = EMA_SMOOTHING_ALPHA) {
  const current = normalizeBearing(currentDegrees);
  if (current === null) return null;
  if (previousDegrees === null || previousDegrees === undefined) return current;
  const previous = normalizeBearing(previousDegrees);
  if (previous === null) return current;
  const delta = shortestAngularDelta(previous, current);
  return normalizeBearing(previous + resolveAlpha(alpha) * delta);
}

export function emaSmoothValue(previousDegrees, currentDegrees, alpha = EMA_SMOOTHING_ALPHA) {
  const current = Number(currentDegrees);
  if (!Number.isFinite(current)) return null;
  if (previousDegrees === null || previousDegrees === undefined) return current;
  const previous = Number(previousDegrees);
  if (!Number.isFinite(previous)) return current;
  return previous + resolveAlpha(alpha) * (current - previous);
}

export function readDeviceAlphaHeading(event) {
  const source = event || null;
  const compassHeading = Number(source ? source.webkitCompassHeading : NaN);
  if (Number.isFinite(compassHeading)) {
    return normalizeBearing(FULL_TURN_DEG - compassHeading);
  }
  const alpha = Number(source ? source.alpha : NaN);
  if (!Number.isFinite(alpha) || !source || source.absolute !== true) return null;
  return normalizeBearing(alpha);
}

export function isDeviceOrientationSupported(win) {
  return Boolean(win) && typeof win.DeviceOrientationEvent !== "undefined";
}

export function requestsPermission(win) {
  if (!isDeviceOrientationSupported(win)) return false;
  return typeof win.DeviceOrientationEvent.requestPermission === "function";
}

function resolveDuration(value, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.round(numeric));
}

export function createOrientationController(doc, options = {}) {
  const win = doc.defaultView;
  const button = doc.getElementById("look-up-trigger");
  const label = doc.getElementById("look-up-trigger-label");
  const toastContainer = doc.getElementById("toast-container");
  if (!win || !button || !label || !toastContainer) return null;

  const opts = options || {};
  const streamTimeoutMs = Number.isFinite(Number(opts.streamTimeoutMs))
    ? Math.max(0, Math.round(Number(opts.streamTimeoutMs)))
    : STREAM_TIMEOUT_MS;
  const toastDurationMs = resolveDuration(opts.toastDurationMs, TOAST_DURATION_MS);
  const toastLeaveMs = resolveDuration(opts.toastLeaveMs, TOAST_LEAVE_MS);
  const getObserverCoords = typeof opts.getObserverCoords === "function" ? opts.getObserverCoords : () => null;
  const getManualCalibrationDeg = () => {
    const raw = typeof opts.getCalibrationOffsetDeg === "function" ? Number(opts.getCalibrationOffsetDeg()) : 0;
    return Number.isFinite(raw) ? raw : 0;
  };
  const onReading = typeof opts.onReading === "function" ? opts.onReading : () => {};

  const state = { active: false, activating: false, streamTimer: null, destroyed: false };
  const emaFilter = { heading: null, pitch: null, roll: null };
  const liveToasts = [];
  const leaveTimers = new Set();
  let hasReceivedHeading = false;

  function resetEmaFilter() {
    emaFilter.heading = null;
    emaFilter.pitch = null;
    emaFilter.roll = null;
  }

  function dampChannel(key, raw, smooth) {
    if (raw === null) return null;
    const smoothed = emaFilter[key] === null ? raw : smooth(emaFilter[key], raw);
    emaFilter[key] = smoothed;
    return smoothed;
  }

  function announceToLiveRegion(message) {
    if (!message) return;
    if (typeof opts.onAnnounce === "function") {
      opts.onAnnounce(message);
      return;
    }
    const region = doc.getElementById ? doc.getElementById("a11y-live-region") : null;
    if (region) {
      region.textContent = message;
    }
  }

  function notifySensorUnavailable(message = ORIENTATION_UNAVAILABLE_MESSAGE) {
    showToast(message);
    announceToLiveRegion(message);
    if (typeof opts.onUnavailable === "function") {
      opts.onUnavailable(message);
    }
  }

  function showToast(message) {
    while (liveToasts.length >= MAX_VISIBLE_TOASTS) {
      const oldest = liveToasts.shift();
      if (!oldest) break;
      win.clearTimeout(oldest.timer);
      leaveToast(oldest.el);
    }
    const toast = doc.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    toastContainer.appendChild(toast);
    const timer = win.setTimeout(() => leaveToast(toast), toastDurationMs);
    liveToasts.push({ el: toast, timer });
  }

  function leaveToast(toast) {
    toast.classList.add("is-leaving");
    const timer = win.setTimeout(() => {
      leaveTimers.delete(timer);
      removeToast(toast);
    }, toastLeaveMs);
    leaveTimers.add(timer);
  }

  function removeToast(toast) {
    const index = liveToasts.findIndex((entry) => entry.el === toast);
    if (index >= 0) liveToasts.splice(index, 1);
    if (typeof toast.remove === "function") toast.remove();
    else if (toast.parentElement && typeof toast.parentElement.removeChild === "function") {
      toast.parentElement.removeChild(toast);
    }
  }

  function handleTimeout() {
    if (!state.active || state.destroyed) return;
    deactivate();
    notifySensorUnavailable(opts.unavailableMessage || ORIENTATION_UNAVAILABLE_MESSAGE);
  }

  function handleSensorEvent(event) {
    if (!state.active || state.destroyed) return;
    if (event && event.alpha === null && !Number.isFinite(event.webkitCompassHeading)) {
      handleTimeout();
      return;
    }
    const rawHeading = readDeviceAlphaHeading(event);
    const rawPitch = clampElevationPitch(event ? event.beta : null);
    const rawRoll = clampRollDegrees(event ? event.gamma : null);
    if (rawHeading === null && rawPitch === null && rawRoll === null) return;
    if (rawHeading === null && !hasReceivedHeading) {
      return;
    }
    const screenAngle =
      win && win.screen && win.screen.orientation && Number.isFinite(win.screen.orientation.angle)
        ? win.screen.orientation.angle
        : 0;
    let correctedHeading = rawHeading;
    if (correctedHeading !== null) {
      const coords = getObserverCoords();
      const decl =
        coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)
          ? computeMagneticDeclination(coords.lat, coords.lon)
          : 0;
      correctedHeading = applyDeclination(correctedHeading + screenAngle, decl + getManualCalibrationDeg());
    }
    hasReceivedHeading = true;
    cancelStreamWatchdog();
    onReading({
      alphaHeadingDeg: dampChannel("heading", correctedHeading, emaSmoothAngle),
      pitchDeg: dampChannel("pitch", rawPitch, emaSmoothValue),
      rollDeg: dampChannel("roll", rawRoll, emaSmoothValue)
    });
  }

  function armStreamWatchdog() {
    cancelStreamWatchdog();
    if (!(streamTimeoutMs > 0)) return;
    state.streamTimer = win.setTimeout(() => {
      state.streamTimer = null;
      handleTimeout();
    }, streamTimeoutMs);
  }

  function cancelStreamWatchdog() {
    if (state.streamTimer === null) return;
    win.clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }

  function syncButton() {
    button.setAttribute("aria-pressed", String(state.active));
    button.classList.toggle("is-active", state.active);
    label.textContent = state.active ? COMPASS_ACTIVE_LABEL : COMPASS_BUTTON_LABEL;
  }

  function activate() {
    if (state.active || state.destroyed) return;
    state.active = true;
    hasReceivedHeading = false;
    resetEmaFilter();
    win.addEventListener("deviceorientation", handleSensorEvent);
    win.addEventListener("deviceorientationabsolute", handleSensorEvent);
    syncButton();
    armStreamWatchdog();
  }

  function deactivate() {
    if (!state.active) return;
    state.active = false;
    hasReceivedHeading = false;
    win.removeEventListener("deviceorientation", handleSensorEvent);
    win.removeEventListener("deviceorientationabsolute", handleSensorEvent);
    cancelStreamWatchdog();
    resetEmaFilter();
    syncButton();
    onReading(null);
  }

  async function handleToggleClick() {
    if (state.destroyed || state.activating) return;
    if (state.active) {
      deactivate();
      return;
    }
    if (!isDeviceOrientationSupported(win)) {
      notifySensorUnavailable(ORIENTATION_UNSUPPORTED_MESSAGE);
      return;
    }
    const EventCtor =
      win?.DeviceOrientationEvent ||
      (typeof DeviceOrientationEvent !== "undefined" ? DeviceOrientationEvent : undefined);
    if (EventCtor && typeof EventCtor.requestPermission === "function") {
      state.activating = true;
      button.disabled = true;
      let outcome = "";
      try {
        outcome = await EventCtor.requestPermission();
      } catch {
        outcome = "denied";
      }
      state.activating = false;
      button.disabled = false;
      if (String(outcome).toLowerCase() !== "granted") {
        notifySensorUnavailable(opts.deniedMessage || ORIENTATION_DENIED_MESSAGE);
        return false;
      }
    }
    activate();
  }

  function onVisibilityChange() {
    if (state.destroyed) return;
    if (doc?.hidden === true) {
      if (state.active) cancelStreamWatchdog();
    }
  }

  function destroy() {
    if (state.destroyed) return;
    deactivate();
    state.destroyed = true;
    for (const entry of liveToasts.splice(0)) {
      win.clearTimeout(entry.timer);
      removeToast(entry.el);
    }
    for (const timer of leaveTimers) {
      win.clearTimeout(timer);
    }
    leaveTimers.clear();
    button.disabled = true;
    button.removeEventListener("click", clickHandler);
    if (typeof doc.removeEventListener === "function") {
      doc.removeEventListener("visibilitychange", onVisibilityChange);
    }
  }

  const clickHandler = () => {
    void handleToggleClick();
  };

  button.disabled = false;
  button.addEventListener("click", clickHandler);
  if (typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  return {
    isActive: () => state.active,
    activate,
    deactivate,
    notifySensorUnavailable,
    destroy
  };
}
