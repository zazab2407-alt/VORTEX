// Item 11: no unfinished "[PLACEHOLDER...]" marker may ship to customers, in ANY client file (source, public assets, html, built bundle).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const clientRoot = path.resolve(new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const TEXT = /\.(tsx?|jsx?|mjs|cjs|css|html|json|svg|txt|md|xml|webmanifest)$/i;
const MARKER = /\[\s*PLACEHOLDER/i;

/** Every text file under the given paths (files or folders), skipping node_modules. */
function* walk(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isFile()) { if (TEXT.test(p)) yield p; return; }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) { if (e.name === 'node_modules') continue; yield* walk(path.join(p, e.name)); }
}
export function findMarkers(paths) {
  const hits = [];
  for (const root of paths) for (const file of walk(root)) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (MARKER.test(line)) hits.push(`${path.relative(clientRoot, file)}:${i + 1}`); });
  }
  return hits;
}

describe('shipped client content has no [PLACEHOLDER marker', () => {
  test('source files, public assets and index.html are clean', () => {
    assert.deepEqual(findMarkers([path.join(clientRoot, 'src'), path.join(clientRoot, 'public'), path.join(clientRoot, 'index.html')]), []);
  });
  test('the four customer pages that used to carry it (FAQ, Contact, Privacy, Returns) are clean', () => {
    const pages = ['Faq', 'Contact', 'Privacy', 'Returns'].map((n) => path.join(clientRoot, 'src/pages', `${n}.tsx`)); for (const p of pages) assert.ok(fs.existsSync(p), p);
    assert.deepEqual(findMarkers([...pages, path.join(clientRoot, 'src/data')]), []);
  });
  test('the production build (client/dist), when it has been built, is clean too', (t) => {
    const dist = path.join(clientRoot, 'dist'); if (!fs.existsSync(dist)) return t.skip('client/dist has not been built in this checkout (npm run build)');
    assert.deepEqual(findMarkers([dist]), []);
  });
});

describe('the scanner itself works (so a clean result means something)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-marker-'));
  const put = (name, text) => { const f = path.join(tmp, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  test('finds the marker in tsx, html, json and css, in any case and spacing, and reports the line', () => {
    put('a/Page.tsx', 'const a = 1;\n<p>[PLACEHOLDER: refund period]</p>\n'); put('b/index.html', '<p>[placeholder] text</p>'); put('c/x.json', '{"t":"[ PLACEHOLDER ]"}'); put('d/s.css', '/* [PLACEHOLDER */');
    const hits = findMarkers([tmp]);
    assert.equal(hits.length, 4, hits.join(', ')); assert.ok(hits.some((h) => h.endsWith('Page.tsx:2')), 'the tsx hit is reported on line 2');
  });
  test('ignores a file that merely contains the word without the bracket', () => { const clean = put('e/ok.tsx', 'const placeholder = "Search products";'); assert.deepEqual(findMarkers([clean]), []); });
  test('does not descend into node_modules folders inside a scanned tree', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-marker2-')); fs.mkdirSync(path.join(other, 'node_modules/pkg'), { recursive: true });
    fs.writeFileSync(path.join(other, 'node_modules/pkg/index.js'), '[PLACEHOLDER]'); fs.writeFileSync(path.join(other, 'clean.ts'), 'export {};');
    assert.deepEqual(findMarkers([other]), []);
  });
});
