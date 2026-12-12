// An image the admin uploads from their computer must reach the storefront exactly as saved (/uploads/...), for any product,
// and a broken saved upload must be reported instead of being hidden. Catalogue and licensed photos keep their approval rules.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadTsx } from './helpers/loadTsx.mjs';

const { productImage, productGallery, isUploadedPhoto, VERIFIED_PHOTOS } = loadTsx('utils/productImage.ts');
const { productFallbackSrc } = loadTsx('utils/productFallback.ts');

const UP1 = '/uploads/products/' + 'a'.repeat(32) + '.webp';
const UP2 = '/uploads/products/' + 'b'.repeat(32) + '.webp';

describe('saved uploads reach the storefront', () => {
  test('recognises exactly the files the API saves, and nothing else', () => {
    assert.equal(isUploadedPhoto(UP1), true);
    assert.equal(isUploadedPhoto('/uploads/' + 'c'.repeat(32) + '.webp'), true);
    assert.equal(isUploadedPhoto('/uploads/products/x.png'), false);
    assert.equal(isUploadedPhoto('/uploads/products/' + 'a'.repeat(32) + '.jpg'), false);
    assert.equal(isUploadedPhoto('https://cdn.example.com/x.webp'), false);
    assert.equal(isUploadedPhoto('/images/products/demo/x.webp'), false);
    assert.equal(isUploadedPhoto(undefined), false);
  });

  test('a saved upload is shown for a product that has no approved photo (it used to be ignored)', () => {
    assert.deepEqual(productImage('pacific-swim-cap', UP1), { src: UP1, fallbackSrc: productFallbackSrc('pacific-swim-cap') });
  });

  test('a saved upload wins over the curated photo of the same product', () => {
    const slug = Object.keys(VERIFIED_PHOTOS)[0];
    assert.equal(productImage(slug, UP1).src, UP1);
  });

  test('the gallery shows every saved upload, in order, each with the placeholder as fallback', () => {
    const g = productGallery('pacific-swim-cap', [UP1, UP2, '/images/products/demo/stored.webp']);
    assert.deepEqual(g.map((s) => s.src), [UP1, UP2]);
    for (const s of g) assert.equal(s.fallbackSrc, productFallbackSrc('pacific-swim-cap'));
  });

  test('a non-upload stored photo is still not shown for an unapproved product', () => {
    assert.equal(productImage('pacific-swim-cap', '/images/products/demo/some-wrong-photo.webp').src, productFallbackSrc('pacific-swim-cap'));
  });

  test('a product with no saved upload keeps the rules it had before', () => {
    assert.deepEqual(productGallery('pacific-swim-cap', []), [{ src: productFallbackSrc('pacific-swim-cap') }]);
  });
});

describe('a broken saved upload is reported, not hidden', () => {
  function mountImg(props) {
    let failures = 0;
    const react = { useState: () => [failures, (v) => { failures = typeof v === 'function' ? v(failures) : v; }], useEffect: () => {} };
    const Img = loadTsx('components/Img.tsx', { react, '../utils/media': { mediaUrl: (s) => s } }).default;
    return { render: () => Img(props), fail: () => Img(props).props.onError() };
  }

  test('when a saved upload fails to load, the console names the exact URL before the fallback is shown', () => {
    const logged = [];
    const original = console.error;
    console.error = (msg) => logged.push(String(msg));
    try {
      const m = mountImg({ src: UP1, fallbackSrc: productFallbackSrc('pacific-swim-cap'), alt: 'Cap' });
      m.fail();
      assert.equal(m.render().props.src, productFallbackSrc('pacific-swim-cap'));
    } finally {
      console.error = original;
    }
    assert.ok(logged.some((l) => l.includes(UP1)), 'the failing upload URL must be logged');
  });

  test('a catalogue image that fails is not logged as an upload', () => {
    const logged = [];
    const original = console.error;
    console.error = (msg) => logged.push(String(msg));
    try {
      mountImg({ src: '/images/products/demo/x.webp', alt: 'x' }).fail();
    } finally {
      console.error = original;
    }
    assert.equal(logged.length, 0);
  });
});
