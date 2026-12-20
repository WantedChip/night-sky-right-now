import {
  getBodyPosition,
  getBodyRiseSet,
  getSolarMidnight,
  getSunAltitudeCrossing
} from "./astro.js";

export const SCRUBBER_MIN_OFFSET_MINUTES = -720;
export const SCRUBBER_MAX_OFFSET_MINUTES = 1440;
export const SCRUBBER_STEP_MINUTES = 15;

const MINUTE_MS = 60000;
const DAY_MS = 86400000;
const ASTRONOMICAL_DARK_DEG = -18;
const NAUTICAL_DARK_DEG = -12;
const CIVIL_DARK_DEG = -6;

export const PRESET_LABELS = {
  sunset: "Sunset",
  midnight: "Midnight",
  dawn: "Dawn",
  peak: "Peak Darkness"
};

export const PRESET_NAMES = Object.keys(PRESET_LABELS);

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function clampOffsetMinutes(
  value,
  min = SCRUBBER_MIN_OFFSET_MINUTES,
  max = SCRUBBER_MAX_OFFSET_MINUTES
) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function snapOffsetToStep(minutes, step = SCRUBBER_STEP_MINUTES) {
  if (!Number.isFinite(step) || step <= 0) return clampOffsetMinutes(minutes);
  const snapped = Math.round(minutes / step) * step;
  return snapped === 0 ? 0 : clampOffsetMinutes(snapped);
}

export function offsetToDate(offsetMinutes, anchorMs) {
  if (!Number.isFinite(anchorMs)) anchorMs = Date.now();
  return new Date(anchorMs + offsetMinutes * MINUTE_MS);
}

export function dateToOffsetMinutes(date, anchorMs, step = SCRUBBER_STEP_MINUTES) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return 0;
  if (!Number.isFinite(anchorMs)) return 0;
  return snapOffsetToStep((date.getTime() - anchorMs) / MINUTE_MS, step);
}

export function formatOffsetReadout(offsetMinutes) {
  if (!Number.isFinite(offsetMinutes)) return "NOW";
  const rounded = Math.round(offsetMinutes);
  if (rounded === 0) return "NOW";
  const sign = rounded < 0 ? "\u2212" : "+";
  const absolute = Math.abs(rounded);
  return `${sign}${pad2(Math.floor(absolute / 60))}H ${pad2(absolute % 60)}M`;
}

export function formatSimulationClock(date, timeZone = null) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    return "\u2014:\u2014";
  }
  try {
    const options = { hour: "2-digit", minute: "2-digit", hour12: true };
    if (timeZone) options.timeZone = timeZone;
    return new Intl.DateTimeFormat("en-US", options).format(date);
  } catch {
    return "\u2014:\u2014";
  }
}

export function formatSimulationDate(date, timeZone = null) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "";
  try {
    const options = { day: "2-digit", month: "short" };
    if (timeZone) options.timeZone = timeZone;
    return new Intl.DateTimeFormat("en-GB", options).format(date);
  } catch {
    return "";
  }
}

export function formatSimulationPill(offsetMinutes, targetTime, timeZone = null) {
  const rounded = Number.isFinite(offsetMinutes) ? Math.round(offsetMinutes) : 0;
  const sign = rounded < 0 ? "\u2212" : "+";
  const absolute = Math.abs(rounded);
  const clock = formatSimulationClock(targetTime, timeZone);
  return `SIMULATION TIME: ${sign}${pad2(Math.floor(absolute / 60))}h ${pad2(absolute % 60)}m (${clock})`;
}

export function formatScrubberValueText(targetTime, timeZone = null) {
  const datePart = formatSimulationDate(targetTime, timeZone);
  const clock = formatSimulationClock(targetTime, timeZone);
  return `${datePart}, ${clock}`;
}

export function composeSimulateAnnouncement(targetTime, timeZone = null) {
  return `Time simulation active \u2014 viewing the sky for ${formatSimulationClock(targetTime, timeZone)}.`;
}

export function composeResetAnnouncement() {
  return "Simulation cleared \u2014 back to real-time tracking.";
}

