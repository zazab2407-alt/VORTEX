// Order confirmation emails show each purchased product's real image. These tests use explicit public origins (no local config), so they
// verify the exact absolute https URLs a mail client would load, the fallbacks, variants, and escaping of customer-supplied text.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
// The configuration loads on import, so the required variables must exist before the email modules are imported (like the other suites).
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
const { renderOrderConfirmation } = await import('../src/services/emailTemplates.js');
const { buildPasswordResetOtpEmail } = await import('../src/services/mailer.js');

const STORE = 'https://shop.vortex-store.com';
const API = 'https://api.vortex-store.com';
const UPLOAD = '/uploads/products/0123456789abcdef0123456789abcdef.webp';
// Mail clients do not all show WebP, so an order e-mail links the JPEG copy the API makes from the stored upload (services/emailImages.js).
const UPLOAD_JPEG = '/uploads/email/0123456789abcdef0123456789abcdef.jpg';

const item = (over = {}) => ({ productId: 'p', name: 'Titan Compression Tank', slug: 'titan-compression-tank', image: '/images/products/demo/titan-compression-tank.webp', size: 'M', color: 'Black', unitPrice: 25, quantity: 1, lineTotal: 25, ...over });
const order = (items, over = {}) => ({
  orderNumber: 'VTX-261205-ABCD2345', createdAt: new Date('2026-12-05T10:00:00Z'), status: 'pending', paymentMethod: 'cod', user: null,
  customer: { fullName: 'Layla Hassan', email: 'layla@example.com', phone: '+20 100 123 4567' },
  shippingAddress: { address: '12 Nile Corniche', city: 'Cairo' },
  items, subtotal: items.reduce((s, i) => s + i.lineTotal, 0), discount: 0, shippingCost: 0,
  total: items.reduce((s, i) => s + i.lineTotal, 0), couponCode: null,
  ...over,
});
const html = (o, opts = {}) => renderOrderConfirmation(o, { base: STORE, apiBase: API, orderUrl: `${STORE}/orders/x`, ...opts });
/** Every <img src> in the HTML, decoded from the escaped attribute. */
const imgSrcs = (h) => [...h.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const imgTags = (h) => [...h.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);

describe('product images in order confirmation emails', () => {
  test('a product with an approved photo shows that photo as an absolute https URL with descriptive alt text', () => {
    const h = html(order([item({ color: 'Black' })]));
    assert.deepEqual(imgSrcs(h).filter((s) => s.includes('titan-compression-tank')), [`${STORE}/images/products/demo/titan-compression-tank.webp`]);
    const tag = imgTags(h).find((t) => t.includes('titan-compression-tank'));
    assert.match(tag, /alt="Titan Compression Tank, Black"/);
    assert.match(tag, /width="72" height="90"/);
  });

  test('every image in the email is an absolute https URL: no relative paths, localhost, data: or browser-only paths', () => {
    const h = html(order([item(), item({ name: 'Velocity Joggers', slug: 'velocity-joggers', image: undefined, color: 'Navy' }), item({ name: 'Unknown Thing', slug: 'unknown-thing', image: undefined })]));
    const srcs = imgSrcs(h);
    assert.ok(srcs.length >= 3, 'the hero and product photos are present');
    for (const s of srcs) {
      assert.match(s, /^https:\/\/(shop\.vortex-store\.com|api\.vortex-store\.com)\//, `not an https URL on a public host: ${s}`);
      assert.doesNotMatch(s, /localhost|127\.|\.\.|javascript:|data:/i);
    }
  });

  test('several products, each with its own image and variant (colour and size) in the alt text', () => {
    const h = html(order([
      item({ name: 'Titan Compression Tank', slug: 'titan-compression-tank', color: 'Black', size: 'M', lineTotal: 25 }),
      item({ name: 'Titan Compression Tank', slug: 'titan-compression-tank', color: 'Orange', size: 'L', lineTotal: 25 }),
      item({ name: 'Velocity Joggers', slug: 'velocity-joggers', image: '/images/products/demo/velocity-joggers.webp', color: 'Navy', size: 'S', lineTotal: 60 }),
    ]));
    const tags = imgTags(h).filter((t) => t.includes(`${STORE}/images/products/`));
    assert.equal(tags.length, 3);
    assert.match(tags[0], /alt="Titan Compression Tank, Black"/);
    assert.match(tags[1], /alt="Titan Compression Tank, Orange"/);
    assert.match(tags[2], /alt="Velocity Joggers, Navy"/);
    assert.match(h, /Size M/);
    assert.match(h, /Size L/);
    assert.match(h, /Size S/);
  });

  test('a product with no stored image and no approved photo gets its own placeholder, never another product\'s picture', () => {
    const h = html(order([item({ name: 'Brand New Hoodie', slug: 'brand-new-hoodie', image: undefined })]));
    assert.deepEqual(imgSrcs(h).filter((s) => s.includes('brand-new-hoodie')), [`${STORE}/images/products/placeholders/brand-new-hoodie.webp`]);
    assert.doesNotMatch(h, /titan-compression-tank/);
  });

  test('an unavailable product (deleted or inactive, so no slug and no image) shows a branded initial tile, never a broken image', () => {
    const h = html(order([item({ name: 'Old Product', slug: undefined, image: undefined, color: 'Red', size: 'XL' })]));
    assert.equal(imgTags(h).filter((t) => t.includes('Old Product')).length, 0);
    assert.match(h, />O<\/td>/, 'the branded initial is shown');
    assert.match(h, /Old Product/);
  });

  test('an upload saved by the admin is linked from the API\'s public address, not the storefront', () => {
    const h = html(order([item({ name: 'Custom Photo Item', slug: 'custom-photo-item', image: UPLOAD })]));
    assert.deepEqual(imgSrcs(h).filter((s) => s.includes('/uploads/')), [`${API}${UPLOAD_JPEG}`]);
  });

  test('without a separate API address, an upload is linked from the storefront origin (shared domain)', () => {
    const h = renderOrderConfirmation(order([item({ name: 'Custom Photo Item', slug: 'custom-photo-item', image: UPLOAD })]), { base: STORE, orderUrl: `${STORE}/orders/x` });
    assert.deepEqual(imgSrcs(h).filter((s) => s.includes('/uploads/')), [`${STORE}${UPLOAD_JPEG}`]);
  });

  test('an upload from an unsafe path or an insecure API address is never linked', () => {
    const h = renderOrderConfirmation(order([item({ name: 'Upload', slug: 'upload-x', image: '/uploads/../../etc/passwd' })]), { base: STORE, apiBase: 'http://insecure.vortex-store.com', orderUrl: `${STORE}/orders/x` });
    assert.equal(imgSrcs(h).filter((s) => s.includes('passwd') || s.includes('/uploads/')).length, 0);
  });

  test('with no public site address at all (local development) no image is used and every item shows a tile', () => {
    const h = renderOrderConfirmation(order([item(), item({ name: 'Velocity Joggers', slug: 'velocity-joggers' })]), { base: null, apiBase: null, orderUrl: 'http://localhost:5173/orders/x' });
    assert.equal(imgTags(h).length, 0);
    assert.match(h, />T<\/td>/);
    assert.match(h, />V<\/td>/);
  });

  test('a customer product name that contains HTML is escaped in the text and in the alt attribute', () => {
    const evil = 'Tee "><img src=x onerror=alert(1)>';
    const h = html(order([item({ name: evil, slug: 'evil-tee', image: undefined })]));
    assert.doesNotMatch(h, /<img src=x/);
    // Exactly the expected images (hero + one placeholder): the malicious text created no extra element.
    assert.equal((h.match(/<img\b/g) ?? []).length, 2);
    for (const alt of h.matchAll(/\salt="([^"]*)"/g)) assert.doesNotMatch(alt[1], /[<>"]/, 'alt text is fully escaped');
    assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
    for (const s of imgSrcs(h)) assert.match(s, /^https:\/\//);
  });

  test('the plain-text part still lists every item (images are HTML only)', async () => {
    const { buildConfirmationEmail } = await import('../src/services/mailer.js');
    const o = order([item(), item({ name: 'Velocity Joggers', slug: 'velocity-joggers', color: 'Navy', size: 'S', lineTotal: 60 })], { total: 85, subtotal: 85, shippingCost: 0 });
    const msg = buildConfirmationEmail(o, { orderUrl: `${STORE}/orders/x` });
    assert.match(msg.text, /1 x Titan Compression Tank \(M \/ Black\)/);
    assert.match(msg.text, /1 x Velocity Joggers \(S \/ Navy\)/);
    assert.doesNotMatch(msg.text, /<img|<table/);
  });

  // The visible text of an e-mail: markup, styles and entities removed (same idea as the helper in emailTemplates.test.mjs).
  const plain = (h) => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&zwnj;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/ ([:,.])/g, '$1');

  test('password reset code email still renders without product images (no regression in other templates)', () => {
    const m = buildPasswordResetOtpEmail({ name: 'Layla', code: '482913', minutes: 10 });
    assert.match(m.html, /RESET YOUR/);
    // The code is shown as a row of digit cells AND as "Your code: <strong>482913</strong>" (same design as the registration code e-mail),
    // so the visible text is checked, not the raw markup around it.
    assert.ok(plain(m.html).includes('Your code: 482913'), 'the six digits are visible, in order, in the HTML');
    for (const d of '482913') assert.ok(m.html.includes(`>${d}</td>`), `digit cell ${d}`);
    assert.match(m.text, /^482913$/m, 'the plain-text part carries the same six digits on a line of their own');
    assert.ok(!m.subject.includes('482913'), 'the code is not in the subject line');
  });
});
