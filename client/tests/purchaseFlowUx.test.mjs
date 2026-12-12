// Product Details, Cart and Checkout UX: the mobile purchase bars, reasons for a disabled button, thumbnail state and empty related section.
// These check the source so the business rules stay exactly where they were: the same functions must still be the only way to add or place.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const pd = read('pages/ProductDetail.tsx');
const cart = read('pages/Cart.tsx');
const checkout = read('pages/Checkout.tsx');

describe('Product Details UX', () => {
  test('the selected thumbnail is announced with aria-current', () => {
    assert.match(pd, /aria-current=\{i === img \? 'true' : undefined\}/);
  });
  test('the mobile purchase bar reuses addToCart and is hidden on large screens', () => {
    const bar = pd.slice(pd.indexOf('Mobile-only add-to-cart bar'));
    assert.match(bar, /onClick=\{addToCart\}/);
    assert.match(bar, /disabled=\{stock === 0\}/);
    assert.match(bar, /lg:hidden/);
    assert.match(bar, /\{shopper && \(/, 'admins never see a buy bar');
  });
  test('the page leaves room under the fixed bar', () => {
    assert.match(pd, /container-x py-6 pb-28 lg:py-10/);
  });
  test('the main button says what is missing instead of a bare "Add to cart"', () => {
    assert.match(pd, /'Choose size & colour'/);
  });
  test('the related section is hidden once loaded and empty, but still shown while loading or on success', () => {
    assert.match(pd, /!\(relLoading === false && related\?\.length === 0\)/);
  });
  test('addToCart is still the single place that validates selection and calls the cart', () => {
    assert.equal((pd.match(/cart\.addItem\(/g) ?? []).length, 1);
    assert.match(pd, /if \(!size \|\| !color\) return toast/);
  });
});

describe('Cart UX', () => {
  test('a mobile total + Checkout bar exists, is hidden on large screens, and follows the same blocked rule', () => {
    const bar = cart.slice(cart.indexOf('Mobile only: the total and Checkout'));
    assert.match(bar, /lg:hidden/);
    assert.match(bar, /aria-disabled=\{blocked\}/);
    assert.match(bar, /to="\/checkout"/);
  });
  test('the page leaves room under the fixed bar', () => {
    assert.match(cart, /container-x py-8 pb-28 lg:py-12/);
  });
  test('the blocked rule itself is unchanged', () => {
    assert.match(cart, /const blocked = !quote \|\| quote\.hasIssues \|\| !!error;/);
  });
});

describe('Checkout UX', () => {
  test('the desktop button explains why it is disabled, linked with aria-describedby', () => {
    assert.match(checkout, /id="checkout-desktop-reason"/);
    assert.match(checkout, /aria-describedby=\{blockedReason \? 'checkout-desktop-reason' : undefined\}/);
  });
  test('the desktop reason is hidden on small screens (the mobile bar has its own)', () => {
    assert.match(checkout, /id="checkout-desktop-reason" role="status" className="mt-2 text-center text-xs text-neutral-700 max-lg:hidden"/);
  });
  test('validation, the stock/coupon-aware order request and the account check are untouched', () => {
    assert.match(checkout, /function validate\(f: Form\)/);
    assert.match(checkout, /const errs = validate\(form\);/);
    assert.match(checkout, /await sendCheckout\(keys\.current, orderService\.create, order\)/);
    assert.match(checkout, /scopeFor\(session\?\.id\) !== scope/);
    assert.match(checkout, /paymentMethod: 'cod' as const/);
  });
  test('the submit guard still blocks double submission', () => {
    assert.match(checkout, /if \(inFlight\.current\) return;/);
  });
});
