import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseCatalog,
  projectHorizontal,
  createSkyView
} from "../public/lib/skyview.js";
import {
  createIssPassPlanner,
  createSatelliteFleet
} from "../public/lib/satellites.js";
import {
  createOrientationController
} from "../public/lib/orientation.js";
import {
  initDashboard
} from "../public/app.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const skyviewSource = fs.readFileSync(path.join(rootDir, "public", "lib", "skyview.js"), "utf8");

function createElementMock(attrs = {}) {
  const listeners = new Map();
  const attributes = new Map(Object.entries(attrs));
  return {
    textContent: "",
    title: "",
    className: "",
    innerHTML: "",
    hidden: false,
    disabled: false,
    dataset: { ...attrs },
    classList: {
      add() {},
      remove() {},
      toggle() {}
    },
    setAttribute(name, val) {
      attributes.set(name, String(val));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    querySelectorAll() {
      return [];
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
        setLineDash() {}
      };
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      listeners.get(event.type)?.forEach((fn) => fn(event));
    }
  };
}

describe("v0.9.2 star Cartesian pre-computation & geometry equivalence", () => {
  const samplePayload = {
    fields: ["id", "name", "bayer", "ra", "dec", "mag"],
    stars: [
      [1, "Alpha Star", "alp", 0, 0, 1.2],
      [2, "Beta Star", "bet", 90, 45, -0.5],
      [3, "Gamma Star", "gam", 180, -20, 4.8]
    ]
  };

  it("parseCatalog allocates typed arrays for unitX, unitY, radii, and alphas", () => {
    const catalog = parseCatalog(samplePayload);
    assert.ok(catalog.unitX instanceof Float32Array);
    assert.ok(catalog.unitY instanceof Float32Array);
    assert.ok(catalog.radii instanceof Float32Array);
    assert.ok(catalog.alphas instanceof Float32Array);
    assert.equal(catalog.unitX.length, 3);
    assert.equal(catalog.unitY.length, 3);
    assert.equal(catalog.radii.length, 3);
    assert.equal(catalog.alphas.length, 3);
  });

  it("Cartesian 2D rotation formula matches projectHorizontal exactly across all headings and scales", () => {
    const cx = 300;
    const cy = 300;
    const radius = 250;
    const testAltitudes = [0, 15, 30, 45, 60, 75, 89.9];
    const testAzimuths = [0, 45, 90, 135, 180, 225, 270, 315];
    const testHeadings = [0, 30, 90, 142.5, 180, 270, 359];

    for (const alt of testAltitudes) {
      for (const az of testAzimuths) {
        const normR = (90 - alt) / 90;
        const azRad = az * (Math.PI / 180);
        const ux = normR * Math.sin(azRad);
        const uy = -normR * Math.cos(azRad);

        for (const heading of testHeadings) {
          const direct = projectHorizontal(az, alt, cx, cy, radius, heading);

          const headingRad = heading * (Math.PI / 180);
          const cosH = Math.cos(headingRad);
          const sinH = Math.sin(headingRad);
          const rCosH = radius * cosH;
          const rSinH = radius * sinH;

          const preX = cx + (ux * rCosH + uy * rSinH);
          const preY = cy + (uy * rCosH - ux * rSinH);

          assert.ok(
            Math.abs(direct.x - preX) < 1e-4,
            `X coordinate mismatch for alt=${alt}, az=${az}, heading=${heading}: direct=${direct.x}, pre=${preX}`
          );
          assert.ok(
            Math.abs(direct.y - preY) < 1e-4,
            `Y coordinate mismatch for alt=${alt}, az=${az}, heading=${heading}: direct=${direct.y}, pre=${preY}`
          );
        }
      }
    }
  });
});

