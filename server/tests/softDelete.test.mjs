// Phase 3 regression: product soft delete, its visibility, reactivation, and order cancellation after deletion.
// Stock and sold counts are read from the database, and stockRestoredAt is checked for each cancellation.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('softdelete') && 'set MONGO_TEST_URI to run database tests';

describe('Product soft delete, visibility and cancellation after deletion', { skip }, () => {
  let t;
  before(async () => { t = await setupApi('softdelete'); });
  after(async () => { if (t) await t.close(); });

  const stored = (id) => t.models.Product.findById(id).lean();
  const stockOf = async (id) => (await stored(id)).variants.find((v) => v.size === 'M' && v.color === 'Black').stock;
  const soldOf = async (id) => (await stored(id)).sold;

  /** A fresh product with `stock` units of M / Black, created through the admin API. */
  const createProduct = async (name, stock = 10) => {
    const cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id);
    const r = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name, description: 'A product for soft delete tests.', price: 40, images: [`https://images.example.com/${name.replace(/\W+/g, '-').toLowerCase()}.jpg`], category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.data.id;
    const s = await t.call('PATCH', `/products/${id}/stock`, { cookie: t.adminCookie, body: { changes: [{ size: 'M', color: 'Black', stock, expectedStock: 0 }] } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return { id, slug: r.body.data.slug, name };
  };
  const del = (id) => t.call('DELETE', `/products/${id}`, { cookie: t.adminCookie });
  const guestOrder = (items) => t.call('POST', '/orders', { body: t.orderBody(items) });
  const aliceOrder = async (items) => {
    const r = await t.call('POST', '/orders', { cookie: t.aliceCookie, body: t.orderBody(items, { customer: { fullName: 'Alice Adams', email: 'alice@x.test', phone: '+20 100 000 0002' } }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.order;
  };
  const line = (p, qty = 1) => ({ productId: p.id, size: 'M', color: 'Black', quantity: qty });

  test('DELETE soft-deletes: the document stays, is marked deleted, and is no longer active', async () => {
    const p = await createProduct('Soft Delete Basic');
    assert.equal((await del(p.id)).status, 200);
    const doc = await stored(p.id);
    assert.ok(doc, 'the document still exists');
    assert.equal(doc.isActive, false); assert.ok(doc.deletedAt instanceof Date, 'deletedAt is set');
  });

  test('a deleted product is hidden from the public: detail, list, and search', async () => {
    const p = await createProduct('Public Hidden Product');
    assert.equal((await t.call('GET', `/products/${p.slug}`)).status, 200, 'visible before deletion');
    await del(p.id);
    assert.equal((await t.call('GET', `/products/${p.slug}`)).status, 404, 'detail is 404');
    assert.equal((await t.call('GET', `/products/${p.id}`)).status, 404, 'detail by id is 404 too');
    const list = await t.call('GET', `/products?q=${encodeURIComponent('Public Hidden')}`);
    assert.ok(!list.body.data.some((x) => x.id === p.id), 'not in the public list or search');
  });

  test('admins see live products by default, and deleted ones only with ?deleted=true', async () => {
    const p = await createProduct('Admin Visibility Product');
    await del(p.id);
    const live = await t.call('GET', `/admin/products?q=${encodeURIComponent('Admin Visibility')}`, { cookie: t.adminCookie });
    assert.ok(!live.body.data.some((x) => x.id === p.id), 'not in the default admin list');
    const deleted = await t.call('GET', `/admin/products?deleted=true&q=${encodeURIComponent('Admin Visibility')}`, { cookie: t.adminCookie });
    assert.ok(deleted.body.data.some((x) => x.id === p.id), 'listed under deleted=true');
    const one = await t.call('GET', `/admin/products/${p.id}`, { cookie: t.adminCookie });
    assert.equal(one.status, 200, 'the admin can still open a deleted product by id');
  });

  test('a deleted product cannot be bought, and no order or stock change results', async () => {
    const p = await createProduct('Unbuyable Product', 5);
    await del(p.id);
    const r = await guestOrder([line(p)]);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(await stockOf(p.id), 5, 'stock untouched');
    assert.equal(await t.models.Order.countDocuments({ 'items.product': p.id }), 0, 'no order references it');
  });

  test('deleting twice: the second request is refused and the first deletion time is kept', async () => {
    const p = await createProduct('Repeated Delete Product');
    assert.equal((await del(p.id)).status, 200);
    const first = (await stored(p.id)).deletedAt;
    const again = await del(p.id);
    assert.equal(again.status, 404, 'a repeated delete is not a success');
    assert.equal(+(await stored(p.id)).deletedAt, +first, 'deletedAt is not moved by a repeated delete');
  });

  test('reactivation: PATCH isActive:true restores the product to the public, clears deletedAt, and it can be bought again', async () => {
    const p = await createProduct('Reactivate Product', 5);
    await del(p.id);
    assert.equal((await t.call('PATCH', `/products/${p.id}`, { cookie: t.adminCookie, body: { isActive: true } })).status, 200);
    const doc = await stored(p.id);
    assert.equal(doc.isActive, true); assert.equal(doc.deletedAt, null, 'deletedAt cleared');
    assert.equal((await t.call('GET', `/products/${p.slug}`)).status, 200, 'public again');
    assert.equal((await guestOrder([line(p)])).status, 201, 'buyable again');
  });

  test('a PATCH that keeps the product hidden does not clear the deletion marker', async () => {
    const p = await createProduct('Keep Deleted Product');
    await del(p.id);
    await t.call('PATCH', `/products/${p.id}`, { cookie: t.adminCookie, body: { name: 'Keep Deleted Product Renamed' } });
    assert.ok((await stored(p.id)).deletedAt, 'still deleted after an unrelated edit');
  });

  test('cancelling an order whose product was deleted: the units come back once, the product stays unsellable until restored', async () => {
    const p = await createProduct('Cancel After Delete', 10);
    const o = await aliceOrder([line(p, 2)]);
    assert.equal(await stockOf(p.id), 8);
    await del(p.id);
    const r = await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.aliceCookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.status, 'cancelled');
    assert.ok((await t.models.Order.findById(o.id).lean()).stockRestoredAt instanceof Date, 'the units came back, so it is reported as restored');
    assert.equal(await stockOf(p.id), 10, 'the 2 units went back to the deleted product');
    assert.equal(await soldOf(p.id), 0, 'the sales count was corrected');
    const again = await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.aliceCookie, body: {} });
    assert.equal(again.status, 409, 'a second cancellation is refused');
    assert.equal(await stockOf(p.id), 10, 'no second restore');
    assert.notEqual((await guestOrder([line(p)])).status, 201, 'a deleted product cannot be bought while deleted');
  });

  test('restoring the product after a cancellation makes the restored stock sellable, and the count is correct', async () => {
    const p = await createProduct('Restored Then Sold', 10);
    const o = await aliceOrder([line(p, 4)]);
    await del(p.id);
    const r = await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.aliceCookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await stockOf(p.id), 10);
    await t.call('PATCH', `/products/${p.id}`, { cookie: t.adminCookie, body: { isActive: true } });
    assert.equal((await stored(p.id)).deletedAt, null, 'the product is back');
    assert.equal((await guestOrder([line(p, 1)])).status, 201, 'the restored stock can be bought');
    assert.equal(await stockOf(p.id), 9, 'and the sale takes exactly one unit from the restored stock');
  });

  test('a mixed order: every line is restored, and the order is reported as fully restored', async () => {
    const live = await createProduct('Mixed Live Product', 10);
    const gone = await createProduct('Mixed Deleted Product', 10);
    const o = await aliceOrder([line(live), line(gone)]);
    await del(gone.id);
    const r = await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.aliceCookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok((await t.models.Order.findById(o.id).lean()).stockRestoredAt instanceof Date, 'fully restored');
    assert.equal(await stockOf(live.id), 10, 'the live line went back');
    assert.equal(await soldOf(live.id), 0, 'and its sales count was corrected');
    assert.equal(await stockOf(gone.id), 10, 'the deleted line went back too');
    assert.equal(await soldOf(gone.id), 0, 'and its sales count was corrected too');
  });

  test('cancelling an order BEFORE deletion restores stock and reports it, as before', async () => {
    const p = await createProduct('Cancel Before Delete', 10);
    const o = await aliceOrder([line(p, 3)]);
    const r = await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.aliceCookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok((await t.models.Order.findById(o.id).lean()).stockRestoredAt instanceof Date, 'reported as restored (stored)');
    assert.equal(await stockOf(p.id), 10); assert.equal(await soldOf(p.id), 0);
  });

  test('historical records survive: the admin and the customer still see the order, with its product snapshot', async () => {
    const p = await createProduct('History Product', 10);
    const o = await aliceOrder([line(p)]);
    await del(p.id);
    const adminView = await t.call('GET', `/admin/orders/${o.id}`, { cookie: t.adminCookie });
    assert.equal(adminView.status, 200);
    assert.equal(adminView.body.data.items[0].name, 'History Product', 'snapshot name kept');
    const customerView = await t.call('GET', `/orders/${o.orderNumber}`, { cookie: t.aliceCookie });
    assert.equal(customerView.status, 200); assert.equal(customerView.body.data.items[0].name, 'History Product');
  });

  test('historical reviews are kept when the product is deleted', async () => {
    const p = await createProduct('Reviewed Product', 10);
    await t.models.Review.collection.insertOne({ product: t.mongoose.Types.ObjectId.createFromHexString(p.id), user: t.users.alice._id, rating: 5, comment: 'Great', createdAt: new Date(), updatedAt: new Date() });
    assert.equal(await t.models.Review.countDocuments({ product: p.id }), 1);
    await del(p.id);
    assert.equal(await t.models.Review.countDocuments({ product: p.id }), 1, 'the review is not deleted');
  });

  test('the dashboard product count excludes deleted products', async () => {
    const before = (await t.call('GET', '/admin/stats', { cookie: t.adminCookie })).body.data.totals.products;
    const p = await createProduct('Dashboard Count Product');
    assert.equal((await t.call('GET', '/admin/stats', { cookie: t.adminCookie })).body.data.totals.products, before + 1);
    await del(p.id);
    assert.equal((await t.call('GET', '/admin/stats', { cookie: t.adminCookie })).body.data.totals.products, before, 'a deleted product is not counted');
  });

  test('a category still used by a deleted product cannot be deleted (keeps the product reference valid)', async () => {
    const cat = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Soft Cat ${Date.now()}`, gender: 'men' } });
    assert.equal(cat.status, 201, JSON.stringify(cat.body));
    const p = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name: 'Lonely Deleted Product', description: 'A product in a category of its own.', price: 40, images: ['https://images.example.com/lonely.jpg'], category: cat.body.data.id, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    await del(p.body.data.id);
    const r = await t.call('DELETE', `/categories/${cat.body.data.id}`, { cookie: t.adminCookie });
    assert.equal(r.status, 409, 'deleted products still reference their category');
  });
});
