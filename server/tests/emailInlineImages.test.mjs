// Order e-mail pictures travel INSIDE the message (inline `cid:` attachments), so they show in Gmail with no public address for the store.
// Why: a store with CLIENT_URL=http://localhost:5173 that sends real mail (SMTP) used to send an e-mail with NO <img> at all, because a mail
// provider can never fetch localhost. A real MIME message is built with nodemailer's own stream transport and inspected. No database,
// no network, no real mail. Uploads are synthetic files in a temporary folder; the site's own picture files are only read.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import nodemailer from 'nodemailer';

process.env.MONGO_URI ??= 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV ??= 'test';
const { config } = await import('../src/config/env.js');
const { inlineImagesFor, MAX_INLINE_IMAGES, MAX_INLINE_BYTES, EMAIL_IMAGE_WIDTH, EMAIL_IMAGE_HEIGHT } = await import('../src/services/emailImages.js');
const { buildConfirmationEmail, buildConfirmationEmailWithImages, sendOrderConfirmation, setTransportForTests } = await import('../src/services/mailer.js');
const { renderOrderConfirmation, publicAssetBase, esc } = await import('../src/services/emailTemplates.js');
const { emailImageFor } = await import('../src/seed/verifiedPhotos.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-inline-'));
const H1 = 'ab'.repeat(16); const H2 = 'cd'.repeat(16); const H3 = 'ef'.repeat(16); const HBAD = '12'.repeat(16);
const up = (h) => `/uploads/products/${h}.webp`;
let webp;
const writtenInConfigUploads = [];

before(async () => {
  fs.mkdirSync(path.join(tmp, 'products'), { recursive: true });
  webp = await sharp({ create: { width: 500, height: 400, channels: 3, background: '#996633' } }).webp().toBuffer();
  for (const h of [H1, H2, H3]) fs.writeFileSync(path.join(tmp, 'products', `${h}.webp`), webp);
  fs.writeFileSync(path.join(tmp, 'products', `${HBAD}.webp`), Buffer.from('not an image'));
  // The same files in the uploads folder the app itself uses (a throw-away folder in tests), for the tests that go through the mailer.
  fs.mkdirSync(path.join(config.uploadsDir, 'products'), { recursive: true });
  for (const h of [H1, H2]) { const f = path.join(config.uploadsDir, 'products', `${h}.webp`); fs.writeFileSync(f, webp); writtenInConfigUploads.push(f); }
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const f of writtenInConfigUploads) fs.rmSync(f, { force: true });
});

const line = (over = {}) => ({ name: 'Titan Tank', slug: 'titan-tank', size: 'M', color: 'Black', quantity: 1, unitPrice: 25, lineTotal: 25, image: up(H1), ...over });
const order = (items) => ({
  orderNumber: 'VX-INL-1', createdAt: new Date('2026-12-01T10:00:00Z'), status: 'confirmed', paymentMethod: 'cod',
  customer: { fullName: 'Inline Tester', email: 'me@acme-sports.shop', phone: '01000000000' }, shippingAddress: { address: 'Street 1', city: 'Cairo' },
  items, subtotal: 25, discount: 0, shippingCost: 0, total: 25, user: null,
});
const raw = (mail) => new Promise((res, rej) => nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' })
  .sendMail({ from: 'VORTEX <shop@acme-sports.shop>', to: 'me@acme-sports.shop', ...mail }, (e, i) => (e ? rej(e) : res(i.message.toString('binary')))));
const cidsIn = (html) => [...html.matchAll(/<img\b[^>]*\ssrc="cid:([^"]+)"/g)].map((m) => m[1]);

