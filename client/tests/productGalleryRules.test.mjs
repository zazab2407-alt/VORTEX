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

// Regression: an APPROVED product whose database photo is an external web address (live catalogue: Unsplash links) must not
// show that address. Only the approved photo or the product's own placeholder may appear.
const UNSPLASH = 'https://images.unsplash.com/photo-1541534741688-6078c6bfb5c5?auto=format&fit=crop&w=900&q=80';
const { productCover, productGallery: galleryOf, isExternalPhoto } = loadTsx('utils/productImage.ts');

test('isExternalPhoto recognises web addresses and not local paths', () => {
  assert.equal(isExternalPhoto(UNSPLASH), true);
  assert.equal(isExternalPhoto('http://example.com/a.webp'), true);
  assert.equal(isExternalPhoto('/images/products/demo/apex-performance-tee.webp'), false);
  assert.equal(isExternalPhoto(undefined), false);
});

test('approved product with an external stored photo: the card cover is its placeholder, never the external URL', () => {
  const cover = productCover('elevate-longline-bra', [UNSPLASH, UNSPLASH]);
  assert.ok(cover.src && !cover.src.startsWith('http'), `cover was ${cover.src}`);
  assert.equal(cover.src, '/images/products/placeholders/elevate-longline-bra.webp');
});

test('approved product with an external stored photo: the gallery shows only its placeholder, once', () => {
  const srcs = galleryOf('flux-high-waist-leggings', [UNSPLASH, UNSPLASH, UNSPLASH]).map((g) => g.src);
  assert.deepEqual(srcs, ['/images/products/placeholders/flux-high-waist-leggings.webp']);
});

test('approved product with an external photo AND a local approved photo: the local one is used, the external is dropped', () => {
  const local = '/images/products/demo/aura-seamless-sports-bra.webp';
  const srcs = galleryOf('aura-seamless-sports-bra', [UNSPLASH, local]).map((g) => g.src);
  assert.deepEqual(srcs, [local]);
});

test('no external address reaches any product image for any approved slug', () => {
  for (const slug of ['aura-seamless-sports-bra', 'flux-high-waist-leggings', 'elevate-longline-bra', 'grip-training-gloves', 'hydra-shaker-bottle']) {
    const srcs = galleryOf(slug, [UNSPLASH]).map((g) => g.src).concat([productCover(slug, [UNSPLASH]).src]);
    assert.ok(srcs.every((s) => !s || !s.startsWith('http')), `${slug}: ${srcs}`);
  }
});
