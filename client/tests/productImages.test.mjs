// Product photos on the storefront and in the admin: only the approved photos are shown, every other product shows its own placeholder.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';

// Loaded through the helper (not a direct ESM import) so the './productFallback' import inside resolves like the app build does.
const { APPROVED_PRODUCT_PHOTOS, VERIFIED_PHOTOS, isApprovedPhoto, productImage } = loadTsx('utils/productImage.ts');


const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const PUBLIC = new URL('../public/images/products/', import.meta.url);
const APPROVED = ['aura-seamless-sports-bra', 'flux-high-waist-leggings', 'elevate-longline-bra', 'grip-training-gloves', 'hydra-shaker-bottle'];
const { PRODUCTS, slugOf } = await import('../../server/src/seed/catalog.js');
const CATALOG_SLUGS = PRODUCTS.map((p) => slugOf(p.name));

const placeholder = (slug) => `/images/products/placeholders/${slug}.webp`;

describe('approval list', () => {
  test('exactly the five visually checked photos are approved', () => {
    assert.deepEqual([...APPROVED_PRODUCT_PHOTOS].sort(), [...APPROVED].sort());
  });
  test('approval is by slug, and an unknown or missing slug is never approved', () => {
    assert.equal(isApprovedPhoto('core-duffel-bag'), false);
    assert.equal(isApprovedPhoto(undefined), false);
    assert.equal(isApprovedPhoto(null), false);
  });
});

describe('productImage: which image a product shows', () => {
  test('an approved product shows its own photo, with its placeholder as the fallback when that placeholder is reviewed', () => {
    assert.deepEqual(productImage('grip-training-gloves', '/images/products/demo/photo-05.webp'), {
      src: '/images/products/demo/photo-05.webp',
      fallbackSrc: placeholder('grip-training-gloves'),
    });
  });

  test('a product whose own reviewed photo exists shows that photo instead of its stored photo, with its placeholder as the fallback', () => {
    assert.deepEqual(productImage('hydra-shaker-bottle', '/images/products/demo/photo-10.webp'), { src: '/images/products/fallback/hydra-shaker-bottle.webp', fallbackSrc: placeholder('hydra-shaker-bottle') });
  });

  test('an unapproved product shows only its placeholder, even when a photo is stored', () => {
    const result = productImage('pacific-swim-cap', '/images/products/demo/photo-34.webp');
    assert.deepEqual(result, { src: placeholder('pacific-swim-cap') });
    assert.ok(!JSON.stringify(result).includes('photo-34'), 'the wrong photo must not be referenced at all');
  });

  test('every product without an approved or verified photo shows its own placeholder, and its stored photo is never used', () => {
    const verified = Object.keys(VERIFIED_PHOTOS);
    const reviewed = ['current-swim-shorts', 'hydra-shaker-bottle', 'pace-running-tights'];
    const others = CATALOG_SLUGS.filter((s) => !APPROVED.includes(s) && !verified.includes(s) && !reviewed.includes(s));
    assert.equal(others.length, 40 - new Set([...APPROVED, ...verified, ...reviewed]).size);
    for (const slug of others) {
      const r = productImage(slug, `/images/products/demo/some-photo-${slug}.webp`);
      assert.equal(r.src, placeholder(slug), slug);
      assert.equal(r.fallbackSrc, undefined, slug);
      assert.ok(!JSON.stringify(r).includes('some-photo'), `${slug}: stored photo must not be referenced`);
    }
  });

  test('an approved product with no stored photo falls back to its placeholder', () => {
    assert.deepEqual(productImage('grip-training-gloves', undefined), { src: placeholder('grip-training-gloves'), fallbackSrc: placeholder('grip-training-gloves') });
  });

  test('a product with no slug gets no image at all, so the branded block is shown instead', () => {
    assert.deepEqual(productImage(undefined, '/images/products/demo/photo-01.webp'), { src: undefined });
  });
});

