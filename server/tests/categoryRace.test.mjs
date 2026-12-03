// Category visibility race: concurrency tests (new file; it does not change any shared source).
// Each interleaving is held open with a gate placed at the exact critical point inside the checkout or the product
// write, the competing category change is started, and the outcome is checked in the database.
// Replica-set-only cases are skipped on a standalone server (no multi-document transactions there).
import { test, describe, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const uri = testUri('categoryrace');
const replica = Boolean(uri && uri.includes('replicaSet='));
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
const signal = () => { let reached; const p = new Promise((r) => { reached = r; }); return { p, reached }; };

describe('category visibility race', { skip }, () => {
  let t;
  let n = 0;
  before(async () => { t = await setupApi('categoryrace'); });
  after(async () => { if (t) await t.close(); });
  afterEach(() => mock.restoreAll());

  const stockOf = async (id) => (await t.models.Product.findById(id).lean()).variants.find((v) => v.size === 'M' && v.color === 'Black').stock;
  const flagOf = async (id) => (await t.models.Product.findById(id).lean()).categoryHidden;
  const catActive = async (id) => (await t.models.Category.findById(id).lean()).isActive;
  const ordersFor = (id) => t.models.Order.countDocuments({ 'items.product': id });
  const hide = (id, isActive) => t.call('PATCH', `/categories/${id}`, { cookie: t.adminCookie, body: { isActive } });
  const checkout = () => t.call('POST', '/orders', { body: t.orderBody([{ productId: P.id, size: 'M', color: 'Black', quantity: 1 }]) });

  let P; // { id, categoryId } of the product under test for each test
  const setup = async (stock = 10) => {
    n += 1;
    const cat = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Race Visibility ${n}`, gender: 'men' } });
    assert.equal(cat.status, 201, JSON.stringify(cat.body));
    const p = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name: `Race Visibility Product ${n}`, description: 'Product for the visibility race tests.', price: 40, images: [`https://images.example.com/vis-${n}.jpg`], category: cat.body.data.id, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const s = await t.call('PATCH', `/products/${p.body.data.id}/stock`, { cookie: t.adminCookie, body: { changes: [{ size: 'M', color: 'Black', stock, expectedStock: 0 }] } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    P = { id: p.body.data.id, categoryId: cat.body.data.id };
    return P;
  };

  // ---------- Cases that must hold on EVERY server (standalone and replica) ----------

  test('a product created into an already hidden category is not sellable and its flag says hidden', async () => {
    const cat = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Hidden First ${++n}`, gender: 'men' } });
    await hide(cat.body.data.id, false);
    const p = await t.call('POST', '/products', { cookie: t.adminCookie, body: { name: `Born Hidden ${n}`, description: 'Born into a hidden category.', price: 40, images: [`https://images.example.com/bh-${n}.jpg`], category: cat.body.data.id, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    await t.call('PATCH', `/products/${p.body.data.id}/stock`, { cookie: t.adminCookie, body: { changes: [{ size: 'M', color: 'Black', stock: 5, expectedStock: 0 }] } });
    assert.equal(await flagOf(p.body.data.id), true, 'flag says hidden');
    P = { id: p.body.data.id, categoryId: cat.body.data.id };
    assert.equal((await checkout()).status, 409, 'not sellable');
    assert.equal(await stockOf(P.id), 5, 'stock untouched');
  });

  test('hiding first, then checking out: refused, stock untouched, no order (hide wins)', async () => {
    await setup(10);
    assert.equal((await hide(P.categoryId, false)).status, 200);
    assert.equal(await flagOf(P.id), true); assert.equal(await catActive(P.categoryId), false);
    assert.equal((await checkout()).status, 409);
    assert.equal(await stockOf(P.id), 10); assert.equal(await ordersFor(P.id), 0);
  });

  test('moving a product into a hidden category makes it unsellable; moving it back makes it sellable again', async () => {
    await setup(10);
    const other = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Move Target ${++n}`, gender: 'men' } });
    await hide(other.body.data.id, false);
    assert.equal((await t.call('PUT', `/products/${P.id}`, { cookie: t.adminCookie, body: { category: other.body.data.id } })).status, 200);
    assert.equal(await flagOf(P.id), true, 'moved into a hidden category');
    assert.equal((await checkout()).status, 409);
    assert.equal((await t.call('PUT', `/products/${P.id}`, { cookie: t.adminCookie, body: { category: P.categoryId } })).status, 200);
    assert.equal(await flagOf(P.id), false, 'moved back to a visible category');
    assert.equal((await checkout()).status, 201, 'sellable again');
  });

  test('unhiding a category makes its products sellable again (unhide wins)', async () => {
    await setup(10);
    await hide(P.categoryId, false);
    assert.equal((await hide(P.categoryId, true)).status, 200);
    assert.equal(await flagOf(P.id), false); assert.equal(await catActive(P.categoryId), true);
    assert.equal((await checkout()).status, 201);
    assert.equal(await stockOf(P.id), 9);
  });

  test('existing products are fail-closed until the backfill runs, then follow their category (idempotent)', async () => {
    const { backfillProductVisibility } = await import('../src/services/categoryVisibility.js');
    await setup(10);
    const visibleCat = P.categoryId;
    const hiddenCat = (await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Legacy Hidden ${++n}`, gender: 'men' } })).body.data.id;
    await t.models.Category.updateOne({ _id: hiddenCat }, { isActive: false });
    // Legacy rows: written without the flag, as they were before the field existed
    const legacy = await t.models.Product.collection.insertMany([
      { name: `Legacy Visible ${n}`, slug: `legacy-visible-${n}`, description: 'Legacy row.', price: 40, images: [], category: (await t.models.Category.findById(visibleCat).lean())._id, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }], variants: [{ size: 'M', color: 'Black', stock: 4 }], isActive: true, deletedAt: null, sold: 0, isFeatured: false, createdAt: new Date(), updatedAt: new Date() },
      { name: `Legacy Hidden ${n}`, slug: `legacy-hidden-${n}`, description: 'Legacy row.', price: 40, images: [], category: (await t.models.Category.findById(hiddenCat))._id, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }], variants: [{ size: 'M', color: 'Black', stock: 4 }], isActive: true, deletedAt: null, sold: 0, isFeatured: false, createdAt: new Date(), updatedAt: new Date() },
    ]);
    const [visibleId, hiddenId] = Object.values(legacy.insertedIds);
    assert.equal(await t.models.Product.collection.countDocuments({ _id: visibleId, categoryHidden: { $exists: true } }), 0, 'precondition: no flag yet');
    P = { id: String(visibleId), categoryId: visibleCat };
    assert.equal((await checkout()).status, 409, 'before the backfill: not sellable (fail closed)');
    const first = await backfillProductVisibility();
    assert.ok(first.visible >= 1 && first.hidden >= 1, JSON.stringify(first));
    assert.equal(await flagOf(visibleId), false); assert.equal(await flagOf(hiddenId), true);
    const second = await backfillProductVisibility();
    assert.deepEqual(second, { visible: 0, hidden: 0 }, 'a second run changes nothing');
    assert.equal((await checkout()).status, 201, 'after the backfill the visible legacy product sells');
  });

  // ---------- Replica-set interleavings: the checkout / product write is held open mid-transaction ----------

  describe('replica-set interleavings', { skip: !replica && 'needs a replica set: multi-document transactions are not available on standalone' }, () => {
    test('checkout paused BEFORE its stock write; hide completes; checkout resumes and is refused (hide wins)', async () => {
      await setup(10);
      const g = gate(); const reached = signal();
      const original = t.models.Product.reserveStock;
      mock.method(t.models.Product, 'reserveStock', async function (...args) { reached.reached(); await g.wait; return original.apply(this, args); });
      const checkoutP = checkout();
      await reached.p;
      const hideRes = await hide(P.categoryId, false); // must finish while the checkout is still paused
      assert.equal(hideRes.status, 200);
      g.open();
      const r = await checkoutP;
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(await stockOf(P.id), 10, 'the units were never taken');
      assert.equal(await ordersFor(P.id), 0, 'no order after the hide won');
      assert.equal(await flagOf(P.id), true);
    });

    test('checkout paused AFTER its stock write, inside the transaction; the hide waits; the checkout commits first (checkout wins, no double take)', async () => {
      await setup(10);
      const g = gate(); const reached = signal();
      const original = t.models.Product.reserveStock;
      mock.method(t.models.Product, 'reserveStock', async function (...args) { const ok = await original.apply(this, args); reached.reached(); await g.wait; return ok; });
      const checkoutP = checkout();
      await reached.p;
      const hideP = hide(P.categoryId, false);
      const stillWaiting = await Promise.race([hideP.then(() => 'finished'), delay(800).then(() => 'waiting')]);
      assert.equal(stillWaiting, 'waiting', 'the hide cannot finish while the checkout holds the product');
      g.open();
      const r = await checkoutP;
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal((await hideP).status, 200, 'the hide completes once the checkout has committed');
      assert.equal(await stockOf(P.id), 9, 'taken exactly once');
      assert.equal(await ordersFor(P.id), 1);
      assert.equal(await flagOf(P.id), true, 'the product ends hidden');
      assert.equal((await checkout()).status, 409, 'and nothing sells afterwards');
    });

    test('a product created while its category is being hidden ends hidden (create and hide cannot interleave)', async () => {
      const cat = await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Create Race ${++n}`, gender: 'men' } });
      const catId = cat.body.data.id;
      const g = gate(); const reached = signal();
      const original = t.models.Product.create;
      mock.method(t.models.Product, 'create', async function (...args) { reached.reached(); await g.wait; return original.apply(this, args); });
      const createP = t.call('POST', '/products', { cookie: t.adminCookie, body: { name: `Racing Create ${n}`, description: 'Created during a hide.', price: 40, images: [`https://images.example.com/rc-${n}.jpg`], category: catId, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
      await reached.p;
      const hideP = hide(catId, false);
      const stillWaiting = await Promise.race([hideP.then(() => 'finished'), delay(800).then(() => 'waiting')]);
      assert.equal(stillWaiting, 'waiting', 'the hide waits for the create that is in flight');
      g.open();
      const created = await createP;
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal((await hideP).status, 200);
      assert.equal(await flagOf(created.body.data.id), true, 'the new product ends hidden');
    });
  });
});
