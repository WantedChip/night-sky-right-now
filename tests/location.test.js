import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  isValidLatitude,
  isValidLongitude,
  sanitizeLocation,
  formatPlaceLabel,
  formatCoordinateLabel,
  locationDisplayLabel,
  saveLocation,
  loadStoredLocation,
  clearSavedLocation,
  initLocationUI
} from "../public/lib/location.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const publicDir = path.join(rootDir, "public");

const stylesCss = fs.readFileSync(path.join(publicDir, "styles.css"), "utf8");
const indexHtml = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");

function extractCssBlock(css, selector) {
  const selIndex = css.indexOf(selector);
  assert.ok(selIndex >= 0, `Selector "${selector}" must exist in styles.css`);
  const openBrace = css.indexOf("{", selIndex);
  let depth = 0;
  for (let i = openBrace; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(openBrace + 1, i);
    }
  }
  throw new Error(`Unbalanced braces for selector: ${selector}`);
}

function createMockElement(tagName = "div", overrides = {}) {
  const attributes = new Map();
  const classListSet = new Set();
  const listeners = new Map();
  const children = [];

  const element = {
    tagName: tagName.toUpperCase(),
    textContent: "",
    hidden: false,
    disabled: false,
    value: "",
    open: false,
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    focusCalls: 0,
    children,
    parentElement: null,
    classList: {
      add: (...classes) => classes.forEach((c) => classListSet.add(c)),
      remove: (...classes) => classes.forEach((c) => classListSet.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classListSet.has(c)) classListSet.delete(c);
          else classListSet.add(c);
        } else if (force) {
          classListSet.add(c);
        } else {
          classListSet.delete(c);
        }
      },
      contains: (c) => classListSet.has(c)
    },
    focus() {
      element.focusCalls += 1;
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
    appendChild(child) {
      child.parentElement = element;
      children.push(child);
      return child;
    },
    append(...nodes) {
      nodes.forEach((n) => element.appendChild(n));
    },
    closest(selector) {
      if (selector === ".combobox" && (element.classList.contains("combobox") || element.parentElement?.classList?.contains("combobox"))) {
        return element.classList.contains("combobox") ? element : element.parentElement;
      }
      return null;
    },
    contains(target) {
      if (!target) return false;
      if (target === element) return true;
      return children.some((c) => c === target || (typeof c.contains === "function" && c.contains(target)));
    },
    showModal() {
      element.open = true;
    },
    close() {
      element.open = false;
      element.dispatchEvent({ type: "close" });
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    removeEventListener(event, fn) {
      if (!listeners.has(event)) return;
      listeners.set(event, listeners.get(event).filter((f) => f !== fn));
    },
    dispatchEvent(event) {
      const handlers = listeners.get(event.type) || [];
      handlers.forEach((h) => h(event));
    },
    listenerCount(event) {
      return (listeners.get(event) || []).length;
    }
  };

  return Object.assign(element, overrides);
}

function createMockLocationEnvironment() {
  const docListeners = new Map();
  const winListeners = new Map();

  const dialog = createMockElement("dialog", { id: "location-dialog" });
  dialog.classList.add("modal");

  const chip = createMockElement("button", { id: "location-chip", disabled: true });
  const chipLabel = createMockElement("span", { id: "location-chip-label", textContent: "Set observer location" });
  const form = createMockElement("form", { id: "location-form" });
  form.classList.add("modal-body");

  const combobox = createMockElement("div");
  combobox.classList.add("combobox");

  const searchInput = createMockElement("input", { id: "city-search" });
  const resultsBox = createMockElement("div", { id: "city-results", hidden: true });
  resultsBox.classList.add("search-results");

  combobox.appendChild(searchInput);
  combobox.appendChild(resultsBox);

  const latInput = createMockElement("input", { id: "latitude-input" });
  const lonInput = createMockElement("input", { id: "longitude-input" });
  const saveBtn = createMockElement("button", { id: "save-location" });
  const clearBtn = createMockElement("button", { id: "clear-location", hidden: true });
  const statusEl = createMockElement("p", { id: "location-status" });
  const liveRegion = createMockElement("div", { id: "a11y-live-region" });

  const elementMap = new Map(Object.entries({
    "location-dialog": dialog,
    "location-chip": chip,
    "location-chip-label": chipLabel,
    "location-form": form,
    "city-search": searchInput,
    "city-results": resultsBox,
    "latitude-input": latInput,
    "longitude-input": lonInput,
    "save-location": saveBtn,
    "clear-location": clearBtn,
    "location-status": statusEl,
    "a11y-live-region": liveRegion
  }));

  const dispatchedEvents = [];

  const win = {
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners.has(type)) return;
      winListeners.set(type, winListeners.get(type).filter((f) => f !== fn));
    },
    dispatchEvent(event) {
      dispatchedEvents.push(event);
      (winListeners.get(event.type) || []).forEach((h) => h(event));
    }
  };

  const doc = {
    defaultView: win,
    getElementById: (id) => elementMap.get(id) ?? null,
    createElement: (tag) => createMockElement(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter((f) => f !== fn));
    },
    dispatchEvent(event) {
      (docListeners.get(event.type) || []).forEach((h) => h(event));
    },
    docListeners
  };

  return {
    doc,
    win,
    dialog,
    chip,
    chipLabel,
    form,
    combobox,
    searchInput,
    resultsBox,
    latInput,
    lonInput,
    saveBtn,
    clearBtn,
    statusEl,
    liveRegion,
    dispatchedEvents
  };
}

