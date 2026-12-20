import test from "node:test";
import assert from "node:assert/strict";

import {
  COMPASS_BUTTON_LABEL,
  COMPASS_ACTIVE_LABEL,
  ORIENTATION_UNSUPPORTED_MESSAGE,
  ORIENTATION_DENIED_MESSAGE,
  ORIENTATION_UNAVAILABLE_MESSAGE,
  STREAM_TIMEOUT_MS,
  TOAST_DURATION_MS,
  MAX_VISIBLE_TOASTS,
  EMA_SMOOTHING_ALPHA,
  normalizeBearing,
  alphaHeadingToFacingBearing,
  clampElevationPitch,
  clampRollDegrees,
  shortestAngularDelta,
  emaSmoothAngle,
  emaSmoothValue,
  readDeviceAlphaHeading,
  isDeviceOrientationSupported,
  requestsPermission,
  createOrientationController
} from "../public/lib/orientation.js";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createElementStub(tag = "div", overrides = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const classes = new Set();
  const element = {
    tagName: String(tag).toUpperCase(),
    textContent: "",
    className: "",
    disabled: false,
    parentElement: null,
    classList: {
      add(...names) {
        for (const name of names) classes.add(name);
      },
      remove(...names) {
        for (const name of names) classes.delete(name);
      },
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      contains: (name) => classes.has(name)
    },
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
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    remove() {
      if (element.parentElement && typeof element.parentElement.__removeChild === "function") {
        element.parentElement.__removeChild(element);
      }
    },
    fire(type, detail) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn(detail === undefined ? {} : detail);
      }
    },
    __listeners: listeners,
    __classes: classes
  };
  return Object.assign(element, overrides);
}

function createToastContainerStub() {
  const element = createElementStub("div");
  const children = [];
  element.appendChild = (child) => {
    child.parentElement = element;
    children.push(child);
    return child;
  };
  element.__removeChild = (child) => {
    const index = children.indexOf(child);
    if (index >= 0) children.splice(index, 1);
    child.parentElement = null;
  };
  Object.defineProperty(element, "childElementCount", {
    get: () => children.length
  });
  element.__children = children;
  return element;
}

function createWindowStub({ deviceOrientationEvent, maxTouchPoints = 0 } = {}) {
  const listeners = new Map();
  const win = {
    navigator: { maxTouchPoints },
    DeviceOrientationEvent: deviceOrientationEvent,
    setTimeout(handler, ms) {
      return setTimeout(handler, ms);
    },
    clearTimeout(id) {
      clearTimeout(id);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      const index = arr.indexOf(fn);
      if (index >= 0) arr.splice(index, 1);
    },
    dispatch(type, detail) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn(detail === undefined ? {} : detail);
      }
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    }
  };
  return win;
}

function createEnvironment({ deviceOrientationEvent, maxTouchPoints } = {}, options = {}) {
  const win = createWindowStub({ deviceOrientationEvent, maxTouchPoints });
  const button = createElementStub("button", { disabled: true });
  button.setAttribute("aria-pressed", "false");
  const label = createElementStub("span");
  label.textContent = COMPASS_BUTTON_LABEL;
  const toastContainer = createToastContainerStub();
  const liveRegion = createElementStub("div");
  const doc = {
    defaultView: win,
    getElementById: (id) =>
      id === "look-up-trigger"
        ? button
        : id === "look-up-trigger-label"
          ? label
          : id === "toast-container"
            ? toastContainer
            : id === "a11y-live-region"
              ? liveRegion
              : null,
    createElement: (tag) => createElementStub(tag)
  };
  const readings = [];
  const controllerOptions = {
    onReading: (reading) => readings.push(reading),
    toastDurationMs: 15,
    toastLeaveMs: 5,
    ...options
  };
  return { win, button, label, toastContainer, liveRegion, doc, readings, controllerOptions };
}

test("orientation copy and constants are pinned to the phase contract", () => {
  assert.equal(COMPASS_BUTTON_LABEL, "[ 🧭 Look Up ]");
  assert.equal(COMPASS_ACTIVE_LABEL, "[ 🧭 Exit Compass ]");
  assert.equal(
    ORIENTATION_UNSUPPORTED_MESSAGE,
    "Orientation sensor not available on this device. Drag canvas to explore."
  );
  assert.equal(
    ORIENTATION_DENIED_MESSAGE,
    "Sensor access denied. Enable in Safari settings or use touch drag."
  );
  assert.equal(
    ORIENTATION_UNAVAILABLE_MESSAGE,
    "Orientation sensor unavailable on this device — manual cardinal buttons active."
  );
  assert.equal(STREAM_TIMEOUT_MS, 1500);
  assert.equal(TOAST_DURATION_MS, 4200);
  assert.equal(MAX_VISIBLE_TOASTS, 3);
});

