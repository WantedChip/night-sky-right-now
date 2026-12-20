import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/**
 * Parses Cloudflare _headers format into a structured Map of route patterns to headers.
 * Each route pattern maps to an object of header names (lowercased) to header values.
 *
 * @param {string} source Content of _headers file
 * @returns {Map<string, Map<string, string>>}
 */
function parseHeadersFile(source) {
  const routes = new Map();
  let currentRoute = null;

  for (const rawLine of source.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    // A route header line starts without leading whitespace
    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      currentRoute = trimmed;
      if (!routes.has(currentRoute)) {
        routes.set(currentRoute, new Map());
      }
      continue;
    }

    // A header line indented under the current route
    if (currentRoute) {
      const colonIndex = trimmed.indexOf(':');
      if (colonIndex > 0) {
        const headerName = trimmed.slice(0, colonIndex).trim().toLowerCase();
        const headerValue = trimmed.slice(colonIndex + 1).trim();
        routes.get(currentRoute).set(headerName, headerValue);
      }
    }
  }

  return routes;
}

/**
 * Parses a Content-Security-Policy header string into a Map of directives to token arrays.
 *
 * @param {string} cspString
 * @returns {Map<string, string[]>}
 */
function parseCsp(cspString) {
  const directives = new Map();
  for (const directive of cspString.split(';')) {
    const trimmed = directive.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const directiveName = parts[0].toLowerCase();
    const directiveValues = parts.slice(1);
    directives.set(directiveName, directiveValues);
  }
  return directives;
}

/**
 * Parses a Permissions-Policy header string into a Map of feature names to allowed origin lists.
 *
 * @param {string} policyString
 * @returns {Map<string, string>}
 */
function parsePermissionsPolicy(policyString) {
  const policies = new Map();
  for (const item of policyString.split(',')) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-zA-Z0-9_-]+)=(.*)$/);
    if (match) {
      policies.set(match[1].toLowerCase(), match[2].trim());
    }
  }
  return policies;
}

function parseJsonc(source) {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutLineComments = withoutBlockComments
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  return JSON.parse(withoutLineComments);
}

test('public/_headers exists and parses successfully', async () => {
  const source = await readFile(path.join(rootDir, 'public', '_headers'), 'utf8');
  assert.ok(source.length > 0, '_headers file must not be empty');

  const routes = parseHeadersFile(source);
  assert.ok(routes.has('/*'), 'must define global rules for /*');
  assert.ok(routes.has('/fonts/*'), 'must define cache rules for /fonts/*');
  assert.ok(routes.has('/data/*'), 'must define cache rules for /data/*');
  assert.ok(routes.has('/lib/*'), 'must define cache rules for /lib/*');
  assert.ok(routes.has('/sw.js'), 'must define cache rules for /sw.js');
  assert.ok(routes.has('/manifest.json'), 'must define cache rules for /manifest.json');
  assert.ok(routes.has('/*.html'), 'must define cache rules for /*.html');
});

test('global security headers (/*) enforce modern browser protection', async () => {
  const source = await readFile(path.join(rootDir, 'public', '_headers'), 'utf8');
  const routes = parseHeadersFile(source);
  const globalHeaders = routes.get('/*');
  assert.ok(globalHeaders, '/* headers block must exist');

  // Anti-clickjacking
  assert.equal(globalHeaders.get('x-frame-options'), 'DENY');

  // MIME sniffing prevention
  assert.equal(globalHeaders.get('x-content-type-options'), 'nosniff');

  // Referrer policy
  assert.equal(globalHeaders.get('referrer-policy'), 'strict-origin-when-cross-origin');
});

test('permissions policy restricts sensitive sensors and enables look-up HUD', async () => {
  const source = await readFile(path.join(rootDir, 'public', '_headers'), 'utf8');
  const routes = parseHeadersFile(source);
  const globalHeaders = routes.get('/*');
  const permissionsPolicy = globalHeaders.get('permissions-policy');
  assert.ok(permissionsPolicy, 'Permissions-Policy header must be defined on /*');

  const parsed = parsePermissionsPolicy(permissionsPolicy);

  // Geolocation is restricted to self for astronomical observer positioning
  assert.equal(parsed.get('geolocation'), '(self)');

  // Accelerometer is disabled (gyroscope + magnetometer are sufficient for celestial HUD orientation)
  assert.equal(parsed.get('accelerometer'), '()');

  // Gyroscope and magnetometer enabled for look-up celestial pointing
  assert.equal(parsed.get('gyroscope'), '(self)');
  assert.equal(parsed.get('magnetometer'), '(self)');
});

