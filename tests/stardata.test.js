import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STARS_PATH = path.join(ROOT, 'public', 'data', 'stars.json');
const CONSTELLATIONS_PATH = path.join(ROOT, 'public', 'data', 'constellations.json');
const BUILD_SCRIPT_PATH = path.join(ROOT, 'scripts', 'build-stars.js');

const NAVIGATION_REFERENCE = {
  Polaris: { ra: 37.9546, dec: 89.2641, mag: 2.02 },
  Sirius: { ra: 101.2874, dec: -16.7161, mag: -1.46 },
  Vega: { ra: 279.2347, dec: 38.7837, mag: 0.03 },
  Betelgeuse: { ra: 88.7929, dec: 7.4072, mag: 0.5 },
  Rigel: { ra: 78.6344, dec: -8.2016, mag: 0.12 },
  Arcturus: { ra: 213.9153, dec: 19.1825, mag: -0.04 },
};

describe('star catalog artifact', () => {
  const raw = fs.readFileSync(STARS_PATH);
  const catalog = JSON.parse(raw.toString('utf8'));

  it('stays under the 35KB budget', () => {
    assert.ok(raw.byteLength < 35 * 1024, `stars.json is ${raw.byteLength} bytes`);
  });

  it('declares the documented field names and equinox', () => {
    assert.equal(catalog.equinox, 'J2000');
    assert.deepEqual(catalog.fields, ['id', 'name', 'bayer', 'ra', 'dec', 'mag']);
  });

  it('holds a plausible filtered BSC5 population in magnitude order', () => {
    assert.ok(catalog.stars.length >= 800 && catalog.stars.length <= 1000);
    for (let i = 1; i < catalog.stars.length; i++) {
      assert.ok(catalog.stars[i - 1][5] <= catalog.stars[i][5], `magnitude order broken at row ${i}`);
    }
  });

  it('has well-formed unique rows within physical bounds', () => {
    const ids = new Set();
    for (const [id, name, bayer, ra, dec, mag] of catalog.stars) {
      assert.equal(typeof id, 'number');
      assert.ok(Number.isInteger(id) && id >= 1 && id <= 9110);
      assert.ok(!ids.has(id));
      ids.add(id);
      assert.equal(typeof name, 'string');
      assert.equal(typeof bayer, 'string');
      assert.ok(ra >= 0 && ra < 360, `ra ${ra} for id ${id}`);
      assert.ok(dec >= -90 && dec <= 90, `dec ${dec} for id ${id}`);
      assert.ok(mag <= 4.5, `mag ${mag} for id ${id} violates filter`);
    }
  });

  it('contains the essential navigational stars with accurate coordinates and magnitudes', () => {
    const byName = new Map(catalog.stars.filter((r) => r[1]).map((r) => [r[1], r]));
    for (const [name, ref] of Object.entries(NAVIGATION_REFERENCE)) {
      const row = byName.get(name);
      assert.ok(row, `${name} missing from catalog`);
      assert.ok(Math.abs(row[3] - ref.ra) <= 0.03, `${name} ra ${row[3]} vs ${ref.ra}`);
      assert.ok(Math.abs(row[4] - ref.dec) <= 0.03, `${name} dec ${row[4]} vs ${ref.dec}`);
      assert.ok(Math.abs(row[5] - ref.mag) <= 0.06, `${name} mag ${row[5]} vs ${ref.mag}`);
    }
  });
});

describe('constellation line definitions', () => {
  const raw = fs.readFileSync(CONSTELLATIONS_PATH, 'utf8');
  const constellations = JSON.parse(raw);
  const catalog = JSON.parse(fs.readFileSync(STARS_PATH, 'utf8'));
  const ids = new Set(catalog.stars.map((r) => r[0]));

  it('defines recognizable asterisms for the major constellations', () => {
    assert.ok(constellations.Ori && constellations.Ori.lines.length >= 5);
    assert.ok(constellations.UMa && constellations.UMa.lines.length >= 5);
    assert.ok(constellations.Cas && constellations.Cas.lines.length >= 4);
    assert.ok(constellations.Tau && constellations.Tau.lines.length >= 3);
    assert.ok(constellations.Sco && constellations.Sco.lines.length >= 10);
    assert.equal(Object.keys(constellations).length >= 40, true);
  });

  it('resolves every segment endpoint to a star id in stars.json', () => {
    for (const [abbr, fig] of Object.entries(constellations)) {
      assert.equal(typeof fig.name, 'string');
      assert.ok(fig.name.length > 0, `${abbr} missing name`);
      assert.ok(Array.isArray(fig.lines) && fig.lines.length >= 1, `${abbr} has no lines`);
      for (const [a, b] of fig.lines) {
        assert.ok(ids.has(a), `${abbr} endpoint ${a} not in star catalog`);
        assert.ok(ids.has(b), `${abbr} endpoint ${b} not in star catalog`);
      }
    }
  });

  it('anchors Orion to its canonical Harvard Revised stars', () => {
    const endpoints = new Set(constellations.Ori.lines.flat());
    assert.ok(endpoints.has(2061), 'Betelgeuse (HR 2061) missing from Orion');
    assert.ok(endpoints.has(1713), 'Rigel (HR 1713) missing from Orion');
    assert.ok(endpoints.has(1903), 'Alnilam (HR 1903) missing from Orion belt');
  });
});

describe('catalog build tooling', () => {
  it('build script passes node --check', () => {
    const result = spawnSync(process.execPath, ['--check', BUILD_SCRIPT_PATH], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  });

  it('exposes the build:stars npm script wired to the parser', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts['build:stars'], 'node scripts/build-stars.js');
  });
});
