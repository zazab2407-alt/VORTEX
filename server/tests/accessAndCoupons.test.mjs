// Access control and concurrency regressions (isolated vortex_test_* database):
//   1. every admin route and admin mutation refuses anonymous (401) and customer (403) requests;
//   2. one customer cannot read or cancel another customer's order (IDOR);
//   3. a coupon with a usage limit of 1 cannot be redeemed twice by parallel checkouts.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi } from './helpers.mjs';

let t;
const dbDescribe = process.env.MONGO_TEST_URI ? describe : describe.skip;
before(async () => { if (process.env.MONGO_TEST_URI) t = await setupApi('accessmatrix'); });
after(async () => { if (t) await t.close(); });

const ID = '64b000000000000000000000';
const ADMIN_ROUTES = [
  ['GET', '/admin/events'], ['GET', '/admin/stats'], ['GET', '/admin/products'], ['GET', `/admin/products/${ID}`], ['GET', '/admin/categories'],
  ['POST', '/admin/uploads'], ['DELETE', '/admin/uploads'],
  ['GET', '/admin/orders'], ['GET', `/admin/orders/${ID}`], ['PATCH', `/admin/orders/${ID}/status`], ['POST', `/admin/orders/${ID}/collect`], ['POST', `/admin/orders/${ID}/refunds`],
  ['GET', '/admin/coupons'], ['POST', '/admin/coupons'], ['GET', `/admin/coupons/${ID}`], ['PATCH', `/admin/coupons/${ID}`], ['DELETE', `/admin/coupons/${ID}`],
  ['GET', '/admin/customers'], ['GET', `/admin/customers/${ID}`], ['PATCH', `/admin/customers/${ID}/status`],
  ['POST', '/categories'], ['PUT', `/categories/${ID}`], ['PATCH', `/categories/${ID}`], ['DELETE', `/categories/${ID}`],
  ['POST', '/products'], ['PUT', `/products/${ID}`], ['PATCH', `/products/${ID}`], ['PATCH', `/products/${ID}/stock`], ['DELETE', `/products/${ID}`],
];

dbDescribe('every admin route refuses people who are not an admin', () => {
  test('anonymous requests get 401 and customer requests get 403, on every route', async () => {
    const failures = [];
    for (const [method, path] of ADMIN_ROUTES) {
      const body = method === 'GET' || method === 'DELETE' ? undefined : {};
      const anon = await t.call(method, path, { body });
      const cust = await t.call(method, path, { body, cookie: t.aliceCookie });
      if (anon.status !== 401) failures.push(`${method} ${path}: anonymous got ${anon.status}`);
      if (cust.status !== 403) failures.push(`${method} ${path}: customer got ${cust.status}`);
    }
    assert.deepEqual(failures, []);
  });
  test('the same routes are reachable for an admin (the refusal above is about the role, not a broken route)', async () => {
    for (const path of ['/admin/stats', '/admin/products', '/admin/categories', '/admin/orders', '/admin/coupons', '/admin/customers']) {
      const r = await t.call('GET', path, { cookie: t.adminCookie });
      assert.equal(r.status, 200, `${path} -> ${r.status}`);
    }
  });
});

dbDescribe('a customer cannot reach another customer\'s order', () => {
  test('Bob cannot read or cancel Alice\'s order, and it is not in his list', async () => {
    const placed = await t.call('POST', '/orders', { cookie: t.aliceCookie, body: t.orderBody([await t.line('flux-high-waist-leggings', 'M', 'Black')]) });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const { orderNumber } = placed.body.data.order;
    const stock = await t.stockOf('flux-high-waist-leggings', 'M', 'Black');

    assert.equal((await t.call('GET', `/orders/${orderNumber}`, { cookie: t.bobCookie })).status, 404);
    assert.equal((await t.call('POST', `/orders/${orderNumber}/cancel`, { cookie: t.bobCookie, body: {} })).status, 404);
    assert.equal(await t.stockOf('flux-high-waist-leggings', 'M', 'Black'), stock, 'Bob\'s attempt did not restore any stock');
    const mine = (await t.call('GET', '/orders/mine', { cookie: t.bobCookie })).body.data;
    assert.ok(!mine.some((o) => o.orderNumber === orderNumber), 'not listed for Bob');
    assert.equal((await t.call('GET', `/orders/${orderNumber}`)).status, 401, 'anonymous is asked to sign in');
    assert.equal((await t.call('GET', `/orders/${orderNumber}`, { cookie: t.aliceCookie })).status, 200, 'the owner still can');
  });
});

dbDescribe('a coupon limited to one use cannot be used twice by parallel checkouts', () => {
  test('five simultaneous checkouts with the same single-use code: exactly one gets it', async () => {
    await t.models.Coupon.create({ code: 'RACEONE', type: 'fixed', value: 5, usageLimit: 1, isActive: true });
    await t.models.Product.updateOne({ slug: 'flux-high-waist-leggings', variants: { $elemMatch: { size: 'M', color: 'Black' } } }, { $set: { 'variants.$.stock': 50 } });
    const bodies = [];
    for (let i = 0; i < 5; i++) {
      bodies.push(t.orderBody([await t.line('flux-high-waist-leggings', 'M', 'Black')], { couponCode: 'RACEONE', customer: { fullName: `Coupon Racer ${i}`, email: `coupon${i}@x.test`, phone: '0100 000 0000' } }));
    }
    const results = await Promise.all(bodies.map((body) => t.call('POST', '/orders', { body })));
    const coupon = await t.models.Coupon.findOne({ code: 'RACEONE' }).lean();
    assert.equal(coupon.usedCount, 1, 'counted once');
    assert.equal(await t.models.Order.countDocuments({ couponCode: 'RACEONE' }), 1, 'one order carries the discount');
    assert.equal(results.filter((r) => r.status === 201 && r.body.data.order.couponCode === 'RACEONE').length, 1, 'one response confirms it');
    assert.ok(results.every((r) => r.status < 500), `no server error: ${results.map((r) => r.status)}`);
  });
});
