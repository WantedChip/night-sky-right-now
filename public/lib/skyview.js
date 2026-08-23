import {
  CombineRotation,
  MakeTime,
  Rotation_EQD_HOR,
  Rotation_EQJ_EQD
} from "./vendor/astronomy-engine.js";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const FULL_TURN_DEG = 360;
const HALF_TURN_DEG = 180;
const QUARTER_TURN_DEG = 90;
const MAX_DEVICE_PIXEL_RATIO = 3;
const HORIZON_MARGIN_RATIO = 0.115;
const MIN_HORIZON_MARGIN_PX = 26;
const MAX_HORIZON_MARGIN_PX = 48;
const ALTITUDE_RING_DEGREES = [30, 60];
const AZIMUTH_TICK_STEP_DEG = 30;
const CARDINAL_POINTS = [
  { label: "N", azimuth: 0, primary: true },
  { label: "NE", azimuth: 45, primary: false },
  { label: "E", azimuth: 90, primary: true },
  { label: "SE", azimuth: 135, primary: false },
  { label: "S", azimuth: 180, primary: true },
  { label: "SW", azimuth: 225, primary: false },
  { label: "W", azimuth: 270, primary: true },
  { label: "NW", azimuth: 315, primary: false }
];
const CATALOG_FIELDS = ["id", "name", "bayer", "ra", "dec", "mag"];
const CATALOG_RETRY_MS = 5000;
const STAR_FADE_START_ALT_DEG = 3;
const STAR_FADE_END_ALT_DEG = -0.75;
const HALO_MAGNITUDE_LIMIT = 2.2;
const FONT_TELEMETRY = '"JetBrains Mono", ui-monospace, Consolas, monospace';
const FONT_BODY = '"General Sans", ui-sans-serif, system-ui, sans-serif';

export function normalizeBearing(degrees) {
  const value = Number(degrees);
  if (!Number.isFinite(value)) return 0;
  const wrapped = value % FULL_TURN_DEG;
  return wrapped < 0 ? wrapped + FULL_TURN_DEG : wrapped;
}

export function projectHorizontal(azimuthDeg, altitudeDeg, centerX, centerY, radius, headingDeg = 0) {
  const zenithDistance = QUARTER_TURN_DEG - altitudeDeg;
  const ringRadius = radius * (zenithDistance / QUARTER_TURN_DEG);
  const screenAngle = (azimuthDeg - headingDeg) * DEG2RAD;
  return {
    x: centerX + ringRadius * Math.sin(screenAngle),
    y: centerY - ringRadius * Math.cos(screenAngle)
  };
}

export function starRadius(visualMagnitude) {
  if (!Number.isFinite(visualMagnitude)) return 1;
  return Math.max(1, 3.5 - 0.5 * visualMagnitude);
}

export function starAlpha(visualMagnitude) {
  if (!Number.isFinite(visualMagnitude)) return 0.22;
  return Math.min(1, Math.max(0.22, 1.15 - 0.16 * visualMagnitude));
}

function rotateEquatorialToHorizontal(matrix, raDeg, decDeg) {
  const raRad = raDeg * DEG2RAD;
  const decRad = decDeg * DEG2RAD;
  const cosDec = Math.cos(decRad);
  const vx = cosDec * Math.cos(raRad);
  const vy = cosDec * Math.sin(raRad);
  const vz = Math.sin(decRad);
  const hx = matrix[0][0] * vx + matrix[1][0] * vy + matrix[2][0] * vz;
  const hy = matrix[0][1] * vx + matrix[1][1] * vy + matrix[2][1] * vz;
  const hz = matrix[0][2] * vx + matrix[1][2] * vy + matrix[2][2] * vz;
  let azimuth = Math.atan2(-hy, hx) * RAD2DEG;
  if (azimuth < 0) azimuth += FULL_TURN_DEG;
  return { azimuth, altitude: Math.asin(Math.max(-1, Math.min(1, hz))) * RAD2DEG };
}

