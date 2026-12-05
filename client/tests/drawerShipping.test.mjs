// Item 13: the cart drawer shows the SERVER quote's free-shipping progress (coupon included), never a local approximation.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { shippingProgress } from '../src/utils/shippingProgress.ts';

const quote = (over = {}) => ({ lines: [], subtotal: 120, discount: 0, shipping: 5, total: 125, hasIssues: false, coupon: null, freeShipping: { threshold: 100, remaining: 0 }, ...over });

describe('shippingProgress (pure)', () => {
  test('remaining: percent is the share of the threshold already reached', () => {
    assert.deepEqual(shippingProgress({ quote: quote({ freeShipping: { threshold: 100, remaining: 25 } }), loading: false, error: null }), { kind: 'remaining', remaining: 25, percent: 75 });
  });
  test('nothing remaining means unlocked', () => { assert.deepEqual(shippingProgress({ quote: quote(), loading: false, error: null }), { kind: 'unlocked' }); });
  test('no quote yet: loading, or unavailable after a failure, never "unlocked"', () => {
    assert.deepEqual(shippingProgress({ quote: null, loading: true, error: null }), { kind: 'loading' });
    assert.deepEqual(shippingProgress({ quote: null, loading: false, error: new Error('x') }), { kind: 'unavailable' });
  });
  test('percent is clamped to 0..100 and survives a zero threshold', () => {
    assert.equal(shippingProgress({ quote: quote({ freeShipping: { threshold: 100, remaining: 500 } }), loading: false, error: null }).percent, 0);
    assert.equal(shippingProgress({ quote: quote({ freeShipping: { threshold: 0, remaining: 5 } }), loading: false, error: null }).percent, 0);
  });
  test('a quote already on screen keeps showing while the next one loads', () => {
    assert.equal(shippingProgress({ quote: quote({ freeShipping: { threshold: 100, remaining: 10 } }), loading: true, error: null }).kind, 'remaining');
  });
});

describe('CartDrawer', () => {
  const calls = [];
  const item = { key: 'p|M|Black', productId: 'p', slug: 'tee', name: 'Tee', image: '', size: 'M', color: 'Black', unitPrice: 60, quantity: 2, maxStock: 9 };
  function render({ isOpen = true, items = [item], subtotal = 120, q = null, loading = false, error = null }) {
    calls.length = 0;
    const mod = loadTsx('components/CartDrawer.tsx', {
      'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children) },
      '../context/CartContext': { useCart: () => ({ isOpen, closeCart() {}, items, subtotal, count: items.reduce((s, i) => s + i.quantity, 0), setQuantity() {}, removeItem() {} }) },
      '../hooks/useCartQuote': { useCartQuote: (opts) => { calls.push(opts); return { quote: q, loading, error, reload() {} }; } },
      '../hooks/useDialogFocus': { useDialogFocus: () => {} },
      '../utils/format': { formatPrice: (n) => `$${Number(n).toFixed(2)}` },
      '../utils/productImage': { productImage: () => ({ src: '/x.webp' }) },
      './Img': { __esModule: true, default: () => h('img') }, './QuantitySelector': { __esModule: true, default: () => h('span', null, 'qty') },
    });
    return renderToStaticMarkup(h(mod.default));
  }

  test('a closed drawer renders nothing and never asks for a quote', () => { assert.equal(render({ isOpen: false }), ''); assert.equal(calls.length, 0); });
  test('an empty cart never asks for a quote either', () => { const html = render({ items: [], subtotal: 0 }); assert.match(html, /Your cart is empty/); assert.equal(calls.length, 0); });
  test('it asks for the quote ONCE, read-only (it must not trim the cart or toast: the cart page does that)', () => { render({ q: quote() }); assert.deepEqual(calls, [{ applyChanges: false }]); });

  test('COUPON: $120 in the cart but only $90 after a $30 coupon: it says $10.00 more, NOT "unlocked" (the old local maths got this wrong)', () => {
    const html = render({ subtotal: 120, q: quote({ subtotal: 120, discount: 30, coupon: { code: 'SAVE30', valid: true }, shipping: 5, total: 95, freeShipping: { threshold: 100, remaining: 10 } }) });
    assert.match(html, /Add <strong>\$10\.00<\/strong> more for/); assert.ok(!html.includes('unlocked'));
    assert.match(html, /width:90%/); assert.match(html, /Discount \(SAVE30\)/); assert.match(html, /-\$30\.00/);
  });
  test('free shipping reached according to the server: unlocked, full bar, no discount row without a discount', () => {
    const html = render({ q: quote() }); assert.match(html, /You have unlocked free shipping!/); assert.match(html, /width:100%/); assert.ok(!html.includes('Discount'));
  });
  test('while the first quote loads it does not guess: no "unlocked", no amount', () => {
    const html = render({ q: null, loading: true }); assert.match(html, /Checking shipping/); assert.ok(!html.includes('unlocked') && !/Add <strong>/.test(html)); assert.match(html, /width:0%/);
  });
  test('when the quote fails it says shipping is calculated at checkout (no invented number)', () => {
    const html = render({ q: null, error: new Error('offline') }); assert.match(html, /Shipping is calculated at checkout/); assert.ok(!html.includes('unlocked'));
  });
  test('the subtotal row is still shown', () => { assert.match(render({ q: quote() }), /Subtotal<\/span><span>\$120\.00/); });
  test('the drawer no longer carries a copy of the shipping threshold', () => {
    const src = fs.readFileSync(new URL('../src/components/CartDrawer.tsx', import.meta.url), 'utf8');
    assert.ok(!/freeThreshold|useShopConfig/.test(src), 'no client-side threshold maths');
  });
});
