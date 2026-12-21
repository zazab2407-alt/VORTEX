// An image the admin uploaded (saved by the API under /uploads/) reaches the order e-mail for any product, as the JPEG copy of the saved file
// (/uploads/email/<hash>.jpg, see services/emailImages.js): the stored WebP is not shown by every mail client.
// Catalogue photos keep their own rules (see emailTemplates / verifiedPhotos tests).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { emailImageFor, UPLOADED_PHOTO } from '../src/seed/verifiedPhotos.js';
// config/env.js refuses to load without these, so they are set before the templates are imported (same as emailTemplates.test.mjs). No database is used.
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
const { renderOrderConfirmation } = await import('../src/services/emailTemplates.js');

const UP = '/uploads/products/' + 'd'.repeat(32) + '.webp';
const PUBLIC = 'https://store.vortex-shop.com';
const order = (items) => ({
  orderNumber: 'VX-UP-1', createdAt: new Date('2026-12-01T10:00:00Z'), status: 'confirmed', paymentMethod: 'cod',
  customer: { fullName: 'Test Customer', phone: '01000000000' }, shippingAddress: { address: 'Street 1', city: 'Cairo' },
  items, subtotal: 10, discount: 0, shippingCost: 0, total: 10, couponCode: null, user: null, userId: null,
});
const line = (over) => ({ name: 'Item', size: 'M', color: 'Black', quantity: 1, unitPrice: 10, lineTotal: 10, ...over });

describe('saved uploads in order e-mails', () => {
  test('recognises the saved upload pattern only', () => {
    assert.equal(UPLOADED_PHOTO.test(UP), true);
    assert.equal(UPLOADED_PHOTO.test('/uploads/products/x.webp'), false);
    assert.equal(UPLOADED_PHOTO.test('/images/products/demo/x.webp'), false);
  });

  test('a saved upload is used for a product without an approved photo', () => {
    assert.equal(emailImageFor('pacific-swim-cap', UP), UP);
  });

  test('the e-mail links the saved upload from the public site', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Pacific Swim Cap', slug: 'pacific-swim-cap', image: UP })]), { base: PUBLIC });
    assert.match(html, new RegExp(`src="${PUBLIC}/uploads/email/${'d'.repeat(32)}\\.jpg"`));
    assert.ok(!html.includes(UP), 'the stored WebP address is not linked');
  });
});
