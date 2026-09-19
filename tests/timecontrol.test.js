import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { initStickyHeaderObserver } from "../public/app.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

import {
  SCRUBBER_MIN_OFFSET_MINUTES,
  SCRUBBER_MAX_OFFSET_MINUTES,
  clampOffsetMinutes,
  snapOffsetToStep,
  offsetToDate,
  dateToOffsetMinutes,
  formatOffsetReadout,
  formatSimulationClock,
  formatSimulationDate,
  formatSimulationPill,
  formatScrubberValueText,
  composeSimulateAnnouncement,
  composeResetAnnouncement,
  composeLocationAnnouncement,
  composeUnavailableAnnouncement,
  computePresetTimestamp,
  PRESET_NAMES,
  createTimeControl
} from "../public/lib/timecontrol.js";
import {
  getObserver,
  getBodyPosition,
  getTwilightWindows
} from "../public/lib/astro.js";
import { Body, Equator, Horizon } from "../public/lib/vendor/astronomy-engine.js";

const MINUTE_MS = 60000;
const HOUR_MS = 3600000;

const BERLIN = { lat: 48.1372, lon: 11.5755, elevation: 524 };
const SVALBARD = { lat: 78.2232, lon: 15.6467, elevation: 0 };

function geometricSunAltitude(date, observer) {
  const equatorial = Equator(Body.Sun, date, observer, true, true);
  return Horizon(date, observer, equatorial.ra, equatorial.dec).altitude;
}

function createElementStub(overrides = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const toggles = [];
  const element = {
    value: "0",
    textContent: "",
    hidden: false,
    disabled: false,
    dataset: {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      const index = arr.indexOf(fn);
      if (index >= 0) arr.splice(index, 1);
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    classList: {
      add() {},
      remove() {},
      toggle(name, force) {
        toggles.push([name, force]);
      }
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ preventDefault() {}, target: element });
      }
    },
    __listeners: listeners,
    __toggles: toggles
  };
  return Object.assign(element, overrides);
}

function createEnvironment({ withDock = true } = {}) {
  const dispatched = [];
  class FakeCustomEvent {
    constructor(type, options) {
      this.type = type;
      this.detail = options?.detail;
    }
  }
  const win = {
    CustomEvent: FakeCustomEvent,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent(event) {
      dispatched.push(event);
      return true;
    }
  };
  const slider = createElementStub({ value: "0", disabled: true });
  const readout = createElementStub({ textContent: "NOW" });
  const presetButtons = ["sunset", "midnight", "dawn", "peak"].map((name) =>
    createElementStub({ disabled: true, dataset: { preset: name } })
  );
  const presetsWrap = createElementStub();
  presetsWrap.querySelectorAll = () => presetButtons;
  const resetButton = createElementStub({ hidden: true });
  const pill = createElementStub({ hidden: true });
  const pillLabel = createElementStub();
  const dock = withDock ? createElementStub() : null;
  const elements = new Map(
    Object.entries({
      "time-scrubber-dock": dock,
      "time-offset": slider,
      "time-readout": readout,
      "time-presets": presetsWrap,
      "reset-time": resetButton,
      "simulation-pill": pill,
      "simulation-pill-label": pillLabel
    })
  );
  const doc = {
    defaultView: win,
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null)
  };
  return { win, doc, dispatched, slider, readout, presetButtons, resetButton, pill, pillLabel, dock };
}

test("clampOffsetMinutes bounds and snaps to integers", () => {
  assert.equal(clampOffsetMinutes(90), 90);
  assert.equal(clampOffsetMinutes(SCRUBBER_MAX_OFFSET_MINUTES + 500), SCRUBBER_MAX_OFFSET_MINUTES);
  assert.equal(clampOffsetMinutes(SCRUBBER_MIN_OFFSET_MINUTES - 500), SCRUBBER_MIN_OFFSET_MINUTES);
  assert.equal(clampOffsetMinutes(Number.NaN), 0);
  assert.equal(clampOffsetMinutes(12.6), 13);
});

test("snapOffsetToStep rounds onto the scrubber step grid", () => {
  assert.equal(snapOffsetToStep(7), 0);
  assert.equal(snapOffsetToStep(8), 15);
  assert.equal(snapOffsetToStep(-7), 0);
  assert.equal(snapOffsetToStep(-8), -15);
  assert.equal(snapOffsetToStep(330), 330);
  assert.equal(snapOffsetToStep(SCRUBBER_MAX_OFFSET_MINUTES + 100), SCRUBBER_MAX_OFFSET_MINUTES);
});

