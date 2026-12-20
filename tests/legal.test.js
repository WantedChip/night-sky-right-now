import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  clearAllSavedData,
  initClearDataButton,
  CLEAR_DATA_BUTTON_ID
} from "../public/app.js";
import {
  OPTIONAL_ASSETS,
  REQUIRED_ASSETS,
  classifyRequest,
  serveCacheFirst,
  precacheStaticAssets
} from "../public/sw.js";

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(rootDir, "public");

const privacyHtml = fs.readFileSync(path.join(publicDir, "privacy.html"), "utf-8");
const termsHtml = fs.readFileSync(path.join(publicDir, "terms.html"), "utf-8");
const indexHtml = fs.readFileSync(path.join(publicDir, "index.html"), "utf-8");
const stylesCss = fs.readFileSync(path.join(publicDir, "styles.css"), "utf-8");
const appSource = fs.readFileSync(path.join(publicDir, "app.js"), "utf-8");

test("privacy.html exists, is valid semantic HTML5 and matches dark observatory design tokens", () => {
  assert.match(privacyHtml, /<!DOCTYPE html>/i);
  assert.match(privacyHtml, /<html lang="en" data-theme="dark">/);
  assert.match(privacyHtml, /<meta name="color-scheme" content="dark">/);
  assert.match(privacyHtml, /<meta name="theme-color" content="#080A10">/);
  assert.match(privacyHtml, /<link rel="stylesheet" href="\.\/styles\.css">/);
  assert.match(privacyHtml, /<link rel="manifest" href="\.\/manifest\.json">/);
  assert.match(privacyHtml, /<a class="skip-link" href="#main-content">/);
  assert.match(privacyHtml, /<main id="main-content" class="container legal-layout">/);
});

test("privacy.html preloads self-hosted fonts without external CDNs", () => {
  assert.match(privacyHtml, /<link rel="preload" as="font" type="font\/woff2" href="\.\/fonts\/cabinet-grotesk-700\.woff2"/);
  assert.match(privacyHtml, /<link rel="preload" as="font" type="font\/woff2" href="\.\/fonts\/general-sans-400\.woff2"/);
  assert.match(privacyHtml, /<link rel="preload" as="font" type="font\/woff2" href="\.\/fonts\/jetbrains-mono-variable\.woff2"/);
  assert.ok(!privacyHtml.includes("fonts.googleapis.com"), "must not reference google fonts CDN");
  assert.ok(!privacyHtml.includes("api.fontshare.com"), "must not reference fontshare CDN");
  assert.ok(!privacyHtml.includes("unpkg.com"), "must not reference unpkg CDN");
  assert.ok(!privacyHtml.includes("cdnjs.cloudflare.com"), "must not reference cdnjs");
});

test("privacy.html discloses data controller, zero-backend architecture and contact details", () => {
  assert.match(privacyHtml, /WantedChip/i, "maintainer identity must be disclosed");
  assert.match(privacyHtml, /privacy@nightsky\.app/, "data inquiry email must be disclosed");
  assert.match(privacyHtml, /Privacy-by-Design|privacy by design/i);
  assert.match(privacyHtml, /No Backend Databases|zero backend databases/i);
  assert.match(privacyHtml, /No User Accounts|zero user accounts/i);
  assert.match(privacyHtml, /astronomy-engine\.js/);
  assert.match(privacyHtml, /satellite\.js/);
});

test("privacy.html comprehensively inventories all localStorage keys", () => {
  const mandatedKeys = [
    "nightsky_coords",
    "nightsky_settings",
    "nightsky_scotopic",
    "nightsky_weather_data",
    "nightsky_aurora_data",
    "nightsky_tle_"
  ];
  for (const key of mandatedKeys) {
    assert.ok(privacyHtml.includes(key), `privacy.html must disclose storage key ${key}`);
  }
});

