// Dashboard revenue = net recorded cash: Σ amountCollected − Σ amountRefunded, over orders with a recorded collection.
// Refunds are subtracted exactly once; unpaid or pending COD orders never count as revenue. Uses only the isolated test DB.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { testUri, setupApi } from './helpers.mjs';

const skip = !testUri('dashrevenue') && 'set MONGO_TEST_URI to run database tests';
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

describe('Dashboard revenue is net recorded cash', { skip }, () => {
  let t;
  before(async () => {
    t = await setupApi('dashrevenue');
    await t.models.Product.updateMany({}, { $set: { 'variants.$[].stock': 500 } }); // money is under test here, not inventory
  });
  after(async () => { if (t) await t.close(); });

  const stats = async () => (await t.call('GET', '/admin/stats', { cookie: t.adminCookie })).body.data;
  const revenue = async () => (await stats()).totals.revenue;
  const key = (() => { let n = 0; return (p) => `${p}-${String(++n).padStart(4, '0')}-abcdefghij`; })();
  const oid = (id) => new t.mongoose.Types.ObjectId(id);

  /** Places a COD order as Alice and returns its id and number. `total` is set exactly so the figures match the report. */
  async function placeOrder(total) {
    const r = await t.call('POST', '/orders', { cookie: t.aliceCookie, body: t.orderBody([await t.line('apex-performance-tee', 'L', 'Black', 1)]) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.data.order.id;
    if (total !== undefined) await t.models.Order.collection.updateOne({ _id: oid(id) }, { $set: { total } });
    return { id, number: r.body.data.order.orderNumber };
  }
  async function deliver(id) {
    for (const s of ['confirmed', 'processing', 'shipped', 'delivered']) {
      const r = await t.call('PATCH', `/admin/orders/${id}/status`, { cookie: t.adminCookie, body: { status: s } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
  }
  /** A delivered COD order with the given total, ready for payment. */
  async function delivered(total) { const o = await placeOrder(total); await deliver(o.id); return o; }
  const collect = (id, amount) => t.call('POST', `/admin/orders/${id}/collect`, { cookie: t.adminCookie, body: { amount, idempotencyKey: key('c') } });
  const refund = (id, amount) => t.call('POST', `/admin/orders/${id}/refunds`, { cookie: t.adminCookie, body: { amount, reason: 'Test refund', idempotencyKey: key('r') } });

  // Each test starts from an empty set of orders, so figures are exact.
  const reset = () => t.models.Order.deleteMany({});

  test('no refund: revenue equals the collected cash (1000 collected, 1000 revenue)', async () => {
    await reset();
    const o = await delivered(1000);
    assert.equal((await collect(o.id, 1000)).status, 201);
    assert.equal(await revenue(), 1000);
  });

  test('partial refund: 1000 collected, 300 refunded, net revenue 700', async () => {
    await reset();
    const o = await delivered(1000);
    await collect(o.id, 1000);
    assert.equal((await refund(o.id, 300)).status, 201);
    assert.equal(await revenue(), 700);
  });

  test('full refund: 1000 collected, 1000 refunded, net revenue 0', async () => {
    await reset();
    const o = await delivered(1000);
    await collect(o.id, 1000);
    assert.equal((await refund(o.id, 1000)).status, 201);
    assert.equal(await revenue(), 0);
  });

  test('multiple partial refunds accumulate: 1000 − (250 + 250 + 100) = 400', async () => {
    await reset();
    const o = await delivered(1000);
    await collect(o.id, 1000);
    for (const amount of [250, 250, 100]) assert.equal((await refund(o.id, amount)).status, 201);
    assert.equal(await revenue(), 400);
  });

  test('a refund is subtracted exactly once: repeated reads stay at 700, and a further 100 gives 600 (not 500)', async () => {
    await reset();
    const o = await delivered(1000);
    await collect(o.id, 1000);
    await refund(o.id, 300);
    assert.equal(await revenue(), 700); assert.equal(await revenue(), 700, 'a second read does not subtract again');
    await refund(o.id, 100);
    assert.equal(await revenue(), 600);
    const row = await t.models.Order.findById(o.id).lean();
    assert.equal(row.amountRefunded, 400, 'the stored refunded total itself is 400, counted once');
    assert.equal(round2(row.amountCollected - row.amountRefunded), 600, 'and it matches the ledger-derived net');
  });

  test('refused operations do not change revenue (duplicate collection, over-refund)', async () => {
    await reset();
    const o = await delivered(1000);
    await collect(o.id, 1000);
    assert.equal((await collect(o.id, 1000)).status, 409, 'a second collection is refused');
    assert.equal(await revenue(), 1000, 'the refused collection adds nothing');
    assert.equal((await refund(o.id, 1200)).status, 400, 'an over-refund is refused');
    assert.equal(await revenue(), 1000);
  });

  test('pending and undelivered COD orders are not revenue; they show as pending COD', async () => {
    await reset();
    await placeOrder(200); // placed, not delivered
    const d = await delivered(300); // delivered, cash never recorded
    const s = await stats();
    assert.equal(s.totals.revenue, 0);
    assert.deepEqual(s.totals.pendingCod, { orders: 2, amount: 500 });
    await collect(d.id, 300);
    assert.equal(await revenue(), 300);
    assert.deepEqual((await stats()).totals.pendingCod, { orders: 1, amount: 200 }, 'only the undelivered order remains owed');
  });

  test('cancelled orders never count, before or after other payments', async () => {
    await reset();
    const c = await placeOrder(999);
    assert.equal((await t.call('PATCH', `/admin/orders/${c.id}/status`, { cookie: t.adminCookie, body: { status: 'cancelled' } })).status, 200);
    const o = await delivered(1000);
    await collect(o.id, 1000);
    assert.equal(await revenue(), 1000);
  });

  test('a mix across orders nets each order\'s refunds once: (1000 − 300) + 500 = 1200', async () => {
    await reset();
    const a = await delivered(1000); await collect(a.id, 1000); await refund(a.id, 300);
    const b = await delivered(500); await collect(b.id, 500);
    await placeOrder(120); // pending, excluded
    assert.equal(await revenue(), 1200);
  });

  test('an order holds one collection entry, so a second collection never inflates revenue', async () => {
    await reset();
    const o = await delivered(1000);
    await collect(o.id, 1000);
    const again = await collect(o.id, 1000);
    assert.equal(again.status, 409);
    assert.equal(await revenue(), 1000, 'a single collection counts once');
  });

  test('legacy auto-paid orders (no recorded collection) are excluded from revenue and reported apart', async () => {
    await reset();
    const legacy = await delivered(400);
    await t.models.Order.collection.updateOne({ _id: oid(legacy.id) }, { $set: { paymentStatus: 'paid' } });
    const o = await delivered(1000); await collect(o.id, 1000);
    const s = await stats();
    assert.equal(s.totals.revenue, 1000, 'the unverified legacy order is not revenue');
    assert.deepEqual(s.totals.legacyUnverified, { orders: 1, amount: 400 });
  });

  test('date filters: revenue is all-time on the dashboard (no date filter exists), so the total is unaffected by query text', async () => {
    await reset();
    const o = await delivered(1000); await collect(o.id, 1000); await refund(o.id, 300);
    const plain = await t.call('GET', '/admin/stats', { cookie: t.adminCookie });
    const filtered = await t.call('GET', '/admin/stats?from=2000-01-01&to=2000-01-02', { cookie: t.adminCookie });
    assert.equal(plain.body.data.totals.revenue, 700);
    assert.equal(filtered.body.data.totals.revenue, 700, 'stats has no date window, so it is the same all-time figure');
  });
});
