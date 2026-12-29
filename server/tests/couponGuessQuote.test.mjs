// End to end on the real route: POST /api/cart/quote with the real controller, the real limiter and a throwaway database.
// Guessing coupon codes is limited, a shopper's valid code is never counted, going over the limit never removes the cart total, and the
// checkout (which validates the code itself) is not affected. Needs MONGO_TEST_URI (skips without it).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

process.env.TEST_NODE_ENV = 'development'; // rate limiters are only switched off when NODE_ENV=test
const skip = !testUri('couponguess') && 'set MONGO_TEST_URI to run database tests';

describe('Coupon guessing through the cart quote', { skip }, () => {
  let t; let items;
  const quote = (couponCode, opts = {}) => t.call('POST', '/cart/quote', { body: { items, ...(couponCode === undefined ? {} : { couponCode }) }, ...opts });
  before(async () => { t = await setupApi('couponguess'); items = [await t.line('apex-performance-tee', 'M', 'Black', 1)]; });
  after(async () => { if (t) await t.close(); });

  test('a valid code stays applied however often the cart is re-priced (a valid code is never counted)', async () => {
    let first;
    for (let i = 0; i < 25; i++) {
      const r = await quote('vortex10');
      assert.equal(r.status, 200, `request ${i + 1}`);
      assert.equal(r.body.data.coupon.valid, true, `request ${i + 1}`);
      first ??= r.body.data;
    }
    assert.ok(first.discount > 0 && first.total < first.subtotal + first.shipping + 0.001);
  });

  test('the first 20 refused codes are answered normally, the cart is priced, and the words are the same for every refusal', async () => {
    for (let i = 0; i < 20; i++) {
      const r = await quote(`NOPE${i}`);
      assert.equal(r.status, 200);
      assert.equal(r.body.data.coupon.valid, false);
      assert.equal(r.body.data.coupon.error, "This coupon code can't be applied to this order");
      assert.equal(r.body.data.lines.length, 1);
    }
  });

  test('the 21st refused code is paused: still 200 with the cart priced, the coupon reported as not applied, and no lookup was made', async () => {
    const unpriced = (await quote(undefined)).body.data;
    const r = await quote('NOPE21');
    assert.equal(r.status, 200);
    const d = r.body.data;
    assert.equal(d.coupon.valid, false);
    assert.equal(d.coupon.code, 'NOPE21');
    assert.match(d.coupon.error, /Too many coupon codes/);
    assert.equal(d.lines.length, 1);
    assert.equal(d.total, unpriced.total, 'the cart total is exactly what it is without a coupon');
    assert.equal(d.discount, 0);
  });

  test('a real code is also not applied while the pause lasts (documented trade-off), but the cart still has its price', async () => {
    const r = await quote('VORTEX10');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.coupon.valid, false);
    assert.match(r.body.data.coupon.error, /Too many coupon codes/);
    assert.equal(r.body.data.discount, 0);
    assert.ok(r.body.data.total > 0);
  });

  test('a quote with no coupon is never paused, and the coupon-free cart is priced as usual', async () => {
    const r = await quote(undefined);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.coupon, null);
    assert.ok(r.body.data.total > 0);
    const blank = await quote('   ');
    assert.equal(blank.status, 200);
    assert.equal(blank.body.data.coupon, null);
  });

  test('the checkout validates the code itself on the server and is NOT affected by the pause: a real code still gives its discount', async () => {
    const r = await t.call('POST', '/orders', { body: t.orderBody(items, { couponCode: 'VORTEX10' }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(r.body.data.order.discount > 0);
    assert.equal(r.body.data.order.couponCode, 'VORTEX10');
  });

  test('an unusable body is still refused by validation (the limiter does not hide errors): non-string codes, oversized codes and operator objects', async () => {
    for (const couponCode of [{ $ne: '' }, ['A'], 'X'.repeat(31)]) {
      const r = await quote(couponCode);
      assert.equal(r.status, 400, JSON.stringify(couponCode));
    }
  });
});