test("privacy.html transparently discloses all outbound public third-party APIs", () => {
  assert.match(privacyHtml, /Open-Meteo/);
  assert.match(privacyHtml, /api\.open-meteo\.com/);
  assert.match(privacyHtml, /NOAA/);
  assert.match(privacyHtml, /services\.swpc\.noaa\.gov/);
  assert.match(privacyHtml, /CelesTrak/);
  assert.match(privacyHtml, /celestrak\.org/);
  assert.match(privacyHtml, /Open Notify|WhereTheISS/);
  assert.match(privacyHtml, /Cloudflare/);
});

test("privacy.html confirms 100% self-hosted assets under LG München I compliance", () => {
  assert.match(privacyHtml, /LG M[üu]nchen I/);
  assert.match(privacyHtml, /3 O 17493\/20/);
  assert.match(privacyHtml, /Cabinet Grotesk/);
  assert.match(privacyHtml, /General Sans/);
  assert.match(privacyHtml, /JetBrains Mono/);
});

test("privacy.html outlines GDPR Art. 6 legal bases, ePrivacy exemption and user erasure rights", () => {
  assert.match(privacyHtml, /6\(1\)\(a\)/, "Art. 6(1)(a) consent basis for optional geolocation/sensors");
  assert.match(privacyHtml, /6\(1\)\(b\)/, "Art. 6(1)(b) performance of requested service");
  assert.match(privacyHtml, /6\(1\)\(f\)/, "Art. 6(1)(f) legitimate interests for edge routing");
  assert.match(privacyHtml, /ePrivacy|PECR/, "ePrivacy functional storage exemption");
  assert.match(privacyHtml, /Art\. 17|Right to Erasure/i, "GDPR Art. 17 erasure right");
  assert.match(privacyHtml, /Clear Saved Data/, "self-service clear data action");
  assert.match(privacyHtml, /COPPA|Art\. 8/, "children privacy statement");
});

test("terms.html exists, is valid semantic HTML5 and matches dark observatory design tokens", () => {
  assert.match(termsHtml, /<!DOCTYPE html>/i);
  assert.match(termsHtml, /<html lang="en" data-theme="dark">/);
  assert.match(termsHtml, /<meta name="color-scheme" content="dark">/);
  assert.match(termsHtml, /<meta name="theme-color" content="#080A10">/);
  assert.match(termsHtml, /<link rel="stylesheet" href="\.\/styles\.css">/);
  assert.match(termsHtml, /<link rel="manifest" href="\.\/manifest\.json">/);
  assert.match(termsHtml, /<a class="skip-link" href="#main-content">/);
  assert.match(termsHtml, /<main id="main-content" class="container legal-layout">/);
});

test("terms.html preloads self-hosted fonts without external CDNs", () => {
  assert.match(termsHtml, /<link rel="preload" as="font" type="font\/woff2" href="\.\/fonts\/cabinet-grotesk-700\.woff2"/);
  assert.match(termsHtml, /<link rel="preload" as="font" type="font\/woff2" href="\.\/fonts\/general-sans-400\.woff2"/);
  assert.match(termsHtml, /<link rel="preload" as="font" type="font\/woff2" href="\.\/fonts\/jetbrains-mono-variable\.woff2"/);
  assert.ok(!termsHtml.includes("fonts.googleapis.com"), "must not reference google fonts CDN");
  assert.ok(!termsHtml.includes("api.fontshare.com"), "must not reference fontshare CDN");
  assert.ok(!termsHtml.includes("unpkg.com"), "must not reference unpkg CDN");
});

test("terms.html features recreational/educational disclaimer and critical navigation prohibition", () => {
  assert.match(termsHtml, /recreational|amateur/i);
  assert.match(termsHtml, /educational/i);
  assert.match(termsHtml, /maritime/i, "must prohibit maritime navigation");
  assert.match(termsHtml, /aviation|aeronautical/i, "must prohibit aviation navigation");
  assert.match(termsHtml, /life-critical|emergency/i, "must prohibit life-critical positioning");
});

