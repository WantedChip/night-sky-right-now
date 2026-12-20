/**
 * Scotopic Red-Vision Persistence & DOM Synchronization
 * Night Sky Right Now — 640nm Monochromatic Crimson Night Vision
 */

export const SCOTOPIC_STORAGE_KEY = "nightsky_scotopic";
export const SCOTOPIC_MODE_CLASS = "scotopic-mode";
export const SCOTOPIC_THEME_ATTR = "data-theme";
export const SCOTOPIC_THEME_VALUE = "scotopic";
export const DEFAULT_THEME_VALUE = "dark";

/**
 * Safely resolves localStorage in standard and restricted browser environments.
 *
 * @returns {Storage | null}
 */
export function safeLocalStorage() {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Reads the scotopic preference from storage, defaulting to false.
 *
 * @param {Storage | { getItem: (key: string) => string | null } | null} [storage]
 * @returns {boolean}
 */
export function readScotopicPreference(storage = safeLocalStorage()) {
  try {
    if (!storage || typeof storage.getItem !== "function") return false;
    return storage.getItem(SCOTOPIC_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Persists the scotopic preference to storage.
 *
 * @param {Storage | { setItem: (key: string, value: string) => void } | null} storage
 * @param {boolean} enabled
 */
export function writeScotopicPreference(storage = safeLocalStorage(), enabled) {
  try {
    if (!storage || typeof storage.setItem !== "function") return;
    storage.setItem(SCOTOPIC_STORAGE_KEY, enabled ? "true" : "false");
  } catch {}
}

/**
 * Removes the scotopic preference from storage.
 *
 * @param {Storage | { removeItem: (key: string) => void } | null} storage
 * @returns {boolean}
 */
export function clearScotopicPreference(storage = safeLocalStorage()) {
  try {
    if (!storage || typeof storage.removeItem !== "function") return false;
    storage.removeItem(SCOTOPIC_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Synchronizes scotopic classes and data-theme attributes across documentElement and body.
 *
 * @param {Document | { documentElement?: { classList?: { toggle: (cls: string, force?: boolean) => void }, setAttribute?: (name: string, val: string) => void }, body?: { classList?: { toggle: (cls: string, force?: boolean) => void } } } | null} doc
 * @param {boolean} active
 */
export function applyScotopicMode(doc = (typeof document !== "undefined" ? document : null), active = false) {
  if (!doc) return;
  const isScotopic = Boolean(active);
  if (doc.documentElement) {
    if (doc.documentElement.classList && typeof doc.documentElement.classList.toggle === "function") {
      doc.documentElement.classList.toggle(SCOTOPIC_MODE_CLASS, isScotopic);
    }
    if (typeof doc.documentElement.setAttribute === "function") {
      doc.documentElement.setAttribute(
        SCOTOPIC_THEME_ATTR,
        isScotopic ? SCOTOPIC_THEME_VALUE : DEFAULT_THEME_VALUE
      );
    }
  }
  if (doc.body && doc.body.classList && typeof doc.body.classList.toggle === "function") {
    doc.body.classList.toggle(SCOTOPIC_MODE_CLASS, isScotopic);
  }
}

/**
 * Synchronizes the DOM directly from persisted storage state.
 *
 * @param {Document | null} [doc]
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function syncScotopicPreference(
  doc = (typeof document !== "undefined" ? document : null),
  storage = safeLocalStorage()
) {
  if (!doc) return false;
  const active = readScotopicPreference(storage);
  applyScotopicMode(doc, active);
  return active;
}

/**
 * Creates and initializes a scotopic toggle controller.
 *
 * @param {Document} [doc]
 * @param {Window | null} [win]
 * @param {object} [options]
 * @returns {{ readonly isActive: boolean, set: (enabled: boolean) => void, dispose: () => void } | null}
 */
export function createScotopicController(
  doc = (typeof document !== "undefined" ? document : null),
  win = (doc?.defaultView || (typeof window !== "undefined" ? window : null)),
  options = {}
) {
  if (!doc || !win || !doc.body) return null;
  const button = doc.getElementById("scotopic-toggle");
  if (!button) return null;
  const opts = (options && options.scotopic) ? options.scotopic : (options || {});
  let defaultStorage = null;
  try {
    defaultStorage = win?.localStorage || safeLocalStorage();
  } catch {
    defaultStorage = safeLocalStorage();
  }
  const storage = opts.storage !== undefined ? opts.storage : defaultStorage;

  let active = false;
  function render() {
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.classList.toggle("is-active", active);
  }

  function apply(value, persist) {
    active = Boolean(value);
    applyScotopicMode(doc, active);
    render();
    if (persist) writeScotopicPreference(storage, active);
  }

  const handleClick = () => apply(!active, true);
  button.addEventListener("click", handleClick);
  button.disabled = false;
  apply(readScotopicPreference(storage), false);

  return {
    get isActive() {
      return active;
    },
    set(enabled) {
      apply(Boolean(enabled), true);
    },
    dispose() {
      button.removeEventListener("click", handleClick);
      apply(false, false);
      button.disabled = true;
    }
  };
}

// Ensure the preference is read and synchronized during module initialization in browser environments
if (typeof document !== "undefined") {
  try {
    syncScotopicPreference(document);
  } catch {}
}
