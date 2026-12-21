// Gender sections on the storefront: a gender heading lists that gender only. Unisex products appear under Unisex, never in Men or Women,
// and no product is listed twice. The homepage uses the same helper, so the rule lives in one place.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const { productsOfGender } = loadTsx('utils/genderSections.ts');
const src = (rel) => fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

const catalogue = [
  { id: 'm1', gender: 'men', name: 'Men one' },
  { id: 'm2', gender: 'men', name: 'Men two' },
  { id: 'w1', gender: 'women', name: 'Women one' },
  { id: 'u1', gender: 'unisex', name: 'Unisex one' },
  { id: 'u2', gender: 'unisex', name: 'Unisex two' },
];
const ids = (list) => list.map((p) => p.id);

describe('productsOfGender: each heading shows its own gender only', () => {
  test('men: Men products only, Unisex is not added', () => {
    assert.deepEqual(ids(productsOfGender(catalogue, 'men')), ['m1', 'm2']);
  });

  test('women: Women products only, Unisex is not added', () => {
    assert.deepEqual(ids(productsOfGender(catalogue, 'women')), ['w1']);
  });

  test('unisex: Unisex products only, each listed once', () => {
    assert.deepEqual(ids(productsOfGender(catalogue, 'unisex')), ['u1', 'u2']);
  });

  test('no product appears under two headings', () => {
    const under = ['men', 'women', 'unisex'].flatMap((g) => ids(productsOfGender(catalogue, g)));
    assert.equal(new Set(under).size, under.length);
    assert.equal(under.length, catalogue.length, 'every product is under exactly one heading');
  });

  test('a list with no products of a gender gives an empty section, not Unisex items', () => {
    assert.deepEqual(productsOfGender([{ id: 'u9', gender: 'unisex', name: 'Only unisex' }], 'men'), []);
  });
});

describe('the homepage uses the same rule', () => {
  test('the Men and Women sections go through productsOfGender', () => {
    const home = src('pages/Home.tsx');
    assert.match(home, /import \{ productsOfGender \} from '\.\.\/utils\/genderSections';/);
    assert.match(home, /const forGender = \(g: Gender\) => productsOfGender\(bySold, g\);/);
  });

  test('the homepage no longer adds Unisex products into the Men or Women section', () => {
    assert.doesNotMatch(src('pages/Home.tsx'), /p\.gender === 'unisex'\)\]/, 'no concatenation of unisex into a gender list');
  });
});
