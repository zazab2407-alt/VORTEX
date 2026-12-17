// An uploaded product photo that an ORDER still shows (order history, admin order page, confirmation e-mail) must never be deleted
// from disk, even after no product or category uses it any more. Covers every path that can delete an upload:
//   1. editing a product so it drops the photo      (productController.editProduct)
//   2. the admin "discard upload" endpoint          (adminController.discardUpload)
//   3. cleanup after a FAILED product edit          (productController.update, non-409 failure)
//   4. cleanup after a FAILED product create        (productController.discardNewUploads, via the same service call)
// A photo that nothing references is still removed, so the cleanup keeps working. Disposable database vortex_test_orderimg; the
// uploads go to a temporary folder (UPLOADS_DIR) that is removed afterwards, never to server/uploads.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('orderimg') && 'set MONGO_TEST_URI to run database tests';
const uploadsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-orderimg-'));
process.env.UPLOADS_DIR = uploadsRoot; // read once by config/env.js, which loads inside setupApi()

describe('uploaded photos that orders still show are never deleted', { skip }, () => {
  let t; let cat; let origin; let n = 0;
  const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#2a9d8f' } }).png().toBuffer();
  const onDisk = (url) => path.join(uploadsRoot, 'products', path.basename(url));
  const exists = (url) => fs.existsSync(onDisk(url));
  const served = async (url) => (await fetch(origin + url)).status;
  const admin = () => ({ cookie: t.adminCookie });

  const upload = async () => {
    const form = new FormData(); form.append('image', new Blob([await png()], { type: 'image/png' }), 'photo.png');
    const r = await t.call('POST', '/admin/uploads', { form, ...admin() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(exists(r.body.data.url), true, 'the upload is on disk');
    return r.body.data.url;
  };
  const makeProduct = async (images) => {
    const r = await t.call('POST', '/products', { ...admin(), body: { name: `Order Image Product ${++n}`, description: 'A product used by the order image tests.', price: 20, images, category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data;
  };
  const stocked = async (images) => {
    const p = await makeProduct(images);
    const s = await t.call('PATCH', `/products/${p.id}/stock`, { ...admin(), body: { size: 'M', color: 'Black', stock: 5, expectedStock: 0 } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return p;
  };
  /** A real checkout through the API: the order stores the product's first image as it is right now. */
  const buy = async (p) => {
    const r = await t.call('POST', '/orders', { body: t.orderBody([{ productId: p.id, size: 'M', color: 'Black', quantity: 1 }]) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.order;
  };
  /** An order that shows `url` but is not tied to any product that currently uses it. */
  const orderShowing = (url) => t.models.Order.create({
    customer: { fullName: 'History Keeper', email: 'history@x.test', phone: '+20 100 123 4567' }, shippingAddress: { address: '1 Old Street', city: 'Cairo' },
    items: [{ product: new t.mongoose.Types.ObjectId(), name: 'Old Product', size: 'M', color: 'Black', image: url, unitPrice: 10, quantity: 1, lineTotal: 10 }],
    subtotal: 10, total: 10,
  });

  before(async () => {
    t = await setupApi('orderimg');
    cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id);
    origin = t.base.replace(/\/api$/, '');
  });
  after(async () => { if (t) await t.close(); fs.rmSync(uploadsRoot, { recursive: true, force: true }); });

  test('1. editing a product so it drops a photo that an order shows keeps the file, and the photo still loads', async () => {
    const url = await upload();
    const p = await stocked([url]);
    const order = await buy(p);
    assert.equal(order.items[0].image, url, 'the order recorded the photo');
    const edit = await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { images: ['https://cdn.example.com/replacement.jpg'] } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(exists(url), true, 'the file an order still shows was deleted from disk');
    assert.equal(await served(url), 200, 'the order history photo no longer loads');
    const view = await t.call('GET', `/admin/orders/${order.id}`, admin());
    assert.equal(view.body.data.items[0].image, url);
  });

  test('2. the discard endpoint refuses a photo an order shows: inUse, nothing deleted', async () => {
    const url = await upload();
    await orderShowing(url);
    const r = await t.call('DELETE', '/admin/uploads', { ...admin(), body: { url } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data, { deleted: false, inUse: true });
    assert.equal(exists(url), true);
  });

  test('3. a FAILED product edit does not clean up a photo an order shows', async () => {
    const url = await upload();
    await orderShowing(url);
    const p = await makeProduct(['https://cdn.example.com/keep.jpg']);
    const bad = await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { images: [url], stockChanges: [{ size: 'XXL', color: 'Black', stock: 1, expectedStock: 0 }] } });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.equal(exists(url), true, 'the failed-edit cleanup deleted a photo an order shows');
  });

  test('4. the service call used by every cleanup keeps an order photo and still removes a truly unused one', async () => {
    const { deleteUploadIfUnused } = await import('../src/services/imageService.js');
    const shown = await upload(); await orderShowing(shown);
    const unused = await upload();
    await deleteUploadIfUnused(shown);
    await deleteUploadIfUnused(unused);
    assert.equal(exists(shown), true, 'a photo an order shows must be kept');
    assert.equal(exists(unused), false, 'a photo nothing references must still be removed');
  });

  test('a photo that no order, product or category uses is still cleaned up (behaviour unchanged)', async () => {
    const url = await upload();
    const p = await makeProduct([url]);
    const edit = await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { images: ['https://cdn.example.com/other.jpg'] } });
    assert.equal(edit.status, 200);
    assert.equal(exists(url), false, 'an unreferenced photo is removed when a product stops using it');
    const lone = await upload();
    const r = await t.call('DELETE', '/admin/uploads', { ...admin(), body: { url: lone } });
    assert.deepEqual(r.body.data, { deleted: true, inUse: false });
    assert.equal(exists(lone), false);
  });

  test('a photo used by a product AND an order stays while the product uses it', async () => {
    const url = await upload();
    const p = await stocked([url]);
    await buy(p);
    const r = await t.call('DELETE', '/admin/uploads', { ...admin(), body: { url } });
    assert.deepEqual(r.body.data, { deleted: false, inUse: true });
    assert.equal(exists(url), true);
  });
});