test("terms.html acknowledges MIT license and third-party scientific data credits", () => {
  assert.match(termsHtml, /MIT License/i);
  assert.match(termsHtml, /WantedChip/i);
  assert.match(termsHtml, /Open-Meteo/);
  assert.match(termsHtml, /CC BY 4\.0/);
  assert.match(termsHtml, /NOAA/);
  assert.match(termsHtml, /Public Domain|17 U\.S\.C\. § 105/);
  assert.match(termsHtml, /CelesTrak/);
  assert.match(termsHtml, /Dr\. T\.S\. Kelso|Kelso/);
  assert.match(termsHtml, /Yale Bright Star Catalog|BSC5/);
  assert.match(termsHtml, /Open Notify/);
  assert.match(termsHtml, /Astronomy Engine/);
  assert.match(termsHtml, /satellite\.js/);
});

test("terms.html contains standard AS IS warranty and limitation of liability clauses", () => {
  assert.match(termsHtml, /AS IS/);
  assert.match(termsHtml, /LIMITATION OF LIABILITY|Limitation of Liability/i);
  assert.match(termsHtml, /DISCLAIMER OF WARRANTIES|Disclaimer of Warranties/i);
  assert.match(termsHtml, /6-hour TLE cache|caching/i, "must specify API etiquette and caching compliance");
});

test("index.html footer links privacy.html, terms.html and includes clear-data-btn", () => {
  assert.match(indexHtml, /<footer class="app-footer"/);
  assert.match(indexHtml, /href="\.\/privacy\.html"|href="\/privacy\.html"/, "footer must link Privacy Policy");
  assert.match(indexHtml, /href="\.\/terms\.html"|href="\/terms\.html"/, "footer must link Terms of Service");
  assert.match(indexHtml, /id="clear-data-btn"/, "footer must contain #clear-data-btn");
  assert.match(indexHtml, /Clear Saved Data/, "clear button must include human-readable label");
});

test("both legal pages link back to index.html and include scotopic and clear-data hooks", () => {
  const legalJs = fs.readFileSync(path.join(publicDir, "legal.js"), "utf-8");
  assert.match(legalJs, /initScotopicToggle/, "legal.js must initialize scotopic toggle");
  assert.match(legalJs, /initClearDataButton/, "legal.js must initialize clear data button");
  assert.ok(REQUIRED_ASSETS.includes("/legal.js"), "sw.js REQUIRED_ASSETS must include /legal.js");
  assert.ok(REQUIRED_ASSETS.includes("/scotopic-boot.js"), "sw.js REQUIRED_ASSETS must include /scotopic-boot.js");

  for (const [name, doc] of [["privacy.html", privacyHtml], ["terms.html", termsHtml]]) {
    assert.match(doc, /href="\.\/index\.html"|href="\/"/, `${name} must link back to main sky chart`);
    assert.match(doc, /id="scotopic-toggle"/, `${name} must provide scotopic toggle`);
    assert.match(doc, /id="clear-data-btn"/, `${name} must provide clear data button in footer`);
    assert.match(doc, /<script src="\.\/scotopic-boot\.js"><\/script>/, `${name} must load CSP-safe scotopic boot script`);
    assert.match(doc, /<script type="module" src="\.\/legal\.js"><\/script>/, `${name} must load CSP-safe external legal.js`);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(doc), `${name} must not contain inline scripts blocked by CSP script-src 'self'`);
  }
  assert.ok(!termsHtml.includes("$V_{\\text{mag}}"), "terms.html must not contain raw LaTeX markup");
});

test("styles.css provides styles for legal layout, notices, tables, and footer clear button", () => {
  assert.match(stylesCss, /\.legal-layout/);
  assert.match(stylesCss, /\.legal-title/);
  assert.match(stylesCss, /\.legal-notice/);
  assert.match(stylesCss, /\.legal-table/);
  assert.match(stylesCss, /\.footer-clear-btn/);
  assert.match(stylesCss, /\.footer-actions-group/);
});