// ─────────────────────────────────────────────────────────────
// 1. Stylesheet Specifications & Scroll Containment Tokens
// ─────────────────────────────────────────────────────────────

test("styles.css specifies --shadow-elevated in :root and body.scotopic-mode", () => {
  const rootBlock = extractCssBlock(stylesCss, ":root");
  assert.match(
    rootBlock,
    /--shadow-elevated:\s*0\s+12px\s+32px\s+rgb\(3\s+5\s+9\s*\/\s*0\.55\);?/,
    ":root must define --shadow-elevated token"
  );

  const scotopicBlock = extractCssBlock(stylesCss, "body.scotopic-mode");
  assert.match(
    scotopicBlock,
    /--shadow-elevated:\s*0\s+12px\s+32px\s+rgb\(18\s+4\s+4\s*\/\s*0\.75\);?/,
    "scotopic mode must define adapted crimson --shadow-elevated token"
  );
});

test("styles.css enforces modal vertical space and eliminates redundant wrapper overflow", () => {
  const modalBlock = extractCssBlock(stylesCss, ".modal");
  assert.match(
    modalBlock,
    /max-height:\s*calc\(100vh\s*-\s*2\s*\*\s*var\(--space-4\)\);?/,
    ".modal must specify max-height: calc(100vh - 2 * var(--space-4))"
  );
  assert.match(
    modalBlock,
    /overflow:\s*visible;?/,
    ".modal must have overflow: visible to prevent redundant outer scrollbars when autocomplete list opens"
  );

  // Short screen fallback
  assert.match(
    stylesCss,
    /@media\s*\(max-height:\s*480px\)\s*\{\s*\.modal\s*\{\s*overflow-y:\s*auto;?\s*\}\s*\}/,
    "styles.css must provide overflow-y: auto on .modal for short mobile landscape viewports"
  );
});

test("styles.css strictly contains .search-results autocomplete dropdown", () => {
  const resultsBlock = extractCssBlock(stylesCss, ".search-results");
  assert.match(resultsBlock, /position:\s*absolute;?/, ".search-results must be positioned absolute");
  assert.match(resultsBlock, /top:\s*100%;?/, ".search-results must anchor directly below combobox input");
  assert.match(resultsBlock, /left:\s*0;?/, ".search-results must span left: 0");
  assert.match(resultsBlock, /right:\s*0;?/, ".search-results must span right: 0");
  assert.match(resultsBlock, /max-height:\s*220px;?/, ".search-results must be constrained to max-height: 220px");
  assert.match(resultsBlock, /overflow-y:\s*auto;?/, ".search-results must provide single overflow-y: auto scrollbar");
  assert.match(resultsBlock, /overscroll-behavior:\s*contain;?/, ".search-results must contain overscroll behavior");
  assert.match(resultsBlock, /z-index:\s*10;?/, ".search-results must have z-index: 10");
  assert.match(resultsBlock, /box-shadow:\s*var\(--shadow-elevated\);?/, ".search-results must use --shadow-elevated token");
});

