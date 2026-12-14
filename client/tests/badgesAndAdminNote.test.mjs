// "New" / sale badges must not cover the VORTEX wordmark on a placeholder card, and the admin form must say when the store
// is not showing the saved photos. Same loaders and mocks as productCardHover.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const Stub = (props) => h('a', { href: props.to }, props.children);
const Card = loadTsx('components/ProductCard.tsx', {
  'react-router-dom': { Link: Stub },
  '../context/WishlistContext': { useWishlist: () => ({ has: () => false, toggle: () => {} }) },
  '../utils/media': { mediaUrl: (s) => s },
}).default;
const product = (slug, images, extra = {}) => ({ id: slug, slug, name: slug, category: 'Tops', images, price: 10, salePrice: null, isNew: true, reviewCount: 0, rating: 0, colors: [], ...extra });
const render = (p) => renderToStaticMarkup(h(Card, { product: p }));

describe('badges on product cards', () => {
  test('a placeholder card moves "New" and the sale badge to the right, under the heart', () => {
    const html = render(product('cadence-crop-tee', ['/images/products/demo/photo-10.webp'], { salePrice: 8, price: 10 }));
    assert.match(html, /data-badges="right"/);
    assert.match(html, /right-3 top-14 items-end/);
    assert.ok(html.includes('>New<'), 'the badge is still shown');
  });

  test('a card with a real approved photo keeps the badges at the top left', () => {
    for (const slug of ['pace-running-tights', 'stealth-windrunner-jacket']) {
      const html = render(product(slug, ['/images/products/demo/photo-10.webp']));
      assert.match(html, /data-badges="left"/, slug);
      assert.match(html, /left-3 top-3/, slug);
    }
  });
});

describe('admin product form: what the store shows', () => {
  const src = readFileSync(new URL('../src/pages/admin/ProductForm.tsx', import.meta.url), 'utf8');
  test('the note appears only when the store cover differs from the first saved photo, and never replaces or removes the saved photos', () => {
    assert.match(src, /const storeCover = slug && form\.images\[0\] && productImage\(slug, form\.images\[0\]\)\.src !== form\.images\[0\]/);
    assert.match(src, /\{storeCover && \(/);
    assert.match(src, /data-store-image-note/);
    assert.match(src, /Your saved photos are kept/);
    assert.ok(src.includes('form.images.map((url, i)'), 'the saved photos are still listed');
  });
});
