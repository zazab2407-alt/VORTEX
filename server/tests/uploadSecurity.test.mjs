import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';

// Everything is written to a throwaway directory. No database is used or contacted.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-upload-test-'));
process.env.UPLOADS_DIR = tmp;
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const { saveProductImage } = await import('../src/services/imageService.js');
const { uploadImage, MAX_IMAGE_BYTES } = await import('../src/middleware/upload.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');

const PRODUCTS = path.join(tmp, 'products');
const filesOnDisk = () => (fs.existsSync(PRODUCTS) ? fs.readdirSync(PRODUCTS) : []);
const png = (extra = {}) => sharp({ create: { width: 32, height: 32, channels: 3, background: '#ff5a1f' } }).png(extra).toBuffer();
const rejects = async (buf, status = 400) => assert.rejects(saveProductImage(buf), (e) => e.status === status && !/[A-Za-z]:\\|\/home\/|node_modules/.test(String(e.message)), 'must be a safe 400 without internal paths');

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('saveProductImage: content validation (never trusts names or declared types)', () => {
  test('a valid PNG is accepted and stored as a re-encoded WebP with a random 32-hex name', async () => {
    const r = await saveProductImage(await png());
    assert.match(r.url, /^\/uploads\/products\/[a-f0-9]{32}\.webp$/);
    const file = path.join(PRODUCTS, path.basename(r.url));
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal((await sharp(bytes).metadata()).format, 'webp');
  });
  test('a valid JPEG and a valid WebP are accepted too', async () => {
    const base = sharp({ create: { width: 16, height: 16, channels: 3, background: '#000' } });
    assert.match((await saveProductImage(await base.clone().jpeg().toBuffer())).url, /\.webp$/);
    assert.match((await saveProductImage(await base.clone().webp().toBuffer())).url, /\.webp$/);
  });
  test('SVG containing a script is refused (SVG uploads are not supported)', async () => {
    await rejects(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(document.cookie)</script></svg>'));
  });
  test('HTML, PHP, JavaScript and shell content are refused whatever they are named', async () => {
    for (const body of ['<!doctype html><script>alert(1)</script>', '<?php system($_GET["c"]); ?>', 'console.log(1)', '#!/bin/sh\nrm -rf /', 'MZ\u0090\u0000\u0003 fake exe']) await rejects(Buffer.from(body));
  });
  test('an executable header is refused', async () => {
    await rejects(Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0x00]), Buffer.alloc(200)]));
  });
  test('an empty file and random bytes are refused', async () => {
    await rejects(Buffer.alloc(0));
    await rejects(Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 37) % 251)));
  });
  test('a GIF is refused: only JPEG, PNG and WebP are allowed', async () => {
    await rejects(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).gif().toBuffer());
  });
  test('a truncated PNG (valid signature, corrupted body) is refused safely', async () => {
    const full = await png();
    await rejects(full.subarray(0, Math.floor(full.length / 2)));
    await rejects(full.subarray(0, 8));
  });
  test('a PNG with a corrupted data stream is refused safely', async () => {
    const full = Buffer.from(await png());
    for (let i = Math.floor(full.length / 2); i < full.length - 20; i++) full[i] ^= 0xff;
    await rejects(full);
  });
  test('an image bomb (huge dimensions) is refused before it is decoded', async () => {
    const bomb = await sharp({ create: { width: 7000, height: 7000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
    await rejects(bomb);
  });
  test('a polyglot (valid PNG with a PHP payload appended) is neutralised: the payload does not survive re-encoding', async () => {
    const payload = '<?php system($_GET["c"]); ?>';
    const r = await saveProductImage(Buffer.concat([await png(), Buffer.from(payload)]));
    const stored = fs.readFileSync(path.join(PRODUCTS, path.basename(r.url)));
    assert.ok(!stored.includes(Buffer.from('<?php')), 'payload gone');
    assert.match(r.url, /\.webp$/, 'always served as an image extension, never .php/.svg/.html');
  });
  test('EXIF/GPS metadata does not survive re-encoding', async () => {
    const withExif = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#123456' } }).jpeg().withExif({ IFD0: { Copyright: 'SECRET-LOCATION-TAG' } }).toBuffer();
    const r = await saveProductImage(withExif);
    assert.ok(!fs.readFileSync(path.join(PRODUCTS, path.basename(r.url))).includes(Buffer.from('SECRET-LOCATION-TAG')));
  });
  test('output size is bounded: a large image is scaled down', async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#444' } }).jpeg().toBuffer();
    const r = await saveProductImage(big);
    assert.ok(r.width <= 1600 && r.height <= 2000);
  });
  test('names are unique per upload and never derived from input', async () => {
    const a = await saveProductImage(await png());
    const b = await saveProductImage(await png());
    assert.notEqual(a.url, b.url);
  });
  test('nothing but generated .webp files is ever written to the upload directory', () => {
    for (const f of filesOnDisk()) assert.match(f, /^[a-f0-9]{32}\.webp$/, f);
  });
});

