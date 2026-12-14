// An order email that shows a CC BY photo names its author. No database needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'https://shop.vortexwear.com';
const { renderOrderConfirmation } = await import('../src/services/emailTemplates.js');

const order = (items) => ({
  orderNumber: 'VX-1', status: 'pending', paymentMethod: 'cod', createdAt: new Date('2026-12-01T00:00:00Z'),
  customer: { fullName: 'A B', phone: '', email: 'a@b.co' }, shippingAddress: { address: '1 St', city: 'Cairo' },
  items, subtotal: 10, discount: 0, shippingCost: 0, total: 10,
});
const line = (slug, image) => ({ slug, image, name: slug, size: 'M', color: 'Black', quantity: 1, unitPrice: 10, lineTotal: 10 });
const BASE = 'https://shop.vortexwear.com';

describe('order emails: photo credit', () => {
  test('a CC BY photo is credited with its author and licence, once', () => {
    const items = [line('aura-seamless-sports-bra', '/images/products/demo/photo-07.webp'), line('elevate-longline-bra', '/images/products/demo/photo-45.webp')];
    const html = renderOrderConfirmation(order(items), { base: BASE });
    assert.equal(html.split('Product photos: Shixart1985 (CC BY 2.0).').length - 1, 1);
    assert.match(html, /href="https:\/\/shop\.vortexwear\.com\/credits"/);
  });

  test('no credit line without a CC BY photo, or when images are left out', () => {
    assert.ok(!renderOrderConfirmation(order([line('titan-compression-tank', '/x.webp')]), { base: BASE }).includes('Photo credits'));
    assert.ok(!renderOrderConfirmation(order([line('aura-seamless-sports-bra', '/images/products/demo/photo-07.webp')]), { base: null }).includes('Photo credits'));
  });
});