test("normalizeBearing wraps into [0,360) and rejects non-finite input", () => {
  assert.equal(normalizeBearing(0), 0);
  assert.equal(normalizeBearing(370), 10);
  assert.equal(normalizeBearing(-10), 350);
  assert.equal(normalizeBearing(360), 0);
  assert.equal(normalizeBearing(-720), 0);
  assert.equal(normalizeBearing(Number.NaN), null);
  assert.equal(normalizeBearing("nope"), null);
});

test("alphaHeadingToFacingBearing inverts the counter-clockwise alpha frame into a clockwise facing bearing", () => {
  assert.equal(alphaHeadingToFacingBearing(270), 90);
  assert.equal(alphaHeadingToFacingBearing(90), 270);
  assert.equal(alphaHeadingToFacingBearing(0), 0);
  assert.equal(alphaHeadingToFacingBearing(455), 265);
  assert.equal(alphaHeadingToFacingBearing(Number.NaN), null);
});

test("clampElevationPitch maps beta onto elevation-above-horizon clamped to [-90,+90]", () => {
  assert.equal(clampElevationPitch(90), 0);
  assert.equal(clampElevationPitch(45), 45);
  assert.equal(clampElevationPitch(0), 90);
  assert.equal(clampElevationPitch(135), -45);
  assert.equal(clampElevationPitch(181), -90);
  assert.equal(clampElevationPitch(-180), 90);
  assert.equal(clampElevationPitch(null), null);
  assert.ok(clampElevationPitch(12.3) > 77.6 && clampElevationPitch(12.3) < 77.8);
});

test("readDeviceAlphaHeading prefers webkitCompassHeading and gates alpha on the absolute flag", () => {
  assert.equal(readDeviceAlphaHeading({ webkitCompassHeading: 20 }), 340);
  assert.equal(readDeviceAlphaHeading({ webkitCompassHeading: 0 }), 0);
  assert.equal(readDeviceAlphaHeading({ webkitCompassHeading: -90 }), 90);
  assert.equal(readDeviceAlphaHeading({ absolute: true, alpha: 270 }), 270);
  assert.equal(readDeviceAlphaHeading({ absolute: false, alpha: 100 }), null);
  assert.equal(readDeviceAlphaHeading({ alpha: 100 }), null);
  assert.equal(readDeviceAlphaHeading({}), null);
  assert.equal(readDeviceAlphaHeading(null), null);
  assert.equal(readDeviceAlphaHeading({ webkitCompassHeading: 10, absolute: true, alpha: 200 }), 350);
  assert.equal(readDeviceAlphaHeading({ webkitCompassHeading: "bad", absolute: true, alpha: 200 }), 200);
});

test("support and permission-model detection follow the iOS 13+ dual-path split", () => {
  assert.equal(isDeviceOrientationSupported(undefined), false);
  assert.equal(isDeviceOrientationSupported({}), false);
  assert.equal(isDeviceOrientationSupported({ DeviceOrientationEvent: {} }), true);
  assert.equal(requestsPermission(undefined), false);
  assert.equal(requestsPermission({ DeviceOrientationEvent: {} }), false);
  assert.equal(
    requestsPermission({ DeviceOrientationEvent: { requestPermission: () => {} } }),
    true
  );
});

test("controller returns null when the instrument shell is incomplete", () => {
  const full = createEnvironment({});
  assert.notEqual(createOrientationController(full.doc, full.controllerOptions), null);

  const noContainer = createEnvironment({});
  noContainer.doc.getElementById = () => null;
  assert.equal(createOrientationController(noContainer.doc, {}), null);

  const noWindow = { defaultView: null, getElementById: () => createElementStub("button") };
  assert.equal(createOrientationController(noWindow, {}), null);
});

test("controller enables the Look Up button at boot without activating it", () => {
  const env = createEnvironment({ deviceOrientationEvent: undefined });
  const controller = createOrientationController(env.doc, env.controllerOptions);
  assert.equal(controller.isActive(), false);
  assert.equal(env.button.disabled, false);
  assert.equal(env.label.textContent, COMPASS_BUTTON_LABEL);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  controller.destroy();
});

