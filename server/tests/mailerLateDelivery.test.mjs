// No database. Our time limit does not cancel the SMTP request: a message can be accepted after we gave up.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMailSink, until } from './mailSink.mjs';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
const { sendOrderConfirmation, setTransportForTests } = await import('../src/services/mailer.js');

const order = {
  orderNumber: 'VTX-261207-LATE0001', customer: { fullName: 'Late Test', email: 'late@example.com' },
  items: [{ name: 'Tee', size: 'M', color: 'Black', quantity: 1, lineTotal: 20 }],
  subtotal: 20, discount: 0, shippingCost: 0, total: 20, shippingAddress: { address: '1 Main St', city: 'Cairo' },
};

function capture() {
  const logs = { error: [], warn: [] };
  const o = { error: console.error, warn: console.warn };
  console.error = (...a) => logs.error.push(a.join(' '));
  console.warn = (...a) => logs.warn.push(a.join(' '));
  return { logs, restore() { console.error = o.error; console.warn = o.warn; } };
}

describe('a send that finishes after our time limit', () => {
  beforeEach(() => setTransportForTests(null));

  test('is reported as not sent at the limit, but the real outcome is logged when the server accepts it later', async () => {
    const sink = createMailSink({ delayMs: 250 }); setTransportForTests(sink);
    const c = capture();
    try {
      assert.deepEqual(await sendOrderConfirmation(order, { timeoutMs: 50 }), { sent: false, reason: 'failed' });
      assert.equal(sink.sent.length, 0, 'not accepted yet at the limit');
      await until(() => sink.sent.length === 1, 'late acceptance');
      await until(() => c.logs.warn.some((l) => /AFTER our 50 ms limit/.test(l)), 'late-delivery log');
      assert.ok(c.logs.warn.join('\n').includes('order confirmation'));
    } finally { c.restore(); }
  });

  test('a late failure is logged as confirmed not sent, with the error code only', async () => {
    const sink = createMailSink({ delayMs: 200 }); sink.failWith = 'ECONNECTION'; setTransportForTests(sink);
    const c = capture();
    try {
      assert.deepEqual(await sendOrderConfirmation(order, { timeoutMs: 50 }), { sent: false, reason: 'failed' });
      await until(() => c.logs.error.some((l) => /confirmed not sent after the time limit \(ECONNECTION\)/.test(l)), 'late-failure log');
    } finally { c.restore(); }
  });

  test('an immediate failure creates no late log and no unhandled rejection', async () => {
    const sink = createMailSink(); sink.failWith = 'ECONNECTION'; setTransportForTests(sink);
    const c = capture();
    try {
      assert.deepEqual(await sendOrderConfirmation(order, { timeoutMs: 1000 }), { sent: false, reason: 'failed' });
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(c.logs.warn.length, 0);
    } finally { c.restore(); }
  });

  test('the order confirmation allows the transport to finish (30 s limit) instead of giving up at 5 s', () => {
    const src = fs.readFileSync(new URL('../src/services/mailer.js', import.meta.url), 'utf8');
    assert.match(src, /sendOrderConfirmation\(order, \{ timeoutMs = 30000 \}/);
  });
});
