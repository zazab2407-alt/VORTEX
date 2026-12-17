// Storefront random order, client side: the browsing seed, the random default, explicit sorts, and what the shop sends.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const { newBrowseSeed } = loadTsx('utils/browseSeed.ts');
const { parseShopParams, SORT_VALUES } = loadTsx('utils/shopParams.ts');
const SEED_PATTERN = /^[A-Za-z0-9_-]{8,40}$/; // the server's rule (productQuery.js)

describe('the browsing seed', () => {
  test('is 24 hex characters, which the server accepts', () => {
    for (let i = 0; i < 30; i++) assert.match(newBrowseSeed(), SEED_PATTERN);
    assert.equal(newBrowseSeed().length, 24);
  });
  test('two page loads get two different seeds', () => {
    const seeds = new Set(Array.from({ length: 20 }, () => newBrowseSeed()));
    assert.equal(seeds.size, 20);
  });
});

describe('the sort choices', () => {
  test('random is the default when the URL has no sort, or an unknown one', () => {
    assert.equal(parseShopParams(new URLSearchParams('')).sort, 'random');
    assert.equal(parseShopParams(new URLSearchParams('sort=evil')).sort, 'random');
  });
  test('an explicit sort from the customer is kept', () => {
    for (const s of ['newest', 'best', 'price-asc', 'price-desc']) assert.equal(parseShopParams(new URLSearchParams(`sort=${s}`)).sort, s);
    assert.equal(parseShopParams(new URLSearchParams('sort=random')).sort, 'random');
  });
  test('random is offered in the sort list', () => assert.ok(SORT_VALUES.includes('random')));
});

describe('wiring: the seed is sent with the request and never put in the URL', () => {
  const shop = fs.readFileSync(new URL('../src/pages/Shop.tsx', import.meta.url), 'utf8');
  test('the shop creates one seed per page load and sends it with each product request', () => {
    assert.match(shop, /const \[browseSeed\] = useState\(newBrowseSeed\)/);
    assert.match(shop, /productService\.list\(\{ \.\.\.filters, seed: browseSeed, limit: PAGE_SIZE \}/);
  });
  test('the seed is not written to the URL, so a refresh gets a new order', () => {
    assert.doesNotMatch(shop, /setParams\([^)]*seed/);
    assert.doesNotMatch(shop, /patch\(\{[^}]*seed/);
  });
});
