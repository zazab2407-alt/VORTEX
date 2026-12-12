// How an image is DISPLAYED: placeholders are shown whole (object-fit: contain), real photos keep their cropping (object-cover),
// and the plain last-resort block never clips its wordmark. Img runs through fake React hooks, as in imgFallback.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadTsx } from './helpers/loadTsx.mjs';

const { PRODUCTS, slugOf } = await import('../../server/src/seed/catalog.js');
const { productImage } = loadTsx('utils/productImage.ts');
const { isPlaceholderSrc } = loadTsx('components/Img.tsx', { react: { useState: () => [0, () => {}], useEffect: () => {} }, '../utils/media': { mediaUrl: (s) => s } });

function mount(props) {
  let failures = 0;
  const react = {
    useState: () => [failures, (v) => { failures = typeof v === 'function' ? v(failures) : v; }],
    useEffect: () => {},
  };
  const Img = loadTsx('components/Img.tsx', { react, '../utils/media': { mediaUrl: (s) => s } }).default;
  return { render: () => Img(props), fail: () => Img(props).props.onError() };
}
const isBlock = (el) => el.type === 'div' && el.props.role === 'img';

describe('placeholders are shown whole, never cropped', () => {
  test('a placeholder is drawn with object-fit: contain and its own dark background', () => {
    const el = mount({ src: '/images/products/placeholders/core-duffel-bag.webp', alt: 'Core', className: 'h-20 w-16 object-cover' }).render();
    assert.equal(el.props.style.objectFit, 'contain');
    assert.equal(el.props.style.backgroundColor, '#0A0A0A');
    assert.equal(el.props.className, 'h-20 w-16 object-cover', 'the caller class is kept; the inline style decides the fit');
  });

  test('a placeholder that came in as the fallback is also whole', () => {
    const m = mount({ src: '/images/products/demo/missing.webp', fallbackSrc: '/images/products/placeholders/core-duffel-bag.webp', alt: 'Core' });
    m.fail();
    assert.equal(m.render().props.style.objectFit, 'contain');
  });

  test('the landscape placeholder (cadence-crop-tee) is also shown whole in a portrait box', () => {
    const el = mount({ src: '/images/products/placeholders/cadence-crop-tee.webp', alt: 'Cadence', className: 'aspect-[4/5] w-full object-cover' }).render();
    assert.equal(el.props.style.objectFit, 'contain');
  });

  test('every product placeholder path is recognised as a placeholder', () => {
    for (const p of PRODUCTS) assert.equal(isPlaceholderSrc(`/images/products/placeholders/${slugOf(p.name)}.webp`), true, slugOf(p.name));
  });
});

describe('real photos keep their own cropping (global rendering is unchanged)', () => {
  test('a real photo keeps the caller object-cover and gets no inline fit', () => {
    const el = mount({ src: '/images/products/demo/core-duffel-bag.webp', alt: 'Core', className: 'h-20 w-16 object-cover' }).render();
    assert.equal(el.props.className, 'h-20 w-16 object-cover');
    assert.equal(el.props.style, undefined);
  });

  test('an approved real photo in the fallback folder is not treated as a placeholder', () => {
    assert.equal(isPlaceholderSrc('/images/products/fallback/core-duffel-bag.webp'), false);
    const el = mount({ src: '/images/products/fallback/core-duffel-bag.webp', alt: 'Core', className: 'object-cover' }).render();
    assert.equal(el.props.style, undefined);
  });

  test('a caller style is kept on a real photo', () => {
    const el = mount({ src: '/images/products/demo/core-duffel-bag.webp', alt: 'Core', style: { opacity: 0.5 } }).render();
    assert.equal(el.props.style.opacity, 0.5);
  });
});

describe('the last-resort block never clips its wordmark', () => {
  test('the block scales the VORTEX wordmark to its own width (container query), and never wraps it', () => {
    const m = mount({ alt: 'Tee' });
    const el = m.render();
    assert.ok(isBlock(el));
    assert.equal(el.props.style.containerType, 'inline-size');
    const word = el.props.children;
    assert.match(word.props.style.fontSize, /cqw/);
    assert.equal(word.props.style.whiteSpace, 'nowrap');
    assert.equal(word.props.children, 'VORTEX');
  });

  test('the block is clipped to its own box, so nothing spills into neighbouring cards', () => {
    assert.match(mount({ alt: 'x' }).render().props.className, /overflow-hidden/);
  });
});

describe('storefront products: the real image rules hold for every product', () => {
  test('every product image either is a placeholder (shown whole) or a real photo (cover), never a stretched mix', () => {
    for (const p of PRODUCTS) {
      const slug = slugOf(p.name);
      const src = productImage(slug, undefined).src;
      const el = mount({ src, alt: p.name, className: 'object-cover' }).render();
      if (isPlaceholderSrc(src)) assert.equal(el.props.style.objectFit, 'contain', slug);
      else assert.equal(el.props.style, undefined, slug);
    }
  });
});