test("clearAllSavedData wipes localStorage and handles storage errors gracefully", () => {
  const store = new Map([
    ["nightsky_coords", JSON.stringify({ lat: 48.13, lon: 11.57 })],
    ["nightsky_settings", JSON.stringify({ asterisms: true })],
    ["nightsky_scotopic", "true"],
    ["nightsky_weather_data", "cached-data"],
    ["nightsky_aurora_data", "aurora-data"],
    ["nightsky_tle_25544", "tle-data"],
    ["custom_key", "custom-value"]
  ]);

  const mockStorage = {
    getItem(k) { return store.get(k) ?? null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };

  let reloaded = false;
  const mockWin = {
    location: {
      reload() { reloaded = true; }
    }
  };

  clearAllSavedData(mockStorage, mockWin);
  assert.equal(store.size, 0, "storage must be completely wiped");
  assert.equal(reloaded, true, "window.location.reload must be called");
});

test("clearAllSavedData falls back to per-key removal when storage.clear is absent", () => {
  const store = new Map([
    ["nightsky_coords", "coords"],
    ["nightsky_settings", "settings"],
    ["nightsky_scotopic", "true"],
    ["nightsky_weather_data", "weather"],
    ["nightsky_aurora_data", "aurora"],
    ["nightsky_tle_25544", "tle"]
  ]);

  const mockStorageWithoutClear = {
    removeItem(k) { store.delete(k); }
  };

  clearAllSavedData(mockStorageWithoutClear, null);
  assert.equal(store.has("nightsky_coords"), false);
  assert.equal(store.has("nightsky_settings"), false);
  assert.equal(store.has("nightsky_scotopic"), false);
  assert.equal(store.has("nightsky_weather_data"), false);
  assert.equal(store.has("nightsky_aurora_data"), false);
  assert.equal(store.has("nightsky_tle_25544"), false);
});

test("initClearDataButton attaches listener, invokes clear on click, and detaches on dispose", () => {
  let clickHandler = null;
  const mockBtn = {
    addEventListener(event, fn) {
      if (event === "click") clickHandler = fn;
    },
    removeEventListener(event, fn) {
      if (event === "click" && clickHandler === fn) clickHandler = null;
    }
  };

  const mockDoc = {
    getElementById(id) {
      return id === CLEAR_DATA_BUTTON_ID ? mockBtn : null;
    }
  };

  let cleared = false;
  const controller = initClearDataButton(mockDoc, null, {
    onClear: () => { cleared = true; }
  });

  assert.ok(controller, "controller must be returned");
  assert.equal(typeof clickHandler, "function", "click listener must be attached");

  clickHandler();
  assert.equal(cleared, true, "clicking button must invoke onClear callback");

  controller.dispose();
  assert.equal(clickHandler, null, "dispose must detach click listener");
});

test("initClearDataButton returns null gracefully if button is missing in DOM", () => {
  const mockDoc = { getElementById: () => null };
  assert.equal(initClearDataButton(mockDoc, null), null);
  assert.equal(initClearDataButton(null, null), null);
});

test("service worker precaches legal pages and serves them cache-first", async () => {
  assert.ok(OPTIONAL_ASSETS.includes("/privacy.html"), "/privacy.html must be in OPTIONAL_ASSETS");
  assert.ok(OPTIONAL_ASSETS.includes("/terms.html"), "/terms.html must be in OPTIONAL_ASSETS");

  const origin = "https://nightsky.example";
  assert.equal(classifyRequest("https://nightsky.example/privacy.html", origin), "cache-first");
  assert.equal(classifyRequest("https://nightsky.example/terms.html", origin), "cache-first");

  const added = [];
  const mockCache = {
    async addAll(urls) {},
    async add(url) {
      added.push(url);
    }
  };

  await precacheStaticAssets(mockCache);
  assert.ok(added.includes("/privacy.html"), "precacheStaticAssets must precache /privacy.html");
  assert.ok(added.includes("/terms.html"), "precacheStaticAssets must precache /terms.html");
});