describe('the situation that broke: real mail is sent but the store has no public address', () => {
  test('the test environment has no public address (same as CLIENT_URL=http://localhost:5173)', () => {
    assert.equal(publicAssetBase(), null);
  });

  test('WITHOUT embedding, the e-mail has no picture at all: this is what customers received', () => {
    const html = buildConfirmationEmail(order([line()])).html;
    assert.equal((html.match(/<img\b/g) || []).length, 0);
  });

  test('WITH embedding, every product line has its picture, and the HTML only points at pictures that are really attached', async () => {
    const mail = await buildConfirmationEmailWithImages(order([line(), line({ slug: 'b', name: 'Other', image: up(H2) })]));
    const ids = cidsIn(mail.html);
    assert.equal(ids.length, 2);
    assert.equal((mail.html.match(/<img\b/g) || []).length, 2, 'no picture is a remote link');
    assert.deepEqual(new Set(ids), new Set(mail.attachments.map((a) => a.cid)));
  });

  test('the message really sent has a proper MIME structure: multipart/related with one inline JPEG per picture, plus the text alternative', async () => {
    const mail = await buildConfirmationEmailWithImages(order([line(), line({ slug: 'b', name: 'Other', image: up(H2) })]));
    const m = await raw(mail);
    assert.match(m, /Content-Type: multipart\/alternative/i);
    assert.match(m, /Content-Type: multipart\/related/i);
    assert.match(m, /Content-Type: text\/plain/i);
    assert.match(m, /Content-Type: text\/html/i);
    const partIds = [...m.matchAll(/^Content-Id: <([^>]+)>/gim)].map((x) => x[1]);
    assert.deepEqual(new Set(partIds), new Set(cidsIn(mail.html)), 'every cid in the HTML is a MIME part, and every image part is used');
    assert.equal([...m.matchAll(/^Content-Disposition: inline/gim)].length, partIds.length);
    assert.equal([...m.matchAll(/^Content-Type: image\/jpeg/gim)].length, partIds.length);
    assert.ok(mail.text.includes('Total:') && mail.text.includes('Titan Tank'), 'plain-text alternative lists the order');
  });

  test('sending through the mailer hands the transport the attachments (this is the path the outbox uses)', async () => {
    const sent = []; setTransportForTests({ sendMail: async (x) => { sent.push(x); return { accepted: [x.to] }; } });
    try {
      assert.deepEqual(await sendOrderConfirmation(order([line()])), { sent: true });
      assert.equal(sent[0].attachments.length, 1);
      assert.equal(sent[0].attachments[0].contentDisposition, 'inline');
      assert.ok(sent[0].html.includes(`cid:${sent[0].attachments[0].cid}`));
    } finally { setTransportForTests(null); }
  });
});

describe('inlineImagesFor', () => {
  test('an upload becomes a 144x180 JPEG inline attachment; the stored WebP is untouched', async () => {
    const { map, attachments } = await inlineImagesFor([line()], { uploadsDir: tmp });
    assert.equal(attachments.length, 1);
    const a = attachments[0];
    assert.equal(a.contentType, 'image/jpeg'); assert.equal(a.contentDisposition, 'inline'); assert.match(a.cid, /^[a-f0-9]{20}@mail\.vortex$/);
    assert.equal(map.get(up(H1)), a.cid);
    const meta = await sharp(a.content).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', EMAIL_IMAGE_WIDTH, EMAIL_IMAGE_HEIGHT]);
    assert.ok(fs.readFileSync(path.join(tmp, 'products', `${H1}.webp`)).equals(webp));
  });

  test('the same picture on several lines is attached once', async () => {
    const { attachments } = await inlineImagesFor([line(), line({ size: 'L' }), line({ color: 'Red' })], { uploadsDir: tmp });
    assert.equal(attachments.length, 1);
  });

  test('a real picture of the site (an approved photo, a fallback card and a placeholder card) is embedded from the site folder', async () => {
    const { catalogImagesDir } = config;
    const photos = ['/images/products/demo/apex-performance-tee.webp'].filter((p) => fs.existsSync(path.join(catalogImagesDir, p)));
    const placeholders = fs.readdirSync(path.join(catalogImagesDir, 'images/products/placeholders')).filter((f) => f.endsWith('.webp')).slice(0, 2).map((f) => `/images/products/placeholders/${f}`);
    assert.ok(photos.length + placeholders.length >= 2, 'the repository ships site pictures to test with');
    const items = [...photos, ...placeholders].map((p, n) => ({ slug: `s${n}`, name: `P${n}`, image: p }));
    const { map, attachments } = await inlineImagesFor(items.map((i) => ({ ...i, slug: undefined })), { uploadsDir: tmp });
    assert.equal(attachments.length, items.length);
    for (const a of attachments) { const m = await sharp(a.content).metadata(); assert.deepEqual([m.format, m.width, m.height], ['jpeg', 144, 180]); }
    assert.equal(map.size, items.length);
  });

  test('a picture that is missing, corrupt, or not one of this site\'s own files is skipped and never read from outside the allowed folders', async () => {
    const outside = path.join(tmp, 'secret.webp'); fs.writeFileSync(outside, webp);
    const bad = [up('99'.repeat(16)), up(HBAD), `/uploads/products/../secret.webp`, `/uploads/products/${H1.toUpperCase()}.webp`, `/uploads/${H1}.png`,
      '/images/products/../../secret.webp', '/images/other/x.webp', '/images/products/demo/not-there.webp', '/images/products/demo/a.png', `C:\\Windows\\win.ini`, '/etc/passwd',
      'https://evil.example/x.webp', 'file:///etc/passwd', '', null, undefined, 5, {}];
    const { map, attachments } = await inlineImagesFor(bad.map((image, n) => ({ slug: undefined, name: `x${n}`, image })), { uploadsDir: tmp });
    assert.equal(attachments.length, 0); assert.equal(map.size, 0);
  });

  test('never throws, whatever it is given', async () => {
    for (const items of [undefined, null, 'x', 5, [], [null], [undefined], [{}], [{ image: 5 }]]) {
      const r = await inlineImagesFor(items, { uploadsDir: tmp });
      assert.ok(r.map instanceof Map && Array.isArray(r.attachments));
    }
  });

  test('at most MAX_INLINE_IMAGES pictures and MAX_INLINE_BYTES in total are embedded', async () => {
    const many = [];
    for (let n = 0; n < MAX_INLINE_IMAGES + 10; n++) { const h = n.toString(16).padStart(32, '0'); fs.writeFileSync(path.join(tmp, 'products', `${h}.webp`), webp); many.push(line({ slug: `m${n}`, image: up(h) })); }
    const { attachments } = await inlineImagesFor(many, { uploadsDir: tmp });
    assert.ok(attachments.length <= MAX_INLINE_IMAGES);
    assert.ok(attachments.reduce((n, a) => n + a.content.length, 0) <= MAX_INLINE_BYTES);
  });
});

