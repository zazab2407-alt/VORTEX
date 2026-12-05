// Item 14: the idempotency key is kept for retries of the SAME order and regenerated when the order changes after a failed attempt.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkoutFingerprint, makeKeyKeeper, newCheckoutKey, sendCheckout } from '../src/utils/checkoutKey.ts';

const base = () => ({
  items: [{ productId: 'p1', size: 'M', color: 'Black', quantity: 1 }], couponCode: null,
  customer: { fullName: 'Sam Taylor', email: 'sam@example.com', phone: '+20 100 123 4567' },
  shippingAddress: { address: '12 Nile St', city: 'Cairo' }, paymentMethod: 'cod',
});
const counter = () => { let n = 0; return () => `key-${++n}`; };

/** A fake server call that records every request and fails or succeeds as told. */
function fakeCreate(outcomes) {
  const sent = [];
  const create = async (body) => { sent.push(body); const o = outcomes.shift() ?? 'ok'; if (o === 'ok') return { order: { orderNumber: 'VTX-1' } }; throw Object.assign(new Error(o), { status: o === 'offline' ? 0 : 409 }); };
  return { create, sent };
}

describe('newCheckoutKey', () => {
  test('is unique, prefixed and url-safe', () => { const a = newCheckoutKey(), b = newCheckoutKey(); assert.notEqual(a, b); assert.match(a, /^co_[0-9a-f]{32}$/); });
});

describe('checkoutFingerprint', () => {
  test('identical orders have identical fingerprints, whatever the order of the cart lines', () => {
    const a = base(); a.items.push({ productId: 'p2', size: 'L', color: 'Red', quantity: 2 });
    const b = base(); b.items = [...a.items].reverse(); assert.equal(checkoutFingerprint(a), checkoutFingerprint(b));
  });
  test('every field the server acts on changes it', () => {
    const f0 = checkoutFingerprint(base()); const variants = [
      (o) => { o.items[0].quantity = 2; }, (o) => { o.items[0].size = 'L'; }, (o) => { o.items[0].color = 'Red'; }, (o) => { o.items[0].productId = 'p9'; }, (o) => { o.items.push({ productId: 'p2', size: 'M', color: 'Black', quantity: 1 }); },
      (o) => { o.couponCode = 'SAVE10'; }, (o) => { o.customer.fullName = 'Other'; }, (o) => { o.customer.email = 'x@example.com'; }, (o) => { o.customer.phone = '+20 100 999 9999'; },
      (o) => { o.shippingAddress.address = 'Elsewhere'; }, (o) => { o.shippingAddress.city = 'Giza'; }, (o) => { o.shippingAddress.notes = 'Ring twice'; }, (o) => { o.paymentMethod = 'card'; },
    ];
    for (const [i, mutate] of variants.entries()) { const o = base(); mutate(o); assert.notEqual(checkoutFingerprint(o), f0, `variant ${i}`); }
  });
});

describe('sendCheckout (what the checkout page calls)', () => {
  test('RETRY OF AN UNCHANGED ORDER after a failure keeps the SAME key (a network failure may have created the order)', async () => {
    const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['offline', 'offline', 'ok']);
    await assert.rejects(sendCheckout(keys, create, base())); await assert.rejects(sendCheckout(keys, create, base())); await sendCheckout(keys, create, base());
    assert.deepEqual(sent.map((s) => s.idempotencyKey), ['key-1', 'key-1', 'key-1']);
  });
  test('CHANGED CART after a failure gets a NEW key', async () => {
    const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['Stock changed', 'ok']);
    await assert.rejects(sendCheckout(keys, create, base()));
    const changed = base(); changed.items[0].quantity = 3; await sendCheckout(keys, create, changed);
    assert.deepEqual(sent.map((s) => s.idempotencyKey), ['key-1', 'key-2']);
  });
  test('a changed form field or coupon after a failure also gets a new key', async () => {
    for (const mutate of [(o) => { o.customer.phone = '+20 100 999 9999'; }, (o) => { o.couponCode = 'SAVE10'; }, (o) => { o.shippingAddress.address = 'New address'; }, (o) => { o.shippingAddress.notes = 'Call first'; }]) {
      const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['nope', 'ok']);
      await assert.rejects(sendCheckout(keys, create, base())); const o = base(); mutate(o); await sendCheckout(keys, create, o);
      assert.notEqual(sent[1].idempotencyKey, sent[0].idempotencyKey);
    }
  });
  test('the new key is then kept for retries of the changed order', async () => {
    const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['a', 'b', 'ok']);
    await assert.rejects(sendCheckout(keys, create, base())); const changed = base(); changed.items[0].quantity = 2;
    await assert.rejects(sendCheckout(keys, create, changed)); await sendCheckout(keys, create, changed);
    assert.deepEqual(sent.map((s) => s.idempotencyKey), ['key-1', 'key-2', 'key-2']);
  });
  test('changing the order and changing it BACK before retrying keeps the original key (it is the same order again)', async () => {
    const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['a', 'ok']);
    await assert.rejects(sendCheckout(keys, create, base()));
    const wandered = base(); wandered.items[0].quantity = 5; assert.notEqual(checkoutFingerprint(wandered), checkoutFingerprint(base())); // edited, but never sent
    await sendCheckout(keys, create, base()); assert.deepEqual(sent.map((s) => s.idempotencyKey), ['key-1', 'key-1']);
  });
  test('without any failure the key never changes, even if the payload does (nothing was sent and failed)', async () => {
    const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['ok', 'ok']);
    await sendCheckout(keys, create, base()); const other = base(); other.items[0].quantity = 2; await sendCheckout(keys, create, other);
    assert.deepEqual(sent.map((s) => s.idempotencyKey), ['key-1', 'key-1']);
  });
  test('the original error is rethrown unchanged', async () => {
    const keys = makeKeyKeeper(counter()); const err = Object.assign(new Error('boom'), { status: 500 });
    await assert.rejects(sendCheckout(keys, async () => { throw err; }, base()), (e) => e === err);
  });
  test('the key is sent inside the order body, next to the order fields', async () => {
    const keys = makeKeyKeeper(counter()); const { create, sent } = fakeCreate(['ok']); await sendCheckout(keys, create, base());
    assert.deepEqual(Object.keys(sent[0]).sort(), ['couponCode', 'customer', 'idempotencyKey', 'items', 'paymentMethod', 'shippingAddress']);
  });
});

describe('the checkout page uses it', () => {
  const src = fs.readFileSync(new URL('../src/pages/Checkout.tsx', import.meta.url), 'utf8');
  test('through sendCheckout and one key keeper per page visit, with no leftover fixed key', () => {
    assert.match(src, /useRef\(makeKeyKeeper\(\)\)/); assert.match(src, /sendCheckout\(keys\.current, orderService\.create, order\)/);
    assert.doesNotMatch(src, /key\.current/); assert.doesNotMatch(src, /newKey\(\)/);
  });
});
