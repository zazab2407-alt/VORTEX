import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkImages, findMissing, literalReferences } from '../scripts/check-images.mjs';

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'vortex-images-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}
const withFixture = (files, fn) => { const root = fixture(files); try { return fn(root); } finally { rmSync(root, { recursive: true, force: true }); } };

test('reports a missing file together with the place that refers to it', () => {
  withFixture({
    'client/src/a.ts': "export const A = '/images/site/here.webp';\nexport const B = '/images/site/gone.webp';\n",
    'client/public/images/site/here.webp': 'x',
  }, (root) => {
    const { checked, missing } = findMissing(join(root, 'client/public'), literalReferences(root));
    assert.equal(checked, 2);
    assert.deepEqual(missing, [{ path: '/images/site/gone.webp', sources: ['client/src/a.ts:2'] }]);
  });
});

test('finds references in server source, html and css, and groups repeated paths', () => {
  withFixture({
    'server/src/s.js': 'const x = "/images/categories/tops.webp";\n',
    'client/index.html': '<link rel="icon" href="/images/site/icon.png">\n',
    'client/src/index.css': '.a { background: url(/images/categories/tops.webp); }\n',
  }, (root) => {
    const { checked, missing } = findMissing(join(root, 'client/public'), literalReferences(root));
    assert.equal(checked, 2);
    assert.equal(missing.find((m) => m.path === '/images/categories/tops.webp').sources.length, 2);
    assert.ok(missing.some((m) => m.path === '/images/site/icon.png'));
  });
});

test('ignores external URLs, uploads and paths built at runtime', () => {
  withFixture({
    'client/src/a.ts': [
      "const a = 'https://example.com/images/a.webp';",
      "const b = '/uploads/products/b.webp';",
      'const c = `/images/site/gallery-${n}.webp`;',
      "const d = '/images/' + name;",
    ].join('\n'),
  }, (root) => assert.deepEqual(literalReferences(root), []));
});

test('the file name must match exactly, including upper and lower case', () => {
  withFixture({ 'client/public/images/site/Hero.webp': 'x' }, (root) => {
    const { missing } = findMissing(join(root, 'client/public'), [{ path: '/images/site/hero.webp', source: 's' }]);
    assert.equal(missing.length, 1);
  });
});

test('every image this project refers to exists, including the ones built by code', async () => {
  const { checked, missing } = await checkImages();
  assert.deepEqual(missing, []);
  assert.ok(checked > 40, `only ${checked} references were found`);
});