export function composeLocationAnnouncement(presetLabel) {
  return `Set your location first to jump to ${presetLabel}.`;
}

export function composeUnavailableAnnouncement(presetLabel) {
  return `${presetLabel} is not defined for this location and date.`;
}

export function computePresetTimestamp(name, fromDate, observer) {
  switch (name) {
    case "sunset":
      return getBodyRiseSet("Sun", fromDate, observer).set;
    case "midnight":
      return getSolarMidnight(fromDate, observer);
    case "dawn":
      return computeDawnPreset(fromDate, observer);
    case "peak":
      return computePeakDarknessPreset(fromDate, observer);
    default:
      throw new RangeError(
        `Unknown time preset "${name}". Known presets: ${PRESET_NAMES.join(", ")}.`
      );
  }
}

function computeDawnPreset(fromDate, observer) {
  const astronomical =
    getSunAltitudeCrossing(fromDate, observer, ASTRONOMICAL_DARK_DEG, +1);
  if (astronomical) return astronomical;
  return getSunAltitudeCrossing(fromDate, observer, NAUTICAL_DARK_DEG, +1);
}

function computePeakDarknessPreset(fromDate, observer) {
  for (const threshold of [ASTRONOMICAL_DARK_DEG, NAUTICAL_DARK_DEG, CIVIL_DARK_DEG]) {
    const dawn = getSunAltitudeCrossing(fromDate, observer, threshold, +1);
    if (!dawn) continue;
    const dusk = getSunAltitudeCrossing(
      new Date(dawn.getTime() - DAY_MS),
      observer,
      threshold,
      -1
    );
    if (!dusk || dusk.getTime() >= dawn.getTime()) continue;
    return new Date((dusk.getTime() + dawn.getTime()) / 2);
  }
  return getSolarMidnight(fromDate, observer);
}

