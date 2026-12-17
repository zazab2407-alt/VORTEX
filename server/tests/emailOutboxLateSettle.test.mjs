// A worker whose lease expired must not send after another worker has taken the job over.
// Real worker code, disposable database (vortex_test_*), in-memory mail sink. Skipped without MONGO_TEST_URI.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { testUri } from './helpers.mjs';
import { createMailSink } from './mailSink.mjs';

const uri = testUri('outboxlate');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const { default: mongoose } = await import('mongoose');
const mailer = await import('../src/services/mailer.js');
const outbox = await import('../src/services/emailOutbox.js');
const { settleNotifications } = await import('../src/services/orderService.js');
const { EmailOutbox } = await import('../src/models/index.js');
const { claimNext, processJob, confirmationKey, outboxLimits } = outbox;

describe('lease lost before sending', { skip }, () => {
  const sink = createMailSink();
  const savedLimits = { ...outboxLimits };
  let seq = 0;

  const insertOrder = async () => {
    seq += 1;
    const _id = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('orders').insertOne({
      _id, orderNumber: `VX-LATE-${seq}`, status: 'pending',
      customer: { fullName: 'Late Worker', email: `late${seq}@x.test`, phone: '+20 100 000 0000' },
      items: [{ product: new mongoose.Types.ObjectId(), name: 'Tee', slug: 'tee', size: 'M', color: 'Black', unitPrice: 10, quantity: 1, lineTotal: 10 }],
      subtotal: 10, discount: 0, shippingCost: 0, total: 10, paymentMethod: 'cod', paymentStatus: 'pending',
      shippingAddress: { address: '1 Test St', city: 'Cairo' }, createdAt: new Date(), updatedAt: new Date(),
    });
    return _id;
  };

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
    Object.assign(outboxLimits, savedLimits);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    sink.clear();
    sink.failWith = null;
    await EmailOutbox.deleteMany({});
    await mongoose.connection.collection('orders').deleteMany({});
  });

  test('a stale worker whose lease was taken over does NOT send a second copy', async () => {
    const orderId = await insertOrder();
    // Worker A claimed the job, then stalled. Its lease has now expired.
    await EmailOutbox.create({
      dedupeKey: confirmationKey(orderId), kind: 'order-confirmation', orderId, status: 'processing', attempts: 1,
      nextAttemptAt: new Date(0), lockedBy: 'worker-A-stalled', lockedUntil: new Date(Date.now() - 60_000),
    });
    // Worker B (this process) takes the job over and sends it.
    const staleCopy = await claimNext();
    assert.ok(staleCopy, 'worker B must be able to take the expired job');
    await processJob(staleCopy);
    assert.equal(sink.sent.length, 1, 'worker B sent once');

    // Worker A wakes up with its old copy of the job and must stop before sending.
    await processJob({ ...staleCopy, lockedBy: 'worker-A-stalled' });
    assert.equal(sink.sent.length, 1, 'the stale worker must not send a duplicate');
    const row = await EmailOutbox.findOne({ dedupeKey: confirmationKey(orderId) }).lean();
    assert.equal(row.status, 'sent', 'the stale worker must not change the outcome');
  });

  test('a worker that still owns its lease sends normally (guard does not block the owner)', async () => {
    const orderId = await insertOrder();
    await EmailOutbox.create({ dedupeKey: confirmationKey(orderId), kind: 'order-confirmation', orderId, status: 'pending', attempts: 0, nextAttemptAt: new Date(0) });
    const job = await claimNext();
    await processJob(job);
    assert.equal(sink.sent.length, 1);
    assert.equal((await EmailOutbox.findOne({ dedupeKey: confirmationKey(orderId) }).lean()).status, 'sent');
  });
});