describe('upload middleware (real multer): limits and hostile filenames', () => {
  let server; let base;
  before(async () => {
    const app = express();
    app.post('/up', uploadImage, async (req, res, next) => {
      try { if (!req.file) return res.status(400).json({ success: false, message: 'no file' }); res.status(201).json({ success: true, data: await saveProductImage(req.file.buffer) }); } catch (e) { next(e); }
    });
    app.use(errorHandler);
    await new Promise((r) => { server = app.listen(0, r); });
    base = `http://127.0.0.1:${server.address().port}/up`;
  });
  after(() => server.close());

  const send = (parts) => { const f = new FormData(); for (const [k, v, name, type] of parts) { if (v instanceof Uint8Array) f.append(k, new Blob([v], { type }), name); else f.append(k, v); } return fetch(base, { method: 'POST', body: f }); };

  test('valid image upload works through the real middleware', async () => {
    const r = await send([['image', await png(), 'photo.png', 'image/png']]);
    assert.equal(r.status, 201);
    assert.match((await r.json()).data.url, /^\/uploads\/products\/[a-f0-9]{32}\.webp$/);
  });
  test('path traversal in the client filename has no effect: the stored name is random and stays inside the upload directory', async () => {
    const before = new Set(filesOnDisk());
    const r = await send([['image', await png(), '../../../../evil.png', 'image/png']]);
    assert.equal(r.status, 201);
    const { url } = (await r.json()).data;
    assert.ok(!url.includes('evil') && !url.includes('..'));
    assert.ok(fs.existsSync(path.join(PRODUCTS, path.basename(url))));
    assert.equal(filesOnDisk().length, before.size + 1, 'exactly one new file, inside products/');
    assert.ok(!fs.existsSync(path.join(tmp, '..', 'evil.png')) && !fs.existsSync(path.join(tmp, 'evil.png')));
  });
  test('MIME spoofing: a PHP script sent as image/png named photo.png is refused by content', async () => {
    const r = await send([['image', Buffer.from('<?php echo 1; ?>'), 'photo.png', 'image/png']]);
    assert.equal(r.status, 400);
    assert.doesNotMatch(JSON.stringify(await r.json()), /[A-Za-z]:\\|node_modules/);
  });
  test('MIME spoofing the other way: a real PNG sent as text/html named shell.php is still handled by content (and renamed)', async () => {
    const r = await send([['image', await png(), 'shell.php', 'text/html']]);
    assert.equal(r.status, 201);
    assert.match((await r.json()).data.url, /\.webp$/);
  });
  test('a double extension or an SVG filename gives no special treatment: content decides', async () => {
    const r = await send([['image', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'logo.svg', 'image/svg+xml']]);
    assert.equal(r.status, 400);
  });
  test(`oversized file (> ${MAX_IMAGE_BYTES / 1024 / 1024} MB) is refused with 400 and nothing is written`, async () => {
    const before = filesOnDisk().length;
    const r = await send([['image', Buffer.alloc(MAX_IMAGE_BYTES + 1024, 1), 'big.png', 'image/png']]);
    assert.equal(r.status, 400);
    assert.match((await r.json()).message, /too large/i);
    assert.equal(filesOnDisk().length, before);
  });
  test('more than one file is refused', async () => {
    const p = await png();
    const r = await send([['image', p, 'a.png', 'image/png'], ['image', p, 'b.png', 'image/png']]);
    assert.equal(r.status, 400);
  });
  test('the wrong field name is refused', async () => {
    const r = await send([['file', await png(), 'a.png', 'image/png']]);
    assert.equal(r.status, 400);
  });
  test('extra text fields are refused (fields: 0)', async () => {
    const r = await send([['note', 'hello'], ['image', await png(), 'a.png', 'image/png']]);
    assert.equal(r.status, 400);
  });
  test('a malformed multipart body is a clean 400, not a 500 and not an internals leak', async () => {
    const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=xyz' }, body: '--xyz\r\nContent-Disposition: form-data; name="image"; filename="a.png"\r\n\r\nTRUNCATED' });
    assert.ok([400, 413].includes(r.status), `got ${r.status}`);
    assert.doesNotMatch(await r.text(), /[A-Za-z]:\\|node_modules|at .*\(.*:\d+:\d+\)/);
  });
  test('uploads are held in memory and never left in a temp file on disk', () => {
    assert.deepEqual(fs.readdirSync(tmp).filter((f) => f !== 'products'), []);
  });
});
