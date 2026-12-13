// Regression: the gallery shows only approved images. A product's STORED image that is not on the approved list
// (Hydra's photo-10.webp) must never appear, even though the API returns it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTsx } from './helpers/loadTsx.mjs';

const { productGallery, verifiedExtras } = loadTsx('utils/productImage.ts');

const HYDRA_STORED = '/images/products/demo/photo-10.webp';
const HYDRA_BASE = '/images/products/fallback/hydra-shaker-bottle.webp';
const HYDRA_ORANGE = '/images/products/demo/hydra-shaker-bottle-orange.webp';

test('Hydra gallery: approved base photo first, then the approved orange extra; the stored photo-10 is never shown', () => {
  const srcs = productGallery('hydra-shaker-bottle', [HYDRA_STORED]).map((g) => g.src);
  assert.deepEqual(srcs, [HYDRA_BASE, HYDRA_ORANGE]);
  assert.equal(srcs.includes(HYDRA_STORED), false);
});

test('Hydra gallery: the result does not depend on what the database stores (empty or unrelated list)', () => {
  assert.deepEqual(productGallery('hydra-shaker-bottle', []).map((g) => g.src), [HYDRA_BASE, HYDRA_ORANGE]);
  assert.deepEqual(productGallery('hydra-shaker-bottle', ['/images/products/demo/other-product.webp']).map((g) => g.src), [HYDRA_BASE, HYDRA_ORANGE]);
});

test('an unapproved product never shows its stored non-upload photo in the gallery', () => {
  const srcs = productGallery('no-such-approved-product', ['/images/products/demo/photo-10.webp']).map((g) => g.src);
  assert.equal(srcs.includes('/images/products/demo/photo-10.webp'), false);
});

test('the approved extra list for Hydra is exactly the orange photo', () => {
  assert.deepEqual([...verifiedExtras('hydra-shaker-bottle')], [HYDRA_ORANGE]);
});