test("index.html contains expected accessible dialog markup with combobox and manual inputs", () => {
  assert.match(indexHtml, /<dialog\s+id="location-dialog"\s+class="modal"/, "dialog with .modal class must exist");
  assert.match(indexHtml, /<div\s+class="combobox">/, ".combobox wrapper must exist");
  assert.match(indexHtml, /<input[^>]*id="city-search"[^>]*role="combobox"/, "city-search must have role=combobox");
  assert.match(indexHtml, /<div\s+class="search-results"\s+id="city-results"\s+role="listbox"/, "city-results must have role=listbox");
  assert.match(indexHtml, /<input[^>]*id="latitude-input"/, "latitude input must exist");
  assert.match(indexHtml, /<input[^>]*id="longitude-input"/, "longitude input must exist");
  assert.match(indexHtml, /<button[^>]*id="save-location"/, "save-location button must exist");
});

// ─────────────────────────────────────────────────────────────
// 2. Pure Helper & Validation Functions
// ─────────────────────────────────────────────────────────────

test("coordinate validation rejects invalid lat/lon values", () => {
  assert.equal(isValidLatitude(0), true);
  assert.equal(isValidLatitude(48.1372), true);
  assert.equal(isValidLatitude(-90), true);
  assert.equal(isValidLatitude(90), true);
  assert.equal(isValidLatitude(90.1), false);
  assert.equal(isValidLatitude(-91), false);
  assert.equal(isValidLatitude(NaN), false);
  assert.equal(isValidLatitude(Infinity), false);

  assert.equal(isValidLongitude(0), true);
  assert.equal(isValidLongitude(11.5755), true);
  assert.equal(isValidLongitude(-180), true);
  assert.equal(isValidLongitude(180), true);
  assert.equal(isValidLongitude(180.1), false);
  assert.equal(isValidLongitude(-181), false);
  assert.equal(isValidLongitude(NaN), false);
});

test("formatPlaceLabel and formatCoordinateLabel render clean telemetry strings", () => {
  const place = { name: "Munich", admin: "Bavaria", country: "Germany", lat: 48.1372, lon: 11.5755 };
  assert.equal(formatPlaceLabel(place), "Munich, Bavaria, Germany");
  assert.equal(formatPlaceLabel({ name: "Paris", country: "France" }), "Paris, France");
  assert.equal(formatPlaceLabel(null), "");

  assert.equal(formatCoordinateLabel(48.1372, 11.5755), "48.1372° N, 11.5755° E");
  assert.equal(formatCoordinateLabel(-33.8688, 151.2093), "33.8688° S, 151.2093° E");
  assert.equal(formatCoordinateLabel(-22.9068, -43.1729), "22.9068° S, 43.1729° W");
});

// ─────────────────────────────────────────────────────────────
// 3. Modal Open / Close Lifecycle & Autocomplete Containment
// ─────────────────────────────────────────────────────────────

test("initLocationUI binds elements and manages dialog open/close lifecycle", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);
  assert.ok(controller, "initLocationUI returns controller handle");

  // Initial state: with no stored coords or GPS, dialog opens proactively with guidance copy
  assert.equal(env.chip.disabled, false);
  assert.equal(env.dialog.open, true, "dialog opens proactively when initial fix is not available");
  assert.equal(env.chip.getAttribute("aria-expanded"), "true");

  // Close dialog
  controller.closeDialog();
  assert.equal(env.dialog.open, false);
  assert.equal(env.chip.getAttribute("aria-expanded"), "false");
  assert.equal(env.resultsBox.hidden, true);

  // Re-open dialog via controller
  controller.openDialog();
  assert.equal(env.dialog.open, true);
  assert.equal(env.chip.getAttribute("aria-expanded"), "true");
  assert.ok(env.searchInput.focusCalls >= 1);
  assert.equal(env.resultsBox.hidden, true);

  // Close again
  controller.closeDialog();
  assert.equal(env.dialog.open, false);
  assert.equal(env.chip.getAttribute("aria-expanded"), "false");

  controller.destroy();
});

