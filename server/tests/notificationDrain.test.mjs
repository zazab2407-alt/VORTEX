// Graceful shutdown must not cut off confirmation emails that are already queued (they are sent in the background, so no open
// request keeps the server alive for them). Disposable database only (vortex_test_drain); mail goes to an in-memory sink.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { testUri } from './helpers.mjs';
import { createMailSink } from './mailSink.mjs';

const uri = testUri('drain');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const { default: mongoose } = await import('mongoose');
const mailer = await import('../src/services/mailer.js');
const { queueOrderNotification, drainNotifications, settleNotifications } = await import('../src/services/orderService.js');

const fakeOrder = (n) => ({
  _id: new mongoose.Types.ObjectId(), orderNumber: `VX-DRAIN-${n}`, customer: { fullName: 'Drain Test', email: `drain${n}@x.test`, phone: '1' },
  items: [{ quantity: 1, name: 'Item', size: 'M', color: 'Black', lineTotal: 10 }], subtotal: 10, discount: 0, shippingCost: 0, total: 10,
  shippingAddress: { address: '1 Test St', city: 'Cairo' },
});
// The outbox reads the order from the database when it sends (as in real checkout), so the test order must exist there first.
const saveOrder = async (n) => {
  const order = fakeOrder(n);
  await mongoose.connection.collection('orders').insertOne(order);
  return order;
};

describe('draining queued confirmation emails on shutdown', { skip }, () => {
  const sink = createMailSink();
  before(async () => { await mongoose.connect(uri); await mongoose.connection.dropDatabase(); mailer.setTransportForTests(sink); });
  after(async () => { await settleNotifications(); mailer.setTransportForTests(null); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(async () => { await settleNotifications(); sink.clear(); sink.delayMs = 0; sink.failWith = null; });

  test('waits for a slow email that is still being sent, then reports that everything finished', async () => {
    sink.delayMs = 300;
    queueOrderNotification(await saveOrder(1));
    assert.equal(sink.sent.length, 0, 'the email is still in flight when shutdown starts');
    assert.equal(await drainNotifications(5000), true);
    assert.equal(sink.sent.length, 1, 'it was delivered before the database could be closed');
  });

  test('waits for every queued email, not just the first', async () => {
    sink.delayMs = 150;
    for (const n of [2, 3, 4]) queueOrderNotification(await saveOrder(n));
    assert.equal(await drainNotifications(5000), true);
    assert.equal(sink.sent.length, 3);
  });

  test('a failed email still counts as finished (the failure is recorded; shutdown is not held up)', async () => {
    sink.failWith = 'ECONNECTION';
    queueOrderNotification(await saveOrder(5));
    assert.equal(await drainNotifications(5000), true);
    assert.equal(sink.sent.length, 0);
  });

  test('a mail server that hangs cannot keep the process alive: draining gives up after the limit', async () => {
    sink.delayMs = 1500;
    queueOrderNotification(await saveOrder(6));
    const t0 = Date.now();
    assert.equal(await drainNotifications(100), false, 'reports that it gave up');
    assert.ok(Date.now() - t0 < 1000, `returned after ${Date.now() - t0} ms, not after the 1500 ms send`);
    await settleNotifications(); // let the slow send end before the next test
  });

  test('nothing queued: resolves at once', async () => {
    const t0 = Date.now();
    assert.equal(await drainNotifications(5000), true);
    assert.ok(Date.now() - t0 < 200);
  });
});

describe('the server really uses it', () => {
  const index = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  test('shutdown drains queued emails BEFORE disconnecting the database, and the hard exit timer stays', () => {
    // The order (drain, then disconnect, then exit 0) and the 10 s hard exit moved to lifecycle/shutdown.js, where gracefulShutdown.test.mjs runs them
    assert.match(index, /import \{ drainNotifications \} from '\.\/services\/orderService\.js';/);
    assert.match(index, /drain: drainNotifications, disconnect: disconnectDB/);
    const life = fs.readFileSync(new URL('../src/lifecycle/shutdown.js', import.meta.url), 'utf8');
    assert.match(life, /SHUTDOWN_HARD_LIMIT_MS = 10_000/, 'a hung drain can never block exit for more than 10 s');
    assert.match(life, /setTimeout\(\(\) => exit\(1\), hardLimitMs\)/);
  });
});
