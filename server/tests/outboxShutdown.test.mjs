// E-mail outbox graceful shutdown: after shutdownOutboxWorker() NOTHING new is claimed, a job already in hand gets a bounded chance to
// finish, nothing unfinished is ever marked sent, and everything that did not finish stays retryable (waiting jobs untouched, a hung
// send recovered after its lease). Documented limit unchanged: delivery is at-least-once (a crash after the mail server accepted a
// message but before it was recorded can send one duplicate after the lease expires).
// Disposable database vortex_test_outboxshutdown; mail goes to an in-memory sink.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { testUri } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('outboxshutdown');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const { default: mongoose } = await import('mongoose');
const mailer = await import('../src/services/mailer.js');
const outbox = await import('../src/services/emailOutbox.js');
const { drainNotifications, settleNotifications } = await import('../src/services/orderService.js');
const { EmailOutbox } = await import('../src/models/index.js');

let seq = 0;
const insertOrder = async () => {
  seq += 1;
  const order = {
    _id: new mongoose.Types.ObjectId(), orderNumber: `VX-OBSHUT-${seq}`, status: 'pending',
    customer: { fullName: 'Shutdown Test', email: `obshut${seq}@x.test`, phone: '+20 100 000 0000' },
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Tee', slug: 'tee', size: 'M', color: 'Black', unitPrice: 10, quantity: 1, lineTotal: 10 }],
    subtotal: 10, discount: 0, shippingCost: 0, total: 10, paymentMethod: 'cod', paymentStatus: 'pending',
    shippingAddress: { address: '1 Test St', city: 'Cairo' }, createdAt: new Date(), updatedAt: new Date(),
  };
  await mongoose.connection.collection('orders').insertOne(order);
  return order;
};
const job = (orderId) => EmailOutbox.findOne({ dedupeKey: outbox.confirmationKey(orderId) }).lean();
const queued = async () => { const o = await insertOrder(); await outbox.enqueueOrderConfirmation(o._id); return o; };
const claimed = (o) => until(async () => (await job(o._id)).status === 'processing', 'the job to be claimed');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

