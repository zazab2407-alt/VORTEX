// The product card and the product page must agree on a product's primary image (the "apples instead of the jacket" bug).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const { productImage, productGallery, productCover, VERIFIED_PHOTOS } = loadTsx('utils/productImage.ts');
const { productFallbackSrc } = loadTsx('utils/productFallback.ts');
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const UP = (c) => `/uploads/products/${c.repeat(32)}.webp`;
// The real data of Stealth Windrunner Jacket as the API returned it: a seed placeholder first, then a photo uploaded in the admin (three apples).
const JACKET = {
  slug: 'stealth-windrunner-jacket',
  images: ['/images/products/placeholder.webp', '/uploads/products/e534576305f7b1cd4ca80fe5a0c27718.webp'],
};
const JACKET_PHOTO = '/images/products/demo/stealth-windrunner-jacket.webp';

describe('Stealth Windrunner Jacket (real data): card and page show the same primary image', () => {
  test('the jacket is a verified product with its own photo', () => {
    assert.equal(VERIFIED_PHOTOS[JACKET.slug], JACKET_PHOTO);
  });
  test('the card used to select the jacket and the page the apples: they must now agree on the jacket', () => {
    const card = productCover(JACKET.slug, JACKET.images);
    const page = productGallery(JACKET.slug, JACKET.images);
    assert.equal(card.src, JACKET_PHOTO);
    assert.equal(page[0].src, JACKET_PHOTO, 'main image on the product page');
    assert.equal(page[0].src, card.src);
  });
  test('the thumbnail strip starts with the same picture as the main image, and the jacket is first', () => {
    const page = productGallery(JACKET.slug, JACKET.images);
    assert.equal(page[0].src, JACKET_PHOTO);
    assert.equal(page.filter((s) => s.src === JACKET_PHOTO).length, 1, 'no duplicate');
  });
  test('the deliberately uploaded admin photo is not discarded: it is an extra thumbnail after the jacket', () => {
    const page = productGallery(JACKET.slug, JACKET.images).map((s) => s.src);
    assert.ok(page.includes(JACKET.images[1]));
    assert.equal(page.indexOf(JACKET.images[1]) > 0, true);
  });
  test('every picture falls back to the jacket\'s own placeholder, never to another product', () => {
    for (const s of productGallery(JACKET.slug, JACKET.images)) assert.equal(s.fallbackSrc, productFallbackSrc(JACKET.slug));
  });
});

describe('one rule for every product', () => {
  const slug = 'pacific-swim-cap'; // unapproved, no verified photo
  test('cover is a saved upload: that upload leads on the card and the page', () => {
    const photos = [UP('a'), UP('b')];
    assert.equal(productCover(slug, photos).src, UP('a'));
    assert.deepEqual(productGallery(slug, photos).map((s) => s.src), [UP('a'), UP('b')]);
  });
  test('an unapproved product whose cover is a stored photo but has an upload later: card and page both show the upload', () => {
    const photos = ['/images/products/demo/some-wrong-photo.webp', UP('c')];
    assert.equal(productCover(slug, photos).src, UP('c'));
    assert.equal(productGallery(slug, photos)[0].src, UP('c'));
  });
  test('a stored non-upload photo of an unapproved product is still never shown (placeholder rules unchanged)', () => {
    const photos = ['/images/products/demo/some-wrong-photo.webp'];
    assert.equal(productCover(slug, photos).src, productFallbackSrc(slug));
    assert.deepEqual(productGallery(slug, photos).map((s) => s.src), [productFallbackSrc(slug)]);
  });
  test('no photos at all: the product\'s own placeholder on both', () => {
    assert.equal(productCover(slug, []).src, productFallbackSrc(slug));
    assert.equal(productCover(slug, undefined).src, productFallbackSrc(slug));
    assert.deepEqual(productGallery(slug, []).map((s) => s.src), [productFallbackSrc(slug)]);
  });
  test('for every verified product the first gallery picture equals the card cover, whatever the stored photos are', () => {
    for (const s of Object.keys(VERIFIED_PHOTOS)) {
      for (const photos of [[], ['/images/products/placeholder.webp'], ['/images/products/placeholder.webp', UP('d')], [UP('d'), UP('e')]]) {
        assert.equal(productGallery(s, photos)[0].src, productCover(s, photos).src, `${s} ${JSON.stringify(photos)}`);
      }
    }
  });
  test('products are independent: another product\'s upload never leaks into this one', () => {
    const other = productGallery('velocity-joggers', ['/images/products/placeholder.webp']);
    assert.deepEqual(other.map((s) => s.src), [VERIFIED_PHOTOS['velocity-joggers']]);
    assert.equal(productImage('velocity-joggers', '/images/products/placeholder.webp').src, VERIFIED_PHOTOS['velocity-joggers']);
  });
});

describe('wiring', () => {
  test('the product card uses productCover over the whole photo list, and the page uses productGallery', () => {
    assert.match(read('../src/components/ProductCard.tsx'), /productCover\(p\.slug, p\.images\)/);
    assert.match(read('../src/pages/ProductDetail.tsx'), /productGallery\(p\.slug, p\.images\)/);
  });
});
