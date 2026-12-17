// Shutdown must wait for confirmation e-mails that the BACKGROUND POLL of the outbox worker has already claimed, not only for
// the ones started by a checkout request. Before this was handled, drainNotifications() only knew about sends started by
// queueOrderNotification(); a job claimed by the poll was invisible to it, the database was closed under the running send, the
// job stayed "processing" until its lease expired, and the next start sent the e-mail a second time.
// Disposable database vortex_test_outboxdrain; mail goes to an in-memory sink.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { testUri } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('outboxdrain');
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
    _id: new mongoose.Types.ObjectId(), orderNumber: `VX-OBDRAIN-${seq}`, status: 'pending',
    customer: { fullName: 'Drain Test', email: `obdrain${seq}@x.test`, phone: '+20 100 000 0000' },
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Tee', slug: 'tee', size: 'M', color: 'Black', unitPrice: 10, quantity: 1, lineTotal: 10 }],
    subtotal: 10, discount: 0, shippingCost: 0, total: 10, paymentMethod: 'cod', paymentStatus: 'pending',
    shippingAddress: { address: '1 Test St', city: 'Cairo' }, createdAt: new Date(), updatedAt: new Date(),
  };
  await mongoose.connection.collection('orders').insertOne(order);
  return order;
};
const job = (orderId) => EmailOutbox.findOne({ dedupeKey: outbox.confirmationKey(orderId) }).lean();

describe('draining jobs claimed by the outbox poll', { skip }, () => {
  const sink = createMailSink();
  before(async () => {
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    await EmailOutbox.init();
    mailer.setTransportForTests(sink);
  });
  after(async () => {
    outbox.stopOutboxWorker();
    await outbox.settleOutboxPumps?.();
    await settleNotifications();
    mailer.setTransportForTests(null);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    outbox.stopOutboxWorker();
    await outbox.settleOutboxPumps?.();
    await settleNotifications();
    sink.clear(); sink.delayMs = 0; sink.failWith = null;
    await EmailOutbox.deleteMany({});
  });

  test('a send started by the poll is waited for: drain returns only after it was delivered and recorded', async () => {
    sink.delayMs = 600;
    const order = await insertOrder();
    await outbox.enqueueOrderConfirmation(order._id);
    outbox.pump(); // exactly what the worker's timer does every few seconds: nobody awaits it
    await until(async () => (await job(order._id)).status === 'processing', 'the poll to claim the job');
    assert.equal(sink.sent.length, 0, 'the e-mail is still being sent when shutdown starts');

    assert.equal(await drainNotifications(5000), true, 'drain reports that everything finished');
    assert.equal(sink.sent.length, 1, 'the e-mail was delivered before drain returned');
    const row = await job(order._id);
    assert.equal(row.status, 'sent', 'and recorded, so the next start will not send it again');
    assert.equal(row.attempts, 1);
  });

  test('no duplicate: after the drain, a later pump finds nothing to send and the customer got exactly one e-mail', async () => {
    sink.delayMs = 300;
    const order = await insertOrder();
    await outbox.enqueueOrderConfirmation(order._id);
    outbox.pump();
    await until(async () => (await job(order._id)).status === 'processing', 'the claim');
    await drainNotifications(5000);
    await outbox.pump();
    await new Promise((r) => { setTimeout(r, 200); });
    assert.equal(sink.to(order.customer.email).length, 1);
  });

  test('several polls in flight are all waited for', async () => {
    sink.delayMs = 400;
    const orders = [await insertOrder(), await insertOrder(), await insertOrder()];
    for (const o of orders) await outbox.enqueueOrderConfirmation(o._id);
    outbox.pump(); outbox.pump(); // two workers in this process, as can happen when a poll fires while the previous one still runs
    await until(async () => (await EmailOutbox.countDocuments({ status: 'processing' })) >= 1, 'a claim');
    assert.equal(await drainNotifications(8000), true);
    assert.equal(sink.sent.length, 3);
    assert.equal(await EmailOutbox.countDocuments({ status: 'sent' }), 3);
  });

  test('a mail server that hangs cannot hold shutdown: drain gives up at the limit, and the job is NOT lost (it finishes or is recovered)', async () => {
    sink.delayMs = 1500;
    const order = await insertOrder();
    await outbox.enqueueOrderConfirmation(order._id);
    outbox.pump();
    await until(async () => (await job(order._id)).status === 'processing', 'the claim');
    const t0 = Date.now();
    assert.equal(await drainNotifications(150), false, 'reports that it gave up');
    assert.ok(Date.now() - t0 < 1000, `returned after ${Date.now() - t0} ms, not after the 1500 ms send`);
    assert.equal((await job(order._id)).status, 'processing', 'the job is still owned and will be recovered after its lease if the process dies');
    await outbox.settleOutboxPumps?.();
    assert.equal((await job(order._id)).status, 'sent', 'when the process stays alive the send still completes and is recorded');
  });

  test('a failed send still counts as finished for the drain, and the job is rescheduled, not lost', async () => {
    sink.failWith = 'ECONNECTION';
    const order = await insertOrder();
    await outbox.enqueueOrderConfirmation(order._id);
    outbox.pump();
    assert.equal(await drainNotifications(5000), true);
    const row = await job(order._id);
    assert.equal(row.status, 'pending');
    assert.ok(new Date(row.nextAttemptAt) > new Date(), 'retry is scheduled in the future');
  });

  test('nothing running: drain resolves at once', async () => {
    const t0 = Date.now();
    assert.equal(await drainNotifications(5000), true);
    assert.ok(Date.now() - t0 < 300);
  });
});
