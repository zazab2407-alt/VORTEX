// Which image an order confirmation may show, decided ONLY from the order's own line items (the snapshot taken at checkout).
// No database. Covers: public HTTPS URL generation, localhost/relative/unsafe/invalid paths, missing images, orders from before
// snapshots existed, and that no other product's picture (or any arbitrary picture) is ever substituted.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
delete process.env.PUBLIC_API_URL;
const { renderOrderConfirmation, publicOrigin, publicAssetBase, assetUrl } = await import('../src/services/emailTemplates.js');

const STORE = 'https://store.vortex-shop.com';
const API = 'https://api.vortex-shop.com';
const HASH = 'a1'.repeat(16);
const UPLOAD = `/uploads/products/${HASH}.webp`;
const UPLOAD_JPEG = `/uploads/email/${HASH}.jpg`; // what the e-mail links: a JPEG copy of the stored WebP (services/emailImages.js)
const order = (items) => ({
  orderNumber: 'VX-IMG-1', createdAt: new Date('2026-12-01T10:00:00Z'), status: 'confirmed', paymentMethod: 'cod',
  customer: { fullName: 'Image Tester', phone: '01000000000' }, shippingAddress: { address: 'Street 1', city: 'Cairo' },
  items, subtotal: 10, discount: 0, shippingCost: 0, total: 10, couponCode: null, user: null, userId: null,
});
const line = (over) => ({ name: 'Item', size: 'M', color: 'Black', quantity: 1, unitPrice: 10, lineTotal: 10, ...over });
const render = (items, opts = {}) => renderOrderConfirmation(order(items), { base: STORE, apiBase: API, orderUrl: `${STORE}/orders/x`, ...opts });
// Product thumbnails only (72px, see thumbnail() in emailTemplates.js). The brand hero banner is a fixed, separate image.
const srcs = (html) => [...html.matchAll(/<img[^>]*\ssrc="([^"]*)"[^>]*width="72"/g)].map((m) => m[1]);

describe('public HTTPS image URLs', () => {
  test('an upload snapshot is linked from the API public address as an absolute https URL', () => {
    assert.deepEqual(srcs(render([line({ name: 'Cap', slug: 'unknown-cap', image: UPLOAD })])), [`${API}${UPLOAD_JPEG}`]);
  });
  test('without a separate API address the upload is linked from the public storefront origin', () => {
    assert.deepEqual(srcs(render([line({ slug: 'unknown-cap', image: UPLOAD })], { apiBase: STORE })), [`${STORE}${UPLOAD_JPEG}`]);
  });
  test('a public https image URL is kept as is', () => {
    assert.deepEqual(srcs(render([line({ image: 'https://cdn.example-shop.com/p/a.jpg' })])), ['https://cdn.example-shop.com/p/a.jpg']);
  });
  test('publicOrigin accepts only https on a public host', () => {
    assert.equal(publicOrigin('https://shop.vortex-store.com/x'), 'https://shop.vortex-store.com');
    for (const bad of ['http://shop.vortex-store.com', 'https://localhost', 'https://localhost:5173', 'https://127.0.0.1', 'https://192.168.1.5', 'https://[::1]', 'https://shop.local', 'https://app.internal', 'https://user:pw@shop.vortex-store.com', 'ftp://x.com', 'nonsense', '', null, undefined]) {
      assert.equal(publicOrigin(bad), null, `${bad} must not be a public origin`);
    }
  });
  test('the configured base never becomes a localhost address (CLIENT_URL is localhost in this test environment)', () => {
    assert.equal(publicAssetBase(), null);
    assert.equal(publicAssetBase(['http://localhost:5173', 'https://store.vortex-shop.com']), STORE);
  });
});

describe('localhost and development: no usable image is ever claimed', () => {
  test('with no public site address, no <img> is produced and nothing mentions localhost as an image', () => {
    const html = renderOrderConfirmation(order([line({ slug: 'unknown-cap', image: UPLOAD }), line({ slug: 'other', image: null })]), { base: null, apiBase: null, orderUrl: 'http://localhost:5173/orders/x' });
    assert.equal(srcs(html).length, 0);
    assert.doesNotMatch(html, /<img[^>]*(localhost|127\.0\.0\.1)/i);
  });
  test('default rendering in a development configuration (localhost site) leaves images out and shows initial tiles', () => {
    const html = renderOrderConfirmation(order([line({ name: 'Zed Cap', slug: 'zed-cap', image: UPLOAD })]));
    assert.equal(srcs(html).length, 0);
    assert.match(html, />Z</);
  });
  test('a snapshot that itself points at localhost or a private address is dropped', () => {
    for (const image of ['https://localhost/a.jpg', 'https://127.0.0.1/a.jpg', 'https://10.0.0.5/a.jpg', 'http://localhost:5000/uploads/x.webp', 'https://store.local/a.jpg']) {
      assert.equal(srcs(render([line({ image })])).length, 0, image);
    }
  });
});

