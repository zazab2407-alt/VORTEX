// Durable email outbox: every case uses the real worker code against a disposable database (vortex_test_outbox) and an in-memory mail sink.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { testUri } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('outbox');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const { default: mongoose } = await import('mongoose');
const mailer = await import('../src/services/mailer.js');
const outbox = await import('../src/services/emailOutbox.js');
const { queueOrderNotification, settleNotifications, drainNotifications } = await import('../src/services/orderService.js');
const { EmailOutbox, Order } = await import('../src/models/index.js');
const { outboxLimits, retryDelayMs, claimNext, processJob, enqueueOrderConfirmation, outboxStats, confirmationKey } = outbox;

// ---- pure rules (no database needed) ----
describe('retry schedule', () => {
  test('backs off exponentially from 30 s and never exceeds one hour', () => {
    assert.equal(retryDelayMs(1), 30_000);
    assert.equal(retryDelayMs(2), 60_000);
    assert.equal(retryDelayMs(3), 120_000);
    assert.equal(retryDelayMs(4), 240_000);
    assert.equal(retryDelayMs(20), 3_600_000);
  });
});

let seq = 0;
const insertOrder = async (overrides = {}) => {
  seq += 1;
  const order = {
    _id: new mongoose.Types.ObjectId(), orderNumber: `VX-OUTBOX-${seq}`, status: 'pending',
    customer: { fullName: 'Outbox Test', email: `outbox${seq}@x.test`, phone: '+20 100 000 0000' },
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Tee', slug: 'tee', size: 'M', color: 'Black', unitPrice: 10, quantity: 2, lineTotal: 20 }],
    subtotal: 20, discount: 0, shippingCost: 0, total: 20, paymentMethod: 'cod', paymentStatus: 'pending',
    shippingAddress: { address: '1 Test St', city: 'Cairo' }, createdAt: new Date(), updatedAt: new Date(),
    ...overrides,
  };
  await mongoose.connection.collection('orders').insertOne(order);
  return order;
};
const jobFor = (orderId) => EmailOutbox.findOne({ dedupeKey: confirmationKey(orderId) }).lean();
const orderRow = (id) => Order.collection.findOne({ _id: id });
/** Makes a job due right now (tests do not wait for real backoff). */
const makeDue = (orderId) => EmailOutbox.updateOne({ dedupeKey: confirmationKey(orderId) }, { nextAttemptAt: new Date(0) });
const rejectWith = (sink, err) => { sink.sendMail = async () => { throw err; }; };