test("desktop without DeviceOrientationEvent shows the unsupported toast and never attaches listeners", () => {
  const env = createEnvironment({ deviceOrientationEvent: undefined });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");

  assert.equal(controller.isActive(), false);
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_UNSUPPORTED_MESSAGE);
  assert.equal(env.win.listenerCount("deviceorientation"), 0);
  assert.equal(env.win.listenerCount("deviceorientationabsolute"), 0);
  controller.destroy();
});

test("android path attaches listeners immediately and streams normalized angles until exit", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {}, maxTouchPoints: 5 });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");

  assert.equal(controller.isActive(), true);
  assert.equal(env.button.getAttribute("aria-pressed"), "true");
  assert.ok(env.button.__classes.has("is-active"));
  assert.equal(env.label.textContent, COMPASS_ACTIVE_LABEL);
  assert.equal(env.win.listenerCount("deviceorientation"), 1);
  assert.equal(env.win.listenerCount("deviceorientationabsolute"), 1);

  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 270, beta: 45 });
  env.win.dispatch("deviceorientation", { webkitCompassHeading: 20, beta: 90 });
  env.win.dispatch("deviceorientation", { alpha: 100 });
  env.win.dispatch("deviceorientation", {});

  await delay(1);

  assert.deepEqual(env.readings[0], { alphaHeadingDeg: 270, pitchDeg: 45, rollDeg: null });
  assert.equal(env.readings.length, 2);
  const second = env.readings[1];
  assert.ok(Math.abs(second.alphaHeadingDeg - 280.5) < 1e-9, `heading ${second.alphaHeadingDeg} != 280.5`);
  assert.ok(Math.abs(second.pitchDeg - 38.25) < 1e-9, `pitch ${second.pitchDeg} != 38.25`);
  assert.equal(second.rollDeg, null);

  controller.deactivate();

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.ok(!env.button.__classes.has("is-active"));
  assert.equal(env.label.textContent, COMPASS_BUTTON_LABEL);
  assert.equal(env.win.listenerCount("deviceorientation"), 0);
  assert.equal(env.win.listenerCount("deviceorientationabsolute"), 0);
  assert.equal(env.readings[env.readings.length - 1], null);

  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 10, beta: 0 });
  await delay(1);
  assert.equal(env.readings.length, 3);

  controller.destroy();
});

test("iOS path calls requestPermission synchronously inside the gesture and activates on granted", async () => {
  let permissionCalls = 0;
  const fakePermissionApi = class {
    static requestPermission() {
      permissionCalls += 1;
      return Promise.resolve("granted");
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  assert.equal(permissionCalls, 1);
  assert.equal(env.button.disabled, true);

  await delay(1);

  assert.equal(permissionCalls, 1);
  assert.equal(env.button.disabled, false);
  assert.equal(controller.isActive(), true);
  assert.equal(env.label.textContent, COMPASS_ACTIVE_LABEL);
  assert.equal(env.win.listenerCount("deviceorientationabsolute"), 1);

  env.win.dispatch("deviceorientation", { webkitCompassHeading: 180, beta: 30 });
  await delay(1);
  assert.deepEqual(env.readings[0], { alphaHeadingDeg: 180, pitchDeg: 60, rollDeg: null });

  controller.destroy();
});

test("iOS denial shows guidance copy without attaching listeners", async () => {
  const fakePermissionApi = class {
    static requestPermission() {
      return Promise.resolve("denied");
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  await delay(1);

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.disabled, false);
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_DENIED_MESSAGE);
  assert.equal(env.win.listenerCount("deviceorientation"), 0);
  controller.destroy();
});

test("iOS requestPermission rejection is treated as denial guidance", async () => {
  const fakePermissionApi = class {
    static requestPermission() {
      return Promise.reject(new Error("NotAllowedError"));
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  await delay(1);

  assert.equal(controller.isActive(), false);
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_DENIED_MESSAGE);
  controller.destroy();
});

test("repeated clicks while the permission dialog is pending are ignored", async () => {
  let resolvePermission = null;
  const fakePermissionApi = class {
    static requestPermission() {
      return new Promise((resolve) => {
        resolvePermission = resolve;
      });
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  env.button.fire("click");
  assert.equal(resolvePermission !== null, true);
  resolvePermission("granted");
  await delay(1);

  assert.equal(controller.isActive(), true);
  assert.equal(env.win.listenerCount("deviceorientation"), 1);
  controller.destroy();
});

test("silent sensors deactivate via watchdog with the polite unavailable toast and live a11y announcement", async () => {
  const env = createEnvironment(
    { deviceOrientationEvent: {} },
    { streamTimeoutMs: 20, toastDurationMs: 500 }
  );
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  assert.equal(controller.isActive(), true);

  await delay(60);

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_UNAVAILABLE_MESSAGE);
  assert.equal(env.liveRegion.textContent, ORIENTATION_UNAVAILABLE_MESSAGE);
  assert.equal(env.readings[env.readings.length - 1], null);
  controller.destroy();
});

test("a usable reading disarms the watchdog so live streams survive it", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {} }, { streamTimeoutMs: 20 });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 350, beta: 80 });
  await delay(60);

  assert.equal(controller.isActive(), true);
  assert.deepEqual(env.readings[0], { alphaHeadingDeg: 350, pitchDeg: 10, rollDeg: null });
  assert.equal(env.toastContainer.childElementCount, 0);
  controller.destroy();
});