export function createTimeControl(doc, hooks = {}) {
  const win = doc.defaultView;
  const dock = doc.getElementById("time-scrubber-dock");
  const slider = doc.getElementById("time-offset");
  const readout = doc.getElementById("time-readout");
  const presetsWrap = doc.getElementById("time-presets");
  const resetButton = doc.getElementById("reset-time");
  const pill = doc.getElementById("simulation-pill");
  const pillLabel = doc.getElementById("simulation-pill-label");
  if (!win || !slider || !readout || !presetsWrap || !resetButton || !pill || !pillLabel) {
    return null;
  }

  const presetButtons = Array.from(presetsWrap.querySelectorAll("[data-preset]"));
  const resetButtons = Array.from(
    new Set([
      resetButton,
      ...Array.from(doc.querySelectorAll ? doc.querySelectorAll("[data-action='reset-time'], .simulation-reset") : [])
    ].filter(Boolean))
  );
  const pills = Array.from(
    new Set([
      pill,
      ...Array.from(doc.querySelectorAll ? doc.querySelectorAll(".simulation-pill") : [])
    ].filter(Boolean))
  );
  const pillLabels = Array.from(
    new Set([
      pillLabel,
      ...Array.from(doc.querySelectorAll ? doc.querySelectorAll(".simulation-pill-text") : [])
    ].filter(Boolean))
  );

  const state = {
    simulated: false,
    anchorMs: Date.now(),
    targetMs: Date.now(),
    offsetMinutes: 0,
    observer: null,
    timeZone: null,
    playing: false,
    speedMultiplier: 60,
    playTimerId: null,
    destroyed: false
  };
  const playBtn = doc.getElementById("time-play-toggle");
  const speedSelect = doc.getElementById("time-speed-select");
  const dateJumpInput = doc.getElementById("time-date-jump");

  const safeHooks = hooks || {};

  function announce(message) {
    if (typeof safeHooks.onAnnounce === "function" && message) safeHooks.onAnnounce(message);
  }

  function dispatch(reason) {
    win.dispatchEvent(
      new win.CustomEvent("timechange", {
        detail: {
          targetTime: new Date(state.targetMs),
          offsetMinutes: state.offsetMinutes,
          simulated: state.simulated,
          reason
        }
      })
    );
  }

  function syncDisplay() {
    readout.textContent = state.simulated
      ? formatOffsetReadout(state.offsetMinutes)
      : "NOW";
    if (state.simulated) {
      const formatted = formatSimulationPill(
        state.offsetMinutes,
        new Date(state.targetMs),
        state.timeZone
      );
      for (const pl of pillLabels) {
        pl.textContent = formatted;
      }
      slider.setAttribute(
        "aria-valuetext",
        formatScrubberValueText(new Date(state.targetMs), state.timeZone)
      );
    } else {
      slider.removeAttribute("aria-valuetext");
    }
  }

  function stopTimelapse() {
    if (state.playTimerId !== null && typeof win.clearInterval === "function") {
      win.clearInterval(state.playTimerId);
    }
    state.playTimerId = null;
    state.playing = false;
    if (playBtn) {
      playBtn.setAttribute("aria-pressed", "false");
      playBtn.textContent = "\u25B6 Play";
    }
  }

  function startTimelapse() {
    if (state.destroyed || !state.observer || typeof win.setInterval !== "function") return;
    stopTimelapse();
    enterSimulation();
    state.playing = true;
    if (playBtn) {
      playBtn.setAttribute("aria-pressed", "true");
      playBtn.textContent = "\u23F8 Pause";
    }
    const tickMs = 250;
    state.playTimerId = win.setInterval(() => {
      if (state.destroyed || !state.playing) return;
      state.targetMs += tickMs * state.speedMultiplier;
      state.offsetMinutes = clampOffsetMinutes((state.targetMs - state.anchorMs) / MINUTE_MS);
      slider.value = String(snapOffsetToStep(state.offsetMinutes));
      syncDisplay();
      dispatch("timelapse");
    }, tickMs);
  }

  function toggleTimelapse() {
    if (state.playing) stopTimelapse();
    else startTimelapse();
  }

  function onSpeedChange() {
    const val = Number(speedSelect?.value);
    if (Number.isFinite(val) && val > 0) state.speedMultiplier = val;
  }

  function jumpToDate(targetDate) {
    const date = targetDate instanceof Date ? targetDate : new Date(targetDate);
    if (!Number.isFinite(date.getTime())) return false;
    enterSimulation();
    state.targetMs = date.getTime();
    state.offsetMinutes = Math.round((state.targetMs - state.anchorMs) / MINUTE_MS);
    slider.value = String(clampOffsetMinutes(state.offsetMinutes));
    syncDisplay();
    dispatch("jump");
    return true;
  }

  function onDateJumpChange() {
    if (!dateJumpInput || !dateJumpInput.value) return;
    const parts = dateJumpInput.value.split("-").map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return;
    const current = new Date(state.simulated ? state.targetMs : Date.now());
    const jumped = new Date(parts[0], parts[1] - 1, parts[2], current.getHours(), current.getMinutes(), 0);
    jumpToDate(jumped);
  }

  function onTimeSelectRequest(event) {
    const targetTime = event && event.detail ? event.detail.targetTime : null;
    if (targetTime) jumpToDate(targetTime);
  }

  function renderControlState() {
    const ready = Boolean(state.observer);
    slider.disabled = !ready;
    if (playBtn) playBtn.disabled = !ready;
    if (speedSelect) speedSelect.disabled = !ready;
    if (dateJumpInput) dateJumpInput.disabled = !ready;
    for (const button of presetButtons) button.disabled = !ready;
    for (const btn of resetButtons) {
      btn.hidden = !state.simulated;
      btn.disabled = !state.simulated;
    }
    for (const p of pills) {
      p.hidden = !state.simulated;
    }
    if (dock) dock.classList.toggle("is-simulating", state.simulated);
  }

  function enterSimulation() {
    if (state.simulated) return false;
    state.simulated = true;
    state.anchorMs = Date.now();
    renderControlState();
    return true;
  }

  function handleScrubInput() {
    if (state.destroyed || slider.disabled) return;
    const raw = Number(slider.value);
    if (!Number.isFinite(raw)) return;
    const entered = enterSimulation();
    state.offsetMinutes = clampOffsetMinutes(raw);
    state.targetMs = offsetToDate(state.offsetMinutes, state.anchorMs).getTime();
    syncDisplay();
    if (entered) announce(composeSimulateAnnouncement(new Date(state.targetMs), state.timeZone));
    dispatch("scrub");
  }

  function handlePreset(button) {
    if (state.destroyed) return;
    const name = button && typeof button.dataset === "object" ? button.dataset.preset : null;
    if (!PRESET_NAMES.includes(name)) return;
    if (!state.observer) {
      announce(composeLocationAnnouncement(PRESET_LABELS[name]));
      return;
    }
    const fromDate = new Date(state.simulated ? state.targetMs : Date.now());
    let target = null;
    try {
      target = computePresetTimestamp(name, fromDate, state.observer);
    } catch {
      target = null;
    }
    if (!(target instanceof Date) || !Number.isFinite(target.getTime())) {
      announce(composeUnavailableAnnouncement(PRESET_LABELS[name]));
      return;
    }
    const entered = enterSimulation();
    state.targetMs = target.getTime();
    state.offsetMinutes = dateToOffsetMinutes(target, state.anchorMs);
    slider.value = String(state.offsetMinutes);
    syncDisplay();
    if (entered) announce(composeSimulateAnnouncement(target, state.timeZone));
    dispatch(`preset:${name}`);
  }

  function handleReset() {
    if (state.destroyed || !state.simulated) return;
    stopTimelapse();
    state.simulated = false;
    state.anchorMs = Date.now();
    state.targetMs = state.anchorMs;
    state.offsetMinutes = 0;
    slider.value = "0";
    syncDisplay();
    renderControlState();
    announce(composeResetAnnouncement());
    dispatch("reset");
  }

  function setObserver(observer) {
    state.observer = observer || null;
    renderControlState();
  }

  function setTimeZone(timeZone) {
    state.timeZone = typeof timeZone === "string" && timeZone ? timeZone : null;
    if (state.simulated) syncDisplay();
  }

  function getTargetTime() {
    return state.simulated ? new Date(state.targetMs) : new Date();
  }

  function isSimulating() {
    return state.simulated;
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    stopTimelapse();
    slider.removeEventListener("input", handleScrubInput);
    if (playBtn) playBtn.removeEventListener("click", toggleTimelapse);
    if (speedSelect) speedSelect.removeEventListener("change", onSpeedChange);
    if (dateJumpInput) dateJumpInput.removeEventListener("change", onDateJumpChange);
    if (typeof win.removeEventListener === "function") {
      win.removeEventListener("timeselectrequest", onTimeSelectRequest);
    }
    for (const btn of resetButtons) {
      btn.removeEventListener("click", handleReset);
    }
    for (const [button, handler] of presetListeners) {
      button.removeEventListener("click", handler);
    }
    if (dock) dock.classList.remove("is-simulating");
  }

  slider.addEventListener("input", handleScrubInput);
  if (playBtn) playBtn.addEventListener("click", toggleTimelapse);
  if (speedSelect) speedSelect.addEventListener("change", onSpeedChange);
  if (dateJumpInput) dateJumpInput.addEventListener("change", onDateJumpChange);
  if (typeof win.addEventListener === "function") {
    win.addEventListener("timeselectrequest", onTimeSelectRequest);
  }
  for (const btn of resetButtons) {
    btn.addEventListener("click", handleReset);
  }
  const presetListeners = presetButtons.map((button) => {
    const handler = () => handlePreset(button);
    button.addEventListener("click", handler);
    return [button, handler];
  });

  state.anchorMs = Date.now();
  state.targetMs = state.anchorMs;
  syncDisplay();
  renderControlState();

  return {
    setObserver,
    setTimeZone,
    getTargetTime,
    isSimulating,
    jumpToDate,
    toggleTimelapse,
    destroy
  };
}
