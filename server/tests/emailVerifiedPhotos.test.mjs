// Order emails show a product's approved photo even when the order line stores a different image for it.
// Products without an approved photo keep the image on their order line, exactly as before.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
// config/env.js refuses to load without these, so they are set before the templates are imported (same as emailTemplates.test.mjs). No database is used.
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
const { renderOrderConfirmation } = await import('../src/services/emailTemplates.js');

const PUBLIC = 'https://store.vortex-shop.com';

const order = (items) => ({
  orderNumber: 'VX-TEST-1', createdAt: new Date('2026-12-01T10:00:00Z'), status: 'confirmed', paymentMethod: 'cod',
  customer: { fullName: 'Test Customer', phone: '01000000000' }, shippingAddress: { address: 'Street 1', city: 'Cairo' },
  items, subtotal: 10, discount: 0, shippingCost: 0, total: 10, couponCode: null, user: null, userId: null,
});

const line = (over) => ({ name: 'Item', size: 'M', color: 'Black', quantity: 1, unitPrice: 10, lineTotal: 10, ...over });

describe('order emails: how a thumbnail is fitted', () => {
  test('a placeholder is shown whole (object-fit: contain), a verified photo fills its box (cover)', () => {
    const placeholderHtml = renderOrderConfirmation(order([line({ name: 'Pacific Swim Cap', slug: 'pacific-swim-cap' })]), { base: PUBLIC });
    assert.match(placeholderHtml, /object-fit:contain/);
    const photoHtml = renderOrderConfirmation(order([line({ name: 'Core Duffel Bag', slug: 'core-duffel-bag' })]), { base: PUBLIC });
    assert.match(photoHtml, /object-fit:cover/);
  });
});

describe('order emails use the approved photo of a product', () => {
  test('a verified product shows its approved photo, not the image stored on the order line', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Core Duffel Bag', slug: 'core-duffel-bag', image: 'https://cdn.vortex-shop.com/wrong-photo.jpg' })]), { base: PUBLIC });
    assert.match(html, new RegExp(`src="${PUBLIC}/images/products/demo/core-duffel-bag\\.webp"`));
    assert.ok(!html.includes('wrong-photo'), 'the stored photo must not appear');
  });

  test('a product without an approved photo shows its placeholder, never the image stored on its order line', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Pacific Swim Cap', slug: 'pacific-swim-cap', image: 'https://cdn.vortex-shop.com/cap.jpg' })]), { base: PUBLIC });
    assert.match(html, new RegExp(`src="${PUBLIC}/images/products/placeholders/pacific-swim-cap\\.webp"`));
    assert.ok(!html.includes('cap.jpg'), 'the stored photo must not appear');
  });

  test('a product with an approved stored photo keeps the image on its order line', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Grip Training Gloves', slug: 'grip-training-gloves', image: 'https://cdn.vortex-shop.com/gloves.jpg' })]), { base: PUBLIC });
    assert.match(html, /src="https:\/\/cdn\.vortex-shop\.com\/gloves\.jpg"/);
  });

  test('a product with its own approved fallback photo shows that photo, not the stored order image', () => {
    for (const [name, slug] of [['Hydra Shaker Bottle', 'hydra-shaker-bottle'], ['Pace Running Tights', 'pace-running-tights'], ['Current Swim Shorts', 'current-swim-shorts']]) {
      const html = renderOrderConfirmation(order([line({ name, slug, image: 'https://cdn.vortex-shop.com/old.jpg' })]), { base: PUBLIC });
      assert.match(html, new RegExp('src="' + PUBLIC + '/images/products/fallback/' + slug + '\\.webp"'));
      assert.ok(!html.includes('old.jpg'));
    }
  });

  test('a blocked photo (Cadence Crop Tee) shows the original placeholder in the email', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Cadence Crop Tee', slug: 'cadence-crop-tee', image: 'https://cdn.vortex-shop.com/pink.jpg' })]), { base: PUBLIC });
    assert.match(html, new RegExp('src="' + PUBLIC + '/images/products/placeholders/cadence-crop-tee\\.webp"'));
  });
  test('a line without a slug behaves as before', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Legacy line', image: 'https://cdn.vortex-shop.com/legacy.jpg' })]), { base: PUBLIC });
    assert.match(html, /src="https:\/\/cdn\.vortex-shop\.com\/legacy\.jpg"/);
  });
});