test("destroy tears down listeners, timers and restores the shipped button state", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {} });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 100, beta: 10 });

  controller.destroy();

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.disabled, true);
  assert.equal(env.win.listenerCount("deviceorientation"), 0);
  assert.equal(env.win.listenerCount("deviceorientationabsolute"), 0);

  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 200, beta: 10 });
  await delay(40);

  assert.equal(env.readings.length, 2);
  assert.equal(env.readings[1], null);

  controller.destroy();
});

test("toast stack caps concurrent toasts at MAX_VISIBLE_TOASTS", async () => {
  const env = createEnvironment(
    { deviceOrientationEvent: undefined },
    { toastDurationMs: 400 }
  );
  const controller = createOrientationController(env.doc, env.controllerOptions);

  for (let i = 0; i < MAX_VISIBLE_TOASTS + 3; i++) {
    env.button.fire("click");
  }

  await delay(40);

  assert.equal(env.toastContainer.childElementCount, MAX_VISIBLE_TOASTS);
  assert.equal(
    env.toastContainer.__children.every((el) => el.textContent === ORIENTATION_UNSUPPORTED_MESSAGE),
    true
  );
  controller.destroy();
});

test("EMA damping constants and helpers are pinned to the phase contract", () => {
  assert.equal(EMA_SMOOTHING_ALPHA, 0.15);
  assert.equal(typeof shortestAngularDelta, "function");
  assert.equal(typeof emaSmoothAngle, "function");
  assert.equal(typeof emaSmoothValue, "function");
});

test("shortestAngularDelta resolves the signed shortest path across the 0/360 seam", () => {
  assert.equal(shortestAngularDelta(0, 10), 10);
  assert.equal(shortestAngularDelta(10, 0), -10);
  assert.equal(shortestAngularDelta(350, 10), 20);
  assert.equal(shortestAngularDelta(10, 350), -20);
  assert.equal(shortestAngularDelta(0, 359), -1);
  assert.equal(shortestAngularDelta(359, 1), 2);
  assert.equal(shortestAngularDelta(180, -180), 0);
  assert.equal(shortestAngularDelta(0, 180), 180);
  assert.equal(shortestAngularDelta(-90, 90), 180);
  assert.equal(shortestAngularDelta(45, 45), 0);
  assert.equal(shortestAngularDelta(-720, 720), 0);
  assert.equal(shortestAngularDelta(Number.NaN, 10), null);
  assert.equal(shortestAngularDelta(10, Number.NaN), null);
  assert.equal(shortestAngularDelta("bad", 10), null);
});

test("emaSmoothAngle seeds from the first sample then damps along the shortest arc", () => {
  assert.equal(emaSmoothAngle(null, 270), 270);
  const seeded = emaSmoothAngle(350, 1);
  assert.ok(Math.abs(seeded - (350 + EMA_SMOOTHING_ALPHA * 11)) < 1e-9, `got ${seeded}`);
  const acrossSeam = emaSmoothAngle(359.4, 0.6);
  assert.ok(acrossSeam > 359 && acrossSeam < 360, `seam crossing spun to ${acrossSeam}`);
  assert.ok(Math.abs(emaSmoothAngle(100, 200, 1) - 200) < 1e-9, "alpha=1 must track the raw angle");
  assert.equal(emaSmoothAngle(100, Number.NaN), null);
  assert.equal(emaSmoothAngle(undefined, 90), 90);
});