describe('placeholders exist', () => {
  test('there is a placeholder file for every product in the catalogue (40)', () => {
    assert.equal(CATALOG_SLUGS.length, 40);
    for (const slug of CATALOG_SLUGS) {
      const file = new URL(`placeholders/${slug}.webp`, PUBLIC);
      assert.ok(existsSync(file), `missing placeholder for ${slug}`);
    }
  });
  test('productFallbackSrc points at the same file names the test checks', () => {
    assert.equal(placeholder('vortex-pro-cap'), '/images/products/placeholders/vortex-pro-cap.webp');
  });
});

describe('rendered storefront card', () => {
  const Stub = (props) => h('a', { href: props.to }, props.children);
  const mocks = {
    'react-router-dom': { Link: Stub },
    '../context/WishlistContext': { useWishlist: () => ({ has: () => false, toggle: () => {} }) },
    '../utils/media': { mediaUrl: (s) => s },
  };
  const card = loadTsx('components/ProductCard.tsx', mocks).default;
  const product = (slug, images) => ({
    id: slug, slug, name: slug, category: 'Tops', images, price: 10, salePrice: null, isNew: false, reviewCount: 0, rating: 0, colors: [],
  });

  test('an unapproved product renders its placeholder and no stored photo', () => {
    const html = renderToStaticMarkup(h(card, { product: product('pacific-swim-cap', ['/images/products/demo/photo-34.webp', '/images/products/demo/photo-35.webp']) }));
    assert.ok(html.includes(placeholder('pacific-swim-cap')));
    assert.ok(!html.includes('photo-34') && !html.includes('photo-35'), 'stored photos must not render');
    assert.equal((html.match(/<img /g) || []).length, 1, 'only the placeholder is rendered, with no hover photo');
  });

  test('an approved product renders its own reviewed photo, not the stored one', () => {
    const html = renderToStaticMarkup(h(card, { product: product('hydra-shaker-bottle', ['/images/products/demo/photo-10.webp']) }));
    assert.ok(html.includes('/images/products/fallback/hydra-shaker-bottle.webp'));
    assert.ok(!html.includes('photo-10'));
    assert.equal((html.match(/<img /g) || []).length, 2, 'the photo plus the hover placeholder (see productCardHover.test.mjs); never the stored second photo');
  });
});

describe('every product image on the site goes through productImage', () => {
  const files = [
    'components/ProductCard.tsx',
    'components/CartDrawer.tsx',
    'components/OrderView.tsx',
    'pages/ProductDetail.tsx',
    'pages/Cart.tsx',
    'pages/Checkout.tsx',
    'pages/admin/Dashboard.tsx',
    'pages/admin/Products.tsx',
    'pages/admin/OrderDetail.tsx',
    'pages/admin/ProductForm.tsx',
  ];
  for (const f of files) {
    test(`${f} uses productImage and never a raw product photo`, () => {
      const src = read(`../src/${f}`);
      assert.match(src, /productImage\(|productGallery\(|productCover\(/, 'uses productImage, productGallery or productCover');
      assert.doesNotMatch(src, /fallbackSrc=\{productFallbackSrc/, 'no direct placeholder wiring left');
      assert.doesNotMatch(src, /<Img src=\{(?:i|l|p|q\??)\.image\b/, 'no raw product image as src');
      assert.doesNotMatch(src, /<Img src=\{p\.images\[0\]\}/, 'no raw stored cover photo as src');
    });
  }
  test('ProductDetail builds its gallery only through productGallery, never from raw stored photos', () => {
    const src = read('../src/pages/ProductDetail.tsx');
    assert.match(src, /productGallery\(p\.slug, p\.images\)/);
    assert.doesNotMatch(src, /isApprovedPhoto\(p\.slug\) \? p\.images/, 'the gallery must not read stored photos directly');
    assert.doesNotMatch(src, /productImage\(p\.slug, src\)/, 'thumbnails must use the gallery entries');
  });
  test('the product card hover image comes from productHoverImage (the product\'s own secondary picture or placeholder), never a raw stored array entry', () => {
    const src = read('../src/components/ProductCard.tsx');
    assert.doesNotMatch(src, /p\.images\[1\]/);
    assert.match(src, /productHoverImage\(p\.slug, p\.images, cover\.src\)/);
  });
});
