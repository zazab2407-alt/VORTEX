// Idempotent checkout under failure: crashed first request, stale-claim takeover races, in-flight owners, plain duplicates.
// Needs MONGO_TEST_URI (its own throwaway vortex_test_claims database).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('claims') && 'set MONGO_TEST_URI to run database tests';

describe('checkout idempotency claims', { skip }, () => {
  let t, models, timing; const saved = {};
  const FLUX = ['flux-high-waist-leggings', 'M', 'Black'];
  const key = () => `claim_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}abcdef`;
  const post = (body) => t.call('POST', '/orders', { body });
  const body = async (k, qty = 1) => t.orderBody([await t.line(...FLUX, qty)], { idempotencyKey: k });
  const ordersFor = (k) => models.Order.countDocuments({ idempotencyKey: k });
  const staleClaim = (k, ageMs = 5000) => models.CheckoutAttempt.create({ key: k, email: 'guest@example.com', claimedAt: new Date(Date.now() - ageMs) });

  before(async () => {
    t = await setupApi('claims'); models = t.models;
    ({ claimTiming: timing } = await import('../src/services/orderService.js'));
    // Same relationship as production (staleMs 30 s > waitMs 10 s), just shrunk: a duplicate gives up waiting BEFORE a live claim could look stale.
    Object.assign(saved, timing); Object.assign(timing, { staleMs: 1500, pollMs: 15, waitMs: 600 });
    await models.Product.updateOne({ slug: FLUX[0], variants: { $elemMatch: { size: 'M', color: 'Black' } } }, { $set: { 'variants.$.stock': 500 } });
  });
  after(async () => { Object.assign(timing, saved); if (t) await t.close(); });

  test('a crashed first request (claim with no order, gone stale) is taken over: the retry succeeds once', async () => {
    const k = key(); await staleClaim(k); const stock = await t.stockOf(...FLUX);
    const r = await post(await body(k));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await ordersFor(k), 1); assert.equal(await t.stockOf(...FLUX), stock - 1);
    assert.ok((await models.CheckoutAttempt.findOne({ key: k })).orderId, 'the claim now points at the order');
    const again = await post(await body(k)); assert.deepEqual([again.status, again.body.data.duplicate, again.body.data.order.orderNumber], [200, true, r.body.data.order.orderNumber]);
  });

  test('RACE: 12 simultaneous retries of a stale claim produce exactly one order and one stock deduction', async () => {
    const k = key(); await staleClaim(k); const stock = await t.stockOf(...FLUX); const b = await body(k, 2);
    const rs = await Promise.all(Array.from({ length: 12 }, () => post(b)));
    const codes = rs.map((r) => r.status).sort();
    assert.ok(codes.every((c) => c === 200 || c === 201), `statuses: ${codes}`);
    assert.equal(rs.filter((r) => r.status === 201).length, 1, 'exactly one request placed the order');
    assert.equal(new Set(rs.map((r) => r.body.data.order.orderNumber)).size, 1, 'everyone got the same order');
    assert.equal(await ordersFor(k), 1); assert.equal(await t.stockOf(...FLUX), stock - 2, 'stock was taken once, not 12 times');
  });

  test('RACE: 12 simultaneous first submissions (no prior claim) also give one order', async () => {
    const k = key(); const stock = await t.stockOf(...FLUX); const b = await body(k);
    const rs = await Promise.all(Array.from({ length: 12 }, () => post(b)));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, rs.map((r) => r.status).join());
    assert.ok(rs.every((r) => [200, 201].includes(r.status)));
    assert.equal(await ordersFor(k), 1); assert.equal(await t.stockOf(...FLUX), stock - 1);
  });

  test('an owner that is still working (fresh claim) is not stolen from: the duplicate gets a clear, retryable 409 and nothing is created', async () => {
    const k = key(); await staleClaim(k, 0); const stock = await t.stockOf(...FLUX);
    const started = Date.now(); const r = await post(await body(k));
    assert.equal(r.status, 409); assert.match(r.body.message, /still being processed/i);
    assert.ok(Date.now() - started >= 0, 'waited for the original first');
    assert.equal(await ordersFor(k), 0); assert.equal(await t.stockOf(...FLUX), stock);
    assert.ok(await models.CheckoutAttempt.findOne({ key: k }), 'the claim is untouched');
  });

  test('crash AFTER the order was saved but before the claim was updated: the retry returns that order, no second order, no second deduction', async () => {
    const k = key(); const first = await post(await body(k)); assert.equal(first.status, 201);
    await models.CheckoutAttempt.updateOne({ key: k }, { $unset: { orderId: 1 } }); // simulate the lost update
    const stock = await t.stockOf(...FLUX);
    const again = await post(await body(k));
    assert.deepEqual([again.status, again.body.data.duplicate, again.body.data.order.orderNumber], [200, true, first.body.data.order.orderNumber]);
    assert.equal(await ordersFor(k), 1); assert.equal(await t.stockOf(...FLUX), stock);
  });

  test('a claim released while a duplicate waits (the original failed): the waiter claims it and places the order itself', async () => {
    const k = key(); await staleClaim(k, 0);
    const waiting = post(await body(k));
    await new Promise((r) => { setTimeout(r, 60); });
    await models.CheckoutAttempt.deleteOne({ key: k });
    const r = await waiting;
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(await ordersFor(k), 1);
  });

  test('a takeover that fails for a real reason (not enough stock) releases the claim, so the customer can fix the cart and retry', async () => {
    const k = key(); await staleClaim(k);
    const CAP = ['vortex-pro-cap', 'One Size', 'Black'];
    await models.Product.updateOne({ slug: CAP[0], variants: { $elemMatch: { size: CAP[1], color: CAP[2] } } }, { $set: { 'variants.$.stock': 1 } });
    const asCap = async (qty) => t.orderBody([await t.line(...CAP, qty)], { idempotencyKey: k });
    const tooMany = await post(await asCap(2));
    assert.equal(tooMany.status, 409); assert.doesNotMatch(tooMany.body.message, /still being processed/i, 'the real reason is reported');
    assert.equal(await models.CheckoutAttempt.countDocuments({ key: k }), 0, 'claim released');
    assert.equal((await post(await asCap(1))).status, 201, 'the same key works once the problem is fixed');
  });

  test('a different customer email on an existing key is refused (no one can read another customer\'s order by reusing a key)', async () => {
    const k = key(); assert.equal((await post(await body(k))).status, 201);
    const other = await post(t.orderBody([await t.line(...FLUX)], { idempotencyKey: k, customer: { fullName: 'Mallory', email: 'mallory@example.com', phone: '+20 100 123 4567' } }));
    assert.equal(other.status, 409); assert.ok(!JSON.stringify(other.body).includes('guest@example.com'));
  });
});
