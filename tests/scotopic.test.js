import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(ROOT, "public");

const skyviewUrl = pathToFileURL(path.join(publicDir, "lib", "skyview.js")).href;
const {
  SCOTOPIC_MODE_CLASS,
  isScotopicModeActive,
  scotopicCrimsonComponents,
  applyScotopicPalette
} = await import(skyviewUrl);

const appUrl = pathToFileURL(path.join(publicDir, "app.js")).href;
const {
  readScotopicPreference,
  writeScotopicPreference,
  initScotopicToggle
} = await import(appUrl);

const stylesCss = fs.readFileSync(path.join(publicDir, "styles.css"), "utf8");
const indexHtml = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
const appSource = fs.readFileSync(path.join(publicDir, "app.js"), "utf8");

function extractRuleBlock(source, selector) {
  const selectorIndex = source.indexOf(selector);
  assert.ok(selectorIndex >= 0, `selector ${selector} must exist in stylesheet`);
  const openBrace = source.indexOf("{", selectorIndex);
  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  throw new Error(`unbalanced braces in block for ${selector}`);
}

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}

function isCrimsonFamily(rgb) {
  return rgb[0] >= rgb[1] && rgb[1] === rgb[2];
}

function createStorageStub(initial = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    getItem(key) {
      return entries.has(key) ? entries.get(key) : null;
    },
    setItem(key, value) {
      entries.set(key, String(value));
    },
    removeItem(key) {
      entries.delete(key);
    }
  };
}