export function equatorialToHorizontal(raDeg, decDeg, date, observer) {
  const time = MakeTime(date instanceof Date ? date : new Date(date));
  const combined = CombineRotation(Rotation_EQJ_EQD(time), Rotation_EQD_HOR(time, observer));
  return rotateEquatorialToHorizontal(combined.rot, raDeg, decDeg);
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function parseHexColor(hex, fallback) {
  const raw = String(hex || "").trim();
  const match = /^#([0-9a-f]{6})$/i.exec(raw) || /^#([0-9a-f]{3})$/i.exec(raw);
  if (!match) return fallback;
  const digits = match[1];
  const full = digits.length === 3
    ? digits.split("").map((ch) => ch + ch).join("")
    : digits;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}

function rgba(components, alpha) {
  return `rgba(${components[0]}, ${components[1]}, ${components[2]}, ${alpha})`;
}

function validateCatalogPayload(payload) {
  if (!payload || !Array.isArray(payload.fields) || !Array.isArray(payload.stars)) {
    throw new TypeError("Star catalog payload is missing fields/stars arrays.");
  }
  if (payload.fields.join(",") !== CATALOG_FIELDS.join(",")) {
    throw new TypeError(`Unexpected star catalog field order: ${payload.fields.join(",")}`);
  }
  return payload.stars.length;
}

function parseCatalog(payload) {
  const count = validateCatalogPayload(payload);
  const rows = payload.stars;
  const catalog = {
    count,
    ids: new Int32Array(count),
    names: new Array(count),
    bayers: new Array(count),
    rightAscensions: new Float64Array(count),
    declinations: new Float64Array(count),
    magnitudes: new Float32Array(count),
    azimuths: new Float32Array(count),
    altitudes: new Float32Array(count)
  };
  for (let i = 0; i < count; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== CATALOG_FIELDS.length) {
      throw new TypeError(`Star catalog row ${i} is malformed.`);
    }
    catalog.ids[i] = row[0] | 0;
    catalog.names[i] = typeof row[1] === "string" ? row[1] : "";
    catalog.bayers[i] = typeof row[2] === "string" ? row[2] : "";
    catalog.rightAscensions[i] = Number(row[3]);
    catalog.declinations[i] = Number(row[4]);
    catalog.magnitudes[i] = Number(row[5]);
  }
  return catalog;
}

function readPalette(doc, win) {
  const style = doc.body ? win.getComputedStyle(doc.body) : null;
  const token = (name, fallback) => {
    const value = style ? style.getPropertyValue(name).trim() : "";
    return value || fallback;
  };
  return {
    void: token("--color-bg-void", "#080a10"),
    card: token("--color-surface-card", "#10141e"),
    borderSubtle: token("--color-border-subtle", "#1f2637"),
    borderDefault: token("--color-border-default", "#2a334a"),
    textPrimary: token("--color-text-primary", "#f1f5f9"),
    textSecondary: token("--color-text-secondary", "#cbd5e1"),
    textMuted: token("--color-text-muted", "#94a3b8"),
    textFaint: token("--color-text-faint", "#64748b"),
    gold: token("--color-celestial-gold", "#f3c969")
  };
}

function fillCircle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