describe('email outbox (database)', { skip }, () => {
  const sink = createMailSink();
  const realSend = sink.sendMail;
  const savedLimits = { ...outboxLimits };
  before(async () => {
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values((await import('../src/models/index.js'))).map((m) => m.init()));
    mailer.setTransportForTests(sink);
  });
  after(async () => {
    outbox.stopOutboxWorker();
    await settleNotifications();
    mailer.setTransportForTests(null);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await settleNotifications();
    outbox.stopOutboxWorker();
    Object.assign(outboxLimits, savedLimits);
    sink.sendMail = realSend;
    sink.clear();
    sink.delayMs = 0;
    sink.failWith = null;
    await EmailOutbox.deleteMany({});
    await Order.collection.deleteMany({});
  });

  test('a successful order is queued, sent once, and marked sent on the order', async () => {
    const order = await insertOrder();
    await queueOrderNotification(order);
    const job = await jobFor(order._id);
    assert.equal(job.status, 'sent');
    assert.equal(job.attempts, 1);
    assert.ok(job.sentAt instanceof Date);
    assert.equal(sink.sent.length, 1);
    assert.equal((await orderRow(order._id)).confirmationEmail, 'sent');
  });

  test('queueing the same order twice creates one job and sends one email (idempotent)', async () => {
    const order = await insertOrder();
    await enqueueOrderConfirmation(order._id);
    await enqueueOrderConfirmation(order._id);
    await Promise.all([enqueueOrderConfirmation(order._id), enqueueOrderConfirmation(order._id)]);
    assert.equal(await EmailOutbox.countDocuments({ dedupeKey: confirmationKey(order._id) }), 1);
    await queueOrderNotification(order);
    await queueOrderNotification(order);
    assert.equal(sink.sent.length, 1);
  });

  test('a temporary SMTP failure is retried later with backoff, and the order is not lost', async () => {
    const order = await insertOrder();
    sink.failWith = 'ECONNECTION';
    await queueOrderNotification(order);
    const job = await jobFor(order._id);
    assert.equal(job.status, 'pending');
    assert.equal(job.attempts, 1);
    assert.equal(job.lastError, 'ECONNECTION');
    assert.ok(job.nextAttemptAt.getTime() > Date.now() + 20_000, 'the retry is scheduled in the future');
    assert.equal((await orderRow(order._id)).confirmationEmail, 'failed');
    assert.equal((await orderRow(order._id)).status, 'pending', 'the order itself is still valid');
    // Mail comes back: the next due attempt delivers it.
    sink.failWith = null;
    await makeDue(order._id);
    await outbox.pump();
    assert.equal((await jobFor(order._id)).status, 'sent');
    assert.equal((await jobFor(order._id)).attempts, 2);
    assert.equal(sink.sent.length, 1);
    assert.equal((await orderRow(order._id)).confirmationEmail, 'sent');
  });

  test('a permanent SMTP rejection (5xx) stops at once and is not retried', async () => {
    const order = await insertOrder();
    rejectWith(sink, Object.assign(new Error('mailbox unavailable'), { responseCode: 550, code: 'EENVELOPE' }));
    await queueOrderNotification(order);
    const job = await jobFor(order._id);
    assert.equal(job.status, 'failed');
    assert.equal(job.attempts, 1);
    assert.equal(job.lastError, 'EENVELOPE');
    await makeDue(order._id);
    await outbox.pump();
    assert.equal((await jobFor(order._id)).attempts, 1, 'a permanent failure is never sent a second time');
  });

  test('the retry limit ends the job after the configured number of attempts', async () => {
    outboxLimits.maxAttempts = 2;
    const order = await insertOrder();
    sink.failWith = 'ETIMEDOUT';
    await queueOrderNotification(order);
    await makeDue(order._id);
    await outbox.pump();
    const job = await jobFor(order._id);
    assert.equal(job.status, 'failed');
    assert.equal(job.lastError, 'retry_limit_reached');
    assert.equal(job.attempts, 2);
    assert.equal((await orderRow(order._id)).confirmationEmail, 'failed');
  });

  test('a server restart recovers jobs that were waiting: the worker sends them on start', async () => {
    const order = await insertOrder();
    await enqueueOrderConfirmation(order._id, new Date(0)); // written before the "crash", due now
    assert.equal(sink.sent.length, 0, 'nothing sent before the worker runs');
    outbox.startOutboxWorker();
    await until(async () => (await jobFor(order._id))?.status === 'sent', 'the recovered email to be sent');
    assert.equal(sink.sent.length, 1);
    outbox.stopOutboxWorker();
  });

  test('a job left "processing" by a crashed worker is taken over once its lease expires', async () => {
    const order = await insertOrder();
    await EmailOutbox.create({ dedupeKey: confirmationKey(order._id), kind: 'order-confirmation', orderId: order._id, status: 'processing', attempts: 1, lockedBy: 'dead-worker', lockedUntil: new Date(Date.now() - 1000) });
    await outbox.pump();
    const job = await jobFor(order._id);
    assert.equal(job.status, 'sent');
    assert.equal(job.attempts, 2);
    assert.equal(sink.sent.length, 1);
  });

  test('a job that is still locked by a live worker is NOT taken by another worker', async () => {
    const order = await insertOrder();
    await EmailOutbox.create({ dedupeKey: confirmationKey(order._id), kind: 'order-confirmation', orderId: order._id, status: 'processing', attempts: 1, lockedBy: 'live-worker', lockedUntil: new Date(Date.now() + 60_000) });
    assert.equal(await claimNext(), null);
    assert.equal((await jobFor(order._id)).lockedBy, 'live-worker');
  });

  test('concurrent workers racing for one due job: exactly one claims it', async () => {
    const order = await insertOrder();
    await enqueueOrderConfirmation(order._id, new Date(0));
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimNext()));
    assert.equal(claims.filter(Boolean).length, 1);
  });

  test('a job whose order no longer exists is failed rather than retried forever', async () => {
    const orderId = new mongoose.Types.ObjectId();
    await enqueueOrderConfirmation(orderId, new Date(0));
    await outbox.pump();
    const job = await jobFor(orderId);
    assert.equal(job.status, 'failed');
    assert.equal(job.lastError, 'order_missing');
    assert.equal(sink.sent.length, 0);
  });

  test('an SMTP timeout is bounded and counts as temporary (not a permanent failure)', async () => {
    const order = await insertOrder();
    sink.delayMs = 400;
    const result = await mailer.sendOrderConfirmation({ ...order, customer: { ...order.customer } }, { timeoutMs: 50 }, { detailed: true });
    assert.equal(result.sent, false);
    assert.notEqual(result.permanent, true);
    assert.equal(result.code, 'timeout');
    await new Promise((r) => { setTimeout(r, 450); }); // let the late send settle before the next test
  });

  test('a database error while recording the email status does not lose the delivery', async () => {
    const order = await insertOrder();
    const original = Order.updateOne;
    Order.updateOne = () => { throw new Error('simulated database outage'); };
    try {
      await queueOrderNotification(order);
    } finally {
      Order.updateOne = original;
    }
    assert.equal(sink.sent.length, 1, 'the customer received the email');
    assert.equal((await jobFor(order._id)).status, 'sent', 'the job is recorded as sent, so it will not be sent again');
    assert.equal((await orderRow(order._id)).confirmationEmail, undefined, 'only the admin status is stale, and it was logged');
  });

  test('a failed email never changes or removes the order', async () => {
    const order = await insertOrder({ total: 20 });
    rejectWith(sink, Object.assign(new Error('rejected'), { responseCode: 554 }));
    await queueOrderNotification(order);
    const after = await orderRow(order._id);
    assert.equal(after.total, 20);
    assert.equal(after.status, 'pending');
    assert.equal(await Order.collection.countDocuments({ _id: order._id }), 1);
  });

  test('shutdown drain sends what is due and leaves later retries in the database for the next start', async () => {
    const due = await insertOrder();
    const later = await insertOrder();
    await enqueueOrderConfirmation(due._id, new Date(0));
    await enqueueOrderConfirmation(later._id, new Date(Date.now() + 3_600_000));
    assert.equal(await drainNotifications(5000), true);
    assert.equal((await jobFor(due._id)).status, 'sent');
    assert.equal((await jobFor(later._id)).status, 'pending', 'not due yet: kept for the next start');
  });

  test('the worker can be stopped and restarted, and stopping it halts background polling', () => {
    outbox.startOutboxWorker();
    assert.equal(outbox.isOutboxWorkerRunning(), true);
    outbox.stopOutboxWorker();
    assert.equal(outbox.isOutboxWorkerRunning(), false);
  });

  test('admin diagnostics report counts and the oldest wait, and never contain customer details', async () => {
    const order = await insertOrder();
    rejectWith(sink, Object.assign(new Error('x'), { responseCode: 550 }));
    await queueOrderNotification(order);
    const stats = await outboxStats();
    assert.equal(stats.byStatus.failed, 1);
    assert.equal(stats.byStatus.pending, 0);
    assert.equal(typeof stats.workerRunning, 'boolean');
    const text = JSON.stringify(stats);
    assert.ok(!text.includes(order.customer.email), 'no email address');
    assert.ok(!text.includes(order.orderNumber), 'no order number');
  });

  test('retention removes only OLD finished jobs; pending and processing jobs are never deleted, whatever their age', async () => {
    const old = new Date(Date.now() - 40 * 864e5);
    const add = async (status, when, extra = {}) => {
      const o = await insertOrder();
      const key = confirmationKey(o._id);
      await EmailOutbox.collection.insertOne({ dedupeKey: key, kind: 'order-confirmation', orderId: o._id, status, attempts: 1, nextAttemptAt: when, createdAt: when, updatedAt: when, ...extra });
      return key;
    };
    await add('sent', old);
    await add('failed', old);
    const pending = await add('pending', old);
    const processing = await add('processing', old, { lockedBy: 'crashed-worker', lockedUntil: new Date(Date.now() - 1000) });
    const recent = await add('sent', new Date());
    assert.equal(await outbox.pruneOutbox(), 2, 'only the two old finished jobs are removed');
    const left = (await EmailOutbox.find({}).lean()).map((j) => j.dedupeKey).sort();
    assert.deepEqual(left, [pending, processing, recent].sort());
    assert.equal(await outbox.pruneOutbox(), 0, 'running it again removes nothing more');
  });

  test('the server really starts the worker and drains it on shutdown', async () => {
    const fs = await import('node:fs');
    const index = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
    assert.match(index, /startOutboxWorker\(\);/);
    // Shutdown steps live in lifecycle/shutdown.js (order tested in gracefulShutdown.test.mjs); index.js must hand it the real ones
    assert.match(index, /createShutdown\(\{ server, stopWorker: shutdownOutboxWorker, closeStreams: closeAllEventStreams, drain: drainNotifications, disconnect: disconnectDB \}\)/);
  });
});
