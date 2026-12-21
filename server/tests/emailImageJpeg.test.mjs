// Order e-mails link a JPEG copy of an uploaded product photo (the stored file is WebP, which not every mail client can show).
// Real HTTP: the app listens on a random port and every image address found in a rendered e-mail is fetched. No database is needed.
// Uploads live in a TEMPORARY folder holding synthetic images; no real product photo is read, changed or deleted.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const uploadsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-emailjpeg-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-emailjpeg-out-'));
process.env.UPLOADS_DIR = uploadsRoot;
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:1/unused'; // never connected to: this test does not use the database
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV ??= 'test';

const { default: app } = await import('../src/app.js');
const { emailJpegPath, renderEmailJpeg, EMAIL_IMAGE_WIDTH, EMAIL_IMAGE_HEIGHT } = await import('../src/services/emailImages.js');
const { renderOrderConfirmation } = await import('../src/services/emailTemplates.js');

const STORE = 'https://store.vortex-shop.com';
const API = 'https://api.vortex-shop.com';
const H1 = 'ab'.repeat(16); // stored under uploads/products/
const H2 = 'cd'.repeat(16); // older layout: uploads/<hash>.webp
const H3 = 'ef'.repeat(16); // transparent photo
const H4 = '12'.repeat(16); // a file that is not a valid image
const MISSING = '99'.repeat(16);

let server; let origin; let webpBytes;
const get = (p, init) => fetch(`${origin}${p}`, init);