test("repeated EMA iterations converge on the target without rotational spin artifacts", () => {
  let smoothed = 350;
  for (let i = 0; i < 400; i++) {
    const next = emaSmoothAngle(smoothed, 10);
    assert.ok(next !== null);
    const delta = shortestAngularDelta(smoothed, next);
    assert.ok(delta >= 0, `filter reversed direction at step ${i}: ${smoothed} -> ${next}`);
    assert.ok(delta <= EMA_SMOOTHING_ALPHA * 20 + 1e-9, `overshot the alpha budget at step ${i}`);
    smoothed = next;
  }
  assert.ok(Math.abs(((smoothed - 10 + 540) % 360) - 180) < 0.01, `did not converge: ${smoothed}`);
});

test("emaSmoothValue blends linear channels and propagates nulls", () => {
  assert.equal(emaSmoothValue(null, 45), 45);
  const blended = emaSmoothValue(45, 0);
  assert.ok(Math.abs(blended - 38.25) < 1e-9, `got ${blended}`);
  assert.equal(emaSmoothValue(Number.NaN, 5), 5);
  assert.equal(emaSmoothValue(undefined, 5), 5);
  assert.equal(emaSmoothValue(5, Number.NaN), null);
});

test("clampRollDegrees clamps gamma into [-90,+90] with explicit null guards", () => {
  assert.equal(clampRollDegrees(0), 0);
  assert.equal(clampRollDegrees(45), 45);
  assert.equal(clampRollDegrees(-135), -90);
  assert.equal(clampRollDegrees(120), 90);
  assert.equal(clampRollDegrees(null), null);
  assert.equal(clampRollDegrees(undefined), null);
  assert.equal(clampRollDegrees(Number.NaN), null);
});

test("streamed sensor readings are damped per channel with independent seeding", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {} }, { streamTimeoutMs: 500 });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 100, gamma: 40 });
  await delay(1);

  assert.deepEqual(env.readings[0], { alphaHeadingDeg: 100, pitchDeg: null, rollDeg: 40 });

  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 110, beta: 90, gamma: 40 });
  await delay(1);

  assert.equal(env.readings.length, 2);
  assert.ok(Math.abs(env.readings[1].alphaHeadingDeg - 101.5) < 1e-9);
  assert.equal(env.readings[1].pitchDeg, 0);
  assert.ok(Math.abs(env.readings[1].rollDeg - 40) < 1e-9);

  controller.destroy();
});

test("the EMA filter state resets between activations so re-entry starts undamped", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {} }, { streamTimeoutMs: 500 });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 100, beta: 80 });
  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 110, beta: 80 });
  await delay(1);
  assert.equal(env.readings.length, 2);
  assert.ok(env.readings[1].alphaHeadingDeg < 110, "second reading should lag behind the raw value");

  controller.deactivate();
  controller.activate();

  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 42, beta: 42 });
  await delay(1);

  assert.equal(env.readings.length, 4);
  assert.equal(env.readings[2], null);
  assert.deepEqual(env.readings[3], { alphaHeadingDeg: 42, pitchDeg: 48, rollDeg: null });

  controller.destroy();
});

test("null alpha sensor event immediately disengages sensor mode and announces polite guidance to live region and HUD", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {} }, { streamTimeoutMs: 1500 });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  assert.equal(controller.isActive(), true);
  assert.equal(env.button.getAttribute("aria-pressed"), "true");
  assert.ok(env.button.__classes.has("is-active"));

  // Fire deviceorientation with explicit null alpha (hardware lacks orientation sensor)
  env.win.dispatch("deviceorientation", { alpha: null, beta: 20, gamma: 10 });
  await delay(10);

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.ok(!env.button.__classes.has("is-active"));
  assert.equal(env.label.textContent, COMPASS_BUTTON_LABEL);
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_UNAVAILABLE_MESSAGE);
  assert.equal(env.liveRegion.textContent, ORIENTATION_UNAVAILABLE_MESSAGE);
  assert.equal(env.readings[env.readings.length - 1], null);

  controller.destroy();
});

test("sensor events with missing heading data time out gracefully (null alpha data timeout)", async () => {
  const env = createEnvironment(
    { deviceOrientationEvent: {} },
    { streamTimeoutMs: 25, toastDurationMs: 500 }
  );
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  assert.equal(controller.isActive(), true);

  // Stream accelerometer-only data without absolute heading or webkitCompassHeading
  env.win.dispatch("deviceorientation", { beta: 45, gamma: 10 });
  await delay(10);
  // Still active before timeout
  assert.equal(controller.isActive(), true);

  // Allow stream watchdog timeout to elapse
  await delay(30);

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.ok(!env.button.__classes.has("is-active"));
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_UNAVAILABLE_MESSAGE);
  assert.equal(env.liveRegion.textContent, ORIENTATION_UNAVAILABLE_MESSAGE);

  controller.destroy();
});