test("offsetToDate and dateToOffsetMinutes round-trip through the anchor", () => {
  const anchor = Date.UTC(2026, 7, 23, 12, 0, 0);
  const target = offsetToDate(330, anchor);
  assert.equal(target.getTime(), anchor + 330 * MINUTE_MS);
  assert.equal(dateToOffsetMinutes(target, anchor), 330);
  const offGrid = new Date(anchor + 37 * MINUTE_MS);
  assert.equal(dateToOffsetMinutes(offGrid, anchor), 30);
  assert.equal(dateToOffsetMinutes(new Date("not-a-date"), anchor), 0);
});

test("formatOffsetReadout renders instrument-style signed offsets", () => {
  assert.equal(formatOffsetReadout(0), "NOW");
  assert.equal(formatOffsetReadout(330), "+05H 30M");
  assert.equal(formatOffsetReadout(-135), "\u221202H 15M");
  assert.equal(formatOffsetReadout(1440), "+24H 00M");
  assert.equal(formatOffsetReadout(Number.NaN), "NOW");
});

test("formatSimulationClock renders 12-hour local clock for the simulated instant", () => {
  const instant = new Date(Date.UTC(2026, 7, 23, 17, 30, 0));
  assert.equal(formatSimulationClock(instant, "UTC"), "05:30 PM");
  assert.equal(formatSimulationClock(new Date(Date.UTC(2026, 7, 23, 21, 5, 0)), "Europe/Berlin"), "11:05 PM");
  assert.equal(formatSimulationClock(new Date("bogus")), "\u2014:\u2014");
});

test("formatSimulationDate renders compact day-month labels", () => {
  const instant = new Date(Date.UTC(2026, 7, 23, 17, 30, 0));
  assert.equal(formatSimulationDate(instant, "UTC"), "23 Aug");
});

test("formatSimulationPill matches the phase-specified amber badge copy", () => {
  const instant = new Date(Date.UTC(2026, 7, 23, 17, 30, 0));
  assert.equal(
    formatSimulationPill(330, instant, "UTC"),
    "SIMULATION TIME: +05h 30m (05:30 PM)"
  );
  assert.equal(
    formatSimulationPill(-135, instant, "UTC"),
    "SIMULATION TIME: \u221202h 15m (05:30 PM)"
  );
  assert.equal(
    formatSimulationPill(0, instant, "UTC"),
    "SIMULATION TIME: +00h 00m (05:30 PM)"
  );
});

test("formatScrubberValueText gives screen readers a human-readable slider value", () => {
  const instant = new Date(Date.UTC(2026, 7, 23, 17, 30, 0));
  assert.equal(formatScrubberValueText(instant, "UTC"), "23 Aug, 05:30 PM");
  assert.equal(composeSimulateAnnouncement(instant, "UTC").includes("05:30 PM"), true);
  assert.equal(composeResetAnnouncement().length > 10, true);
  assert.equal(composeLocationAnnouncement("Sunset"), "Set your location first to jump to Sunset.");
  assert.match(composeUnavailableAnnouncement("Dawn"), /^Dawn is not defined/);
});

test("computePresetTimestamp sunset lands on the next geometric sunset", () => {
  const observer = getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation);
  const from = new Date("2026-08-23T09:00:00Z");
  const sunset = computePresetTimestamp("sunset", from, observer);
  assert.ok(sunset instanceof Date, "sunset resolves");
  assert.ok(sunset.getTime() > from.getTime(), "sunset is in the future");
  assert.ok(sunset.getTime() - from.getTime() < 36 * HOUR_MS, "sunset within reach");
  const altAt = geometricSunAltitude(sunset, observer);
  assert.ok(altAt <= -0.65 && altAt >= -0.95, `geometric sun altitude ${altAt.toFixed(3)} at almanac sunset`);
  const justAfter = geometricSunAltitude(new Date(sunset.getTime() + 120000), observer);
  assert.ok(justAfter < altAt, "sun keeps descending after sunset");
});

