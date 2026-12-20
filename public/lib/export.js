function escapeIcsText(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatIcsUtc(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

export function buildIcsCalendarEvent({
  title,
  description = "",
  startDate,
  endDate = null,
  location = "",
  uid = null
} = {}) {
  const start = startDate instanceof Date ? startDate : new Date(startDate);
  const startStamp = formatIcsUtc(start);
  if (!startStamp) throw new TypeError("buildIcsCalendarEvent requires a valid startDate.");
  const end =
    endDate instanceof Date && Number.isFinite(endDate.getTime())
      ? endDate
      : new Date(start.getTime() + 30 * 60000);
  const endStamp = formatIcsUtc(end);
  const eventUid = uid || `nightsky-${start.getTime()}@nightsky.local`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Night Sky Right Now//Astronomical Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(eventUid)}`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${startStamp}`,
    `DTEND:${endStamp}`,
    `SUMMARY:${escapeIcsText(title || "Astronomical Event")}`
  ];
  if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  if (location) lines.push(`LOCATION:${escapeIcsText(location)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

export function downloadIcsFile(filename, icsText, doc = null) {
  const targetDoc = doc || (typeof document !== "undefined" ? document : null);
  if (!targetDoc || typeof Blob === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) {
    return false;
  }
  const safeName = String(filename || "night-sky-event.ics").replace(/[^a-zA-Z0-9._-]/g, "-");
  const blob = new Blob([icsText], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = targetDoc.createElement("a");
  link.href = url;
  link.download = safeName.endsWith(".ics") ? safeName : `${safeName}.ics`;
  link.style.display = "none";
  if (targetDoc.body && typeof targetDoc.body.appendChild === "function") {
    targetDoc.body.appendChild(link);
  }
  link.click();
  if (link.parentNode && typeof link.parentNode.removeChild === "function") {
    link.parentNode.removeChild(link);
  }
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
    }
  }, 1000);
  return true;
}

export function buildShareUrl({
  baseUrl,
  lat = null,
  lon = null,
  timeMs = null,
  target = null,
  scotopic = false
} = {}) {
  const url = new URL(baseUrl);
  url.search = "";
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
    url.searchParams.set("lat", lat.toFixed(4));
    url.searchParams.set("lon", lon.toFixed(4));
  }
  if (Number.isFinite(timeMs)) {
    url.searchParams.set("t", String(Math.round(timeMs)));
  }
  if (typeof target === "string" && target.trim()) {
    url.searchParams.set("target", target.trim().slice(0, 48));
  }
  if (scotopic) {
    url.searchParams.set("scotopic", "1");
  }
  return url.toString();
}

export function parseShareParams(search) {
  if (typeof search !== "string" || !search) return null;
  const params = new URLSearchParams(search);
  const latRaw = params.get("lat");
  const lonRaw = params.get("lon");
  const lat = latRaw !== null && latRaw.trim() !== "" ? Number(latRaw) : NaN;
  const lon = lonRaw !== null && lonRaw.trim() !== "" ? Number(lonRaw) : NaN;
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  const tRaw = params.get("t");
  const timeMs = tRaw !== null && tRaw.trim() !== "" ? Number(tRaw) : NaN;
  const hasTime = Number.isFinite(timeMs) && timeMs > 0;
  const target = params.get("target") ? params.get("target").trim().slice(0, 48) : null;
  const scotopic = params.get("scotopic") === "1";
  if (!hasCoords && !hasTime && !target && !scotopic) return null;
  return {
    lat: hasCoords ? lat : null,
    lon: hasCoords ? lon : null,
    timeMs: hasTime ? timeMs : null,
    target,
    scotopic
  };
}

export function createWakeLockController(doc, win) {
  const nav = win && win.navigator ? win.navigator : null;
  const supported = Boolean(nav && nav.wakeLock && typeof nav.wakeLock.request === "function");
  let sentinel = null;
  let desired = false;
  let destroyed = false;

  async function acquire() {
    if (!supported || destroyed) return false;
    try {
      sentinel = await nav.wakeLock.request("screen");
      if (sentinel && typeof sentinel.addEventListener === "function") {
        sentinel.addEventListener("release", () => {
          sentinel = null;
        });
      }
      return true;
    } catch {
      sentinel = null;
      return false;
    }
  }

  async function release() {
    desired = false;
    const current = sentinel;
    sentinel = null;
    if (current && typeof current.release === "function") {
      try {
        await current.release();
      } catch {
      }
    }
  }

  async function toggle() {
    if (desired) {
      await release();
      return { active: false, supported };
    }
    desired = true;
    const ok = await acquire();
    if (!ok) desired = false;
    return { active: ok, supported };
  }

  function onVisibilityChange() {
    if (desired && doc && doc.visibilityState === "visible" && !sentinel) {
      acquire();
    }
  }

  if (doc && typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", onVisibilityChange);
  }

  return {
    isSupported: () => supported,
    isActive: () => Boolean(sentinel && desired),
    toggle,
    release,
    destroy() {
      destroyed = true;
      release();
      if (doc && typeof doc.removeEventListener === "function") {
        doc.removeEventListener("visibilitychange", onVisibilityChange);
      }
    }
  };
}