test("iOS permission grant updates aria-pressed and active icon state, streaming live angles", async () => {
  let permissionRequested = false;
  const fakePermissionApi = class {
    static requestPermission() {
      permissionRequested = true;
      return Promise.resolve("granted");
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.ok(!env.button.__classes.has("is-active"));

  env.button.fire("click");
  assert.equal(permissionRequested, true);
  await delay(5);

  assert.equal(controller.isActive(), true);
  assert.equal(env.button.getAttribute("aria-pressed"), "true");
  assert.ok(env.button.__classes.has("is-active"));
  assert.equal(env.label.textContent, COMPASS_ACTIVE_LABEL);

  env.win.dispatch("deviceorientation", { webkitCompassHeading: 90, beta: 60 });
  await delay(5);
  assert.deepEqual(env.readings[0], { alphaHeadingDeg: 270, pitchDeg: 30, rollDeg: null });

  controller.destroy();
});

test("iOS permission denial displays guidance copy, announces to live region, and keeps button dormant", async () => {
  const fakePermissionApi = class {
    static requestPermission() {
      return Promise.resolve("denied");
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  await delay(5);

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.ok(!env.button.__classes.has("is-active"));
  assert.equal(env.label.textContent, COMPASS_BUTTON_LABEL);
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_DENIED_MESSAGE);
  assert.equal(env.liveRegion.textContent, ORIENTATION_DENIED_MESSAGE);

  controller.destroy();
});

test("iOS permission rejection catches error, announces guidance to live region and displays toast", async () => {
  const fakePermissionApi = class {
    static requestPermission() {
      return Promise.reject(new Error("User denied permission"));
    }
  };
  const env = createEnvironment({ deviceOrientationEvent: fakePermissionApi });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  await delay(5);

  assert.equal(controller.isActive(), false);
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, ORIENTATION_DENIED_MESSAGE);
  assert.equal(env.liveRegion.textContent, ORIENTATION_DENIED_MESSAGE);

  controller.destroy();
});

test("notifySensorUnavailable helper displays visual toast and announces to live a11y region", () => {
  const env = createEnvironment({});
  const controller = createOrientationController(env.doc, env.controllerOptions);

  controller.notifySensorUnavailable("Orientation permission was denied.");
  assert.equal(env.toastContainer.childElementCount, 1);
  assert.equal(env.toastContainer.__children[0].textContent, "Orientation permission was denied.");
  assert.equal(env.liveRegion.textContent, "Orientation permission was denied.");

  controller.destroy();
});

test("manual cardinal controls exit compass orientation mode and restore dormant button state", async () => {
  const env = createEnvironment({ deviceOrientationEvent: {} }, { streamTimeoutMs: 500 });
  const controller = createOrientationController(env.doc, env.controllerOptions);

  env.button.fire("click");
  env.win.dispatch("deviceorientationabsolute", { absolute: true, alpha: 180, beta: 90 });
  await delay(5);

  assert.equal(controller.isActive(), true);
  assert.equal(env.button.getAttribute("aria-pressed"), "true");
  assert.ok(env.button.__classes.has("is-active"));

  // Simulate manual cardinal button click triggering deactivate()
  controller.deactivate();

  assert.equal(controller.isActive(), false);
  assert.equal(env.button.getAttribute("aria-pressed"), "false");
  assert.ok(!env.button.__classes.has("is-active"));
  assert.equal(env.label.textContent, COMPASS_BUTTON_LABEL);
  assert.equal(env.win.listenerCount("deviceorientation"), 0);
  assert.equal(env.win.listenerCount("deviceorientationabsolute"), 0);

  controller.destroy();
});

test("notifySensorUnavailable delegates to onAnnounce without duplicate direct live-region writes", () => {
  const env = createEnvironment({});
  const announced = [];
  const controller = createOrientationController(env.doc, {
    ...env.controllerOptions,
    onAnnounce: (msg) => announced.push(msg)
  });

  controller.notifySensorUnavailable("Sensor denied.");
  assert.deepEqual(announced, ["Sensor denied."]);
  assert.equal(env.liveRegion.textContent, "", "direct live-region mutation must be skipped when onAnnounce handles it");

  controller.destroy();
});