test("computePresetTimestamp midnight is the solar anti-transit minimum", () => {
  const observer = getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation);
  const from = new Date("2026-08-23T09:00:00Z");
  const midnight = computePresetTimestamp("midnight", from, observer);
  assert.ok(midnight instanceof Date);
  const deltaHours = (midnight.getTime() - from.getTime()) / HOUR_MS;
  assert.ok(deltaHours > 0 && deltaHours < 24, "next solar midnight within a day");
  const altMid = getBodyPosition("Sun", midnight, observer).altitude;
  const altBefore = getBodyPosition("Sun", new Date(midnight.getTime() - 30 * MINUTE_MS), observer).altitude;
  const altAfter = getBodyPosition("Sun", new Date(midnight.getTime() + 30 * MINUTE_MS), observer).altitude;
  assert.ok(altMid < altBefore && altMid < altAfter, "strict local altitude minimum");
  const noon = getTwilightWindows(from, observer).solarNoon;
  const separation = Math.abs(noon.getTime() - midnight.getTime()) / HOUR_MS;
  assert.ok(Math.abs(separation - 12) < 0.5, `noon-midnight split ~12h (${separation.toFixed(2)})`);
});

test("computePresetTimestamp dawn crosses \u221218\u00B0 ascending", () => {
  const observer = getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation);
  const from = new Date("2026-08-23T12:00:00Z");
  const dawn = computePresetTimestamp("dawn", from, observer);
  assert.ok(dawn instanceof Date);
  assert.ok(dawn.getTime() > from.getTime(), "dawn in the future");
  const altAt = geometricSunAltitude(dawn, observer);
  assert.ok(Math.abs(altAt + 18) < 0.05, `geometric altitude ${altAt.toFixed(3)} at astronomical dawn`);
  const rising = geometricSunAltitude(new Date(dawn.getTime() + 300000), observer);
  assert.ok(rising > altAt, "sun ascending after dawn");
});

test("computePresetTimestamp peak darkness sits inside the darkest stretch", () => {
  const observer = getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation);
  const from = new Date("2026-08-23T12:00:00Z");
  const peak = computePresetTimestamp("peak", from, observer);
  assert.ok(peak instanceof Date);
  const altPeak = geometricSunAltitude(peak, observer);
  assert.ok(altPeak <= -17.5, `peak sun altitude ${altPeak.toFixed(3)} below astronomical dark`);
  const before = geometricSunAltitude(new Date(peak.getTime() - HOUR_MS), observer);
  const after = geometricSunAltitude(new Date(peak.getTime() + HOUR_MS), observer);
  assert.ok(altPeak < before && altPeak < after, "peak darker than one hour either side");
});

test("polar summer degrades honestly: dawn null but peak falls back to solar midnight", () => {
  const observer = getObserver(SVALBARD.lat, SVALBARD.lon, SVALBARD.elevation);
  const midsummer = new Date("2026-07-15T12:00:00Z");
  assert.equal(computePresetTimestamp("dawn", midsummer, observer), null);
  const peak = computePresetTimestamp("peak", midsummer, observer);
  assert.ok(peak instanceof Date, "peak falls back instead of dead-ending");
  const midnight = computePresetTimestamp("midnight", midsummer, observer);
  assert.ok(midnight instanceof Date, "solar midnight always exists");
});

test("unknown preset names throw and invalid thresholds are rejected", () => {
  const observer = getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation);
  assert.throws(() => computePresetTimestamp("noon", new Date(), observer), RangeError);
  assert.deepEqual(PRESET_NAMES.sort(), ["dawn", "midnight", "peak", "sunset"]);
});

test("createTimeControl stays dormant until an observer is available", () => {
  const env = createEnvironment();
  const control = createTimeControl(env.doc, {});
  assert.ok(control, "controller wires when the dock markup exists");
  assert.equal(env.slider.disabled, true);
  assert.equal(env.presetButtons[0].disabled, true);
  assert.equal(env.pill.hidden, true);
  assert.equal(env.resetButton.hidden, true);
  control.setObserver(getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation));
  assert.equal(env.slider.disabled, false);
  assert.equal(env.presetButtons.every((button) => !button.disabled), true);
  control.destroy();
});

test("createTimeControl returns null without scrubber markup", () => {
  const env = createEnvironment({ withDock: true });
  env.doc.getElementById = (id) => (id === "time-offset" ? null : null);
  assert.equal(createTimeControl(env.doc, {}), null);
});