describe('invalid, relative and unsafe snapshots', () => {
  const BAD = ['relative/a.webp', './a.webp', '../a.webp', '//evil.example.com/a.jpg', 'http://cdn.example-shop.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA',
    'https://user:pw@cdn.example-shop.com/a.jpg', '/uploads/../../etc/passwd', '/images/../secret.png', '/uploads/products/x y.webp"onerror="x', '', '   ', null, undefined, 123, {}, ['/a.webp']];
  test('with no product slug none of them produces an image', () => {
    for (const image of BAD) assert.equal(srcs(render([line({ image })])).length, 0, `unsafe/invalid image was used: ${JSON.stringify(image)}`);
  });
  test('with a slug the ONLY fallback is that same product\'s own placeholder; the bad value is never emitted', () => {
    for (const image of BAD) {
      const html = render([line({ name: 'Own Product', slug: 'own-product', image })]);
      const found = srcs(html);
      assert.deepEqual(found, [`${STORE}/images/products/placeholders/own-product.webp`], JSON.stringify(image));
      if (typeof image === 'string' && image.trim()) assert.ok(!html.includes(`src="${image}`), 'the bad value is not in a src');
    }
  });
  test('assetUrl itself rejects traversal, protocol-relative and non-https absolute URLs', () => {
    for (const bad of ['../x.png', '//x.com/a.png', 'http://x.com/a.png', '/a/../b.png', 'a.png', '/a b"c.png']) assert.equal(assetUrl(STORE, bad), null, bad);
    assert.equal(assetUrl(STORE, '/images/ok.webp'), `${STORE}/images/ok.webp`);
    assert.equal(assetUrl(null, '/images/ok.webp'), null, 'a path needs a public base');
  });
});

describe('fallbacks never substitute another product or an arbitrary picture', () => {
  test('two items: the one with an upload shows it, the one without shows only ITS OWN placeholder', () => {
    const found = srcs(render([line({ name: 'A', slug: 'prod-a', image: UPLOAD }), line({ name: 'B', slug: 'prod-b', image: null })]));
    assert.deepEqual(found, [`${API}${UPLOAD_JPEG}`, `${STORE}/images/products/placeholders/prod-b.webp`]);
  });
  test('an unavailable product (no slug, no image) is a branded initial tile, not a picture', () => {
    const html = render([line({ name: 'Gone Product' })]);
    assert.equal(srcs(html).length, 0);
    assert.match(html, />G</);
  });
  test('every image in the mail is one of: the order\'s own snapshot, or that item\'s own placeholder', () => {
    const items = [line({ slug: 's1', image: UPLOAD }), line({ slug: 's2' }), line({ slug: 's3', image: '../x' }), line({})];
    const allowed = new Set([`${API}${UPLOAD_JPEG}`, `${STORE}/images/products/placeholders/s2.webp`, `${STORE}/images/products/placeholders/s3.webp`]);
    for (const s of srcs(render(items))) assert.ok(allowed.has(s), `unexpected image ${s}`);
  });
  test('rendering reads only the order: the template module has no access to the product catalogue', () => {
    const src = fs.readFileSync(new URL('../src/services/emailTemplates.js', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from '\.\.\/models/, 'emailTemplates must not import models: the snapshot is the only source');
    assert.doesNotMatch(src, /Product\.(find|findOne|findById)/);
  });
});

describe('orders created before image snapshots existed', () => {
  test('an old line item without an image field renders fine and shows only its own placeholder', () => {
    const old = { name: 'Legacy Tee', slug: 'legacy-tee', size: 'L', color: 'Red', quantity: 2, unitPrice: 5, lineTotal: 10 };
    let html;
    assert.doesNotThrow(() => { html = render([old]); });
    assert.deepEqual(srcs(html), [`${STORE}/images/products/placeholders/legacy-tee.webp`]);
    assert.match(html, /Legacy Tee/);
  });
  test('an old line item with neither slug nor image renders as a tile, and the totals still render', () => {
    const html = render([{ name: 'Very Old', quantity: 1, unitPrice: 10, lineTotal: 10 }]);
    assert.equal(srcs(html).length, 0);
    assert.match(html, /Very Old/);
  });
  test('an order with no items array at all does not crash the renderer', () => {
    assert.doesNotThrow(() => renderOrderConfirmation({ ...order([]), items: undefined }, { base: STORE, apiBase: API, orderUrl: `${STORE}/orders/x` }));
  });
});
