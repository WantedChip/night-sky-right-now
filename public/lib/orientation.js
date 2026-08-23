export const COMPASS_BUTTON_LABEL = "[ 🧭 Look Up ]";
export const COMPASS_ACTIVE_LABEL = "[ 🧭 Exit Compass ]";
export const ORIENTATION_UNSUPPORTED_MESSAGE =
  "Orientation sensor not available on this device. Drag canvas to explore.";
export const ORIENTATION_DENIED_MESSAGE =
  "Sensor access denied. Enable in Safari settings or use touch drag.";
export const STREAM_TIMEOUT_MS = 2500;
export const TOAST_DURATION_MS = 4200;
export const TOAST_LEAVE_MS = 220;
export const MAX_VISIBLE_TOASTS = 3;

const FULL_TURN_DEG = 360;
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

  const streamTimeoutMs = Number.isFinite(Number(options.streamTimeoutMs))
    ? Math.max(0, Math.round(Number(options.streamTimeoutMs)))
    : STREAM_TIMEOUT_MS;
  const toastDurationMs = resolveDuration(options.toastDurationMs, TOAST_DURATION_MS);
  const toastLeaveMs = resolveDuration(options.toastLeaveMs, TOAST_LEAVE_MS);
  const onReading = typeof options.onReading === "function" ? options.onReading : () => {};

  const state = { active: false, activating: false, streamTimer: null, destroyed: false };
  const liveToasts = [];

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
    win.setTimeout(() => removeToast(toast), toastLeaveMs);
  }

  function removeToast(toast) {
    const index = liveToasts.findIndex((entry) => entry.el === toast);
    if (index >= 0) liveToasts.splice(index, 1);
    if (typeof toast.remove === "function") toast.remove();
    else if (toast.parentElement && typeof toast.parentElement.removeChild === "function") {
      toast.parentElement.removeChild(toast);
    }
  }

  function handleSensorEvent(event) {
    if (!state.active || state.destroyed) return;
    const alphaHeadingDeg = readDeviceAlphaHeading(event);
    const pitchDeg = clampElevationPitch(event ? event.beta : null);
    if (alphaHeadingDeg === null && pitchDeg === null) return;
    cancelStreamWatchdog();
    onReading({ alphaHeadingDeg, pitchDeg });
  }

  function armStreamWatchdog() {
    cancelStreamWatchdog();
    if (!(streamTimeoutMs > 0)) return;
    state.streamTimer = win.setTimeout(() => {
      state.streamTimer = null;
      if (!state.active || state.destroyed) return;
      deactivate();
      showToast(ORIENTATION_UNSUPPORTED_MESSAGE);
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
    win.addEventListener("deviceorientation", handleSensorEvent);
    win.addEventListener("deviceorientationabsolute", handleSensorEvent);
    syncButton();
    armStreamWatchdog();
  }

  function deactivate() {
    if (!state.active) return;
    state.active = false;
    win.removeEventListener("deviceorientation", handleSensorEvent);
    win.removeEventListener("deviceorientationabsolute", handleSensorEvent);
    cancelStreamWatchdog();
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
      showToast(ORIENTATION_UNSUPPORTED_MESSAGE);
      return;
    }
    if (requestsPermission(win)) {
      state.activating = true;
      button.disabled = true;
      let outcome = "";
      try {
        outcome = await win.DeviceOrientationEvent.requestPermission();
      } catch {
        outcome = "";
      }
      state.activating = false;
      button.disabled = false;
      if (String(outcome).toLowerCase() !== "granted") {
        showToast(ORIENTATION_DENIED_MESSAGE);
        return;
      }
    }
    activate();
  }

  function destroy() {
    if (state.destroyed) return;
    deactivate();
    state.destroyed = true;
    for (const entry of liveToasts.splice(0)) {
      win.clearTimeout(entry.timer);
      removeToast(entry.el);
    }
    button.disabled = true;
    button.removeEventListener("click", clickHandler);
  }

  const clickHandler = () => {
    void handleToggleClick();
  };

  button.disabled = false;
  button.addEventListener("click", clickHandler);

  return {
    isActive: () => state.active,
    activate,
    deactivate,
    destroy
  };
}
