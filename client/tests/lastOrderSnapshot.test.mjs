// What the browser keeps for the confirmation page (sessionStorage): no phone, no delivery note, no payment ledger.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadTsx } from './helpers/loadTsx.mjs';

const { confirmationSnapshot } = loadTsx('utils/lastOrderSnapshot.ts');

const order = {
  id: 'o1', orderNumber: 'VTX-261222-ABCD2345', status: 'pending', paymentMethod: 'cod', paymentStatus: 'pending',
  paymentState: 'unpaid', amountCollected: 0, amountRefunded: 0, refundableAmount: 0,
  paymentHistory: [{ id: 'e1', kind: 'collection', amount: 10, at: '2026-01-01T00:00:00Z' }],
  customer: { fullName: 'Mona Visitor', email: 'mona@x.test', phone: '0100 555 1234' },
  shippingAddress: { address: '12 Nile Street', city: 'Cairo', notes: 'Ring twice, gate code 7788' },
  items: [{ name: 'Tee', size: 'M', color: 'Black', quantity: 1, unitPrice: 100, lineTotal: 100, slug: 'tee', image: '/i.webp' }],
  subtotal: 100, couponCode: null, discount: 0, shippingCost: 0, total: 100, createdAt: '2026-12-22T00:00:00Z', statusHistory: [], canCancel: true,
};

describe('confirmation snapshot kept in the browser', () => {
  test('keeps what the confirmation page shows: order number, items, totals, name, e-mail and address', () => {
    const s = confirmationSnapshot(order);
    assert.equal(s.orderNumber, order.orderNumber);
    assert.equal(s.total, 100);
    assert.equal(s.items[0].name, 'Tee');
    assert.equal(s.customer?.fullName, 'Mona Visitor');
    assert.equal(s.customer?.email, 'mona@x.test');
    assert.equal(s.shippingAddress?.city, 'Cairo');
  });
  test('does not keep the phone number, the delivery note or the payment ledger', () => {
    const json = JSON.stringify(confirmationSnapshot(order));
    assert.equal(json.includes('0100 555 1234'), false, 'no phone');
    assert.equal(json.includes('gate code'), false, 'no delivery note');
    assert.equal(json.includes('"paymentHistory":[]'), true, 'the ledger is emptied');
  });
  test('the original order object is not modified', () => {
    confirmationSnapshot(order);
    assert.equal(order.customer.phone, '0100 555 1234');
    assert.equal(order.shippingAddress.notes, 'Ring twice, gate code 7788');
  });
});
