// Concurrency regressions for stock and cancellation (real MongoDB replica set, isolated vortex_test_* database).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

let t;
const dbDescribe = process.env.MONGO_TEST_URI ? describe : describe.skip;
before(async () => { if (process.env.MONGO_TEST_URI) t = await setupApi('cancel-race'); });
after(async () => { if (t?.close) await t.close(); });

const FLUX = ['flux-high-waist-leggings', 'M', 'Black'];
const setStock = (slug, size, color, stock) => t.models.Product.updateOne({ slug, variants: { $elemMatch: { size, color } } }, { $set: { 'variants.$.stock': stock } });

dbDescribe('stock is restored exactly once, and never goes negative', () => {
  test('two cancellations of the same order in parallel: one succeeds, the stock comes back once', async () => {
    await setStock(FLUX[0], FLUX[1], FLUX[2], 10);
    const placed = await t.call('POST', '/orders', { body: t.orderBody([await t.line(...FLUX, 2)]), cookie: t.aliceCookie });
    assert.equal(placed.status, 201);
    const { orderNumber } = placed.body.data.order;
    assert.equal(await t.stockOf(...FLUX), 8, 'two units taken');

    const [a, b] = await Promise.all([
      t.call('POST', `/orders/${orderNumber}/cancel`, { cookie: t.aliceCookie }),
      t.call('POST', `/orders/${orderNumber}/cancel`, { cookie: t.aliceCookie }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], 'exactly one cancel wins');
    assert.equal(await t.stockOf(...FLUX), 10, 'the two units came back exactly once');
  });

  test('cancelling again after success is refused and changes nothing', async () => {
    const placed = await t.call('POST', '/orders', { body: t.orderBody([await t.line(...FLUX, 1)]), cookie: t.aliceCookie });
    const { orderNumber } = placed.body.data.order;
    await t.call('POST', `/orders/${orderNumber}/cancel`, { cookie: t.aliceCookie });
    const before = await t.stockOf(...FLUX);
    const again = await t.call('POST', `/orders/${orderNumber}/cancel`, { cookie: t.aliceCookie });
    assert.equal(again.status, 409);
    assert.equal(await t.stockOf(...FLUX), before, 'no second restore');
  });

  test('parallel orders for the LAST unit: exactly one succeeds, stock ends at 0 and never below', async () => {
    await setStock(FLUX[0], FLUX[1], FLUX[2], 1);
    const bodies = [];
    for (let i = 0; i < 5; i++) {
      bodies.push(t.orderBody([await t.line(...FLUX, 1)], { customer: { fullName: `Racer ${i}`, email: `racer${i}@x.test`, phone: '0100 000 0000' } }));
    }
    const results = await Promise.all(bodies.map((body) => t.call('POST', '/orders', { body })));
    const created = results.filter((r) => r.status === 201).length;
    assert.equal(created, 1, 'one unit, one order');
    assert.equal(await t.stockOf(...FLUX), 0, 'stock is exactly 0');
    assert.ok((await t.models.Product.findOne({ slug: FLUX[0] }).lean()).variants.every((v) => v.stock >= 0), 'no negative stock anywhere');
  });
});
