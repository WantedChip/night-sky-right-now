import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function parseJsonc(source) {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutLineComments = withoutBlockComments
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  return JSON.parse(withoutLineComments);
}

test('package.json is valid and declares ES modules with required npm scripts', async () => {
  const pkg = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8'));

  assert.equal(pkg.name, 'night-sky');
  assert.equal(pkg.version, '0.1.0');
  assert.equal(pkg.type, 'module');

  for (const script of ['dev', 'test', 'preview', 'deploy', 'build:stars']) {
    assert.ok(
      typeof pkg.scripts[script] === 'string' && pkg.scripts[script].length > 0,
      `npm script "${script}" must be defined`
    );
  }
  assert.match(pkg.scripts.test, /node --test/);
  assert.match(pkg.scripts.deploy, /wrangler deploy/);
  assert.match(pkg.scripts.preview, /wrangler dev/);
});

test('wrangler.jsonc is valid and conforms to Workers Static Assets schema', async () => {
  const source = await readFile(path.join(rootDir, 'wrangler.jsonc'), 'utf8');
  const config = parseJsonc(source);

  assert.equal(config.name, 'night-sky');
  assert.equal(config.compatibility_date, '2026-08-23');
  assert.equal(config.assets.directory, './public');
  assert.equal(config.assets.html_handling, 'auto-trailing-slash');
  assert.equal(config.assets.not_found_handling, 'single-page-application');
  assert.equal(config.observability?.enabled, false);
});

test('required directory hierarchy exists', async () => {
  for (const dir of [
    'public',
    'public/fonts',
    'public/data',
    'public/lib',
    'public/lib/vendor',
    'scripts',
    'tests'
  ]) {
    const info = await stat(path.join(rootDir, dir));
    assert.ok(info.isDirectory(), `"${dir}" must be a directory`);
  }
});

test('all required public static release assets exist on disk', async () => {
  const requiredFiles = [
    'public/index.html',
    'public/privacy.html',
    'public/terms.html',
    'public/styles.css',
    'public/app.js',
    'public/manifest.json',
    'public/sw.js',
    'public/_headers',
    'public/icon.svg',
    'public/icon-192.png',
    'public/icon-512.png',
    'public/data/stars.json',
    'public/data/constellations.json',
    'public/data/meteor-showers.json',
    'public/data/fallback-tle.json',
    'public/lib/vendor/astronomy-engine.js',
    'public/lib/vendor/satellite.js'
  ];

  for (const file of requiredFiles) {
    const fileStat = await stat(path.join(rootDir, file));
    assert.ok(fileStat.isFile(), `Asset "${file}" must exist as a file`);
    assert.ok(fileStat.size > 0, `Asset "${file}" must not be empty`);
  }
});

test('release-readiness runbook defines deployment sequence, 6-step smoke checklist, and rollback commands', async () => {
  const runbookPath = path.join(rootDir, '.agents', 'technical', 'release-readiness.md');
  const runbook = await readFile(runbookPath, 'utf8');

  // Human deployment sequence
  assert.match(runbook, /npm test/);
  assert.match(runbook, /npm run preview/);
  assert.match(runbook, /npm run deploy/);

  // 6-step post-deployment smoke test criteria
  assert.match(runbook, /Step 1: PWA Shell & Instant Offline Load/);
  assert.match(runbook, /Step 2: Location & Coordinate Resolution/);
  assert.match(runbook, /Step 3: 60fps Canvas & Tap-to-Identify/);
  assert.match(runbook, /Step 4: Time Scrubber/);
  assert.match(runbook, /Step 5: "Cloud-Aware" Aurora and ISS Pass/);
  assert.match(runbook, /Step 6: Scotopic Red-Vision/);

  // CLI rollback procedure
  assert.match(runbook, /npx wrangler deployments list/);
  assert.match(runbook, /npx wrangler rollback/);
});