describe("scotopic styles.css token layer", () => {
  const scotopicBlock = extractRuleBlock(stylesCss, "body.scotopic-mode");

  it("pins every phase-mandated palette override exactly", () => {
    const expectedTokens = {
      "--color-bg-void": "#120404",
      "--color-bg-base": "#160505",
      "--color-surface-card": "#1f0808",
      "--color-surface-elevated": "#280c0c",
      "--color-border-default": "#481414",
      "--color-border-subtle": "#300c0c",
      "--color-text-primary": "#ffa4a4",
      "--color-text-secondary": "#ff9494",
      "--color-text-muted": "#eb9393",
      "--accent-starlight": "#ff6b6b",
      "--accent-aurora": "#ff4d4d",
      "--accent-orbit": "#ff4d4d"
    };
    for (const [token, hex] of Object.entries(expectedTokens)) {
      const declaration = scotopicBlock.match(new RegExp(`${token}\\s*:\\s*([#0-9a-f]+)`, "i"));
      assert.ok(declaration, `${token} must be overridden in scotopic mode`);
      assert.equal(
        declaration[1].toLowerCase(),
        hex,
        `${token} must pin the phase-exact crimson value ${hex}`
      );
    }
  });

  it("keeps every overridden color inside the monochromatic red family (R >= G = B)", () => {
    const declarations = [...scotopicBlock.matchAll(/--[\w-]+\s*:\s*(#[0-9a-fA-F]{6})/g)];
    assert.ok(declarations.length >= 20, "scotopic block should override the full token set");
    for (const [, hex] of declarations) {
      assert.ok(
        isCrimsonFamily(hexToRgb(hex)),
        `${hex} leaks outside the 640nm crimson family`
      );
    }
  });

  it("collapses all transitions to zero so the switch cannot cross-fade", () => {
    assert.match(
      stylesCss,
      /body\.scotopic-mode,\s*\n\s*body\.scotopic-mode \*,\s*\n\s*body\.scotopic-mode \*::before,\s*\n\s*body\.scotopic-mode \*::after\s*\{\s*\n\s*transition:\s*none !important;/,
      "the instant-switch rule must kill transitions on body and every descendant"
    );
    const standardBody = extractRuleBlock(stylesCss, "\nbody {");
    assert.doesNotMatch(standardBody, /transition/, "base body must not carry a transition that could flash");
  });
});

describe("scotopic canvas detection", () => {
  it("exposes the phase class name", () => {
    assert.equal(SCOTOPIC_MODE_CLASS, "scotopic-mode");
  });

  it("detects the active class on document.body with null safety", () => {
    assert.equal(isScotopicModeActive(null), false);
    assert.equal(isScotopicModeActive(undefined), false);
    assert.equal(isScotopicModeActive({}), false);
    assert.equal(
      isScotopicModeActive({ classList: { contains: (name) => name === "scotopic-mode" } }),
      true
    );
    assert.equal(
      isScotopicModeActive({
        classList: { contains: (name) => name === "other-mode" }
      }),
      false
    );
    assert.equal(isScotopicModeActive({ classList: {} }), false);
  });
});

describe("640nm crimson projection math", () => {
  it("maps the brightest pinned text crimson onto itself exactly", () => {
    assert.deepEqual(scotopicCrimsonComponents([255, 164, 164]), [255, 164, 164]);
  });

  it("projects cool hues into the red family with no blue or green dominance", () => {
    const coolInputs = [
      [56, 189, 248],
      [0, 210, 255],
      [167, 139, 250],
      [46, 229, 157],
      [243, 201, 105],
      [8, 10, 16]
    ];
    for (const input of coolInputs) {
      const projected = scotopicCrimsonComponents(input);
      assert.ok(
        isCrimsonFamily(projected),
        `input ${input} projected to ${projected}, which leaves the crimson family`
      );
      assert.ok(projected.every((value) => value >= 0 && value <= 255));
    }
  });

  it("collapses black to black and preserves brightness ordering across a sweep", () => {
    assert.deepEqual(scotopicCrimsonComponents([0, 0, 0]), [0, 0, 0]);
    let previousRed = -1;
    for (let channel = 0; channel <= 255; channel += 15) {
      const [red] = scotopicCrimsonComponents([channel, channel, channel]);
      assert.ok(red >= previousRed, `brightness ordering broke at channel ${channel}`);
      previousRed = red;
    }
  });

  it("clamps out-of-range components instead of fabricating values", () => {
    for (const projected of [
      scotopicCrimsonComponents([300, -20, 128]),
      scotopicCrimsonComponents([255, 255, 255])
    ]) {
      assert.ok(projected.every((value) => value >= 0 && value <= 255));
      assert.ok(isCrimsonFamily(projected));
    }
  });

  it("rejects malformed component arrays with typed errors", () => {
    assert.throws(() => scotopicCrimsonComponents(null), TypeError);
    assert.throws(() => scotopicCrimsonComponents("#ff0000"), TypeError);
    assert.throws(() => scotopicCrimsonComponents([255, 0]), TypeError);
  });
});

describe("scotopic palette projection", () => {
  const standardPalette = {
    void: "#080a10",
    card: "#10141e",
    borderSubtle: "#1f2637",
    borderDefault: "#2a334a",
    textPrimary: "#f1f5f9",
    textSecondary: "#cbd5e1",
    textMuted: "#94a3b8",
    textFaint: "#64748b",
    gold: "#f3c969",
    amber: "#e5b842",
    orange: "#fb923c",
    orbitCyan: "#38bdf8",
    auroraCyan: "#00d2ff"
  };

  it("drives every string and derived RGB channel into the crimson family", () => {
    const projected = applyScotopicPalette({
      ...standardPalette,
      goldRgb: hexToRgb(standardPalette.gold),
      amberRgb: hexToRgb(standardPalette.amber),
      orangeRgb: hexToRgb(standardPalette.orange),
      orbitCyanRgb: hexToRgb(standardPalette.orbitCyan),
      auroraCyanRgb: hexToRgb(standardPalette.auroraCyan),
      primaryRgb: hexToRgb(standardPalette.textPrimary),
      faintRgb: hexToRgb(standardPalette.textFaint),
      mutedRgb: hexToRgb(standardPalette.textMuted)
    });
    for (const [key, value] of Object.entries(standardPalette)) {
      assert.ok(
        isCrimsonFamily(hexToRgb(projected[key])),
        `channel ${key} stayed cool: ${value} -> ${projected[key]}`
      );
    }
    for (const rgbKey of ["goldRgb", "amberRgb", "orangeRgb", "orbitCyanRgb", "auroraCyanRgb", "primaryRgb", "faintRgb", "mutedRgb"]) {
      assert.ok(
        isCrimsonFamily(projected[rgbKey]),
        `derived array ${rgbKey} stayed cool: ${projected[rgbKey]}`
      );
    }
  });

  it("keeps string channels and their derived arrays in exact agreement", () => {
    const projected = applyScotopicPalette({
      ...standardPalette,
      primaryRgb: hexToRgb(standardPalette.textPrimary)
    });
    assert.deepEqual(hexToRgb(projected.textPrimary), projected.primaryRgb);
  });

  it("round-trips the pinned scotopic reference crimson untouched", () => {
    const projected = applyScotopicPalette({
      textPrimary: "#ffa4a4",
      primaryRgb: [255, 164, 164]
    });
    assert.equal(projected.textPrimary, "#ffa4a4");
    assert.deepEqual(projected.primaryRgb, [255, 164, 164]);
  });

  it("never mutates the input palette", () => {
    const input = { auroraCyan: "#00d2ff", auroraCyanRgb: [0, 210, 255] };
    applyScotopicPalette(input);
    assert.equal(input.auroraCyan, "#00d2ff");
    assert.deepEqual(input.auroraCyanRgb, [0, 210, 255]);
  });

  it("rejects malformed palettes with typed errors", () => {
    assert.throws(() => applyScotopicPalette(null), TypeError);
    assert.throws(() => applyScotopicPalette("palette"), TypeError);
    assert.throws(() => applyScotopicPalette([["gold", "#fff"]]), TypeError);
  });
});

describe("skyview scotopic render wiring", () => {
  it("applies the crimson projection inside readPalette whenever body carries the class", () => {
    const source = fs.readFileSync(path.join(publicDir, "lib", "skyview.js"), "utf8");
    const paletteFn = source.slice(source.indexOf("function readPalette"), source.indexOf("export function linkConstellationStars"));
    assert.match(paletteFn, /isScotopicModeActive\(doc\.body\)/);
    assert.match(paletteFn, /applyScotopicPalette\(palette\)/);
  });

  it("repaints instantly through the existing body-class mutation observer", () => {
    const source = fs.readFileSync(path.join(publicDir, "lib", "skyview.js"), "utf8");
    assert.match(source, /MutationObserver\(markDirty\)/);
    assert.match(source, /attributeFilter:\s*\["class"\]/);
  });
});

describe("app.js scotopic persistence helpers", () => {
  it("uses the phase-literal localStorage key with nightsky_ prefix", () => {
    assert.match(appSource, /SCOTOPIC_STORAGE_KEY\s*=\s*"nightsky_scotopic"/);
  });

  it("treats only the exact stored string as enabled and defaults to off", () => {
    assert.equal(readScotopicPreference(createStorageStub()), false);
    assert.equal(readScotopicPreference(createStorageStub({ nightsky_scotopic: "true" })), true);
    assert.equal(readScotopicPreference(createStorageStub({ nightsky_scotopic: "false" })), false);
    assert.equal(readScotopicPreference(createStorageStub({ nightsky_scotopic: "1" })), false);
    assert.equal(readScotopicPreference(createStorageStub({ nightsky_scotopic: "" })), false);
  });

  it("survives hostile storage access without throwing", () => {
    const throwingStorage = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      }
    };
    assert.equal(readScotopicPreference(throwingStorage), false);
    assert.doesNotThrow(() => writeScotopicPreference(throwingStorage, true));
    assert.doesNotThrow(() => writeScotopicPreference(undefined, true));
  });

  it("writes canonical true/false strings for round-trip reads", () => {
    const storage = createStorageStub();
    writeScotopicPreference(storage, true);
    assert.equal(storage.getItem("nightsky_scotopic"), "true");
    writeScotopicPreference(storage, false);
    assert.equal(storage.getItem("nightsky_scotopic"), "false");
    assert.equal(readScotopicPreference(storage), false);
  });
});

function createToggleHarness({ storedValue = null } = {}) {
  const classes = new Set();
  const attributes = new Map([["aria-pressed", "false"]]);
  const buttonToggles = [];
  const listeners = new Map();
  const button = {
    disabled: true,
    getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
    setAttribute: (name, value) => attributes.set(name, String(value)),
    classList: {
      toggle(name, force) {
        buttonToggles.push([name, force]);
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) classes.add(name);
        else classes.delete(name);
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
    click() {
      for (const fn of [...(listeners.get("click") || [])]) fn({});
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    }
  };
  const doc = {
    body: {
      classList: {
        toggle(name, force) {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name)
      }
    },
    getElementById: (id) => (id === "scotopic-toggle" ? button : null)
  };
  const storage = createStorageStub(storedValue === null ? {} : { nightsky_scotopic: storedValue });
  return { button, doc, storage, classes, buttonToggles };
}

describe("initScotopicToggle controller", () => {
  it("returns null when the button, body or window is missing", () => {
    const missingButton = { body: {}, getElementById: () => null };
    const noWindow = { body: {}, getElementById: () => ({}) };
    assert.equal(initScotopicToggle(missingButton, {}, { storage: createStorageStub() }), null);
    assert.equal(initScotopicToggle(noWindow, null, { storage: createStorageStub() }), null);
    assert.equal(
      initScotopicToggle({ getElementById: () => ({}) }, {}, { storage: createStorageStub() }),
      null
    );
  });

  it("enables the shipped-disabled button and boots into the persisted mode", () => {
    const harness = createToggleHarness({ storedValue: "true" });
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });

    assert.ok(controller);
    assert.equal(harness.button.disabled, false, "toggle must be usable after boot");
    assert.equal(controller.isActive, true);
    assert.equal(harness.classes.has("scotopic-mode"), true, "persisted preference must restore red vision at boot");
    assert.equal(harness.button.getAttribute("aria-pressed"), "true");
  });

  it("boots clean when no preference was ever stored", () => {
    const harness = createToggleHarness();
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });

    assert.equal(controller.isActive, false);
    assert.equal(harness.classes.has("scotopic-mode"), false);
    assert.equal(harness.button.getAttribute("aria-pressed"), "false");
    assert.equal(harness.storage.getItem("nightsky_scotopic"), null, "boot must not invent a preference");
  });

  it("toggles instantly between modes and persists each user decision", () => {
    const harness = createToggleHarness();
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });

    harness.button.click();
    assert.equal(controller.isActive, true);
    assert.equal(harness.classes.has("scotopic-mode"), true);
    assert.equal(harness.button.getAttribute("aria-pressed"), "true");
    assert.equal(harness.storage.getItem("nightsky_scotopic"), "true");

    harness.button.click();
    assert.equal(controller.isActive, false);
    assert.equal(harness.classes.has("scotopic-mode"), false, "second tap must restore the obsidian palette");
    assert.equal(harness.button.getAttribute("aria-pressed"), "false");
    assert.equal(harness.storage.getItem("nightsky_scotopic"), "false");
  });

  it("mirrors the active state onto the shared .btn.is-active styling hook", () => {
    const harness = createToggleHarness();
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });
    harness.button.click();

    const activeCall = harness.buttonToggles.findLast(([name]) => name === "is-active");
    assert.ok(activeCall, "is-active class toggle must run");
    assert.equal(activeCall[1], true);
    assert.equal(harness.button.classList.contains("is-active"), true);

    controller.dispose();
  });

  it("supports programmatic set() with persistence semantics", () => {
    const harness = createToggleHarness();
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });

    controller.set(true);
    assert.equal(controller.isActive, true);
    assert.equal(harness.storage.getItem("nightsky_scotopic"), "true");
    controller.set(false);
    assert.equal(controller.isActive, false);
    assert.equal(harness.storage.getItem("nightsky_scotopic"), "false");
  });

  it("keeps working when storage writes fail mid-session", () => {
    const harness = createToggleHarness();
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });
    harness.storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };

    harness.button.click();
    assert.equal(controller.isActive, true, "mode switch must not depend on persistence success");
    assert.equal(harness.classes.has("scotopic-mode"), true);
  });

  it("dispose tears down the listener, clears the mode and disables the button", () => {
    const harness = createToggleHarness({ storedValue: "true" });
    const controller = initScotopicToggle(harness.doc, {}, { storage: harness.storage });
    assert.equal(controller.isActive, true);

    controller.dispose();
    assert.equal(harness.button.disabled, true);
    assert.equal(harness.classes.has("scotopic-mode"), false);
    assert.equal(harness.button.getAttribute("aria-pressed"), "false");
    assert.equal(harness.button.listenerCount("click"), 0);

    harness.button.click();
    assert.equal(harness.classes.has("scotopic-mode"), false, "disposed controller must stay inert");
  });
});

describe("index.html scotopic shell wiring", () => {
  it("ships the header Red Vision toggle in its safe boot state", () => {
    const match = indexHtml.match(/<button[^>]*id="scotopic-toggle"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(match, "index.html must ship the #scotopic-toggle header button");
    const tag = match[0];
    assert.match(tag, /class="btn"/);
    assert.match(tag, /aria-pressed="false"/);
    assert.match(tag, /disabled/);
    assert.match(match[1], /👁️ Red Vision/, "phase-literal button label must be preserved");
  });

  it("wires the toggle through the application orchestrator", () => {
    assert.match(appSource, /const scotopic = initScotopicToggle\(doc, win\);/);
    assert.match(appSource, /errorBoundary, scotopic \}/, "the controller must join the initApp return contract");
  });

  it("shares one class-name constant between orchestrator and renderer", () => {
    assert.match(
      appSource,
      /import \{[^}]*SCOTOPIC_MODE_CLASS[^}]*\} from "\.\/lib\/skyview\.js";/
    );
    assert.match(appSource, /classList\.toggle\(SCOTOPIC_MODE_CLASS/);
  });
});
