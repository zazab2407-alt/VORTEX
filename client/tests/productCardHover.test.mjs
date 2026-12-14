// Product card hover: the product's own secondary picture (if it has one) replaces the photo on mouse hover and the photo returns on leave. Mouse devices only.
// A product with no secondary picture has no hover layer at all: a "Product photo coming soon" placeholder is never laid over a real photo.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const Stub = (props) => h('a', { href: props.to }, props.children);
const mocks = {
  'react-router-dom': { Link: Stub },
  '../context/WishlistContext': { useWishlist: () => ({ has: () => false, toggle: () => {} }) },
  '../utils/media': { mediaUrl: (s) => s },
};
const Card = loadTsx('components/ProductCard.tsx', mocks).default;
const { productCover, productImage, productGallery, productHoverPlaceholder, productHoverImage, VERIFIED_PHOTOS } = loadTsx('utils/productImage.ts');
const { productFallbackSrc } = loadTsx('utils/productFallback.ts');

const product = (slug, images) => ({ id: slug, slug, name: slug, category: 'Tops', images, price: 10, salePrice: null, isNew: false, reviewCount: 0, rating: 0, colors: [] });
const render = (p) => renderToStaticMarkup(h(Card, { product: p }));
const imgs = (html) => [...html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
const src = (tag) => /src="([^"]*)"/.exec(tag)?.[1];
const SECOND = '/images/products/demo/second-gallery-photo.webp';

describe('hover placeholder selection', () => {
  test('is the product\'s own placeholder from the registry, independent of the photo', () => {
    assert.equal(productHoverPlaceholder('velocity-joggers', VERIFIED_PHOTOS['velocity-joggers']), productFallbackSrc('velocity-joggers'));
    assert.match(productFallbackSrc('velocity-joggers'), /placeholders\/velocity-joggers\.webp$/);
  });
  test('nothing to swap to when the card already shows the placeholder or the slug is invalid', () => {
    assert.equal(productHoverPlaceholder('velocity-joggers', productFallbackSrc('velocity-joggers')), undefined);
    assert.equal(productHoverPlaceholder('../bad', '/x.webp'), undefined);
    assert.equal(productHoverPlaceholder(undefined, '/x.webp'), undefined);
  });
  test('a verified product with no secondary picture has NO hover layer: no placeholder over its real photo', () => {
    for (const slug of Object.keys(VERIFIED_PHOTOS)) {
      const html = render(product(slug, ['/images/products/placeholder.webp', SECOND]));
      assert.ok(!html.includes('data-hover-image'), slug);
      assert.ok(!html.includes('/images/products/placeholders/'), slug + ' must not render any placeholder');
      assert.equal(imgs(html).length, 1, slug);
    }
  });
});

const UPX = '/uploads/products/' + 'd'.repeat(32) + '.webp';
describe('rendered card (a product that has its own secondary picture)', () => {
  const slug = 'velocity-joggers';
  const html = render(product(slug, ['/images/products/placeholder.webp', UPX]));
  const [main, hover, ...rest] = imgs(html);

  test('default state: the real product image is what is displayed (visible, no opacity-0)', () => {
    assert.equal(src(main), VERIFIED_PHOTOS[slug]);
    assert.equal(src(main), productCover(slug, ['/images/products/placeholder.webp', UPX]).src);
    assert.ok(!/(^|[\s"])opacity-0([\s"]|$)/.test(main), 'the real image is visible by default');
  });
  test('on hover (mouse only): the real image fades out and the product\'s own secondary picture fades in', () => {
    assert.match(main, /\[@media\(hover:hover\)\]:group-hover:opacity-0/);
    assert.match(hover, /opacity-0/);
    assert.match(hover, /\[@media\(hover:hover\)\]:group-hover:opacity-100/);
    assert.equal(src(hover), UPX);
    assert.match(hover, /data-hover-image="secondary"/);
  });
  test('on leave: the exact original image returns (the real image is never replaced, only covered and uncovered)', () => {
    assert.equal(src(main), VERIFIED_PHOTOS[slug]);
    assert.doesNotMatch(main, /onMouse|onPointer/, 'no state that could stick');
  });
  test('a stored second gallery photo is never used as the hover image, and no extra image is rendered', () => {
    assert.ok(!render(product(slug, ['/images/products/placeholder.webp', SECOND])).includes('second-gallery-photo'));
    assert.equal(rest.length, 0);
    assert.equal(imgs(html).length, 2);
  });
  test('touch devices: both hover rules sit behind (hover: hover), so a tap never leaves the hover picture showing', () => {
    for (const tag of [main, hover]) assert.ok(!/(?<!\])\bgroup-hover:/.test(tag.replace(/\[@media\(hover:hover\)\]:group-hover:/g, '')), 'no plain group-hover rule');
  });
  test('the hover picture is in the page from the start (no request on hover), is decorative, and cannot be clicked or announced', () => {
    assert.match(hover, /aria-hidden="true"/);
    assert.match(hover, /alt=""/);
    assert.match(hover, /pointer-events-none/);
    assert.doesNotMatch(hover, /loading="lazy"/ , 'not deferred until hover');
  });
  test('the photo keeps its framing: same object-cover box, no zoom or distortion', () => {
    for (const tag of [main, hover]) { assert.match(tag, /absolute inset-0 h-full w-full object-cover/); assert.doesNotMatch(tag, /scale-/); }
  });
});