test('Content-Security-Policy (CSP) contains strict directives and legitimate endpoints', async () => {
  const source = await readFile(path.join(rootDir, 'public', '_headers'), 'utf8');
  const routes = parseHeadersFile(source);
  const globalHeaders = routes.get('/*');
  const cspHeader = globalHeaders.get('content-security-policy');
  assert.ok(cspHeader, 'Content-Security-Policy header must be defined on /*');

  const csp = parseCsp(cspHeader);

  // Core baseline directives
  assert.deepEqual(csp.get('default-src'), ["'self'"]);
  assert.deepEqual(csp.get('script-src'), ["'self'"]);
  assert.ok(csp.get('style-src')?.includes("'self'"));
  assert.ok(csp.get('style-src')?.includes("'unsafe-inline'"));
  assert.deepEqual(csp.get('font-src'), ["'self'"]);
  assert.ok(csp.get('img-src')?.includes("'self'"));
  assert.ok(csp.get('img-src')?.includes('data:'));
  assert.deepEqual(csp.get('manifest-src'), ["'self'"]);
  assert.deepEqual(csp.get('worker-src'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.deepEqual(csp.get('base-uri'), ["'self'"]);
  assert.deepEqual(csp.get('form-action'), ["'none'"]);

  // No dangerous eval or wildcard scripts
  assert.ok(!csp.get('script-src')?.includes("'unsafe-eval'"));
  assert.ok(!csp.get('script-src')?.includes('*'));

  // Connect-src allows self and all required upstream scientific APIs
  const connectSrc = csp.get('connect-src');
  assert.ok(connectSrc, 'connect-src directive must exist');
  assert.ok(connectSrc.includes("'self'"), "connect-src must include 'self'");
  assert.ok(connectSrc.includes('https://api.open-meteo.com'), 'connect-src must include Open-Meteo weather API');
  assert.ok(connectSrc.includes('https://geocoding-api.open-meteo.com'), 'connect-src must include Open-Meteo geocoding API');
  assert.ok(connectSrc.includes('https://services.swpc.noaa.gov'), 'connect-src must include NOAA SWPC space weather API');
  assert.ok(connectSrc.includes('https://celestrak.org'), 'connect-src must include CelesTrak orbital elements API');
  assert.ok(connectSrc.includes('https://api.wheretheiss.at'), 'connect-src must include WhereTheISS API');
  assert.ok(!connectSrc.includes('http://api.open-notify.org'), 'stale HTTP-only Open Notify origin must be removed');
});

test('cache control rules enforce immutable assets and fresh shell/sw', async () => {
  const source = await readFile(path.join(rootDir, 'public', '_headers'), 'utf8');
  const routes = parseHeadersFile(source);

  // Fonts and Lib: Immutable 1-year cache
  const fontCache = routes.get('/fonts/*')?.get('cache-control');
  assert.ok(fontCache, 'Cache-Control for /fonts/* must be set');
  assert.match(fontCache, /public/);
  assert.match(fontCache, /max-age=31536000/);
  assert.match(fontCache, /immutable/);

  const libCache = routes.get('/lib/*')?.get('cache-control');
  assert.ok(libCache, 'Cache-Control for /lib/* must be set');
  assert.match(libCache, /public/);
  assert.match(libCache, /max-age=3600/);
  assert.match(libCache, /stale-while-revalidate=86400/);

  // Data: 24h freshness + 7d stale-while-revalidate
  const dataCache = routes.get('/data/*')?.get('cache-control');
  assert.ok(dataCache, 'Cache-Control for /data/* must be set');
  assert.match(dataCache, /public/);
  assert.match(dataCache, /max-age=86400/);
  assert.match(dataCache, /stale-while-revalidate=604800/);

  // Service Worker: Never cached
  const swCache = routes.get('/sw.js')?.get('cache-control');
  assert.ok(swCache, 'Cache-Control for /sw.js must be set');
  assert.match(swCache, /no-cache/);
  assert.match(swCache, /no-store/);
  assert.match(swCache, /must-revalidate/);

  // Manifest: 24h cache
  const manifestCache = routes.get('/manifest.json')?.get('cache-control');
  assert.ok(manifestCache, 'Cache-Control for /manifest.json must be set');
  assert.match(manifestCache, /public/);
  assert.match(manifestCache, /max-age=86400/);

  // HTML pages: Instant revalidation (max-age=0, must-revalidate)
  const htmlCache = routes.get('/*.html')?.get('cache-control');
  assert.ok(htmlCache, 'Cache-Control for /*.html must be set');
  assert.match(htmlCache, /public/);
  assert.match(htmlCache, /max-age=0/);
  assert.match(htmlCache, /must-revalidate/);
});

test('codebase fetch origins are strictly whitelisted by CSP connect-src', async () => {
  const source = await readFile(path.join(rootDir, 'public', '_headers'), 'utf8');
  const routes = parseHeadersFile(source);
  const cspHeader = routes.get('/*')?.get('content-security-policy');
  const csp = parseCsp(cspHeader || '');
  const allowedConnectOrigins = new Set(csp.get('connect-src') || []);

  // Check all JS files in public/lib for hardcoded endpoints
  const libDir = path.join(rootDir, 'public', 'lib');
  const libFiles = (await readdir(libDir)).filter((f) => f.endsWith('.js'));

  for (const file of libFiles) {
    const code = await readFile(path.join(libDir, file), 'utf8');
    const urlMatches = code.matchAll(/https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?/g);
    for (const match of urlMatches) {
      const origin = match[0];
      assert.ok(
        allowedConnectOrigins.has(origin),
        `Outbound URL origin "${origin}" in lib/${file} must be declared in CSP connect-src`
      );
    }
  }
});

test('wrangler.jsonc contains valid assets configuration and SPA fallback routing', async () => {
  const source = await readFile(path.join(rootDir, 'wrangler.jsonc'), 'utf8');
  const config = parseJsonc(source);

  assert.equal(config.name, 'night-sky');
  assert.equal(config.compatibility_date, '2026-08-23');
  assert.ok(config.assets, 'assets property must be defined');
  assert.equal(config.assets.directory, './public');
  assert.equal(config.assets.html_handling, 'auto-trailing-slash');
  assert.equal(config.assets.not_found_handling, 'single-page-application');
  assert.equal(config.observability?.enabled, false);
});