test("scrubbing enters simulation, freezes the anchor and dispatches timechange", () => {
  const env = createEnvironment();
  const announcements = [];
  const control = createTimeControl(env.doc, { onAnnounce: (m) => announcements.push(m) });
  control.setObserver(getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation));

  env.slider.value = "330";
  env.slider.fire("input");
  assert.equal(env.dispatched.length, 1);
  const first = env.dispatched[0];
  assert.equal(first.type, "timechange");
  assert.equal(first.detail.simulated, true);
  assert.equal(first.detail.reason, "scrub");
  assert.equal(first.detail.offsetMinutes, 330);
  assert.equal(env.readout.textContent, "+05H 30M");
  assert.equal(env.pill.hidden, false);
  assert.match(env.pillLabel.textContent, /^SIMULATION TIME: \+05h 30m \(/);
  assert.ok(env.slider.getAttribute("aria-valuetext").length > 0, "aria-valuetext present");

  env.slider.value = "390";
  env.slider.fire("input");
  const second = env.dispatched[1];
  const drift = second.detail.targetTime.getTime() - first.detail.targetTime.getTime();
  assert.equal(drift, 60 * MINUTE_MS, "anchor frozen so equal slider deltas shift time equally");
  assert.equal(control.isSimulating(), true);
  const frozenA = control.getTargetTime().getTime();
  const frozenB = control.getTargetTime().getTime();
  assert.equal(frozenA, frozenB, "simulated target stays fixed between reads");
  assert.ok(announcements.some((message) => message.startsWith("Time simulation active")));
  control.destroy();
});

test("presets snap to exact computed timestamps relative to the viewed moment", () => {
  const env = createEnvironment();
  const control = createTimeControl(env.doc, {});
  control.setObserver(getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation));

  env.dispatched.length = 0;
  env.presetButtons[0].fire("click");
  assert.equal(env.dispatched.length, 1);
  const event = env.dispatched[0];
  assert.equal(event.detail.reason, "preset:sunset");
  assert.equal(event.detail.simulated, true);
  const observer = getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation);
  const altAt = geometricSunAltitude(event.detail.targetTime, observer);
  assert.ok(altAt <= -0.65 && altAt >= -0.95, `preset target sits on the sunset horizon (${altAt.toFixed(3)})`);
  assert.notEqual(env.slider.value, "0", "slider tracks the preset offset");
  assert.equal(env.pill.hidden, false);

  const chained = computePresetTimestamp("midnight", event.detail.targetTime, observer);
  assert.ok(chained.getTime() > event.detail.targetTime.getTime(), "chaining walks forward");
  control.destroy();
});

test("preset clicks without a location announce guidance instead of failing", () => {
  const env = createEnvironment();
  const announcements = [];
  const control = createTimeControl(env.doc, { onAnnounce: (m) => announcements.push(m) });
  env.presetButtons[3].fire("click");
  assert.equal(env.dispatched.length, 0, "no timechange without location");
  assert.deepEqual(announcements, [composeLocationAnnouncement("Peak Darkness")]);
  control.destroy();
});

test("reset restores live tracking, centers the slider and hides the pill", () => {
  const env = createEnvironment();
  const announcements = [];
  const control = createTimeControl(env.doc, { onAnnounce: (m) => announcements.push(m) });
  control.setObserver(getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation));
  env.slider.value = "-180";
  env.slider.fire("input");

  env.resetButton.fire("click");
  assert.equal(env.dispatched.at(-1).detail.simulated, false);
  assert.equal(env.dispatched.at(-1).detail.reason, "reset");
  assert.equal(env.slider.value, "0");
  assert.equal(env.readout.textContent, "NOW");
  assert.equal(env.pill.hidden, true);
  assert.equal(env.resetButton.hidden, true);
  assert.equal(control.isSimulating(), false);
  const liveA = control.getTargetTime().getTime();
  const liveB = control.getTargetTime().getTime();
  assert.ok(liveB >= liveA, "live target advances again");
  assert.ok(announcements.some((message) => message.startsWith("Simulation cleared")));
  control.destroy();
});

test("destroy detaches every listener so no events leak afterwards", () => {
  const env = createEnvironment();
  const control = createTimeControl(env.doc, {});
  control.setObserver(getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation));
  control.destroy();
  env.dispatched.length = 0;
  env.slider.value = "60";
  env.slider.fire("input");
  env.resetButton.fire("click");
  assert.equal(env.dispatched.length, 0);
});