before(async () => {
  fs.mkdirSync(path.join(uploadsRoot, 'products'), { recursive: true });
  webpBytes = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#336699' } }).webp().toBuffer();
  fs.writeFileSync(path.join(uploadsRoot, 'products', `${H1}.webp`), webpBytes);
  fs.writeFileSync(path.join(uploadsRoot, `${H2}.webp`), webpBytes);
  fs.writeFileSync(path.join(uploadsRoot, 'products', `${H3}.webp`), await sharp({ create: { width: 60, height: 60, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).webp().toBuffer());
  fs.writeFileSync(path.join(uploadsRoot, 'products', `${H4}.webp`), Buffer.from('this is not an image'));
  fs.writeFileSync(path.join(outside, 'secret.webp'), webpBytes); // must never be reachable through the e-mail route
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(uploadsRoot, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

describe('emailJpegPath', () => {
  test('maps an uploaded WebP (both folder layouts) to its e-mail JPEG address', () => {
    assert.equal(emailJpegPath(`/uploads/products/${H1}.webp`), `/uploads/email/${H1}.jpg`);
    assert.equal(emailJpegPath(`/uploads/${H2}.webp`), `/uploads/email/${H2}.jpg`);
  });
  test('anything that is not one of this server\'s own uploads maps to null', () => {
    for (const bad of [`/images/products/demo/a.webp`, `https://cdn.example.com/${H1}.webp`, `/uploads/products/${H1}.jpg`, `/uploads/products/${H1.toUpperCase()}.webp`,
      `/uploads/products/../${H1}.webp`, `/uploads/products/${H1}.webp?x=1`, `/uploads/products/short.webp`, '', null, undefined, 5, {}]) {
      assert.equal(emailJpegPath(bad), null, String(bad));
    }
  });
});

describe('GET /uploads/email/<hash>.jpg', () => {
  test('answers 200 with a real JPEG of the e-mail thumbnail size, cacheable and without authentication', async () => {
    const r = await get(`/uploads/email/${H1}.jpg`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.match(r.headers.get('cache-control'), /public/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(r.headers.get('set-cookie'), null, 'a public image never sets a cookie');
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], 'JPEG signature');
    assert.equal(Number(r.headers.get('content-length')), bytes.length);
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.width, EMAIL_IMAGE_WIDTH);
    assert.equal(meta.height, EMAIL_IMAGE_HEIGHT);
  });

  test('the older upload layout (uploads/<hash>.webp) is served too', async () => {
    const r = await get(`/uploads/email/${H2}.jpg`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
  });

  test('a transparent photo becomes an opaque JPEG on white (JPEG has no transparency)', async () => {
    const r = await get(`/uploads/email/${H3}.jpg`);
    assert.equal(r.status, 200);
    const { data, info } = await sharp(Buffer.from(await r.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 3);
    assert.ok(data[0] > 240 && data[1] > 240 && data[2] > 240, 'the transparent corner is white');
  });

  test('the stored WebP is never changed or replaced, and nothing is written next to it', async () => {
    const before = fs.readdirSync(path.join(uploadsRoot, 'products')).sort();
    await get(`/uploads/email/${H1}.jpg`);
    assert.deepEqual(fs.readdirSync(path.join(uploadsRoot, 'products')).sort(), before);
    assert.ok(fs.readFileSync(path.join(uploadsRoot, 'products', `${H1}.webp`)).equals(webpBytes));
  });

  test('the original WebP is still served unchanged from /uploads (the storefront keeps using it)', async () => {
    const r = await get(`/uploads/products/${H1}.webp`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/webp');
  });

  test('a photo that does not exist, or cannot be decoded, is a plain 404 (never a 500, never JSON, never a stack trace)', async () => {
    for (const name of [`${MISSING}.jpg`, `${H4}.jpg`]) {
      const r = await get(`/uploads/email/${name}`);
      assert.equal(r.status, 404, name);
      assert.match(r.headers.get('content-type'), /^text\/plain/);
      assert.equal(await r.text(), 'Not found');
    }
  });

  test('only an exact <32 hex>.jpg name is accepted: traversal, odd names and other extensions never read a file', async () => {
    const outsideName = path.relative(path.join(uploadsRoot, 'products'), path.join(outside, 'secret'));
    const bad = ['x.jpg', `${H1}.webp`, `${H1}.png`, `${H1}.jpg.png`, `${H1.toUpperCase()}.jpg`, `${H1}%00.jpg`, `..%2f${H1}.jpg`, `%2e%2e%2f%2e%2e%2fsecret.jpg`,
      encodeURIComponent(`${outsideName}.jpg`), encodeURIComponent(`..\\${H1}.jpg`), `${H1}.jpg%20`];
    for (const name of bad) {
      const r = await get(`/uploads/email/${name}`);
      assert.notEqual(r.status, 200, name);
      assert.ok(!(r.headers.get('content-type') ?? '').startsWith('image/jpeg'), name);
    }
    assert.equal(await renderEmailJpeg(`${outsideName}.jpg`), null);
    assert.equal(await renderEmailJpeg(`../${H1}.jpg`), null);
    assert.equal(await renderEmailJpeg(undefined), null);
  });

  test('only GET is answered: POST and DELETE do not touch the files', async () => {
    for (const method of ['POST', 'DELETE', 'PUT']) {
      const r = await get(`/uploads/email/${H1}.jpg`, { method });
      assert.notEqual(r.status, 200, method);
    }
    assert.ok(fs.existsSync(path.join(uploadsRoot, 'products', `${H1}.webp`)));
  });
});

describe('the order e-mail and its image links', () => {
  const line = (image, over = {}) => ({ productId: 'p', name: 'Titan Tank', slug: 'titan-tank', size: 'M', color: 'Black', unitPrice: 25, quantity: 1, lineTotal: 25, image, ...over });
  const order = (items) => ({
    orderNumber: 'VX-JPG-1', createdAt: new Date('2026-12-01T10:00:00Z'), status: 'confirmed', paymentMethod: 'cod',
    customer: { fullName: 'Image Tester', phone: '01000000000' }, shippingAddress: { address: 'Street 1', city: 'Cairo' },
    items, subtotal: 25, discount: 0, shippingCost: 0, total: 25, couponCode: null, user: null, userId: null,
  });
  const srcs = (html) => [...html.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  const render = (items, opts = { base: STORE, apiBase: API }) => renderOrderConfirmation(order(items), { ...opts, orderUrl: `${STORE}/orders/x` });

  test('an uploaded photo is linked as an absolute https JPEG address, never as the stored .webp', () => {
    const found = srcs(render([line(`/uploads/products/${H1}.webp`)])).filter((s) => s.includes('/uploads/'));
    assert.deepEqual(found, [`${API}/uploads/email/${H1}.jpg`]);
    for (const s of found) { assert.match(s, /^https:\/\//); assert.ok(!/\.webp/i.test(s)); }
  });

  test('every image address in the mail is https on a public host: no localhost, no relative path, no local file path', () => {
    const html = render([line(`/uploads/products/${H1}.webp`), line(null, { slug: 'other-item', name: 'Other' })]);
    for (const s of srcs(html)) {
      assert.match(s, /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//i, s);
      assert.ok(!/localhost|127\.0\.0\.1|\[::1\]|file:|[A-Za-z]:\\/i.test(s), s);
    }
    // Only images are checked here. Page links (href) are built from CLIENT_URL, which is localhost in this test environment.
    assert.ok(!/\ssrc="(?!https:)/i.test(html), 'no relative or non-https address in any src attribute');
  });

  test('the address inside the e-mail really works: fetching it returns the JPEG (Status 200, image/jpeg)', async () => {
    const [src] = srcs(render([line(`/uploads/products/${H1}.webp`)])).filter((s) => s.includes('/uploads/'));
    const r = await get(new URL(src).pathname); // the API's public address maps to this test server
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.equal((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).format, 'jpeg');
  });

  test('with no public https address configured no image is linked at all (a styled tile is shown), never a broken one', () => {
    const html = render([line(`/uploads/products/${H1}.webp`)], { base: null, apiBase: null });
    assert.equal(srcs(html).length, 0);
    assert.match(html, />T</);
  });

  test('the same photo in two lines gives the same address twice; different photos give different addresses', () => {
    const same = srcs(render([line(`/uploads/products/${H1}.webp`), line(`/uploads/products/${H1}.webp`, { size: 'L' })])).filter((s) => s.includes('/uploads/'));
    assert.equal(same.length, 2);
    assert.equal(same[0], same[1]);
    const diff = srcs(render([line(`/uploads/products/${H1}.webp`), line(`/uploads/${H2}.webp`, { slug: 'b' })])).filter((s) => s.includes('/uploads/'));
    assert.notEqual(diff[0], diff[1]);
  });

  test('the thumbnail keeps its fixed box, alt text and no lazy loading or scripts (what mail clients need)', () => {
    const html = render([line(`/uploads/products/${H1}.webp`)]);
    const tag = html.match(/<img\b[^>]*\/uploads\/email\/[^>]*>/)[0];
    assert.match(tag, /width="72"/);
    assert.match(tag, /height="90"/);
    assert.match(tag, /alt="Titan Tank, Black"/);
    assert.match(tag, /display:block/);
    assert.ok(!/loading=|srcset|<script|onerror|onload/i.test(tag));
  });
});
