// Items 9 and 39: favicon served from a real file, and static metadata that never points at an invented domain or a missing image.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const pub = (p) => path.join(root, 'public', p.replace(/^\//, ''));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
const attr = (tag, name) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
const tags = (re) => [...head.matchAll(re)].map((m) => m[0]);

describe('index.html metadata', () => {
  test('theme-color is present and a real colour', () => {
    const t = tags(/<meta name="theme-color"[^>]*>/g); assert.equal(t.length, 1); assert.match(attr(t[0], 'content'), /^#[0-9a-f]{6}$/i);
  });
  test('og:image is an absolute address on the site (filled at build time), and the file is really in client/public', () => {
    const t = tags(/<meta property="og:image"[^>]*>/g); assert.equal(t.length, 1);
    const content = attr(t[0], 'content'); assert.match(content, /^%VITE_SITE_URL%\/images\/[A-Za-z0-9_\-./]+\.(webp|png|jpe?g)$/);
    const file = content.replace('%VITE_SITE_URL%', ''); assert.ok(fs.existsSync(pub(file)), `${file} is missing from client/public`);
  });
  test('a canonical link exists as a fallback, and it is an absolute address on the site (filled at build time)', () => {
    const t = tags(/<link rel="canonical"[^>]*>/g); assert.equal(t.length, 1); assert.equal(attr(t[0], 'href'), '%VITE_SITE_URL%/');
  });
  test('og:url exists as a fallback on the same site address as the canonical', () => {
    const t = tags(/<meta property="og:url"[^>]*>/g); assert.equal(t.length, 1); assert.equal(attr(t[0], 'content'), '%VITE_SITE_URL%/');
  });
  test('the site address is the owner\'s public domain, set in vite.config.ts (not in a .env file) and overridable by VITE_SITE_URL', () => {
    const cfg = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
    assert.match(cfg, /export const PUBLIC_SITE_URL = 'https:\/\/vortex-client-1v29\.vercel\.app';/);
    assert.match(cfg, /process\.env\.VITE_SITE_URL \|\|= PUBLIC_SITE_URL;/);
  });
  test('NO absolute http(s) URL appears anywhere in the head (the address is a placeholder until build time)', () => {
    assert.deepEqual([...head.matchAll(/https?:\/\/[^\s"'<>]+/g)].map((m) => m[0]).filter((u) => !u.startsWith('http://www.w3.org/')), []);
  });
  test('every icon link points at a file that exists', () => {
    const icons = tags(/<link rel="icon"[^>]*>/g); assert.ok(icons.length >= 2);
    for (const i of icons) assert.ok(fs.existsSync(pub(attr(i, 'href'))), `${attr(i, 'href')} is missing`);
  });
  test('the existing tags are still there (title, description, og basics)', () => {
    for (const s of ['<title>VORTEX | Premium Sportswear</title>', 'name="description"', 'property="og:title"', 'property="og:description"', 'property="og:site_name"', 'name="viewport"']) assert.ok(head.includes(s), s);
  });
  test('no tag is duplicated', () => {
    for (const re of [/<title>/g, /name="description"/g, /property="og:image"/g, /rel="canonical"/g, /name="theme-color"/g]) assert.equal((head.match(re) ?? []).length, 1, String(re));
  });
});

describe('favicon.ico (browsers ask for /favicon.ico on their own)', () => {
  const ico = fs.readFileSync(pub('favicon.ico'));
  test('is a real ICO container with PNG images of the expected sizes', () => {
    assert.equal(ico.readUInt16LE(0), 0); assert.equal(ico.readUInt16LE(2), 1, 'type = icon'); const n = ico.readUInt16LE(4); assert.ok(n >= 1);
    const sizes = [];
    for (let i = 0; i < n; i++) {
      const e = 6 + i * 16; const size = ico.readUInt8(e) || 256; const len = ico.readUInt32LE(e + 8); const off = ico.readUInt32LE(e + 12);
      assert.ok(off + len <= ico.length, 'image data lies inside the file'); assert.equal(ico.subarray(off, off + 4).toString('hex'), '89504e47', 'PNG signature'); sizes.push(size);
    }
    assert.deepEqual(sizes.sort((a, b) => a - b), [16, 32, 48]);
  });
  test('the SVG favicon still exists next to it', () => { assert.ok(fs.existsSync(pub('favicon.svg'))); });
});

describe('Seo component (runtime upgrade of the fallbacks)', () => {
  const src = fs.readFileSync(path.join(root, 'src/components/Seo.tsx'), 'utf8');
  test('og:image is made absolute from the real origin and points at the same real file', () => {
    assert.match(src, /export const SHARE_IMAGE = '(\/images\/site\/hero\.webp)'/); assert.ok(fs.existsSync(pub(/SHARE_IMAGE = '([^']+)'/.exec(src)[1])));
    assert.match(src, /content: `\$\{origin\}\$\{SHARE_IMAGE\}`/); assert.match(src, /siteOrigin\(import\.meta\.env\.VITE_SITE_URL\) \?\? window\.location\.origin/);
  });
  test('pages that must not be indexed lose their canonical and og:url', () => {
    assert.match(src, /seo\.index \? \{ rel: 'canonical'/); assert.match(src, /seo\.index \? \{ property: 'og:url'/);
  });
});