describe("v0.9.2 zero-allocation render loop static analysis", () => {
  it("skyview.js reuses passScratch typed arrays in drawPassTrack", () => {
    assert.match(skyviewSource, /acquirePassScratch\(track\.length\)/);
    assert.doesNotMatch(skyviewSource, /projected\.push\(/);
  });

  it("skyview.js avoids in-loop candidate allocations in resolveTargetLock", () => {
    assert.doesNotMatch(skyviewSource, /bodyCandidates\.push/);
    assert.match(skyviewSource, /pickTargetLock\(state\.bodies/);
  });

  it("skyview.js batches star halos into single beginPath/fill operation", () => {
    assert.match(skyviewSource, /let hasHalos = false;/);
    assert.match(skyviewSource, /if \(hasHalos\) ctx\.fill\(\);/);
  });

  it("skyview.js batches constellation lines into single beginPath/stroke", () => {
    assert.match(skyviewSource, /ctx\.beginPath\(\);[\s\S]*?for \(const group of links\.groups\)[\s\S]*?ctx\.stroke\(\);/);
  });

  it("skyview.js caches palette in getPalette() to prevent per-frame getComputedStyle", () => {
    assert.match(skyviewSource, /function getPalette\(\)/);
    assert.match(skyviewSource, /const palette = getPalette\(\);/);
  });
});

describe("v0.9.2 skyview dirty-checking and visibility-aware rAF scheduler", () => {
  function createMockDocWin() {
    let rAfId = 0;
    const callbacks = new Map();
    const docListeners = new Map();
    const winListeners = new Map();

    const win = {
      devicePixelRatio: 1,
      requestAnimationFrame: (cb) => {
        const id = ++rAfId;
        callbacks.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id) => {
        callbacks.delete(id);
      },
      addEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        winListeners.get(type)?.delete(fn);
      },
      getComputedStyle: () => ({
        getPropertyValue: () => "#ffffff"
      }),
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
    };

    const doc = {
      defaultView: win,
      hidden: false,
      body: { className: "" },
      fonts: { ready: Promise.resolve() },
      addEventListener: (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        docListeners.get(type)?.delete(fn);
      },
      dispatchVisibilityChange: (hidden) => {
        doc.hidden = hidden;
        docListeners.get("visibilitychange")?.forEach((fn) => fn());
      }
    };

    const listeners = new Map();
    const ctx = {
      setTransform: () => {},
      clearRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      fillText: () => {},
      strokeText: () => {},
      save: () => {},
      restore: () => {},
      clip: () => {}
    };

    const canvas = {
      ownerDocument: doc,
      parentElement: {
        clientWidth: 400,
        clientHeight: 400
      },
      clientWidth: 400,
      clientHeight: 400,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      getContext: () => ctx,
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (event) => {
        listeners.get(event.type)?.forEach((fn) => fn(event));
      }
    };

    return { doc, win, canvas, callbacks };
  }

  it("suppresses requestAnimationFrame when document is hidden", () => {
    const { doc, win, canvas, callbacks } = createMockDocWin();
    const skyview = createSkyView(canvas, { doc, win });

    assert.ok(callbacks.size <= 1);
    callbacks.clear();

    doc.dispatchVisibilityChange(true);
    assert.equal(doc.hidden, true);

    skyview.markDirty();
    assert.equal(callbacks.size, 0);

    doc.dispatchVisibilityChange(false);
    assert.equal(callbacks.size, 1);

    skyview.destroy();
    assert.equal(callbacks.size, 0);
  });

  it("cleans up all event listeners and timers on skyview destroy", () => {
    const { doc, win, canvas, callbacks } = createMockDocWin();
    const skyview = createSkyView(canvas, { doc, win });

    skyview.destroy();
    assert.equal(callbacks.size, 0);

    skyview.markDirty();
    assert.equal(callbacks.size, 0);
  });
});

describe("v0.9.2 background timer management across controllers", () => {
  it("createIssPassPlanner detaches interval when hidden and restarts when visible", () => {
    let intervalCount = 0;
    const intervals = new Set();

    const win = {
      setInterval: (cb, ms) => {
        const id = ++intervalCount;
        intervals.add(id);
        return id;
      },
      clearInterval: (id) => {
        intervals.delete(id);
      }
    };

    const plannerElements = new Map([
      ["iss-next-pass", createElementMock()],
      ["iss-max-alt", createElementMock()],
      ["iss-duration", createElementMock()],
      ["iss-pass-plain", createElementMock()],
      ["iss-pass-badge", createElementMock()],
      ["iss-pass-strip", createElementMock()],
      ["iss-show-pass", createElementMock()]
    ]);

    const listeners = new Map();
    const doc = {
      defaultView: win,
      hidden: false,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      },
      getElementById: (id) => plannerElements.get(id) || null
    };

    const planner = createIssPassPlanner(doc, {
      getSatrec: () => Promise.resolve(null)
    });

    assert.equal(intervals.size, 1);

    doc.hidden = true;
    listeners.get("visibilitychange")?.forEach((fn) => fn());
    assert.equal(intervals.size, 0, "interval should be cleared when hidden");

    doc.hidden = false;
    listeners.get("visibilitychange")?.forEach((fn) => fn());
    assert.equal(intervals.size, 1, "interval should be restored when visible");

    planner.destroy();
    assert.equal(intervals.size, 0, "interval should be cleared on destroy");
  });

  it("createSatelliteFleet detaches interval when hidden and restarts when visible", () => {
    let intervalCount = 0;
    const intervals = new Set();

    const win = {
      setInterval: (cb, ms) => {
        const id = ++intervalCount;
        intervals.add(id);
        return id;
      },
      clearInterval: (id) => {
        intervals.delete(id);
      }
    };

    const chip1 = createElementMock({ "data-fleet-key": "iss", fleetKey: "iss" });
    const chip2 = createElementMock({ "data-fleet-key": "tiangong", fleetKey: "tiangong" });

    const fleetSelector = createElementMock();
    fleetSelector.querySelectorAll = (sel) => (sel === "[data-fleet-key]" ? [chip1, chip2] : []);

    const fleetElements = new Map([
      ["iss-world-map", createElementMock()],
      ["iss-beacon", createElementMock()],
      ["fleet-selector", fleetSelector],
      ["fleet-pass-rows", createElementMock()],
      ["iss-plain", createElementMock()],
      ["iss-strip", createElementMock()],
      ["iss-latitude", createElementMock()],
      ["iss-longitude", createElementMock()],
      ["iss-altitude", createElementMock()],
      ["iss-speed", createElementMock()],
      ["iss-source-tag", createElementMock()],
      ["iss-next-pass", createElementMock()],
      ["iss-max-alt", createElementMock()],
      ["iss-duration", createElementMock()],
      ["iss-pass-plain", createElementMock()],
      ["iss-pass-badge", createElementMock()],
      ["iss-pass-strip", createElementMock()],
      ["iss-show-pass", createElementMock()]
    ]);

    const listeners = new Map();
    const doc = {
      defaultView: win,
      hidden: false,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      },
      getElementById: (id) => fleetElements.get(id) || null
    };

    const fleet = createSatelliteFleet(doc, {
      getTle: () => Promise.resolve(null)
    });

    assert.ok(fleet, "fleet controller should initialize with complete DOM");
    assert.equal(intervals.size, 1);

    doc.hidden = true;
    listeners.get("visibilitychange")?.forEach((fn) => fn());
    assert.equal(intervals.size, 0);

    doc.hidden = false;
    listeners.get("visibilitychange")?.forEach((fn) => fn());
    assert.equal(intervals.size, 1);

    fleet.destroy();
    assert.equal(intervals.size, 0);
  });

  it("createOrientationController cancels watchdog and cleans up on destroy", () => {
    let timeoutId = 0;
    const timeouts = new Set();
    const win = {
      setTimeout: (cb, ms) => {
        const id = ++timeoutId;
        timeouts.add(id);
        return id;
      },
      clearTimeout: (id) => {
        timeouts.delete(id);
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      DeviceOrientationEvent: { requestPermission: () => Promise.resolve("granted") }
    };

    const orientationElements = new Map([
      ["look-up-trigger", createElementMock()],
      ["look-up-trigger-label", createElementMock()],
      ["toast-container", createElementMock()]
    ]);

    const doc = {
      defaultView: win,
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: (id) => orientationElements.get(id) || null
    };

    const ctrl = createOrientationController(doc, {
      onReading: () => {}
    });

    assert.ok(ctrl, "orientation controller initialized");
    ctrl.activate();
    assert.equal(timeouts.size, 1);

    ctrl.destroy();
    assert.equal(timeouts.size, 0);
    assert.equal(ctrl.isActive(), false);
  });

  it("initDashboard destroy cleans up location listener and interval", () => {
    let intervalCount = 0;
    const intervals = new Set();
    const winListeners = new Map();

    const win = {
      setInterval: (cb, ms) => {
        const id = ++intervalCount;
        intervals.add(id);
        return id;
      },
      clearInterval: (id) => {
        intervals.delete(id);
      },
      addEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        winListeners.get(type)?.delete(fn);
      }
    };

    const dashElements = new Map([
      ["sunrise-value", createElementMock()],
      ["sunset-value", createElementMock()],
      ["darkness-start-value", createElementMock()],
      ["darkness-end-value", createElementMock()],
      ["twilight-bar", createElementMock()],
      ["dark-window-plain", createElementMock()],
      ["twilight-strip", createElementMock()],
      ["moon-illum-value", createElementMock()],
      ["moon-phase-name", createElementMock()],
      ["moon-lit-path", createElementMock()],
      ["moonrise-value", createElementMock()],
      ["moonset-value", createElementMock()],
      ["moon-peak-alt", createElementMock()],
      ["next-full-chip", createElementMock()],
      ["next-new-chip", createElementMock()],
      ["moon-plain", createElementMock()],
      ["moon-phase-strip", createElementMock()],
      ["meteor-plain", createElementMock()],
      ["next-shower", createElementMock()],
      ["shower-peak", createElementMock()],
      ["shower-zhr", createElementMock()],
      ["meteor-strip", createElementMock()],
      ["events-list", createElementMock()]
    ]);

    const doc = {
      defaultView: win,
      getElementById: (id) => dashElements.get(id) || null
    };

    const dashboard = initDashboard(doc, { getTime: () => new Date() });
    assert.ok(dashboard, "dashboard initialized");
    assert.equal(intervals.size, 1);
    assert.equal(winListeners.get("locationchange")?.size, 1);

    dashboard.destroy();
    assert.equal(intervals.size, 0);
    assert.equal(winListeners.get("locationchange")?.size, 0);
  });
});
