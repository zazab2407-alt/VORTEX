// DELETE /api/admin/uploads: removes an UNUSED uploaded image; never one that a product or category still uses.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('uploadDiscard') && 'set MONGO_TEST_URI to run database tests';

describe('discard an uploaded image', { skip }, () => {
  let t, config, cat;
  const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#1f5aff' } }).png().toBuffer();
  const upload = async () => {
    const form = new FormData(); form.append('image', new Blob([await png()], { type: 'image/png' }), 'photo.png');
    const r = await t.call('POST', '/admin/uploads', { form, cookie: t.adminCookie }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data.url;
  };
  const discard = (url, cookie = t.adminCookie) => t.call('DELETE', '/admin/uploads', { cookie, body: { url } });
  const onDisk = (url) => path.join(config.uploadsDir, 'products', path.basename(url));
  const exists = (url) => fs.access(onDisk(url)).then(() => true, () => false);

  before(async () => { t = await setupApi('uploadDiscard'); ({ config } = await import('../src/config/env.js')); cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id); });
  after(async () => { if (t) await t.close(); });

  test('an unused upload is deleted from disk', async () => {
    const url = await upload(); assert.equal(await exists(url), true);
    const r = await discard(url); assert.deepEqual([r.status, r.body.data], [200, { deleted: true, inUse: false }]); assert.equal(await exists(url), false);
  });
  test('discarding the same file twice is harmless (idempotent)', async () => {
    const url = await upload(); await discard(url); const again = await discard(url); assert.deepEqual([again.status, again.body.data.deleted], [200, true]);
  });
  test('an image a PRODUCT still uses is never deleted', async () => {
    const url = await upload();
    const made = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name: 'Keeps Its Image', description: 'A product that uses an uploaded image.', price: 10, images: [url], category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const r = await discard(url); assert.deepEqual([r.status, r.body.data], [200, { deleted: false, inUse: true }]); assert.equal(await exists(url), true, 'the file is still there');
  });
  test('an image a CATEGORY uses is never deleted either', async () => {
    const url = await upload();
    const made = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: 'Category With Upload', image: url } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const r = await discard(url); assert.equal(r.body.data.inUse, true); assert.equal(await exists(url), true);
  });
  test('once the product is gone from use, the file can be discarded', async () => {
    const url = await upload(); const made = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name: 'Temporary Image Owner', description: 'A product that is edited to drop its image.', price: 10, images: [url], category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(made.status, 201);
    assert.equal((await t.call('PATCH', `/products/${made.body.data.id}`, { cookie: t.adminCookie, body: { images: ['https://cdn.example.com/other.jpg'] } })).status, 200);
    // the product edit already removed the now-unused file itself; discarding afterwards is still a harmless success
    assert.equal(await exists(url), false); assert.equal((await discard(url)).body.data.deleted, true);
  });
  test('only server-made upload URLs are accepted: traversal, other folders, other schemes, wrong types are 400 and touch nothing', async () => {
    const keep = await upload();
    for (const bad of ['../../etc/passwd', '/uploads/../server/.env', `/uploads/products/..${'a'.repeat(31)}.webp`, '/images/site/hero.webp', 'https://example.com/a.webp', 'http://localhost/uploads/products/' + 'a'.repeat(32) + '.webp', '/uploads/products/short.webp', `/uploads/products/${'g'.repeat(32)}.webp`, `/uploads/products/${'a'.repeat(32)}.png`, '', null, 5, ['x'], {}]) {
      const r = await discard(bad); assert.equal(r.status, 400, JSON.stringify(bad));
    }
    assert.equal((await t.call('DELETE', '/admin/uploads', { cookie: t.adminCookie, body: {} })).status, 400, 'no url at all');
    assert.equal(await exists(keep), true, 'a rejected request never deletes anything');
  });
  test('only an admin may call it: no session is 401, a customer is 403, and the file survives', async () => {
    const url = await upload();
    assert.equal((await t.call('DELETE', '/admin/uploads', { body: { url } })).status, 401); assert.equal((await discard(url, t.aliceCookie)).status, 403); assert.equal(await exists(url), true);
  });
});
