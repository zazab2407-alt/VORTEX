// COD payment collection and refunds: authorization, eligibility, amounts, idempotency, concurrency, legacy orders and history.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('codpayments') && 'set MONGO_TEST_URI to run database tests';

describe('COD payments and refunds', { skip }, () => {
  let t, call, models, admin, cookieOf;
  before(async () => {
    t = await setupApi('codpayments'); call = t.call; models = t.models;
    await models.Product.updateMany({}, { $set: { 'variants.$[].stock': 500 } }); // plenty of stock: these tests are about money, not inventory
    admin = (m, p, body) => call(m, p, { cookie: t.adminCookie, body });
    cookieOf = { alice: t.aliceCookie };
  });
  after(async () => { if (t) await t.close(); });

  /** Places a COD order (guest unless `cookie` given) and returns the order as the API reports it. */
  const place = async (cookie, qty = 2) => {
    const r = await call('POST', '/orders', { cookie, body: t.orderBody([await t.line('apex-performance-tee', 'L', 'Black', qty)]) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.order;
  };
  const advance = async (id, to) => {
    const steps = ['confirmed', 'processing', 'shipped', 'delivered'];
    for (const s of steps.slice(0, steps.indexOf(to) + 1)) {
      const r = await admin('PATCH', `/admin/orders/${id}/status`, { status: s });
      assert.equal(r.status, 200, `advance to ${s}: ${JSON.stringify(r.body)}`);
    }
  };
  /** A delivered COD order, ready for payment work. */
  const delivered = async (cookie, qty) => { const o = await place(cookie, qty); await advance(o.id, 'delivered'); return o; };
  const key = () => randomUUID();
  const collect = (id, amount, k = key()) => admin('POST', `/admin/orders/${id}/collect`, { amount, idempotencyKey: k });
  const refund = (id, amount, reason = 'Customer returned the item', k = key()) => admin('POST', `/admin/orders/${id}/refunds`, { amount, reason, idempotencyKey: k });
  const dbOrder = (id) => models.Order.findById(id).lean();

  describe('new orders and fulfilment', () => {
    test('a new COD order starts unpaid, even if the client tries to force it paid', async () => {
      const body = { ...t.orderBody([await t.line('apex-performance-tee', 'M', 'Black')]), paymentStatus: 'paid', amountCollected: 999, amountRefunded: 0, paymentLedger: [{ kind: 'collection', amount: 999 }], paymentMethod: 'cod' };
      const r = await call('POST', '/orders', { body });
      assert.equal(r.status, 201);
      assert.equal(r.body.data.order.paymentStatus, 'pending');
      assert.equal(r.body.data.order.paymentState, 'unpaid');
      assert.equal(r.body.data.order.amountCollected, 0);
      const d = await dbOrder(r.body.data.order.id);
      assert.equal(d.paymentLedger.length, 0, 'client-supplied ledger entries are ignored');
    });
    test('delivering an order never marks it collected', async () => {
      const o = await delivered(undefined, 1);
      const d = (await admin('GET', `/admin/orders/${o.id}`)).body.data;
      assert.equal(d.status, 'delivered'); assert.equal(d.paymentStatus, 'pending'); assert.equal(d.paymentState, 'unpaid'); assert.equal(d.amountCollected, 0);
    });
    test('a status change cannot smuggle payment fields in', async () => {
      const o = await place(undefined, 1);
      const r = await admin('PATCH', `/admin/orders/${o.id}/status`, { status: 'confirmed', paymentStatus: 'paid', amountCollected: 50 });
      assert.equal(r.status, 200);
      assert.equal(r.body.data.paymentStatus, 'pending'); assert.equal(r.body.data.amountCollected, 0);
    });
  });

  describe('authorization', () => {
    test('anonymous and customer collection and refund attempts are refused and change nothing', async () => {
      const o = await delivered(cookieOf.alice, 1);
      const body = { amount: o.total, idempotencyKey: key() };
      assert.equal((await call('POST', `/admin/orders/${o.id}/collect`, { body })).status, 401, 'anonymous collect');
      assert.equal((await call('POST', `/admin/orders/${o.id}/collect`, { body, cookie: cookieOf.alice })).status, 403, 'customer collect');
      const rb = { amount: 1, reason: 'Some reason', idempotencyKey: key() };
      assert.equal((await call('POST', `/admin/orders/${o.id}/refunds`, { body: rb })).status, 401, 'anonymous refund');
      assert.equal((await call('POST', `/admin/orders/${o.id}/refunds`, { body: rb, cookie: cookieOf.alice })).status, 403, 'customer refund');
      assert.equal((await dbOrder(o.id)).paymentLedger.length, 0, 'nothing recorded');
    });
    test('a deactivated admin cannot collect or refund', async () => {
      const o = await delivered(undefined, 1);
      const control = await call('POST', `/admin/orders/${o.id}/collect`, { cookie: t.adminCookie, body: { amount: o.total, idempotencyKey: key() } });
      assert.equal(control.status, 201, 'the active admin still works (control)');
      await models.User.updateOne({ email: 'admin@x.test' }, { $set: { isActive: false } });
      try {
        const refused = await call('POST', `/admin/orders/${o.id}/refunds`, { cookie: t.adminCookie, body: { amount: 1, reason: 'Some reason', idempotencyKey: key() } });
        assert.equal(refused.status, 401, 'deactivated admin session is refused');
      } finally { await models.User.updateOne({ email: 'admin@x.test' }, { $set: { isActive: true } }); }
    });
  });

  describe('collection', () => {
    test('requires a delivered COD order; pending and cancelled orders are refused', async () => {
      const pending = await place(undefined, 1);
      const r1 = await collect(pending.id, pending.total);
      assert.equal(r1.status, 409); assert.match(r1.body.message, /after the order is delivered/);
      const cancelled = await place(undefined, 1);
      await admin('PATCH', `/admin/orders/${cancelled.id}/status`, { status: 'cancelled' });
      assert.equal((await collect(cancelled.id, cancelled.total)).status, 409, 'cancelled order cannot receive cash');
      assert.equal((await dbOrder(cancelled.id)).amountCollected, 0);
    });
    test('the amount must equal the payable total; zero, negative, strings, excess precision and absurd values are rejected', async () => {
      const o = await delivered(undefined, 1);
      for (const bad of [o.total - 1, o.total + 0.01, 0, -o.total, '68', 68.001, 1e9, null]) {
        const r = await collect(o.id, bad);
        assert.equal(r.status, 400, `amount ${JSON.stringify(bad)}`);
      }
      assert.equal((await dbOrder(o.id)).amountCollected, 0, 'no bad amount was recorded');
    });
    test('a missing or malformed idempotency key is rejected', async () => {
      const o = await delivered(undefined, 1);
      assert.equal((await admin('POST', `/admin/orders/${o.id}/collect`, { amount: o.total })).status, 400);
      assert.equal((await admin('POST', `/admin/orders/${o.id}/collect`, { amount: o.total, idempotencyKey: 'short' })).status, 400);
    });
    test('a valid collection is recorded with amount, time, admin identity and key; the order becomes collected', async () => {
      const o = await delivered(undefined, 2);
      const r = await collect(o.id, o.total);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.data.paymentState, 'collected'); assert.equal(r.body.data.paymentStatus, 'paid');
      assert.equal(r.body.data.amountCollected, o.total); assert.equal(r.body.data.refundableAmount, o.total);
      const [entry] = r.body.data.paymentHistory;
      assert.equal(entry.kind, 'collection'); assert.equal(entry.amount, o.total); assert.ok(!Number.isNaN(Date.parse(entry.at)));
      assert.equal(entry.byId, String(t.users.admin._id)); assert.equal(entry.by, 'Admin Amy');
    });
    test('duplicate collection with a new key is rejected; the same key replays the original without a second record', async () => {
      const o = await delivered(undefined, 1);
      const k = key();
      const first = await collect(o.id, o.total, k);
      assert.equal(first.status, 201);
      assert.equal((await collect(o.id, o.total)).status, 409, 'second collection with a new key');
      const replay = await collect(o.id, o.total, k);
      assert.equal(replay.status, 200); assert.equal(replay.body.duplicate, true);
      assert.equal((await dbOrder(o.id)).paymentLedger.filter((e) => e.kind === 'collection').length, 1);
    });
    test('the same key reused for a different amount on the same order is refused', async () => {
      const o = await delivered(undefined, 1);
      const k = key();
      assert.equal((await collect(o.id, o.total, k)).status, 201);
      assert.equal((await collect(o.id, o.total, k)).status, 200, 'same amount is a replay');
      assert.equal((await collect(o.id, o.total + 1, k)).status, 409, 'same key with a different amount is refused');
    });
    test('two different collection requests at the same moment: exactly one is recorded', async () => {
      const o = await delivered(undefined, 1);
      const rs = await Promise.all([collect(o.id, o.total), collect(o.id, o.total)]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
      assert.equal((await dbOrder(o.id)).paymentLedger.length, 1);
    });
    test('two identical requests (same key) at the same moment: both answer, one record', async () => {
      const o = await delivered(undefined, 1);
      const k = key();
      const rs = await Promise.all([collect(o.id, o.total, k), collect(o.id, o.total, k)]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 201]);
      assert.equal((await dbOrder(o.id)).paymentLedger.length, 1);
    });
  });

  describe('refunds', () => {
    test('a refund is refused when nothing was collected', async () => {
      const o = await delivered(undefined, 1);
      const r = await refund(o.id, 1);
      assert.equal(r.status, 409); assert.match(r.body.message, /nothing has been collected/i);
    });
    test('a missing or too-short refund reason is rejected', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      for (const reason of [undefined, '', '  a  ', 'x'.repeat(301)]) {
        const r = await admin('POST', `/admin/orders/${o.id}/refunds`, { amount: 1, reason, idempotencyKey: key() });
        assert.equal(r.status, 400, `reason ${JSON.stringify(reason)}`);
      }
      assert.equal((await dbOrder(o.id)).amountRefunded, 0);
    });
    test('invalid refund amounts are rejected (zero, negative, string, excess precision, too large)', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      for (const bad of [0, -1, '5', 5.555, 1000001, null]) assert.equal((await refund(o.id, bad)).status, 400, `amount ${JSON.stringify(bad)}`);
    });
    test('a partial refund is recorded and leaves the correct remaining balance', async () => {
      const o = await delivered(undefined, 2);
      await collect(o.id, o.total);
      const r = await refund(o.id, 10, 'Damaged on arrival');
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.data.paymentState, 'partially_refunded'); assert.equal(r.body.data.paymentStatus, 'paid');
      assert.equal(r.body.data.amountRefunded, 10); assert.equal(r.body.data.refundableAmount, round(o.total - 10));
      const refundEntry = r.body.data.paymentHistory.find((e) => e.kind === 'refund');
      assert.equal(refundEntry.reason, 'Damaged on arrival'); assert.equal(refundEntry.by, 'Admin Amy');
    });
    test('multiple partial refunds accumulate and a refund over the remaining balance is rejected', async () => {
      const o = await delivered(undefined, 2);
      await collect(o.id, o.total);
      const a = round(o.total * 0.4);
      const b = round(o.total * 0.4);
      assert.equal((await refund(o.id, a)).status, 201);
      assert.equal((await refund(o.id, b)).status, 201);
      const remaining = round(o.total - a - b);
      const over = await refund(o.id, round(remaining + 0.01));
      assert.equal(over.status, 400);
      assert.match(over.body.message, new RegExp(`remaining refundable amount \\(${remaining.toFixed(2).replace('.', '\\.')}\\)`));
      assert.equal(round((await dbOrder(o.id)).amountRefunded), round(a + b));
    });
    test('refunding exactly the remaining balance completes the refund (refunded, paymentStatus refunded)', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      await refund(o.id, round(o.total / 2));
      const last = await refund(o.id, round(o.total - round(o.total / 2)));
      assert.equal(last.status, 201);
      assert.equal(last.body.data.paymentState, 'refunded'); assert.equal(last.body.data.paymentStatus, 'refunded'); assert.equal(last.body.data.refundableAmount, 0);
      assert.equal((await refund(o.id, 0.01)).status, 400, 'nothing left to refund');
    });
    test('a full refund in one go is recorded as refunded', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      const r = await refund(o.id, o.total);
      assert.equal(r.status, 201); assert.equal(r.body.data.paymentState, 'refunded');
    });
    test('the same refund key replays the original; reusing it for a different refund is refused', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      const k = key();
      assert.equal((await refund(o.id, 5, 'Wrong size sent', k)).status, 201);
      const replay = await refund(o.id, 5, 'Wrong size sent', k);
      assert.equal(replay.status, 200); assert.equal(replay.body.duplicate, true);
      assert.equal((await refund(o.id, 6, 'Wrong size sent', k)).status, 409, 'same key, different amount');
      assert.equal((await dbOrder(o.id)).amountRefunded, 5, 'refunded exactly once');
    });
    test('two concurrent refunds that together exceed the collected amount: only one is recorded', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      const half = round(o.total * 0.6);
      const rs = await Promise.all([refund(o.id, half, 'First reason'), refund(o.id, half, 'Second reason')]);
      const statuses = rs.map((r) => r.status).sort();
      // One succeeds. The loser is refused by whichever check it reaches first, depending on timing: 400 if it reads the order after
      // the winner committed, 409 if it had already read it. Both are correct refusals; the rule under test is that only one is recorded.
      assert.equal(statuses[0], 201, `one refund succeeds: ${statuses}`);
      assert.ok([400, 409].includes(statuses[1]), `the other is refused: ${statuses}`);
      const d = await dbOrder(o.id);
      assert.equal(d.amountRefunded, half);
      assert.equal(d.paymentLedger.filter((e) => e.kind === 'refund').length, 1);
      assert.ok(d.amountRefunded <= d.amountCollected);
    });
    test('two concurrent refunds with the same key: one record', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      const k = key();
      const rs = await Promise.all([refund(o.id, 4, 'Same request', k), refund(o.id, 4, 'Same request', k)]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 201]);
      assert.equal((await dbOrder(o.id)).paymentLedger.filter((e) => e.kind === 'refund').length, 1);
      assert.equal((await dbOrder(o.id)).amountRefunded, 4);
    });
  });

  describe('legacy auto-paid orders', () => {
    /** Simulates an order marked paid by the OLD delivery rule (no ledger entry, no collection). */
    const legacyOrder = async () => {
      const o = await delivered(undefined, 1);
      await models.Order.collection.updateOne({ _id: new t.mongoose.Types.ObjectId(o.id) }, { $set: { paymentStatus: 'paid' } });
      return o;
    };
    test('an old auto-paid order is Legacy Unverified: not collected, and it cannot be refunded', async () => {
      const o = await legacyOrder();
      const d = (await admin('GET', `/admin/orders/${o.id}`)).body.data;
      assert.equal(d.paymentState, 'legacy_unverified'); assert.equal(d.amountCollected, 0); assert.equal(d.paymentHistory.length, 0);
      assert.equal((await refund(o.id, 1)).status, 409, 'nothing was verified, so nothing to refund');
    });
    test('an admin can verify a legacy order once, with an explicit record flagged as a legacy verification', async () => {
      const o = await legacyOrder();
      const r = await collect(o.id, o.total);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.data.paymentState, 'collected');
      assert.equal(r.body.data.paymentHistory[0].legacyVerification, true);
      assert.equal((await collect(o.id, o.total)).status, 409, 'verified only once');
    });
  });

  describe('history is never overwritten', () => {
    test('earlier collection and refund entries are byte-for-byte unchanged after later operations', async () => {
      const o = await delivered(undefined, 2);
      await collect(o.id, o.total);
      const before = JSON.stringify((await dbOrder(o.id)).paymentLedger);
      await refund(o.id, 20, 'First refund');
      await refund(o.id, 20, 'Second refund');
      const after = (await dbOrder(o.id)).paymentLedger;
      assert.equal(JSON.stringify(after.slice(0, 1)), before, 'the original collection is untouched');
      assert.equal(after.length, 3);
    });
    test('a refund reason is kept exactly as entered (trimmed) and attributed to the admin', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      await admin('POST', `/admin/orders/${o.id}/refunds`, { amount: 3, reason: '  Late delivery  ', idempotencyKey: key() });
      const entry = (await dbOrder(o.id)).paymentLedger.at(-1);
      assert.equal(entry.reason, 'Late delivery'); assert.equal(String(entry.by), String(t.users.admin._id));
    });

    test('if the recording admin account no longer exists, the entry still shows as "Former admin"', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      await models.Order.collection.updateOne({ _id: new t.mongoose.Types.ObjectId(o.id), 'paymentLedger.kind': 'collection' }, { $set: { 'paymentLedger.$.by': new t.mongoose.Types.ObjectId('64b7f0f0f0f0f0f0f0f0f0f0') } });
      const d = (await admin('GET', `/admin/orders/${o.id}`)).body.data;
      assert.equal(d.paymentHistory[0].by, 'Former admin'); assert.equal(d.paymentHistory[0].byId, null);
      assert.equal(d.paymentHistory[0].amount, o.total, 'the amount is still recorded');
    });
  });

  describe('customer view', () => {
    test('the customer sees payment amounts and dates, but not who recorded them or the reasons', async () => {
      const o = await delivered(cookieOf.alice, 1);
      await collect(o.id, o.total);
      await refund(o.id, 5, 'Internal reason only');
      const r = await call('GET', `/orders/${o.orderNumber}`, { cookie: cookieOf.alice });
      assert.equal(r.status, 200);
      const d = r.body.data;
      assert.equal(d.paymentState, 'partially_refunded'); assert.equal(d.amountCollected, o.total); assert.equal(d.amountRefunded, 5);
      assert.equal(d.paymentHistory.length, 2);
      for (const e of d.paymentHistory) {
        assert.ok(!('by' in e) && !('byId' in e) && !('reason' in e), `private field leaked: ${JSON.stringify(e)}`);
      }
    });
    test('a customer cannot see another customer\'s payment history', async () => {
      const o = await delivered(undefined, 1);
      await collect(o.id, o.total);
      const r = await call('GET', `/orders/${o.orderNumber}`, { cookie: cookieOf.alice });
      assert.equal(r.status, 404);
    });
  });

  describe('fulfilment cannot manipulate payment', () => {
    test('cancelling an unpaid order leaves its payment untouched and records no collection', async () => {
      const o = await place(undefined, 1);
      await admin('PATCH', `/admin/orders/${o.id}/status`, { status: 'cancelled' });
      const d = await dbOrder(o.id);
      assert.equal(d.paymentLedger.length, 0); assert.equal(d.amountCollected, 0);
    });
  });
});

const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