test("selecting a city populates coordinates, closes dropdown, resets scroll and closes dialog", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      results: [
        {
          name: "Berlin",
          admin1: "Berlin",
          country: "Germany",
          latitude: 52.52,
          longitude: 13.405,
          elevation: 34,
          timezone: "Europe/Berlin"
        }
      ]
    })
  });

  try {
    const env = createMockLocationEnvironment();
    const controller = initLocationUI(env.doc);

    controller.openDialog();

    // Populate real autocomplete results via search input
    env.searchInput.value = "Berlin";
    env.searchInput.dispatchEvent({ type: "input" });
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(env.resultsBox.hidden, false, "Search dropdown must open with results");
    assert.equal(controller.getResults().length, 1);

    // Simulate scroll on dialog while results were visible
    env.dialog.scrollTop = 45;
    env.form.scrollTop = 20;

    // Submit form when search result list is open
    let prevented = false;
    const submitEvent = {
      type: "submit",
      preventDefault: () => { prevented = true; }
    };
    env.form.dispatchEvent(submitEvent);
    assert.equal(prevented, true, "Form submit must prevent default");

    // Verify coordinates populated, dialog closed and dropdown reset
    assert.equal(env.latInput.value, "52.5200");
    assert.equal(env.lonInput.value, "13.4050");
    assert.equal(env.dialog.open, false, "Dialog must close upon result selection");
    assert.equal(env.resultsBox.hidden, true, "Search dropdown must close cleanly");
    assert.equal(env.dialog.scrollTop, 0, "dialog.scrollTop must be immediately reset to 0");
    assert.equal(env.form.scrollTop, 0, "form.scrollTop must be immediately reset to 0");

    controller.destroy();
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("submitting empty or whitespace coordinates is rejected instead of saving (0, 0)", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);
  controller.openDialog();

  for (const [latVal, lonVal] of [["", ""], ["   ", "   "], ["48.13", ""], ["", "11.57"]]) {
    env.latInput.value = latVal;
    env.lonInput.value = lonVal;
    env.form.dispatchEvent({ type: "submit", preventDefault: () => {} });
    assert.equal(env.dialog.open, true, `dialog must remain open for ("${latVal}", "${lonVal}")`);
    assert.match(env.statusEl.textContent, /latitude between/i);
    assert.equal(env.dispatchedEvents.length, 0, "no locationchange event may be emitted for blank inputs");
  }

  controller.destroy();
});

test("clicking outside the autocomplete list immediately collapses dropdown and resets scroll", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);

  controller.openDialog();

  // Populate search results
  env.resultsBox.hidden = false;
  env.searchInput.setAttribute("aria-expanded", "true");
  env.searchInput.setAttribute("aria-activedescendant", "city-result-0");
  const optionBtn = env.doc.createElement("button");
  optionBtn.id = "city-result-0";
  env.resultsBox.appendChild(optionBtn);

  // Set simulated scroll offset
  env.dialog.scrollTop = 60;
  env.form.scrollTop = 30;

  // Verify doc click listener is registered
  assert.ok(env.doc.docListeners.has("click"), "Document click listener must be attached");

  // Simulate click on latitude input (outside combobox)
  const clickEvent = {
    type: "click",
    target: env.latInput
  };
  env.doc.dispatchEvent(clickEvent);

  // Results should immediately collapse and scroll must reset to 0
  assert.equal(env.resultsBox.hidden, true, "Autocomplete dropdown must immediately hide on outside click");
  assert.equal(env.resultsBox.textContent, "", "Autocomplete results textContent must be cleared");
  assert.equal(env.searchInput.getAttribute("aria-expanded"), "false");
  assert.equal(env.searchInput.getAttribute("aria-activedescendant"), null);
  assert.equal(env.dialog.scrollTop, 0, "dialog.scrollTop must reset to 0 to prevent blank scroll space");
  assert.equal(env.form.scrollTop, 0, "form.scrollTop must reset to 0 to prevent blank scroll space");

  controller.destroy();
});

test("focusing outside combobox (e.g. tabbing to lat input) closes autocomplete list cleanly", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);

  controller.openDialog();

  // Populate search results
  env.resultsBox.hidden = false;
  env.searchInput.setAttribute("aria-expanded", "true");
  const optionBtn = env.doc.createElement("button");
  optionBtn.id = "city-result-0";
  env.resultsBox.appendChild(optionBtn);

  env.dialog.scrollTop = 40;

  // Simulate focusin event on longitude input
  const focusEvent = {
    type: "focusin",
    target: env.lonInput
  };
  env.doc.dispatchEvent(focusEvent);

  assert.equal(env.resultsBox.hidden, true, "Autocomplete list must collapse on outside focus");
  assert.equal(env.searchInput.getAttribute("aria-expanded"), "false");
  assert.equal(env.dialog.scrollTop, 0, "dialog.scrollTop must reset to 0");

  controller.destroy();
});