describe('fallbacks and rules that must not change', () => {
  test('a picture that cannot be embedded still gets a public link when the store has a public address (then the JPEG route is used)', async () => {
    const o = order([line({ image: up('99'.repeat(16)) })]);
    const html = renderOrderConfirmation(o, { base: 'https://store.acme-sports.shop', apiBase: 'https://api.acme-sports.shop', inline: new Map() });
    assert.match(html, /src="https:\/\/api\.acme-sports\.shop\/uploads\/email\/9{32}\.jpg"/);
  });

  test('with neither an embedded picture nor a public address a line shows the styled tile, never a broken image', async () => {
    const mail = await buildConfirmationEmailWithImages(order([line({ image: up('99'.repeat(16)) })]));
    assert.equal((mail.html.match(/<img\b/g) || []).length, 0);
    assert.equal(mail.attachments, undefined);
  });

  test('an embedded picture takes priority over a public link for the same line', () => {
    const inline = new Map([[emailImageFor('titan-tank', up(H1)), 'abc@mail.vortex']]);
    const html = renderOrderConfirmation(order([line()]), { base: 'https://store.acme-sports.shop', apiBase: 'https://api.acme-sports.shop', inline });
    assert.match(html, /src="cid:abc@mail\.vortex"/);
    assert.doesNotMatch(html, /\/uploads\/email\//);
  });

  test('the markup keeps the box, alt text, no lazy loading and no scripts, for an embedded picture too', async () => {
    const { html } = await buildConfirmationEmailWithImages(order([line()]));
    const tag = html.match(/<img\b[^>]*cid:[^>]*>/)[0];
    assert.match(tag, /width="72"/); assert.match(tag, /height="90"/); assert.match(tag, /alt="Titan Tank, Black"/); assert.match(tag, /display:block/);
    assert.ok(!/loading=|srcset|<script|onerror|onload/i.test(tag));
  });

  test('a CC BY photo shown only because it is embedded still carries its credit (the licence requires it)', async () => {
    const records = JSON.parse(readFileSync(new URL('../src/seed/demoImages.json', import.meta.url), 'utf8')).records.filter((r) => r.licence.startsWith('CC BY '));
    assert.ok(records.length > 0, 'the repository has CC BY photos in its ledger');
    const r = records[0];
    const item = line({ imageOrigin: r.file });
    const withPicture = await buildConfirmationEmailWithImages(order([item]));
    assert.match(withPicture.html, /Product photos:/);
    assert.ok(withPicture.html.includes(esc(`${r.artist} (${r.licence})`)), 'the credit names the photographer and the licence from the ledger');
    assert.doesNotMatch(buildConfirmationEmail(order([item])).html, /Product photos:/, 'no picture shown, so no credit');
  });

  test('customer text never reaches an attribute unescaped, and nothing but pictures is attached', async () => {
    const mail = await buildConfirmationEmailWithImages(order([line({ name: '"><img src=x onerror=alert(1)>', color: '"><script>' })]));
    assert.doesNotMatch(mail.html, /<img src=x|<script/i);
    assert.ok(mail.attachments.every((a) => a.contentType === 'image/jpeg' && a.contentDisposition === 'inline' && /^item-\d+\.jpg$/.test(a.filename)));
  });
});
