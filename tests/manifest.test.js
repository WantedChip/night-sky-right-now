import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(rootDir, 'public');

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

function parseIhdr(png) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(png.subarray(0, 8).equals(signature), 'file must start with the PNG signature');
  assert.equal(png.readUInt32BE(8), 13, 'IHDR chunk length must be 13');
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR', 'first chunk must be IHDR');
  return {
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    bitDepth: png[24],
    colorType: png[25],
  };
}

test('manifest.json parses as valid JSON with the pinned PWA metadata', async () => {
  const manifest = JSON.parse(await readFile(path.join(publicDir, 'manifest.json'), 'utf8'));

  assert.equal(manifest.name, 'Night Sky Right Now');
  assert.equal(manifest.short_name, 'Night Sky');
  assert.equal(manifest.description, 'Real-time astronomical dashboard and outdoor observing companion');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'any');
  assert.equal(manifest.background_color, '#080A10');
  assert.equal(manifest.theme_color, '#080A10');

  assert.match(manifest.background_color, HEX_COLOR, 'background_color must be a 6-digit hex color');
  assert.match(manifest.theme_color, HEX_COLOR, 'theme_color must be a 6-digit hex color');
  assert.ok(['en', 'en-US'].includes(manifest.lang), 'manifest must declare an English language tag');
  assert.equal(manifest.scope, '/', 'scope must contain the whole app at root');
});

test('manifest icons cover SVG vector plus 192px and 512px PNGs that exist on disk', async () => {
  const manifest = JSON.parse(await readFile(path.join(publicDir, 'manifest.json'), 'utf8'));
  const icons = manifest.icons;
  assert.ok(Array.isArray(icons) && icons.length >= 3, 'manifest must declare at least three icons');

  const pngBySize = new Map();
  let svgIcon = null;

  for (const icon of icons) {
    assert.equal(typeof icon.src, 'string', 'icon.src must be a string');
    assert.ok(icon.sizes, 'icon.sizes must be declared');
    assert.ok(icon.type, 'icon.type must be declared');
    assert.ok(
      icon.purpose === 'any' || icon.purpose === 'maskable' || /\bany\b.*\bmaskable\b|\bmaskable\b.*\bany\b/.test(icon.purpose),
      `icon.purpose must include "any" or "maskable", got "${icon.purpose}"`
    );

    const file = path.join(publicDir, path.normalize(icon.src.replace(/^\.\//, '')));
    const bytes = await readFile(file);

    if (icon.type === 'image/svg+xml') {
      assert.equal(icon.sizes, 'any', 'SVG icon must declare sizes "any"');
      const source = bytes.toString('utf8');
      assert.match(source, /<svg[^>]+viewBox/i, 'SVG icon must carry a viewBox');
      assert.match(source, /#F3C969|#f3c969/i, 'SVG icon must use the celestial-gold token');
      assert.match(source, /#080A10|#080a10/i, 'SVG icon must use the deep-obsidian background');
      svgIcon = icon;
    } else if (icon.type === 'image/png') {
      const [wStr, hStr] = icon.sizes.split('x');
      const declared = { w: Number(wStr), h: Number(hStr) };
      const ihdr = parseIhdr(bytes);
      assert.equal(ihdr.width, declared.w, `PNG ${icon.src} IHDR width must match declared sizes`);
      assert.equal(ihdr.height, declared.h, `PNG ${icon.src} IHDR height must match declared sizes`);
      assert.equal(ihdr.bitDepth, 8, 'PNG icons must be 8-bit');
      assert.ok([2, 6].includes(ihdr.colorType), 'PNG icons must be truecolor (with or without alpha)');
      pngBySize.set(declared.w, icon);
    } else {
      assert.fail(`unexpected icon type: ${icon.type}`);
    }
  }

  assert.ok(svgIcon, 'manifest must include the SVG vector icon');
  assert.ok(pngBySize.has(192), 'manifest must include a 192x192 PNG icon');
  assert.ok(pngBySize.has(512), 'manifest must include a 512x512 PNG icon');
  assert.match(pngBySize.get(512).purpose, /maskable/, 'the 512px PNG must be installable as a maskable icon');
});

test('index.html links the manifest, pins theme-color #080A10 and ships iOS touch icons', async () => {
  const html = await readFile(path.join(publicDir, 'index.html'), 'utf8');

  const manifestLink = html.match(/<link\s+rel="manifest"\s+href="([^"]+)"/i);
  assert.ok(manifestLink, 'index.html must link the web app manifest');
  await readFile(path.join(publicDir, path.normalize(manifestLink[1].replace(/^\.\//, ''))), 'utf8');

  const themeColor = html.match(/<meta\s+name="theme-color"\s+content="([^"]+)"/i);
  assert.ok(themeColor, 'index.html must declare a theme-color meta tag');
  assert.equal(themeColor[1], '#080A10', 'theme-color must pin the deep-obsidian void color');

  const touchIcons = [...html.matchAll(/<link\s+rel="apple-touch-icon"[^>]*href="([^"]+)"/gi)];
  assert.ok(touchIcons.length >= 1, 'index.html must ship at least one apple-touch-icon');
  for (const [, href] of touchIcons) {
    const file = path.join(publicDir, path.normalize(href.replace(/^\.\//, '')));
    const bytes = await readFile(file);
    parseIhdr(bytes);
  }

  const favicon = html.match(/<link\s+rel="icon"[^>]*href="([^"]+)"/i);
  assert.ok(favicon, 'index.html must declare an SVG favicon');
  assert.equal(favicon[1], './icon.svg', 'favicon must reuse the self-hosted dark icon suite');
});