test("clicking inside searchInput or resultsBox does not prematurely collapse the dropdown", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);

  controller.openDialog();

  // Populate search results
  env.resultsBox.hidden = false;
  env.searchInput.setAttribute("aria-expanded", "true");
  const optionBtn = env.doc.createElement("button");
  optionBtn.id = "city-result-0";
  env.resultsBox.appendChild(optionBtn);

  // Click on search input itself
  env.doc.dispatchEvent({ type: "click", target: env.searchInput });
  assert.equal(env.resultsBox.hidden, false, "Clicking search input must keep results open");

  // Click on option inside resultsBox
  env.doc.dispatchEvent({ type: "click", target: optionBtn });
  assert.equal(env.resultsBox.hidden, false, "Click inside option does not collapse before selection handler");

  controller.destroy();
});

test("manual coordinate submission remains accessible and saves location without overflow collapse", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);

  controller.openDialog();

  // Ensure resultsBox is closed
  assert.equal(env.resultsBox.hidden, true);

  // Set manual coordinates
  env.latInput.value = "34.0522";
  env.lonInput.value = "-118.2437";

  let prevented = false;
  const submitEvent = {
    type: "submit",
    preventDefault: () => { prevented = true; }
  };
  env.form.dispatchEvent(submitEvent);

  assert.equal(prevented, true);
  assert.equal(env.dialog.open, false, "Submitting valid manual coordinates must close the dialog");
  assert.match(env.chipLabel.textContent, /34\.0522°\s*N,\s*118\.2437°\s*W/, "Chip label must reflect manual coordinates");
  assert.equal(env.clearBtn.hidden, false, "Clear location button must become visible");

  // Verify locationchange event dispatched
  const locEvent = env.dispatchedEvents.find((e) => e.type === "locationchange");
  assert.ok(locEvent, "locationchange CustomEvent must be dispatched");
  assert.equal(locEvent.detail.lat, 34.0522);
  assert.equal(locEvent.detail.lon, -118.2437);
  assert.equal(locEvent.detail.source, "manual");

  controller.destroy();
});

test("submitting invalid coordinates displays an accessible error status and focuses the invalid field", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);

  controller.openDialog();

  // Invalid latitude
  env.latInput.value = "95.0";
  env.lonInput.value = "10.0";

  env.form.dispatchEvent({ type: "submit", preventDefault: () => {} });

  assert.equal(env.dialog.open, true, "Dialog must stay open on invalid coordinate submission");
  assert.match(env.statusEl.textContent, /Enter a latitude between −90 and 90/, "Error message must guide user");
  assert.ok(env.latInput.focusCalls >= 1, "Invalid latitude input must receive focus");

  controller.destroy();
});

test("controller.destroy removes all registered event listeners cleanly", () => {
  const env = createMockLocationEnvironment();
  const controller = initLocationUI(env.doc);

  assert.equal(env.doc.docListeners.get("click")?.length, 1);
  assert.equal(env.doc.docListeners.get("focusin")?.length, 1);
  assert.equal(env.chip.listenerCount("click"), 1);
  assert.equal(env.dialog.listenerCount("close"), 1);
  assert.equal(env.form.listenerCount("submit"), 1);
  assert.equal(env.searchInput.listenerCount("input"), 1);
  assert.equal(env.searchInput.listenerCount("keydown"), 1);

  controller.destroy();

  assert.equal(env.doc.docListeners.get("click")?.length, 0);
  assert.equal(env.doc.docListeners.get("focusin")?.length, 0);
  assert.equal(env.chip.listenerCount("click"), 0);
  assert.equal(env.dialog.listenerCount("close"), 0);
  assert.equal(env.form.listenerCount("submit"), 0);
  assert.equal(env.searchInput.listenerCount("input"), 0);
  assert.equal(env.searchInput.listenerCount("keydown"), 0);
});
