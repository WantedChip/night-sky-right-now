import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  initApp,
  initClearDataButton,
  initScotopicToggle,
  initGlobalErrorBoundary,
  initOfflineBanner,
  registerServiceWorker,
  CLEAR_DATA_BUTTON_ID
} from "../public/app.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const indexHtml = fs.readFileSync(path.join(rootDir, "public", "index.html"), "utf8");

function createMockElement(id = "", tag = "div", attrs = {}, doc = null) {
  const attributes = new Map(Object.entries(attrs));
  const listeners = new Map();
  const classes = new Set();
  if (attrs.class) {
    attrs.class.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
  }
  const dataset = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      dataset[camel] = String(v);
    }
    dataset[k] = String(v);
  }
  const children = [];
  const el = {
    id,
    tagName: tag.toUpperCase(),
    textContent: "",
    innerHTML: "",
    title: "",
    value: "",
    hidden: false,
    disabled: false,
    dataset,
    children,
    parentElement: null,
    ownerDocument: doc,
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const next = force !== undefined ? Boolean(force) : !classes.has(c);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      },
      contains: (c) => classes.has(c)
    },
    setAttribute(k, v) { attributes.set(k, String(v)); },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    hasAttribute(k) { return attributes.has(k); },
    removeAttribute(k) { attributes.delete(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    appendChild(child) {
      children.push(child);
      child.parentElement = el;
      return child;
    },
    removeChild(child) {
      const i = children.indexOf(child);
      if (i >= 0) children.splice(i, 1);
      child.parentElement = null;
      return child;
    },
    querySelectorAll(selector) {
      return children.filter((c) => {
        if (selector.startsWith(".")) return c.classList.contains(selector.slice(1));
        if (selector.startsWith("[")) {
          const rawAttr = selector.slice(1, -1).split("=")[0].trim();
          return c.hasAttribute(rawAttr) || c.dataset[rawAttr] !== undefined;
        }
        return false;
      });
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    contains(target) {
      if (target === el) return true;
      return children.some((c) => c === target || (c.contains && c.contains(target)));
    },
    focus() {
      this.focused = true;
    },
    blur() {
      this.focused = false;
    },
    click() {
      const list = listeners.get("click") || [];
      for (const fn of [...list]) fn({ target: el, preventDefault() {} });
    },
    getBoundingClientRect() {
      return { width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600 };
    },
    getContext() {
      return {
        setTransform() {},
        clearRect() {},
        beginPath() {},
        arc() {},
        fill() {},
        stroke() {},
        moveTo() {},
        lineTo() {},
        save() {},
        restore() {},
        fillRect() {},
        clip() {},
        closePath() {},
        setLineDash() {},
        measureText: () => ({ width: 0 }),
        fillText() {},
        strokeText() {}
      };
    }
  };
  return el;
}

function createDocumentHarness() {
  const idMatches = [...indexHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const elements = new Map();

  const docListeners = new Map();
  const winListeners = new Map();
  const intervals = new Set();
  const timeouts = new Set();
  let nextTimerId = 1;

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const storageMap = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent(event) {
      const list = winListeners.get(event.type) || [];
      for (const fn of [...list]) fn(event);
    },
    setInterval(fn, ms) {
      const id = nextTimerId++;
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timeouts.add(id);
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    requestAnimationFrame(fn) {
      return nextTimerId++;
    },
    cancelAnimationFrame(id) {},
    getComputedStyle() {
      return { getPropertyValue: () => "" };
    },
    matchMedia() {
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    CustomEvent: MockCustomEvent,
    HTMLElement: function () {},
    devicePixelRatio: 1,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear()
    },
    navigator: {
      onLine: true,
      serviceWorker: {
        register: () => Promise.resolve()
      }
    },
    location: {
      reload() {
        this.reloaded = true;
      }
    },
    caches: {
      keys: async () => [],
      delete: async () => true
    }
  };

  const body = createMockElement("body", "body");
  const doc = {
    defaultView: win,
    body,
    hidden: false,
    activeElement: null,
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement(tag) {
      return createMockElement("", tag, {}, doc);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
  };
  body.ownerDocument = doc;
  win.document = doc;

  for (const id of idMatches) {
    elements.set(id, createMockElement(id, "div", {}, doc));
  }

  // Populate children for presets, fleet, twilight segments per index.html structure
  const twilightBar = elements.get("twilight-bar");
  if (twilightBar) {
    for (let i = 0; i < 5; i++) {
      twilightBar.appendChild(createMockElement(`seg-${i}`, "div", { class: "twilight-seg" }, doc));
    }
  }

  const presets = elements.get("time-presets");
  if (presets) {
    for (const p of ["sunset", "midnight", "dawn", "peak"]) {
      presets.appendChild(createMockElement(`preset-${p}`, "button", { "data-preset": p, class: "btn" }, doc));
    }
  }

  const fleet = elements.get("fleet-selector");
  if (fleet) {
    for (const f of ["iss", "tiangong", "starlink"]) {
      fleet.appendChild(createMockElement(`fleet-${f}`, "button", { "data-fleet-key": f, class: "chip" }, doc));
    }
  }

  return { doc, win, elements, intervals, timeouts, storageMap };
}

describe("v1.1.0 — Application Boot & Options Parameter Integrity", () => {
  it("boots cleanly with default arguments and zero console.warn error boundary messages", () => {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (msg) => warnings.push(String(msg));

    try {
      const { doc, win } = createDocumentHarness();
      const app = initApp(doc);

      assert.ok(app, "initApp must return an application handle");
      assert.equal(warnings.length, 0, "no warnings should be emitted during boot");

      // Verify that error boundary contained zero errors and rejections
      assert.ok(app.errorBoundary, "errorBoundary must be initialized");
      const stats = app.errorBoundary.stats();
      assert.equal(stats.errors, 0, "error boundary should have 0 errors");
      assert.equal(stats.rejections, 0, "error boundary should have 0 rejections");
      assert.equal(stats.lastMessage, null, "error boundary lastMessage must be null");

      // Clean teardown
      app.destroy();
    } finally {
      console.warn = originalWarn;
    }
  });

  it("returns all component handles and lifecycle methods cleanly", () => {
    const { doc } = createDocumentHarness();
    const app = initApp(doc);

    // Required handles per v1.1.0 specification
    assert.ok(app.dashboard, "dashboard handle must be returned");
    assert.equal(typeof app.dashboard.update, "function");
    assert.equal(typeof app.dashboard.destroy, "function");

    assert.ok(app.sky, "sky view handle must be returned");
    assert.equal(typeof app.sky.applyTimeChange, "function");
    assert.equal(typeof app.sky.destroy, "function");

    assert.ok(app.timeControl, "timeControl handle must be returned");
    assert.equal(typeof app.timeControl.getTargetTime, "function");
    assert.equal(typeof app.timeControl.destroy, "function");

    assert.ok(app.satelliteFleet, "satelliteFleet handle must be returned");
    assert.equal(typeof app.satelliteFleet.destroy, "function");

    assert.ok(app.spaceWeather, "spaceWeather handle must be returned");
    assert.equal(typeof app.spaceWeather.destroy, "function");

    assert.ok(app.skyClarity, "skyClarity handle must be returned");
    assert.equal(typeof app.skyClarity.destroy, "function");

    assert.ok(app.stargazeScore, "stargazeScore handle must be returned");
    assert.equal(typeof app.stargazeScore.destroy, "function");

    assert.ok(app.orientation, "orientation handle must be returned");
    assert.equal(typeof app.orientation.destroy, "function");

    assert.ok(app.offlineBanner, "offlineBanner handle must be returned");
    assert.equal(typeof app.offlineBanner.setOnline, "function");
    assert.equal(typeof app.offlineBanner.dispose, "function");

    assert.ok(app.errorBoundary, "errorBoundary handle must be returned");
    assert.equal(typeof app.errorBoundary.stats, "function");
    assert.equal(typeof app.errorBoundary.dispose, "function");

    assert.ok(app.scotopic, "scotopic handle must be returned");
    assert.equal(typeof app.scotopic.set, "function");
    assert.equal(typeof app.scotopic.dispose, "function");

    assert.ok(app.clearData, "clearData handle must be returned");
    assert.equal(typeof app.clearData.dispose, "function");

    assert.equal(typeof app.destroy, "function", "app.destroy must be a function");

    // Calling destroy should not throw
    assert.doesNotThrow(() => app.destroy());
  });

  it("accepts optional configuration overrides and defaults to empty object", () => {
    const { doc, elements } = createDocumentHarness();
    let customCleared = false;

    const app = initApp(doc, {
      clearData: {
        onClear: () => {
          customCleared = true;
        }
      }
    });

    assert.ok(app);
    assert.ok(app.clearData);

    const clearBtn = elements.get(CLEAR_DATA_BUTTON_ID);
    assert.ok(clearBtn);
    clearBtn.click();
    assert.equal(customCleared, true, "custom onClear handler from options should be invoked");

    app.destroy();
  });

  it("handles null and undefined options across module initializers without throwing", () => {
    const { doc, win } = createDocumentHarness();

    // Direct module initializer resilience
    assert.doesNotThrow(() => initClearDataButton(doc, win, null));
    assert.doesNotThrow(() => initScotopicToggle(doc, win, null));
    assert.doesNotThrow(() => initGlobalErrorBoundary(win, null));
    assert.doesNotThrow(() => initOfflineBanner(doc, win, null));
    assert.doesNotThrow(() => registerServiceWorker(win, null));

    // initApp with null options
    const app = initApp(doc, null);
    assert.ok(app, "initApp(doc, null) must initialize safely");
    assert.doesNotThrow(() => app.destroy());
  });

  it("returns null gracefully when doc or defaultView is missing", () => {
    assert.equal(initApp(null), null);
    assert.equal(initApp({}), null);
    assert.equal(initApp({ defaultView: null }), null);
  });
});
