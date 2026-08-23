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

  for (const script of ['dev', 'test', 'preview', 'deploy']) {
    assert.ok(typeof pkg.scripts[script] === 'string' && pkg.scripts[script].length > 0,
      `npm script "${script}" must be defined`);
  }
  assert.match(pkg.scripts.test, /node --test/);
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
