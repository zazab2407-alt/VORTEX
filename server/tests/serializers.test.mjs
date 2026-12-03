// Serializer privacy rules (no database needed): what a customer / the public may see versus what only an admin sees.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { serializeOrder, serializeOrderSummary, serializeProduct, PUBLIC_STOCK_CAP } from '../src/utils/serializers.js';
import { CUSTOMER_CANCELLABLE } from '../src/models/Order.js';

const SECRET_NOTE = 'INTERNAL: customer is a known chargeback risk';
const order = (over = {}) => ({
  _id: 'o1', orderNumber: 'VX-1', status: 'shipped', paymentMethod: 'cod', paymentStatus: 'pending', total: 100, subtotal: 100, discount: 0, shippingCost: 0,
  createdAt: new Date('2026-01-02T00:00:00Z'), customer: { fullName: 'C', email: 'c@x.test', phone: '1' }, shippingAddress: { address: 'a', city: 'c' },
  items: [{ product: 'p1', name: 'Tee', slug: 'tee', image: '/i.webp', size: 'M', color: 'Black', unitPrice: 100, quantity: 1, lineTotal: 100 }],
  statusHistory: [{ status: 'pending', at: new Date('2026-01-02T00:00:00Z') }, { status: 'shipped', at: new Date('2026-01-03T00:00:00Z'), note: SECRET_NOTE, by: { name: 'Admin Amy' } }],
  ...over,
});

describe('order status history', () => {
  test('a customer response never contains internal notes or staff names', () => {
    const json = JSON.stringify(serializeOrder(order()));
    assert.ok(!json.includes(SECRET_NOTE), 'note leaked to a non-admin viewer');
    assert.ok(!json.includes('Admin Amy'), 'staff name leaked to a non-admin viewer');
    assert.ok(!JSON.stringify(serializeOrder(order(), { admin: false })).includes('"note"'));
  });
  test('an admin response keeps the note and who wrote it', () => {
    const h = serializeOrder(order(), { admin: true }).statusHistory;
    assert.equal(h[1].note, SECRET_NOTE); assert.equal(h[1].by, 'Admin Amy'); assert.equal('note' in h[0], false, 'entries without a note stay without one');
  });
});

describe('order summary', () => {
  test('canCancel follows the model constant, so the two can never disagree', () => {
    for (const status of ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled']) {
      assert.equal(serializeOrderSummary(order({ status })).canCancel, CUSTOMER_CANCELLABLE.includes(status), status);
      assert.equal(serializeOrder(order({ status })).canCancel, CUSTOMER_CANCELLABLE.includes(status), status);
    }
  });
});

describe('product JSON: inventory is private', () => {
  const product = (over = {}) => ({
    _id: 'p1', slug: 'tee', name: 'Tee', description: 'd', price: 10, images: ['/i.webp'], category: { _id: 'c1', name: 'Tops', slug: 'tops' }, gender: 'men',
    sizes: ['M', 'L'], colors: [{ name: 'Black', hex: '#000000' }], rating: 4, reviewCount: 2, sold: 321, isFeatured: true, isActive: true, createdAt: new Date(),
    variants: [{ size: 'M', color: 'Black', stock: 3 }, { size: 'L', color: 'Black', stock: 480 }], ...over,
  });
  test('public: stock is capped, the total is capped, and `sold` is absent', () => {
    const p = serializeProduct(product());
    assert.deepEqual(p.stock, { 'M|Black': 3, 'L|Black': PUBLIC_STOCK_CAP }, 'a low number stays honest, a large one is capped');
    assert.equal(p.totalStock, PUBLIC_STOCK_CAP);
    assert.equal('sold' in p, false);
    assert.ok(!JSON.stringify(p).includes('480') && !JSON.stringify(p).includes('321'));
  });
  test('public: out-of-stock stays 0 so the storefront can still disable the option', () => {
    const p = serializeProduct(product({ variants: [{ size: 'M', color: 'Black', stock: 0 }] }));
    assert.deepEqual([p.stock['M|Black'], p.totalStock], [0, 0]);
  });
  test('admin: exact stock, exact total and the sold counter', () => {
    const p = serializeProduct(product(), { admin: true });
    assert.deepEqual(p.stock, { 'M|Black': 3, 'L|Black': 480 }); assert.equal(p.totalStock, 483); assert.equal(p.sold, 321);
  });
});

describe('categoryId', () => {
  const base = { _id: 'p1', slug: 's', name: 'N', description: 'd', price: 1, images: [], gender: 'men', sizes: [], colors: [], variants: [] };
  test('is the category id, or an empty string: never the text "undefined" or "null"', () => {
    assert.equal(serializeProduct({ ...base, category: { _id: 'c1', name: 'T', slug: 't' } }).categoryId, 'c1');
    assert.equal(serializeProduct({ ...base, category: 'c2' }).categoryId, 'c2', 'an un-populated reference is still its id');
    for (const category of [undefined, null]) assert.equal(serializeProduct({ ...base, category }).categoryId, '');
  });
});