describe('outbox shutdown', { skip }, () => {
  const sink = createMailSink();
  before(async () => {
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    await EmailOutbox.init();
    mailer.setTransportForTests(sink);
  });
  const quiesce = async () => {
    outbox.stopOutboxWorker();
    outbox.resetOutboxShutdownForTests();
    await outbox.settleOutboxPumps();
    await settleNotifications();
  };
  after(async () => {
    await quiesce();
    mailer.setTransportForTests(null);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await quiesce();
    sink.clear(); sink.delayMs = 0; sink.failWith = null;
    await EmailOutbox.deleteMany({});
  });

  test('idle: shutdown stops the timers, drain returns at once, and nothing was claimed or sent', async () => {
    outbox.startOutboxWorker();
    await outbox.settleOutboxPumps();
    assert.equal(outbox.isOutboxWorkerRunning(), true);
    outbox.shutdownOutboxWorker();
    assert.equal(outbox.isOutboxWorkerRunning(), false, 'poll and cleanup timers are cleared');
    assert.equal(outbox.isOutboxShuttingDown(), true);
    const t0 = Date.now();
    assert.equal(await drainNotifications(5000), true);
    assert.ok(Date.now() - t0 < 500);
    assert.equal(sink.sent.length, 0);
    assert.equal(await EmailOutbox.countDocuments({}), 0);
  });

  test('repeated shutdown (and repeated drain) is safe and changes nothing', async () => {
    outbox.startOutboxWorker();
    assert.doesNotThrow(() => { outbox.shutdownOutboxWorker(); outbox.shutdownOutboxWorker(); outbox.shutdownOutboxWorker(); });
    assert.equal(outbox.isOutboxWorkerRunning(), false);
    assert.equal(await drainNotifications(1000), true);
    assert.equal(await drainNotifications(1000), true);
    assert.equal(outbox.isOutboxShuttingDown(), true);
  });

  test('in flight: the send that was already under way finishes and is recorded BEFORE drain returns', async () => {
    sink.delayMs = 500;
    const o = await queued();
    outbox.pump();
    await claimed(o);
    assert.equal(sink.sent.length, 0, 'still being sent when shutdown starts');
    outbox.shutdownOutboxWorker();
    assert.notEqual((await job(o._id)).status, 'sent', 'never marked sent before the mail server accepted it');
    assert.equal(await drainNotifications(5000), true);
    assert.equal(sink.to(o.customer.email).length, 1);
    const row = await job(o._id);
    assert.equal(row.status, 'sent');
    assert.equal(row.attempts, 1);
    assert.equal(row.lockedBy ?? null, null, 'lease released');
  });

  test('waiting jobs: with one in flight, the others are NOT claimed during shutdown and stay pending and untouched', async () => {
    sink.delayMs = 400;
    const first = await queued(); const w1 = await queued(); const w2 = await queued();
    // make sure the first is the one claimed (oldest nextAttemptAt)
    await EmailOutbox.updateOne({ dedupeKey: outbox.confirmationKey(first._id) }, { nextAttemptAt: new Date(Date.now() - 60_000) });
    outbox.pump();
    await claimed(first);
    outbox.shutdownOutboxWorker();
    assert.equal(await drainNotifications(5000), true);
    assert.equal(sink.sent.length, 1, 'only the job already in hand was sent');
    assert.equal((await job(first._id)).status, 'sent');
    for (const w of [w1, w2]) {
      const row = await job(w._id);
      assert.equal(row.status, 'pending', 'still waiting, so the next start sends it');
      assert.equal(row.attempts, 0, 'no attempt was consumed');
      assert.equal(row.lockedBy ?? null, null);
      assert.equal(sink.to(w.customer.email).length, 0);
    }
  });

  test('after shutdown a new pump (for example a checkout that finishes late) claims nothing', async () => {
    outbox.shutdownOutboxWorker();
    const o = await queued();
    await outbox.pump();
    await drainNotifications(1000);
    const row = await job(o._id);
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 0);
    assert.equal(sink.sent.length, 0);
  });

  test('drain timeout: a hung mail server cannot hold shutdown; the job is not marked sent and is still owned under a lease', async () => {
    sink.delayMs = 1500;
    const o = await queued();
    outbox.pump();
    await claimed(o);
    outbox.shutdownOutboxWorker();
    const t0 = Date.now();
    assert.equal(await drainNotifications(150), false, 'reports that it gave up');
    assert.ok(Date.now() - t0 < 1000, `returned after ${Date.now() - t0} ms, not after the 1500 ms send`);
    const row = await job(o._id);
    assert.equal(row.status, 'processing', 'not sent, not failed, not released: the lease protects it');
    assert.ok(new Date(row.lockedUntil) > new Date(), 'lease still in the future');
    assert.equal(sink.sent.length, 0);
    await outbox.settleOutboxPumps(); // (test only) lets the late send finish so the next test starts clean
    assert.equal((await job(o._id)).status, 'sent');
  });

  test('crash during drain: a job left "processing" is NOT touched while its lease is valid, and is recovered once it expires', async () => {
    const o = await insertOrder();
    await EmailOutbox.create({ dedupeKey: outbox.confirmationKey(o._id), kind: 'order-confirmation', orderId: o._id, status: 'processing', attempts: 1, nextAttemptAt: new Date(), lockedBy: 'dead-host:1:abc', lockedUntil: new Date(Date.now() + 60_000) });
    outbox.startOutboxWorker();
    await outbox.settleOutboxPumps();
    assert.equal(sink.sent.length, 0, 'lease still valid: another worker may still be sending it, so it is not taken over');
    assert.equal((await job(o._id)).status, 'processing');
    outbox.stopOutboxWorker();

    await EmailOutbox.updateOne({ _id: (await job(o._id))._id }, { lockedUntil: new Date(Date.now() - 1000) }); // the lease expires
    outbox.startOutboxWorker();
    await until(async () => (await job(o._id)).status === 'sent', 'recovery after lease expiry');
    await outbox.settleOutboxPumps();
    const row = await job(o._id);
    assert.equal(row.attempts, 2, 'the takeover is counted as an attempt');
    assert.equal(sink.to(o.customer.email).length, 1, 'sent once by the recovering worker');
  });

  test('restart: jobs that were waiting at shutdown are sent after startOutboxWorker(), each exactly once', async () => {
    const orders = [await queued(), await queued(), await queued()];
    outbox.shutdownOutboxWorker();
    await outbox.pump(); // refused
    assert.equal(sink.sent.length, 0);
    outbox.startOutboxWorker(); // the process serves again (a restart)
    assert.equal(outbox.isOutboxShuttingDown(), false);
    await until(async () => (await EmailOutbox.countDocuments({ status: 'sent' })) === 3, 'all three to be sent after restart');
    await outbox.settleOutboxPumps();
    for (const o of orders) assert.equal(sink.to(o.customer.email).length, 1, 'no duplicates, no losses');
    assert.equal(await EmailOutbox.countDocuments({ status: 'pending' }), 0);
  });

  test('a failure while draining keeps the job retryable (rescheduled with backoff), never "sent"', async () => {
    sink.failWith = 'ECONNECTION';
    sink.delayMs = 200;
    const o = await queued();
    outbox.pump();
    await claimed(o);
    outbox.shutdownOutboxWorker();
    assert.equal(await drainNotifications(5000), true);
    const row = await job(o._id);
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 1);
    assert.ok(new Date(row.nextAttemptAt) > new Date());
    assert.equal(row.lockedBy ?? null, null);
    assert.equal(sink.sent.length, 0);
  });

  test('lease expiry and retry still behave as before: an expired lease is claimable, a valid one is not (claimNext)', async () => {
    const o = await insertOrder();
    const dedupeKey = outbox.confirmationKey(o._id);
    await EmailOutbox.create({ dedupeKey, kind: 'order-confirmation', orderId: o._id, status: 'processing', attempts: 1, nextAttemptAt: new Date(), lockedBy: 'other:2:def', lockedUntil: new Date(Date.now() + 60_000) });
    assert.equal(await outbox.claimNext(), null, 'valid lease: not claimable');
    await EmailOutbox.updateOne({ dedupeKey }, { lockedUntil: new Date(Date.now() - 1) });
    const taken = await outbox.claimNext();
    assert.equal(String(taken.orderId), String(o._id));
    assert.equal(taken.attempts, 2);
    assert.equal(taken.lockedBy, outbox.workerId);
  });

  test('dedupe, retention and stats are unaffected by shutdown state', async () => {
    outbox.shutdownOutboxWorker();
    const o = await insertOrder();
    await outbox.enqueueOrderConfirmation(o._id);
    await outbox.enqueueOrderConfirmation(o._id);
    assert.equal(await EmailOutbox.countDocuments({ dedupeKey: outbox.confirmationKey(o._id) }), 1);
    const stats = await outbox.outboxStats();
    assert.equal(stats.byStatus.pending, 1);
    assert.equal(stats.workerRunning, false);
    assert.equal(await outbox.pruneOutbox(), 0);
    await sleep(0);
  });
});
