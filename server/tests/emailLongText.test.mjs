// No database. Very long unbroken text (names, links, messages) must be allowed to wrap so a phone never scrolls sideways.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
const T = await import('../src/services/emailTemplates.js');

const WRAP = /overflow-wrap:anywhere/;
const longWord = 'W'.repeat(300);
const longLink = `https://vortex-store.com/reset-password#${'x'.repeat(200)}`;

describe('long text wraps in every template', () => {
  test('every dynamic text cell carries the wrapping rules (name, link, message, address)', () => {
    const reset = T.renderPasswordReset({ name: longWord, link: longLink, minutes: 30 });
    const contact = T.renderContact({ name: 'A', email: 'a@example.com', topic: 'T', message: longWord });
    for (const html of [reset, contact]) {
      assert.match(html, WRAP);
      assert.match(html, /word-break:break-word/);
    }
    const idx = contact.indexOf(longWord);
    assert.ok(idx > 0);
    const cellStart = contact.lastIndexOf('style="', idx);
    assert.match(contact.slice(cellStart, idx), WRAP, 'the cell that holds the message wraps');
  });

  test('a very long product name and address stay inside styled, wrapping cells', () => {
    const order = {
      orderNumber: 'VTX-261207-LONG0001', createdAt: new Date(), status: 'pending', paymentMethod: 'cod',
      subtotal: 10, shippingCost: 0, discount: 0, total: 10,
      customer: { fullName: longWord, email: 'a@example.com' },
      shippingAddress: { address: longWord, city: 'Cairo' },
      items: [{ name: longWord, color: 'Black', size: 'M', quantity: 1, unitPrice: 10, lineTotal: 10 }],
    };
    const html = T.renderOrderConfirmation(order, { base: '', orderUrl: 'https://vortex-store.com/track-order?order=x', subject: 's' });
    const at = html.indexOf(longWord);
    assert.ok(at > 0);
    assert.match(html.slice(html.lastIndexOf('style="', at), at), WRAP);
  });
});