test("simulation indicator visibility, multi-target bindings and timestamp synchronization", () => {
  const env = createEnvironment();
  const announcements = [];
  const control = createTimeControl(env.doc, { onAnnounce: (m) => announcements.push(m) });
  control.setObserver(getObserver(BERLIN.lat, BERLIN.lon, BERLIN.elevation));
  control.setTimeZone("UTC");

  // Initial dormant state
  assert.equal(env.pill.hidden, true);
  assert.equal(env.resetButton.hidden, true);
  assert.equal(control.isSimulating(), false);

  // Scrubbing enters simulation and unhides indicator
  env.slider.value = "120"; // +2 hours
  env.slider.fire("input");
  assert.equal(env.pill.hidden, false);
  assert.equal(env.resetButton.hidden, false);
  assert.equal(env.resetButton.disabled, false);
  assert.equal(control.isSimulating(), true);
  assert.match(env.pillLabel.textContent, /^SIMULATION TIME: \+02h 00m/);

  // Timezone update propagates to pill
  control.setTimeZone("Asia/Tokyo");
  assert.match(env.pillLabel.textContent, /SIMULATION TIME: \+02h 00m/);

  // Reset action collapses indicator and resets time
  env.resetButton.fire("click");
  assert.equal(env.pill.hidden, true);
  assert.equal(env.resetButton.hidden, true);
  assert.equal(env.slider.value, "0");
  assert.equal(env.readout.textContent, "NOW");
  assert.equal(control.isSimulating(), false);

  control.destroy();
});

test("index.html docks simulation-pill inside time-scrubber-dock and keeps app-header clean", () => {
  const html = fs.readFileSync(path.join(rootDir, "public", "index.html"), "utf8");

  // Verify simulation-pill is inside time-scrubber-dock
  const dockMatch = html.match(/<div id="time-scrubber-dock"[^>]*>([\s\S]*?)<\/div>\s*<div id="reticle-controls"/);
  assert.ok(dockMatch, "time-scrubber-dock must exist in index.html");
  assert.match(dockMatch[1], /<div id="simulation-pill"/, "simulation-pill must be nested inside time-scrubber-dock");
  assert.match(dockMatch[1], /<span[^>]*id="simulation-pill-label"/, "simulation-pill-label inside dock");
  assert.match(dockMatch[1], /<button[^>]*id="reset-time"[^>]*>Reset to Now<\/button>/, "reset-time inside dock");

  // Verify app-header does NOT contain simulation-pill
  const headerMatch = html.match(/<header class="app-header">([\s\S]*?)<\/header>/);
  assert.ok(headerMatch, "app-header must exist in index.html");
  assert.doesNotMatch(headerMatch[1], /id="simulation-pill"/, "app-header must not contain simulation-pill");
});

test("styles.css enforces sticky header height tokens and scroll-margin-top on telemetry cards", () => {
  const css = fs.readFileSync(path.join(rootDir, "public", "styles.css"), "utf8");

  // Header tokens in :root
  assert.match(css, /--header-height:\s*64px;/, "--header-height must be defined in :root");
  assert.match(css, /--header-actual-height:\s*var\(--header-height\);/, "--header-actual-height token in :root");

  // Sticky header sizing
  assert.match(css, /\.app-header\s*\{[\s\S]*?position:\s*sticky;/);
  assert.match(css, /\.app-header-inner\s*\{[\s\S]*?min-height:\s*var\(--header-height\);/);

  // Telemetry cards and panels have scroll-margin-top
  assert.match(
    css,
    /\.card,\s*\.sky-panel\s*\{[\s\S]*?scroll-margin-top:\s*calc\(var\(--header-actual-height,\s*var\(--header-height\)\)\s*\+\s*1rem\);/
  );

  // Scrubber dock simulation pill layout
  assert.match(css, /\.scrubber-dock\s+\.simulation-pill\s*\{[\s\S]*?flex-basis:\s*100%;/);
  assert.match(css, /\.scrubber-dock\s+\.simulation-pill\s*\{[\s\S]*?justify-content:\s*space-between;/);
});

test("app.js exports initStickyHeaderObserver and updates --header-actual-height dynamically", () => {
  let observedEl = null;
  let observerDisconnected = false;
  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
    }
    observe(el) {
      observedEl = el;
    }
    disconnect() {
      observerDisconnected = true;
    }
  }

  const setProperties = new Map();
  const mockDoc = {
    documentElement: {
      style: {
        setProperty(name, val) {
          setProperties.set(name, val);
        }
      }
    },
    querySelector(sel) {
      if (sel === ".app-header") {
        return {
          offsetHeight: 64,
          getBoundingClientRect: () => ({ height: 64 })
        };
      }
      return null;
    }
  };
  const mockWin = {
    ResizeObserver: MockResizeObserver,
    addEventListener(type, fn) {},
    removeEventListener(type, fn) {}
  };

  const observer = initStickyHeaderObserver(mockDoc, mockWin);
  assert.ok(observer, "initStickyHeaderObserver returns handle");
  assert.equal(setProperties.get("--header-actual-height"), "64px");
  assert.ok(observedEl, "header element observed");

  observer.destroy();
  assert.equal(observerDisconnected, true, "ResizeObserver disconnected on destroy");
});

