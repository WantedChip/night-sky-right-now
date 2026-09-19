import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { initGlobalErrorBoundary, isNetworkOffline, initApp } from "../public/app.js";
import { initLocationUI } from "../public/lib/location.js";

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(rootDir, "public");

function createListenerWindow() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    fire(type, event) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event ?? {});
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    }
  };
}

async function withCapturedWarnings(run) {
  const warnings = [];
  const original = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    await run(warnings);
  } finally {
    console.warn = original;
  }
}

test("initGlobalErrorBoundary returns null without a listenable window", () => {
  assert.equal(initGlobalErrorBoundary(null), null);
});

test("initGlobalErrorBoundary contains window errors and rejections without letting them escape", async () => {
  await withCapturedWarnings(async (warnings) => {
    const win = createListenerWindow();
    const reported = [];
    const boundary = initGlobalErrorBoundary(win, {
      onError: (event) => reported.push(event)
    });

    assert.ok(boundary);
    assert.equal(win.listenerCount("error"), 1);
    assert.equal(win.listenerCount("unhandledrejection"), 1);

    win.fire("error", { error: new Error("canvas exploded") });
    win.fire("unhandledrejection", { reason: "feed promise broke" });
    win.fire("unhandledrejection", {});

    const stats = boundary.stats();
    assert.equal(stats.errors, 1);
    assert.equal(stats.rejections, 2);
    assert.match(stats.lastMessage, /unknown cause/);
    assert.equal(warnings.length, 3);
    assert.match(warnings[0], /\[ Error Boundary \] runtime error contained.*canvas exploded/s);
    assert.match(warnings[1], /\[ Error Boundary \] unhandled rejection contained.*feed promise broke/s);

    assert.deepEqual(
      reported.map((event) => event.kind),
      ["runtime error", "unhandled rejection", "unhandled rejection"]
    );
    assert.deepEqual(reported[0].message, "canvas exploded");
    assert.deepEqual(reported[2].message, "unknown cause");

    boundary.dispose();
    assert.equal(win.listenerCount("error"), 0);
    assert.equal(win.listenerCount("unhandledrejection"), 0);

    win.fire("error", { error: new Error("after dispose") });
    assert.equal(boundary.stats().errors, 1, "disposed boundaries must stop counting");
  });
});

test("initGlobalErrorBoundary tolerates hostile consumer callbacks and non-Error causes", async () => {
  await withCapturedWarnings(async (warnings) => {
    const win = createListenerWindow();
    const boundary = initGlobalErrorBoundary(win, {
      onError: () => {
        throw new Error("consumer bug must not break the boundary");
      }
    });

    assert.doesNotThrow(() => win.fire("error", { error: null, message: "syntax at line 1" }));
    assert.equal(boundary.stats().errors, 1);
    assert.match(boundary.stats().lastMessage, /syntax at line 1/);
    assert.ok(warnings.length >= 1);
    boundary.dispose();
  });
});

test("isNetworkOffline only trusts an explicit navigator.onLine === false signal", () => {
  assert.equal(isNetworkOffline({ navigator: { onLine: false } }), true);
  assert.equal(isNetworkOffline({ navigator: { onLine: true } }), false);
  assert.equal(isNetworkOffline({ navigator: {} }), false);
  assert.equal(isNetworkOffline({}), false);
  assert.equal(isNetworkOffline(null), false);
});

function createElementStub(overrides = {}) {
  const attributes = new Map();
  const base = {
    textContent: "",
    hidden: false,
    disabled: false,
    value: "",
    focus() {
      this.focusCalls = (this.focusCalls || 0) + 1;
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
    addEventListener() {},
    removeEventListener() {}
  };
  return Object.assign(base, overrides);
}

function createLocationDoc() {
  const dialog = createElementStub({
    open: false,
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    }
  });
  const chip = createElementStub({ disabled: true });
  const chipLabel = createElementStub();
  const form = createElementStub();
  const searchInput = createElementStub();
  const resultsBox = createElementStub({ children: [] });
  const latInput = createElementStub();
  const lonInput = createElementStub();
  const statusEl = createElementStub({
    classList: { toggle() {} }
  });
  const elements = new Map(Object.entries({
    "location-dialog": dialog,
    "location-chip": chip,
    "location-chip-label": chipLabel,
    "location-form": form,
    "city-search": searchInput,
    "city-results": resultsBox,
    "latitude-input": latInput,
    "longitude-input": lonInput,
    "clear-location": null,
    "location-status": statusEl,
    "a11y-live-region": createElementStub()
  }));
  const doc = {
    getElementById: (id) => (elements.has(id) ? elements.get(id) : null),
    createElement: () => createElementStub()
  };
  return { doc, elements, dialog, chip, searchInput, statusEl };
}

test("geolocation denied state keeps the sticky city search available with friendly copy", () => {
  assert.equal(typeof navigator.geolocation, "undefined", "Node's harness models a GPS-less browser");
  const { doc, dialog, chip, searchInput, statusEl } = createLocationDoc();

  const controller = initLocationUI(doc);

  assert.ok(controller, "the location UI must bind on the instrument shell DOM");
  assert.equal(chip.disabled, false, "the sticky location chip must stay usable without GPS");
  assert.equal(dialog.open, true, "the city picker must open proactively when no fix is possible");
  assert.equal(
    statusEl.textContent,
    "Location needed to show your sky — search your city below.",
    "denied or missing GPS must surface the friendly non-intrusive copy"
  );
  assert.ok(searchInput.focusCalls >= 1, "focus lands in the city search immediately");
});

test("location.js routes explicit permission denial to the same recovery path", () => {
  const source = fs.readFileSync(path.join(publicDir, "lib", "location.js"), "utf8");

  assert.match(source, /permissions\s*\.\s*query\(\{\s*name:\s*"geolocation"\s*\}\)/);
  assert.match(source, /status\.state === "denied"/, "explicit denial must short-circuit into the picker");
  assert.match(source, /Location needed to show your sky — search your city below\./);
  assert.match(source, /GEOLOCATION_UNSUPPORTED/, "missing hardware support must reject into the same handler");
});

test("styles.css keeps the header sticky so the location search stays reachable in denied states", () => {
  const css = fs.readFileSync(path.join(publicDir, "styles.css"), "utf8");
  const headerBlock = css.match(/\.app-header \{[\s\S]*?\n\}/);
  assert.ok(headerBlock, "the app header block must exist");
  assert.match(headerBlock[0], /position:\s*sticky;/, "the location chip rides a sticky bar");
});

test("initApp default boot executes without triggering global error boundary warnings", async () => {
  await withCapturedWarnings(async (warnings) => {
    const win = createListenerWindow();
    win.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    win.setInterval = () => 1;
    win.clearInterval = () => {};
    win.setTimeout = () => 1;
    win.clearTimeout = () => {};
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    win.ResizeObserver = class { observe() {} disconnect() {} };
    win.MutationObserver = class { observe() {} disconnect() {} };
    win.HTMLElement = function () {};
    win.navigator = { onLine: true };

    const doc = {
      defaultView: win,
      hidden: false,
      body: createElementStub(),
      getElementById: () => null,
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    const app = initApp(doc);
    assert.ok(app);
    assert.ok(app.errorBoundary);
    assert.equal(app.errorBoundary.stats().errors, 0);
    assert.equal(app.errorBoundary.stats().rejections, 0);
    assert.equal(warnings.length, 0, "default boot must not log error boundary warnings");
    assert.equal(typeof app.destroy, "function");
    app.destroy();
  });
});

