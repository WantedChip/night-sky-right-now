const STORAGE_KEY = "nightsky_coords";
const GEOCODE_ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";
const GEO_TIMEOUT_MS = 10000;
const GEO_MAX_AGE_MS = 300000;
const SEARCH_DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 2;
const DEFAULT_CHIP_LABEL = "Set observer location";
const LOCATION_SOURCES = ["browser", "search", "manual"];

function toFiniteOrNull(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && !value.trim()) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toTrimmedStringOrNull(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function isValidLatitude(value) {
  return Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLongitude(value) {
  return Number.isFinite(value) && value >= -180 && value <= 180;
}

export function sanitizeLocation(raw) {
  if (!raw || typeof raw !== "object") return null;
  const lat = toFiniteOrNull(raw.lat);
  const lon = toFiniteOrNull(raw.lon);
  if (!isValidLatitude(lat) || !isValidLongitude(lon)) return null;
  return {
    lat,
    lon,
    name: toTrimmedStringOrNull(raw.name),
    admin: toTrimmedStringOrNull(raw.admin),
    country: toTrimmedStringOrNull(raw.country),
    elevation: toFiniteOrNull(raw.elevation),
    timezone: toTrimmedStringOrNull(raw.timezone),
    source: LOCATION_SOURCES.includes(raw.source) ? raw.source : "manual",
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : null
  };
}

function safeLocalStorage() {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function parseJSON(text) {
  if (typeof text !== "string" || !text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function loadStoredLocation(storage = safeLocalStorage()) {
  if (!storage) return null;
  return sanitizeLocation(parseJSON(storage.getItem(STORAGE_KEY)));
}

export function saveLocation(record, storage = safeLocalStorage()) {
  const clean = sanitizeLocation({
    ...record,
    savedAt: record && typeof record.savedAt === "string" ? record.savedAt : new Date().toISOString()
  });
  if (!clean) throw new TypeError("Invalid observer location record");
  storage?.setItem(STORAGE_KEY, JSON.stringify(clean));
  return clean;
}

export function clearSavedLocation(storage = safeLocalStorage()) {
  storage?.removeItem(STORAGE_KEY);
}

export async function searchCities(query, { signal, count = 5, endpoint = GEOCODE_ENDPOINT } = {}) {
  const name = String(query ?? "").trim();
  if (name.length < MIN_QUERY_LENGTH) return [];
  const url =
    `${endpoint}?name=${encodeURIComponent(name)}&count=${count}&language=en&format=json`;
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("City search network request failed");
  }
  if (!response.ok) throw new Error(`City search failed with status ${response.status}`);
  const payload = await response.json();
  return normalizeGeoResults(payload?.results);
}

function normalizeGeoResults(results) {
  if (!Array.isArray(results)) return [];
  return results
    .map((entry) => ({
      lat: toFiniteOrNull(entry?.latitude),
      lon: toFiniteOrNull(entry?.longitude),
      name: toTrimmedStringOrNull(entry?.name),
      admin: toTrimmedStringOrNull(entry?.admin1),
      country: toTrimmedStringOrNull(entry?.country),
      elevation: toFiniteOrNull(entry?.elevation),
      timezone: toTrimmedStringOrNull(entry?.timezone)
    }))
    .filter((place) => isValidLatitude(place.lat) && isValidLongitude(place.lon));
}

export function formatPlaceLabel(place) {
  if (!place) return "";
  return [place.name, place.admin, place.country].filter(Boolean).join(", ");
}

export function formatCoordinateLabel(lat, lon) {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

export function locationDisplayLabel(record) {
  if (!record) return DEFAULT_CHIP_LABEL;
  return formatPlaceLabel(record) || formatCoordinateLabel(record.lat, record.lon);
}

export function requestBrowserPosition(options = {}, geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined) {
  return new Promise((resolve, reject) => {
    if (!geo || typeof geo.getCurrentPosition !== "function") {
      reject(new Error("GEOLOCATION_UNSUPPORTED"));
      return;
    }
    geo.getCurrentPosition(
      (position) => {
        const lat = toFiniteOrNull(position?.coords?.latitude);
        const lon = toFiniteOrNull(position?.coords?.longitude);
        if (!isValidLatitude(lat) || !isValidLongitude(lon)) {
          reject(new Error("GEOLOCATION_INVALID_POSITION"));
          return;
        }
        resolve({ lat, lon });
      },
      (error) => reject(error instanceof Error ? error : new Error(`GEOLOCATION_ERROR_${error?.code ?? "UNKNOWN"}`)),
      { enableHighAccuracy: false, timeout: GEO_TIMEOUT_MS, maximumAge: GEO_MAX_AGE_MS, ...options }
    );
  });
}

export function initLocationUI(doc = document) {
  const byId = (id) => doc.getElementById(id);
  const dialog = byId("location-dialog");
  const chip = byId("location-chip");
  const chipLabel = byId("location-chip-label");
  const form = byId("location-form");
  const searchInput = byId("city-search");
  const resultsBox = byId("city-results");
  const latInput = byId("latitude-input");
  const lonInput = byId("longitude-input");
  const clearBtn = byId("clear-location");
  const statusEl = byId("location-status");
  const liveRegion = byId("a11y-live-region");

  if (!dialog || !chip || !chipLabel || !form || !searchInput || !resultsBox || !latInput || !lonInput) {
    return null;
  }

  let results = [];
  let activeIndex = -1;
  let debounceId = null;
  let abortController = null;

  const listboxOpen = () => !resultsBox.hidden;

  const win = doc?.defaultView || (typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
  const safeSetTimeout = (fn, ms) => (win?.setTimeout ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
  const safeClearTimeout = (id) => (win?.clearTimeout ? win.clearTimeout(id) : clearTimeout(id));

  function setStatus(message, kind = "info") {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.classList.toggle("form-status--error", kind === "error");
  }

  function announce(message) {
    if (!liveRegion) return;
    liveRegion.textContent = "";
    safeSetTimeout(() => {
      liveRegion.textContent = message;
    }, 100);
  }

  function applyToChip(record) {
    chipLabel.textContent = locationDisplayLabel(record);
  }

  function setClearVisible(visible) {
    if (clearBtn) clearBtn.hidden = !visible;
  }

  function dispatchLocationChange(detail) {
    const createEvent = () =>
      typeof CustomEvent === "function"
        ? new CustomEvent("locationchange", { detail })
        : { type: "locationchange", detail };
    if (win && typeof win.dispatchEvent === "function") {
      win.dispatchEvent(createEvent());
    } else if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(createEvent());
    }
    if (doc && doc !== win && typeof doc.dispatchEvent === "function") {
      doc.dispatchEvent(createEvent());
    }
  }

  function persistAndApply(record) {
    const clean = saveLocation(record);
    applyToChip(clean);
    setClearVisible(true);
    chip.disabled = false;
    dispatchLocationChange(clean);
    return clean;
  }

  function resetSearchUI() {
    resultsBox.hidden = true;
    resultsBox.textContent = "";
    results = [];
    activeIndex = -1;
    searchInput.setAttribute("aria-expanded", "false");
    searchInput.removeAttribute("aria-activedescendant");
    if (dialog && typeof dialog.scrollTop === "number" && dialog.scrollTop > 0) {
      dialog.scrollTop = 0;
    }
    if (form && typeof form.scrollTop === "number" && form.scrollTop > 0) {
      form.scrollTop = 0;
    }
  }

  function isTargetInsideCombobox(target) {
    if (!target) return false;
    if (target === searchInput || target === resultsBox) return true;
    const combobox = searchInput.closest?.(".combobox") || resultsBox.parentElement;
    if (combobox && typeof combobox.contains === "function" && combobox.contains(target)) return true;
    if (searchInput && typeof searchInput.contains === "function" && searchInput.contains(target)) return true;
    if (resultsBox && typeof resultsBox.contains === "function" && resultsBox.contains(target)) return true;
    return false;
  }

  function handleDocumentClick(event) {
    if (!listboxOpen()) return;
    if (!isTargetInsideCombobox(event.target)) {
      resetSearchUI();
    }
  }

  function handleFocusIn(event) {
    if (!listboxOpen()) return;
    if (!isTargetInsideCombobox(event.target)) {
      resetSearchUI();
    }
  }

  function setActive(index) {
    if (!results.length) {
      activeIndex = -1;
      searchInput.removeAttribute("aria-activedescendant");
      return;
    }
    const count = results.length;
    activeIndex = ((index % count) + count) % count;
    for (let i = 0; i < results.length; i += 1) {
      const optionEl = resultsBox.children[i];
      optionEl.classList.toggle("is-active", i === activeIndex);
      optionEl.setAttribute("aria-selected", i === activeIndex ? "true" : "false");
    }
    const activeEl = resultsBox.children[activeIndex];
    searchInput.setAttribute("aria-activedescendant", activeEl.id);
  }

  function renderResults(list) {
    resultsBox.textContent = "";
    results = list;
    list.forEach((place, index) => {
      const option = doc.createElement("button");
      option.type = "button";
      option.id = `city-result-${index}`;
      option.className = "search-result";
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");

      const nameLine = doc.createElement("span");
      nameLine.className = "result-name";
      nameLine.textContent = formatPlaceLabel(place);

      const metaLine = doc.createElement("span");
      metaLine.className = "result-meta";
      metaLine.textContent = formatResultMeta(place);

      option.append(nameLine, metaLine);
      option.addEventListener("click", () => selectResult(index));
      resultsBox.appendChild(option);
    });
    resultsBox.hidden = list.length === 0;
    searchInput.setAttribute("aria-expanded", list.length > 0 ? "true" : "false");
    if (list.length > 0) setActive(0);
  }

  function formatResultMeta(place) {
    const parts = [formatCoordinateLabel(place.lat, place.lon)];
    if (Number.isFinite(place.elevation)) parts.push(`${Math.round(place.elevation)} m`);
    if (place.timezone) parts.push(place.timezone);
    return parts.join(" · ");
  }

  function showEmptyResults(message) {
    resultsBox.textContent = "";
    const note = doc.createElement("p");
    note.className = "search-empty";
    note.textContent = message;
    resultsBox.appendChild(note);
    results = [];
    activeIndex = -1;
    resultsBox.hidden = false;
    searchInput.setAttribute("aria-expanded", "true");
    searchInput.removeAttribute("aria-activedescendant");
  }

  async function runSearch(query) {
    if (abortController) abortController.abort();
    if (query.trim().length < MIN_QUERY_LENGTH) {
      resetSearchUI();
      return;
    }
    abortController = new AbortController();
    const controller = abortController;
    try {
      const found = await searchCities(query, { signal: controller.signal });
      if (controller.signal.aborted || controller !== abortController) return;
      if (found.length === 0) {
        showEmptyResults("No matches found — check the spelling and try again.");
      } else {
        renderResults(found);
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (controller.signal.aborted || controller !== abortController) return;
      resetSearchUI();
      setStatus("City search is unavailable right now — enter coordinates manually below.", "error");
    }
  }

  function selectResult(index) {
    const place = results[index];
    if (!place) return;
    const clean = persistAndApply({ ...place, source: "search" });
    latInput.value = clean.lat.toFixed(4);
    lonInput.value = clean.lon.toFixed(4);
    announce(`Observer location set to ${locationDisplayLabel(clean)}.`);
    setStatus("");
    resetSearchUI();
    closeDialog();
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    if (listboxOpen() && results.length > 0) {
      selectResult(activeIndex >= 0 ? activeIndex : 0);
      return;
    }
    const lat = toFiniteOrNull(latInput.value);
    const lon = toFiniteOrNull(lonInput.value);
    if (!isValidLatitude(lat) || !isValidLongitude(lon)) {
      setStatus("Enter a latitude between −90 and 90 and a longitude between −180 and 180.", "error");
      if (!isValidLatitude(lat)) latInput.focus();
      else lonInput.focus();
      return;
    }
    const clean = persistAndApply({
      lat,
      lon,
      name: null,
      admin: null,
      country: null,
      elevation: null,
      timezone: null,
      source: "manual"
    });
    announce(`Observer location set to ${formatCoordinateLabel(clean.lat, clean.lon)}.`);
    setStatus("");
    closeDialog();
  }

  function handleSearchKeydown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!listboxOpen() || results.length === 0) return;
      setActive(activeIndex + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!listboxOpen() || results.length === 0) return;
      setActive(activeIndex - 1);
      return;
    }
    if (event.key === "Escape" && listboxOpen()) {
      event.preventDefault();
      event.stopPropagation();
      resetSearchUI();
    }
  }

  function handleSearchInput() {
    safeClearTimeout(debounceId);
    debounceId = safeSetTimeout(() => {
      runSearch(searchInput.value);
    }, SEARCH_DEBOUNCE_MS);
  }

  function openDialog() {
    if (dialog.open) return;
    try {
      dialog.showModal();
    } catch {
      return;
    }
    chip.setAttribute("aria-expanded", "true");
    resetSearchUI();
    searchInput.focus();
  }

  function closeDialog() {
    if (!dialog.open) return;
    dialog.close();
  }

  function handleDialogClose() {
    chip.setAttribute("aria-expanded", "false");
    resetSearchUI();
    setStatus("");
  }

  function handleChipClick() {
    openDialog();
  }

  function handleClearClick() {
    clearSavedLocation();
    applyToChip(null);
    setClearVisible(false);
    latInput.value = "";
    lonInput.value = "";
    setStatus("Saved location cleared — search your city or enter coordinates.");
    announce("Saved observer location cleared.");
    dispatchLocationChange(null);
  }

  function resolveInitialLocation() {
    const deniedCopy = "Location needed to show your sky — search your city below.";
    const openWithCopy = () => {
      openDialog();
      setStatus(deniedCopy);
    };
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      openWithCopy();
      return;
    }
    const permissions = typeof navigator.permissions?.query === "function" ? navigator.permissions : null;
    if (!permissions) {
      promptBrowserPosition(openWithCopy);
      return;
    }
    permissions
      .query({ name: "geolocation" })
      .then((status) => {
        if (status.state === "denied") openWithCopy();
        else promptBrowserPosition(openWithCopy);
      })
      .catch(() => promptBrowserPosition(openWithCopy));
  }

  function promptBrowserPosition(onFailure) {
    requestBrowserPosition()
      .then(({ lat, lon }) => {
        const clean = persistAndApply({
          lat,
          lon,
          name: null,
          admin: null,
          country: null,
          elevation: null,
          timezone: null,
          source: "browser"
        });
        announce(`Observer location set from your device: ${formatCoordinateLabel(clean.lat, clean.lon)}.`);
      })
      .catch(onFailure);
  }

  if (typeof doc.addEventListener === "function") {
    doc.addEventListener("click", handleDocumentClick);
    doc.addEventListener("focusin", handleFocusIn);
  }
  chip.addEventListener("click", handleChipClick);
  dialog.addEventListener("close", handleDialogClose);
  form.addEventListener("submit", handleFormSubmit);
  searchInput.addEventListener("input", handleSearchInput);
  searchInput.addEventListener("keydown", handleSearchKeydown);
  clearBtn?.addEventListener("click", handleClearClick);

  function destroy() {
    safeClearTimeout(debounceId);
    debounceId = null;
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    if (typeof doc.removeEventListener === "function") {
      doc.removeEventListener("click", handleDocumentClick);
      doc.removeEventListener("focusin", handleFocusIn);
    }
    chip.removeEventListener("click", handleChipClick);
    dialog.removeEventListener("close", handleDialogClose);
    form.removeEventListener("submit", handleFormSubmit);
    searchInput.removeEventListener("input", handleSearchInput);
    searchInput.removeEventListener("keydown", handleSearchKeydown);
    clearBtn?.removeEventListener("click", handleClearClick);
  }

  const stored = loadStoredLocation();
  chip.disabled = false;
  if (stored) {
    applyToChip(stored);
    latInput.value = stored.lat.toFixed(4);
    lonInput.value = stored.lon.toFixed(4);
    setClearVisible(true);
  } else {
    resolveInitialLocation();
  }

  return {
    openDialog,
    closeDialog,
    getResults: () => results.slice(),
    getActiveIndex: () => activeIndex,
    destroy
  };
}

if (typeof document !== "undefined" && document.getElementById("location-dialog")) {
  initLocationUI();
}
