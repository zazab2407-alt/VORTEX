// CC BY photos need a visible credit. These tests keep the credits identical to the licence ledger and reachable.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ccByCredits, render } from '../scripts/sync-image-credits.mjs';
import { loadTsx } from './helpers/loadTsx.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const records = JSON.parse(read('../../server/src/seed/demoImages.json')).records;
const { IMAGE_CREDITS, creditFor } = loadTsx('data/imageCredits.ts');

describe('image credits', () => {
  test('the generated file matches the licence ledger (run: npm run sync:credits)', () => {
    assert.equal(read('../src/data/imageCredits.ts').replace(/\r\n/g, '\n'), render(ccByCredits(records)));
  });

  test('every CC BY record is credited, and nothing else is', () => {
    const expected = records.filter((r) => r.licence.startsWith('CC BY ')).map((r) => r.file).sort();
    assert.deepEqual(IMAGE_CREDITS.map((c) => c.file).sort(), expected);
    for (const c of IMAGE_CREDITS) assert.ok(existsSync(new URL(`../public${c.file}`, import.meta.url)), c.file);
  });

  test('a record with a missing author stops the generator instead of being guessed', () => {
    assert.throws(() => ccByCredits([{ ...records.find((r) => r.licence.startsWith('CC BY ')), artist: '' }]), /artist/);
  });

  test('the storefront CC BY images all resolve to a credit, and uncredited images to none', () => {
    for (const path of ['/images/products/demo/photo-07.webp', '/images/site/men-banner.webp', '/images/site/gallery-1.webp']) assert.ok(creditFor(path), path);
    assert.equal(creditFor('/images/site/hero.webp'), undefined);
    assert.equal(creditFor(undefined), undefined);
  });

  test('the credits page is routed, linked from the footer and used on product photos', () => {
    assert.match(read('../src/App.tsx'), /path="credits" element=\{<Credits \/>\}/);
    assert.match(read('../src/components/Footer.tsx'), /to="\/credits"/);
    assert.match(read('../src/pages/ProductDetail.tsx'), /creditFor\(shots\[img\]\?\.src\)/);
  });
});