describe('existing image rules are unchanged', () => {
  test('an unapproved product still shows only its placeholder (no hover layer to swap to)', () => {
    const html = render(product('pacific-swim-cap', ['/images/products/demo/photo-34.webp', SECOND]));
    assert.equal(imgs(html).length, 1);
    assert.equal(src(imgs(html)[0]), productFallbackSrc('pacific-swim-cap'));
    assert.ok(!html.includes('photo-34') && !html.includes('second-gallery-photo'));
  });
  test('a saved admin upload is still the displayed photo, and there is no placeholder hover layer', () => {
    const up = '/uploads/products/' + 'a'.repeat(32) + '.webp';
    const html = render(product('pacific-swim-cap', [up]));
    assert.equal(src(imgs(html)[0]), up);
    assert.equal(imgs(html).length, 1);
    assert.ok(!html.includes('data-hover-image'));
  });
  test('productImage and the card cover are unchanged for approved products', () => {
    assert.equal(productImage('velocity-joggers', 'x').src, VERIFIED_PHOTOS['velocity-joggers']);
  });
  test('ProductDetail, Cart, Checkout and the admin form do not use the hover helper', () => {
    for (const f of ['pages/ProductDetail.tsx', 'pages/Cart.tsx', 'pages/Checkout.tsx', 'pages/admin/ProductForm.tsx']) {
      assert.doesNotMatch(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /productHoverPlaceholder/, f);
    }
  });
  test('every storefront grid renders cards through ProductCard', () => {
    assert.match(readFileSync(new URL('../src/components/ProductGrid.tsx', import.meta.url), 'utf8'), /ProductCard/);
  });
});

const APPLES = '/uploads/products/e534576305f7b1cd4ca80fe5a0c27718.webp'; // saved on Stealth Windrunner Jacket through the admin
const JACKET_PHOTO = '/images/products/demo/stealth-windrunner-jacket.webp';
const JACKET_IMAGES = ['/images/products/placeholder.webp', APPLES];

describe('secondary hover picture (this product\'s own)', () => {
  test('Stealth Windrunner Jacket (real data): primary is the jacket, hover is its own saved upload', () => {
    const html = render(product('stealth-windrunner-jacket', JACKET_IMAGES));
    const [main, hover] = imgs(html);
    assert.equal(src(main), JACKET_PHOTO);
    assert.equal(src(hover), APPLES);
    assert.match(hover, /data-hover-image="secondary"/);
    assert.equal(productHoverImage('stealth-windrunner-jacket', JACKET_IMAGES, JACKET_PHOTO).src, APPLES);
  });
  test('the secondary is always the 2nd picture of THAT product\'s gallery, never another product\'s upload', () => {
    const A = '/uploads/products/' + 'a'.repeat(32) + '.webp', B = '/uploads/products/' + 'b'.repeat(32) + '.webp', C = '/uploads/products/' + 'c'.repeat(32) + '.webp';
    const one = render(product('pacific-swim-cap', [A, B])); const two = render(product('current-swim-shorts', [C]));
    assert.equal(src(imgs(one)[1]), B);
    assert.ok(!one.includes(C) && !two.includes(A) && !two.includes(B));
    assert.equal(imgs(two).length, 1, 'no secondary: no hover layer, no placeholder');
  });
  test('only saved uploads, approved extras or approved stored photos can be a secondary: a stored demo photo or a numbered variant cannot', () => {
    const html = render(product('cadence-crop-tee', ['/uploads/products/' + '3'.repeat(32) + '.webp', '/images/products/demo/photo-37.webp', '/images/products/fallback/cadence-crop-tee2.webp']));
    assert.ok(!html.includes('photo-37') && !html.includes('cadence-crop-tee2'));
    assert.equal(imgs(html).length, 1, 'nothing qualifies as a secondary: no hover layer');
    assert.ok(!html.includes('data-hover-image'));
  });
  test('the secondary never equals the primary, the placeholder or an empty value', () => {
    const A = '/uploads/products/' + 'a'.repeat(32) + '.webp';
    for (const photos of [[A, A], [A], [], ['/images/products/placeholder.webp', A]]) {
      const hv = productHoverImage('pacific-swim-cap', photos, productCover('pacific-swim-cap', photos).src);
      if (hv?.kind === 'secondary') { assert.notEqual(hv.src, productCover('pacific-swim-cap', photos).src); assert.notEqual(hv.src, productFallbackSrc('pacific-swim-cap')); }
    }
  });
  test('the secondary is taken from the shared gallery rule, so the card and the product page can never disagree about which pictures belong', () => {
    for (const photos of [JACKET_IMAGES, [APPLES], []]) {
      const g = productGallery('stealth-windrunner-jacket', photos).map((s) => s.src);
      const hv = productHoverImage('stealth-windrunner-jacket', photos, productCover('stealth-windrunner-jacket', photos).src);
      if (hv?.kind === 'secondary') assert.ok(g.includes(hv.src));
    }
  });
  test('the card source selects the hover image only through productHoverImage and never reads a raw array entry', () => {
    const s = readFileSync(new URL('../src/components/ProductCard.tsx', import.meta.url), 'utf8');
    assert.match(s, /productHoverImage\(p\.slug, p\.images, cover\.src\)/);
    assert.doesNotMatch(s, /p\.images\[\d\]/);
  });
});
