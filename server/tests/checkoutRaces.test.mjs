// Phase 4 regression: checkout races and upload cleanup.
// Each race is reproduced deterministically: the competing change is made in the exact gap between the quote and the
// atomic write, using a mock on the model call that runs in that gap. Files are only ever written to a temporary folder.
import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import sharp from 'sharp';
import { setupApi, testUri } from './helpers.mjs';
process.env.UPLOADS_DIR = path.join(os.tmpdir(), `vortex-test-races-${process.pid}`); // never write into the project folder
const skip = !testUri('checkoutraces') && 'set MONGO_TEST_URI to run database tests';

describe('Checkout races, coupon expiry, and upload cleanup', { skip }, () => {
  let t, config, saveProductImage, updateCategory;
  before(async () => {
    t = await setupApi('checkoutraces');
    ({ config } = await import('../src/config/env.js'));
    ({ saveProductImage } = await import('../src/services/imageService.js'));
    ({ updateCategory } = await import('../src/services/categoryVisibility.js')); // loads config, so only after setupApi has set the environment
  });
  afterEach(() => mock.restoreAll());
  after(async () => {
    if (t) await t.close();
    sharp.cache(false);
    await fsp.rm(process.env.UPLOADS_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const png = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: '#ff5a1f' } }).png().toBuffer();
  const fileOf = (url) => path.join(config.uploadsDir, 'products', path.basename(url));
  const exists = (url) => fsp.access(fileOf(url)).then(() => true, () => false);
  const stockOf = async (id) => (await t.models.Product.findById(id).lean()).variants.find((v) => v.size === 'M' && v.color === 'Black').stock;
  const ordersFor = (productId) => t.models.Order.countDocuments({ 'items.product': productId });

  let n = 0;
  /** A new category and a product in it with `stock` units of M / Black. */
  const setup = async (stock = 10) => {
    n += 1;
    const cat = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Race Category ${n}`, gender: 'men' } });
    assert.equal(cat.status, 201, JSON.stringify(cat.body));
    const p = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name: `Race Product ${n}`, description: 'A product for race tests.', price: 40, images: [`https://images.example.com/race-${n}.jpg`], category: cat.body.data.id, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const s = await t.call('PATCH', `/products/${p.body.data.id}/stock`, { cookie: t.adminCookie, body: { changes: [{ size: 'M', color: 'Black', stock, expectedStock: 0 }] } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return { categoryId: cat.body.data.id, productId: p.body.data.id };
  };
  const line = (productId, qty = 1) => ({ productId, size: 'M', color: 'Black', quantity: qty });
  const checkout = (items, over = {}) => t.call('POST', '/orders', { body: t.orderBody(items, over) });

  describe('stock reservation vs category visibility', () => {
    test('a category hidden in the gap between the quote and the reservation: the product is NOT sold, no units are taken, the order is refused', async () => {
      const { categoryId, productId } = await setup(10);
      const original = t.models.Product.reserveStock;
      mock.method(t.models.Product, 'reserveStock', async function (...args) {
        // the admin hides the category right now, through the same writer the admin API uses (it flags the category's products too)
        await updateCategory(await t.models.Category.findById(categoryId), { isActive: false });
        return original.apply(this, args);
      });
      const r = await checkout([line(productId)]);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.match(r.body.message, /no longer available/, 'the reason is the category, not stock');
      assert.equal(await stockOf(productId), 10, 'no units were taken');
      assert.equal(await ordersFor(productId), 0, 'no order was created');
    });

    test('a product deleted in the gap between the quote and the reservation is refused as no longer available', async () => {
      const { productId } = await setup(10);
      const original = t.models.Product.reserveStock;
      mock.method(t.models.Product, 'reserveStock', async function (...args) {
        await t.models.Product.updateOne({ _id: productId }, { isActive: false, deletedAt: new Date() });
        return original.apply(this, args);
      });
      const r = await checkout([line(productId)]);
      assert.equal(r.status, 409); assert.match(r.body.message, /no longer available/);
      assert.equal(await stockOf(productId), 10); assert.equal(await ordersFor(productId), 0);
    });

    test('stock taken in the gap between the quote and the reservation keeps the stock wording (no false "no longer available")', async () => {
      const { productId } = await setup(5);
      const original = t.models.Product.reserveStock;
      mock.method(t.models.Product, 'reserveStock', async function (...args) {
        await t.models.Product.updateOne({ _id: productId, 'variants.size': 'M' }, { $set: { 'variants.$[v].stock': 0 } }, { arrayFilters: [{ 'v.size': 'M', 'v.color': 'Black' }] }); // someone else buys the last units
        return original.apply(this, args);
      });
      const r = await checkout([line(productId)]);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.match(r.body.message, /sold out|less stock/);
      assert.doesNotMatch(r.body.message, /no longer available/);
      assert.equal(await ordersFor(productId), 0);
    });

    test('with the category visible the reservation still works as before', async () => {
      const { productId } = await setup(3);
      const r = await checkout([line(productId, 2)]);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(await stockOf(productId), 1);
    });
  });

  describe('coupon expiry and atomic redemption', () => {
    const makeCoupon = async (code, over = {}) => {
      const r = await t.call('POST', '/admin/coupons', { cookie: t.adminCookie, body: { code, type: 'fixed', value: 5, ...over } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body.data.id;
    };
    const coupon = (code) => t.models.Coupon.findOne({ code }).lean();

    test('a coupon that expires in the gap between the quote and the redemption is refused, and nothing is recorded', async () => {
      const { productId } = await setup(10);
      await makeCoupon('RACEEXP1', { expiresAt: '2031-01-01' });
      const original = t.models.Coupon.redeem;
      mock.method(t.models.Coupon, 'redeem', async function (id, opts) {
        await t.models.Coupon.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 60_000) }); // expires right now
        return original.call(this, id, opts);
      });
      const r = await checkout([line(productId)], { couponCode: 'RACEEXP1' });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.match(r.body.message, /expired/, 'the reason is the expiry, not a usage limit');
      assert.equal(await stockOf(productId), 10, 'stock put back');
      assert.equal((await coupon('RACEEXP1')).usedCount, 0, 'no use was recorded');
      assert.equal(await ordersFor(productId), 0);
    });

    test('a coupon deactivated in the gap is refused as no longer active', async () => {
      const { productId } = await setup(10);
      await makeCoupon('RACEOFF1');
      const original = t.models.Coupon.redeem;
      mock.method(t.models.Coupon, 'redeem', async function (id, opts) {
        await t.models.Coupon.updateOne({ _id: id }, { isActive: false });
        return original.call(this, id, opts);
      });
      const r = await checkout([line(productId)], { couponCode: 'RACEOFF1' });
      assert.equal(r.status, 400); assert.match(r.body.message, /no longer active/);
      assert.equal(await stockOf(productId), 10);
    });

    test('a coupon whose usage limit is reached in the gap keeps the usage-limit wording', async () => {
      const { productId } = await setup(10);
      await makeCoupon('RACEUSE1', { usageLimit: 1 });
      const original = t.models.Coupon.redeem;
      mock.method(t.models.Coupon, 'redeem', async function (id, opts) {
        await t.models.Coupon.updateOne({ _id: id }, { usedCount: 1 });
        return original.call(this, id, opts);
      });
      const r = await checkout([line(productId)], { couponCode: 'RACEUSE1' });
      assert.equal(r.status, 409); assert.match(r.body.message, /usage limit/);
      assert.equal(await stockOf(productId), 10);
    });

    test('a valid coupon with an expiry still redeems exactly once under parallel checkouts (limit 1)', async () => {
      const ids = [];
      for (let i = 0; i < 4; i += 1) ids.push((await setup(5)).productId);
      await makeCoupon('RACEONE1', { usageLimit: 1, expiresAt: '2031-01-01' });
      const results = await Promise.all(ids.map((id) => checkout([line(id)], { couponCode: 'RACEONE1' })));
      const statuses = results.map((r) => r.status).sort();
      assert.equal(statuses.filter((s) => s === 201).length, 1, `exactly one wins: ${statuses}`);
      assert.equal((await coupon('RACEONE1')).usedCount, 1, 'usage recorded exactly once');
    });
  });

  describe('upload cleanup', () => {
    const cat = async () => String((await t.models.Category.findOne({ slug: 'tops' }))._id);
    const productBody = (name, images, category) => ({ name, description: 'Upload cleanup test product.', price: 40, images, category, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] });

    test('a failed product CREATE removes the images it uploaded', async () => {
      const { url } = await saveProductImage(await png(50, 40));
      assert.ok(await exists(url), 'precondition: the upload exists');
      mock.method(t.models.Product, 'create', async () => { throw new Error('simulated database failure'); });
      const r = await t.call('POST', '/products', { cookie: t.adminCookie, body: productBody('Failed Create Upload', [url], await cat()) });
      assert.equal(r.status, 500);
      assert.equal(await exists(url), false, 'the orphaned upload was removed');
    });

    test('a failed create never removes an image that another product still uses', async () => {
      const { url } = await saveProductImage(await png(52, 41));
      const made = await t.call('POST', '/products', { cookie: t.adminCookie, body: productBody('Owner Of Shared Image', [url], await cat()) });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      mock.method(t.models.Product, 'create', async () => { throw new Error('simulated database failure'); });
      const r = await t.call('POST', '/products', { cookie: t.adminCookie, body: productBody('Second Product Shared', [url], await cat()) });
      assert.equal(r.status, 500);
      assert.ok(await exists(url), 'still used by the first product, so it stays');
    });

    test('a failed product UPDATE removes the newly uploaded images, and the existing images are untouched', async () => {
      const old = await saveProductImage(await png(54, 42));
      const fresh = await saveProductImage(await png(56, 43));
      const made = await t.call('POST', '/products', { cookie: t.adminCookie, body: productBody('Update Failure Product', [old.url], await cat()) });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      mock.method(t.models.Product, 'findOneAndUpdate', async () => { throw new Error('simulated write failure'); }); // the single atomic write behind a product edit
      const r = await t.call('PATCH', `/products/${made.body.data.id}`, { cookie: t.adminCookie, body: { images: [fresh.url] } });
      assert.equal(r.status, 500);
      assert.equal(await exists(fresh.url), false, 'the new upload was removed');
      assert.ok(await exists(old.url), 'the existing image is still there');
      mock.restoreAll();
      const stored = await t.models.Product.findById(made.body.data.id).lean();
      assert.deepEqual(stored.images, [old.url], 'the product still points at its old images');
    });

    test('a partial image write (disk full mid-write) leaves no file behind and reports a server error', async () => {
      const dir = path.join(config.uploadsDir, 'products');
      await fsp.mkdir(dir, { recursive: true });
      const before = new Set(await fsp.readdir(dir));
      const realWrite = fsp.writeFile;
      mock.method(fsp, 'writeFile', async (target, data, opts) => {
        await realWrite(target, data.subarray(0, Math.max(1, Math.floor(data.length / 3))), opts); // a partial file really lands on disk
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      });
      await assert.rejects(saveProductImage(await png(60, 50)), (err) => err.code === 'ENOSPC', 'the real error is reported, not hidden');
      mock.restoreAll();
      const after = await fsp.readdir(dir);
      assert.deepEqual(after.filter((f) => !before.has(f)), [], 'the partial file was removed');
    });
  });
});