export function createSkyView(canvas) {
  if (!canvas || typeof canvas.getContext !== "function") {
    throw new TypeError("createSkyView requires an HTMLCanvasElement.");
  }
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  const ctx = canvas.getContext("2d");

  const state = {
    destroyed: false,
    dirty: true,
    frameId: null,
    observer: null,
    timeMs: Date.now(),
    headingDeg: 0,
    astroDirty: true,
    catalog: null,
    catalogStatus: "idle",
    lastCatalogAttemptMs: 0
  };

  const layout = {
    cssWidth: 0,
    cssHeight: 0,
    pixelRatio: 1,
    centerX: 0,
    centerY: 0,
    radius: 0,
    laidOut: false
  };

  const pointer = { active: false, pointerId: -1, lastX: 0 };
  const scratch = { x: new Float32Array(0), y: new Float32Array(0), magnitude: new Float32Array(0), altitude: new Float32Array(0) };
  let resizeObserver = null;
  let themeObserver = null;

  function acquireScratch(count) {
    if (scratch.x.length < count) {
      scratch.x = new Float32Array(count);
      scratch.y = new Float32Array(count);
      scratch.magnitude = new Float32Array(count);
      scratch.altitude = new Float32Array(count);
    }
    return scratch;
  }

  function markDirty() {
    if (state.destroyed) return;
    state.dirty = true;
    scheduleFrame();
  }

  function scheduleFrame() {
    if (state.destroyed || state.frameId !== null) return;
    state.frameId = win.requestAnimationFrame(onFrame);
  }

  function onFrame() {
    state.frameId = null;
    if (state.destroyed || !state.dirty) return;
    state.dirty = false;
    render();
  }

  function ensureCatalog() {
    if (state.catalogStatus === "ready" || state.catalogStatus === "loading") return;
    const now = Date.now();
    if (state.lastCatalogAttemptMs && now - state.lastCatalogAttemptMs < CATALOG_RETRY_MS) return;
    state.lastCatalogAttemptMs = now;
    state.catalogStatus = "loading";
    markDirty();
    fetch(new URL("../data/stars.json", import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error(`Star catalog HTTP ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        state.catalog = parseCatalog(payload);
        state.catalogStatus = "ready";
        state.astroDirty = true;
        markDirty();
      })
      .catch(() => {
        state.catalogStatus = "error";
        markDirty();
      });
  }

  function recomputeAstro() {
    const catalog = state.catalog;
    if (!catalog || !state.observer) return;
    const time = MakeTime(new Date(state.timeMs));
    const combined = CombineRotation(
      Rotation_EQJ_EQD(time),
      Rotation_EQD_HOR(time, state.observer)
    ).rot;
    const { rightAscensions, declinations, azimuths, altitudes } = catalog;
    for (let i = 0; i < catalog.count; i++) {
      const horizontal = rotateEquatorialToHorizontal(
        combined,
        rightAscensions[i],
        declinations[i]
      );
      azimuths[i] = horizontal.azimuth;
      altitudes[i] = horizontal.altitude;
    }
    state.astroDirty = false;
  }

  function syncSize() {
    if (state.destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const pixelRatio = clamp(win.devicePixelRatio || 1, 1, MAX_DEVICE_PIXEL_RATIO);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    const backingWidth = Math.max(1, Math.round(width * pixelRatio));
    const backingHeight = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }
    layout.cssWidth = width;
    layout.cssHeight = height;
    layout.pixelRatio = pixelRatio;
    markDirty();
  }

  function resolveLayout(palette) {
    const centerX = layout.cssWidth / 2;
    const centerY = layout.cssHeight / 2;
    const margin = clamp(
      Math.min(layout.cssWidth, layout.cssHeight) * HORIZON_MARGIN_RATIO,
      MIN_HORIZON_MARGIN_PX,
      MAX_HORIZON_MARGIN_PX
    );
    const rawRadius = Math.min(layout.cssWidth, layout.cssHeight) / 2 - margin;
    layout.centerX = centerX;
    layout.centerY = centerY;
    layout.radius = Math.max(rawRadius, 8);
    layout.laidOut = rawRadius > 8;
    return { cx: centerX, cy: centerY, radius: layout.radius, margin, palette };
  }

  function drawBackdrop(view) {
    const { cx, cy, radius, palette } = view;
    const voidRgb = parseHexColor(palette.void, [8, 10, 16]);
    const cardRgb = parseHexColor(palette.card, [16, 20, 30]);
    const gradient = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius);
    gradient.addColorStop(0, rgba(cardRgb, 0.92));
    gradient.addColorStop(0.65, rgba(voidRgb, 0.96));
    gradient.addColorStop(1, rgba(voidRgb, 1));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  function clipToHorizon(view, draw) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(view.cx, view.cy, view.radius, 0, Math.PI * 2);
    ctx.clip();
    draw();
    ctx.restore();
  }

  function drawAltitudeRings(view) {
    const { cx, cy, radius, palette } = view;
    ctx.strokeStyle = palette.borderSubtle;
    ctx.lineWidth = 1;
    for (const altitude of ALTITUDE_RING_DEGREES) {
      const ringRadius = radius * ((QUARTER_TURN_DEG - altitude) / QUARTER_TURN_DEG);
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawZenithMarker(view) {
    const { cx, cy, palette } = view;
    ctx.strokeStyle = palette.textFaint;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy);
    ctx.lineTo(cx + 6, cy);
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx, cy + 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawAzimuthTicks(view) {
    const { cx, cy, radius, palette } = view;
    for (let azimuth = 0; azimuth < FULL_TURN_DEG; azimuth += AZIMUTH_TICK_STEP_DEG) {
      const screenAngle = (azimuth - state.headingDeg) * DEG2RAD;
      const sinAngle = Math.sin(screenAngle);
      const cosAngle = -Math.cos(screenAngle);
      const primary = azimuth % 90 === 0;
      const tickLength = primary ? 14 : 8;
      const inner = radius - tickLength;
      ctx.strokeStyle = primary ? palette.textMuted : palette.textFaint;
      ctx.globalAlpha = primary ? 0.95 : 0.7;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + inner * sinAngle, cy + inner * cosAngle);
      ctx.lineTo(cx + radius * sinAngle, cy + radius * cosAngle);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawStars(view) {
    const catalog = state.catalog;
    if (!catalog || !state.observer) return;
    if (state.astroDirty) recomputeAstro();
    const { cx, cy, radius, palette } = view;
    const { azimuths, altitudes, magnitudes } = catalog;
    const scratch = acquireScratch(catalog.count);
    let visible = 0;
    for (let i = 0; i < catalog.count; i++) {
      const altitude = altitudes[i];
      if (altitude < STAR_FADE_END_ALT_DEG) continue;
      const point = projectHorizontal(azimuths[i], altitude, cx, cy, radius, state.headingDeg);
      const dx = point.x - cx;
      const dy = point.y - cy;
      if (dx * dx + dy * dy > (radius + 2) * (radius + 2)) continue;
      scratch.x[visible] = point.x;
      scratch.y[visible] = point.y;
      scratch.magnitude[visible] = magnitudes[i];
      scratch.altitude[visible] = altitude;
      visible++;
    }
    ctx.fillStyle = palette.gold;
    for (let i = 0; i < visible; i++) {
      if (scratch.magnitude[i] >= HALO_MAGNITUDE_LIMIT) continue;
      ctx.globalAlpha = 0.15;
      fillCircle(ctx, scratch.x[i], scratch.y[i], starRadius(scratch.magnitude[i]) * 3.1);
    }
    ctx.fillStyle = palette.textPrimary;
    for (let i = 0; i < visible; i++) {
      const fadeSpan = STAR_FADE_START_ALT_DEG - STAR_FADE_END_ALT_DEG;
      const fade = clamp((scratch.altitude[i] - STAR_FADE_END_ALT_DEG) / fadeSpan, 0, 1);
      ctx.globalAlpha = starAlpha(scratch.magnitude[i]) * (0.55 + 0.45 * fade);
      fillCircle(ctx, scratch.x[i], scratch.y[i], starRadius(scratch.magnitude[i]));
    }
    ctx.globalAlpha = 1;
  }

  function drawSkyContent(view) {
    clipToHorizon(view, () => {
      drawBackdrop(view);
      drawAltitudeRings(view);
      drawZenithMarker(view);
      drawStars(view);
      drawAzimuthTicks(view);
    });
  }

  function drawHorizonRing(view) {
    const { cx, cy, radius, palette } = view;
    ctx.strokeStyle = palette.borderDefault;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawCardinalLabels(view) {
    const { cx, cy, radius, palette } = view;
    const gap = Math.min(view.margin - 6, 20);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const cardinal of CARDINAL_POINTS) {
      const screenAngle = (cardinal.azimuth - state.headingDeg) * DEG2RAD;
      const x = cx + (radius + gap) * Math.sin(screenAngle);
      const y = cy - (radius + gap) * Math.cos(screenAngle);
      if (cardinal.primary) {
        ctx.font = `600 13px ${FONT_TELEMETRY}`;
        ctx.fillStyle = cardinal.azimuth === 0 ? palette.gold : palette.textSecondary;
      } else {
        ctx.font = `500 10px ${FONT_TELEMETRY}`;
        ctx.fillStyle = palette.textMuted;
        ctx.globalAlpha = 0.85;
      }
      ctx.fillText(cardinal.label, x, y);
      ctx.globalAlpha = 1;
    }
  }

  function drawHint(text, subText, palette, cx, cy) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (subText) {
      ctx.font = `600 11px ${FONT_TELEMETRY}`;
      ctx.fillStyle = palette.textFaint;
      ctx.fillText(subText, cx, cy - 11);
    }
    if (text) {
      ctx.font = `400 13px ${FONT_BODY}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(text, cx, subText ? cy + 11 : cy);
    }
  }

  function drawStatusHint(view) {
    if (!state.observer) {
      drawHint("Set your location to plot tonight's sky.", "[ AWAITING OBSERVER ]", view.palette, view.cx, view.cy);
      return;
    }
    if (state.catalogStatus === "loading") {
      drawHint(null, "[ LOADING STARFIELD ]", view.palette, view.cx, view.cy);
    } else if (state.catalogStatus === "error") {
      drawHint(null, "[ STAR CATALOG UNAVAILABLE ]", view.palette, view.cx, view.cy);
    }
  }

  function render() {
    if (layout.cssWidth <= 0 || layout.cssHeight <= 0) return false;
    const palette = readPalette(doc, win);
    const view = resolveLayout(palette);
    ctx.setTransform(layout.pixelRatio, 0, 0, layout.pixelRatio, 0, 0);
    ctx.clearRect(0, 0, layout.cssWidth, layout.cssHeight);
    drawSkyContent(view);
    drawHorizonRing(view);
    drawCardinalLabels(view);
    drawStatusHint(view);
    return true;
  }

  function handlePointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointer.active = true;
    pointer.pointerId = event.pointerId;
    pointer.lastX = event.clientX;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
    }
    canvas.classList.add("is-panning");
  }

  function handlePointerMove(event) {
    if (!pointer.active || event.pointerId !== pointer.pointerId) return;
    const deltaX = event.clientX - pointer.lastX;
    pointer.lastX = event.clientX;
    if (deltaX === 0 || layout.cssWidth <= 0) return;
    const degreesPerPixel = HALF_TURN_DEG / Math.max(layout.cssWidth, 320);
    state.headingDeg = normalizeBearing(state.headingDeg - deltaX * degreesPerPixel);
    markDirty();
  }

  function handlePointerEnd(event) {
    if (!pointer.active || event.pointerId !== pointer.pointerId) return;
    pointer.active = false;
    pointer.pointerId = -1;
    canvas.classList.remove("is-panning");
    if (canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  }

  function setObserver(observer) {
    if (state.observer === observer) return;
    state.observer = observer || null;
    state.astroDirty = true;
    if (state.observer) ensureCatalog();
    markDirty();
  }

  function setTime(value) {
    const ms = value instanceof Date ? value.getTime() : Number(value);
    if (!Number.isFinite(ms)) return;
    if (ms === state.timeMs) return;
    state.timeMs = ms;
    state.astroDirty = true;
    ensureCatalog();
    markDirty();
  }

  function setHeading(degrees) {
    const heading = normalizeBearing(degrees);
    if (heading === state.headingDeg) return;
    state.headingDeg = heading;
    markDirty();
  }

  function getHeading() {
    return state.headingDeg;
  }

  function project(azimuthDeg, altitudeDeg) {
    if (!layout.laidOut) return null;
    return projectHorizontal(
      azimuthDeg,
      altitudeDeg,
      layout.centerX,
      layout.centerY,
      layout.radius,
      state.headingDeg
    );
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    if (state.frameId !== null) {
      win.cancelAnimationFrame(state.frameId);
      state.frameId = null;
    }
    if (resizeObserver) resizeObserver.disconnect();
    if (themeObserver) themeObserver.disconnect();
    win.removeEventListener("resize", onWindowResize);
    canvas.removeEventListener("pointerdown", handlePointerDown);
    canvas.removeEventListener("pointermove", handlePointerMove);
    canvas.removeEventListener("pointerup", handlePointerEnd);
    canvas.removeEventListener("pointercancel", handlePointerEnd);
    canvas.removeEventListener("lostpointercapture", handlePointerEnd);
  }

  function onWindowResize() {
    syncSize();
  }

  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerEnd);
  canvas.addEventListener("pointercancel", handlePointerEnd);
  canvas.addEventListener("lostpointercapture", handlePointerEnd);
  win.addEventListener("resize", onWindowResize);

  if (typeof win.ResizeObserver === "function") {
    resizeObserver = new win.ResizeObserver(syncSize);
    resizeObserver.observe(canvas.parentElement || canvas);
  }
  if (typeof win.MutationObserver === "function" && doc.body) {
    themeObserver = new win.MutationObserver(markDirty);
    themeObserver.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  }
  if (doc.fonts && typeof doc.fonts.ready === "object" && doc.fonts.ready.then) {
    doc.fonts.ready.then(markDirty);
  }

  syncSize();
  ensureCatalog();

  return {
    setObserver,
    setTime,
    setHeading,
    getHeading,
    project,
    markDirty,
    destroy
  };
}
