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
    assert.match(bar, /disabled=\{available === false\}/);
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
    assert.match(pd, /if \(!size \|\| \(needsColour && !color\)\) return toast/); // a product WITH colours still needs one; a colourless product needs only a size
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
  test('the desktop reason is shown only on large screens (the mobile bar has its own)', () => {
    // The reason is rendered inside the desktop branch (useMediaQuery min-width 1024px), so small screens never get it. Structure check.
    assert.match(checkout, /\{desktop && \(/);
    assert.match(checkout, /id="checkout-desktop-reason"/);
  });
  test('an invalid form sends nothing and reports the errors (behaviour, via runSubmit)', async () => {
    const { loadTsx: load } = await import('./helpers/loadTsx.mjs');
    const { runSubmit, createSubmitGuard } = load('utils/checkoutSubmit.ts');
    let sent = 0;
    const gate = { quote: { hasIssues: false }, loading: false, error: null, itemCount: 2 };
    const outcome = await runSubmit({ form: { fullName: '', email: 'x', phone: '', city: '', address: '', notes: '' }, gate, guard: createSubmitGuard(), onStart() {}, accountStillMatches: async () => true, send: async () => { sent += 1; } });
    assert.equal(outcome.status, 'invalid');
    assert.ok(outcome.errors.fullName, 'the name error is reported');
    assert.equal(sent, 0, 'no order request is sent for an invalid form');
  });
  test('a second submit while one is running does nothing at all (behaviour, via runSubmit)', async () => {
    const { loadTsx: load } = await import('./helpers/loadTsx.mjs');
    const { runSubmit, createSubmitGuard } = load('utils/checkoutSubmit.ts');
    const form = { fullName: 'Sam Taylor', email: 'sam@example.com', phone: '+20 100 123 4567', city: 'Cairo', address: '12 Nile Street, Floor 3', notes: '' };
    const gate = { quote: { hasIssues: false }, loading: false, error: null, itemCount: 2 };
    const guard = createSubmitGuard();
    let sent = 0;
    let release;
    const slow = () => new Promise((resolve) => { release = resolve; });
    const first = runSubmit({ form, gate, guard, onStart() {}, accountStillMatches: async () => true, send: async () => { sent += 1; await slow(); return 'ok'; } });
    await new Promise((r) => { setImmediate(r); });
    const second = await runSubmit({ form, gate, guard, onStart() {}, accountStillMatches: async () => true, send: async () => { sent += 1; return 'ok'; } });
    assert.equal(second.status, 'busy');
    release();
    assert.equal((await first).status, 'sent');
    assert.equal(sent, 1, 'only one order request was sent');
  });
});
