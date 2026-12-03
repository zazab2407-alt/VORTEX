// Product edits are ONE atomic write: details + sizes/colours + stock together, all or nothing, safe against concurrent sales and edits.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('productAtomic') && 'set MONGO_TEST_URI to run database tests';

describe('atomic product update', { skip }, () => {
  let t, cat, n = 0; const { call } = {};
  const HEX = 'b'.repeat(32);
  const admin = () => ({ cookie: t.adminCookie });
  const make = async (over = {}) => {
    const r = await t.call('POST', '/products', { ...admin(), body: { name: `Atomic Product ${++n}`, description: 'A product created by the atomic update tests.', price: 50, images: [`/uploads/products/${HEX}.webp`], category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }], ...over } });
    assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data;
  };
  const patch = (id, body) => t.call('PATCH', `/products/${id}`, { ...admin(), body });
  const stored = (id) => t.models.Product.findById(id).lean();
  const setStock = async (p, size, color, stock) => assert.equal((await t.call('PATCH', `/products/${p.id}/stock`, { ...admin(), body: { size, color, stock, expectedStock: 0 } })).status, 200);

  before(async () => { t = await setupApi('productAtomic'); cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id); });
  after(async () => { if (t) await t.close(); });

  test('admin responses carry the revision, public ones do not', async () => {
    const p = await make(); assert.equal(p.revision, 0);
    assert.equal('revision' in (await t.call('GET', `/products/${p.slug}`)).body.data, false);
  });

  test('details and stock change together in one write, and the revision goes up', async () => {
    const p = await make();
    const r = await patch(p.id, { price: 75, expectedRevision: 0, stockChanges: [{ size: 'M', color: 'Black', stock: 7, expectedStock: 0 }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.data.price, r.body.data.stock['M|Black'], r.body.data.revision], [75, 7, 1]);
    assert.equal((await stored(p.id)).effectivePrice, 75, 'derived fields are kept in step');
  });

  test('ALL OR NOTHING: one stale stock guard stops the whole edit, details included', async () => {
    const p = await make(); await setStock(p, 'M', 'Black', 5);
    const r = await patch(p.id, { name: 'Should Not Be Saved', price: 999, stockChanges: [{ size: 'M', color: 'Black', stock: 9, expectedStock: 4 }] }); // really 5
    assert.equal(r.status, 409); assert.match(r.body.message, /stock changed/i); assert.equal(r.body.errors[0].current, 5);
    const s = await stored(p.id);
    assert.deepEqual([s.name, s.price, s.variants[0].stock, s.revision ?? 0], [p.name, 50, 5, 0], 'neither the details nor the stock moved');
  });

  test('two admins: the second save from the same starting revision is refused and does not overwrite the first', async () => {
    const p = await make();
    assert.equal((await patch(p.id, { name: 'First Admin Name', expectedRevision: p.revision })).status, 200);
    const late = await patch(p.id, { price: 1, expectedRevision: p.revision });
    assert.equal(late.status, 409); assert.match(late.body.message, /changed by someone else/i); assert.equal(late.body.errors[0].current, 1);
    const s = await stored(p.id); assert.deepEqual([s.name, s.price], ['First Admin Name', 50]);
  });

  test('RACE: 10 simultaneous saves from the same revision let exactly one through', async () => {
    const p = await make();
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => patch(p.id, { description: `Edit number ${i} of the race test product.`, expectedRevision: 0 })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1, rs.map((r) => r.status).join());
    assert.equal(rs.filter((r) => r.status === 409).length, 9);
    assert.equal((await stored(p.id)).revision, 1, 'the revision went up exactly once');
  });

  test('without expectedRevision the edit still applies (compatible with older callers) and still bumps the revision', async () => {
    const p = await make(); const r = await patch(p.id, { price: 61 });
    assert.deepEqual([r.status, r.body.data.price, r.body.data.revision], [200, 61, 1]);
  });

  test('a product created before revisions existed (no revision field) accepts expectedRevision 0', async () => {
    const p = await make(); await t.models.Product.collection.updateOne({ _id: new t.mongoose.Types.ObjectId(p.id) }, { $unset: { revision: 1 } });
    const r = await patch(p.id, { price: 62, expectedRevision: 0 }); assert.deepEqual([r.status, r.body.data.revision], [200, 1]);
  });

  test('SALES ARE NEVER LOST: 25 concurrent reservations while sizes/colours are edited repeatedly', async () => {
    const p = await make({ sizes: ['M', 'L'] }); await setStock(p, 'M', 'Black', 100); await setStock(p, 'L', 'Black', 100);
    const { Product } = t.models;
    const sales = Array.from({ length: 25 }, () => Product.reserveStock(p.id, 'M', 'Black', 2));
    const edits = [['M', 'L', 'XL'], ['M', 'L'], ['M', 'L', 'XL'], ['M', 'L']].map((sizes, i) => patch(p.id, { sizes, description: `Concurrent edit ${i} of the reshaping test.` }));
    const results = await Promise.all([...sales, ...edits]);
    assert.ok(results.slice(0, 25).every(Boolean), 'every reservation succeeded');
    const s = await stored(p.id); const row = (size) => s.variants.find((v) => v.size === size && v.color === 'Black');
    assert.equal(row('M').stock, 100 - 50, 'all 25 sales (2 each) are still deducted');
    assert.equal(row('L').stock, 100, 'untouched stock survived every edit');
    assert.equal(new Set(s.variants.map((v) => `${v.size}|${v.color}`)).size, s.variants.length, 'no duplicate stock rows');
  });

  describe('removing a size or colour', () => {
    test('refused while it still has stock (409, lists the rows), nothing changes', async () => {
      const p = await make({ sizes: ['M', 'L'], colors: [{ name: 'Black', hex: '#000000' }, { name: 'Red', hex: '#ff0000' }] });
      await setStock(p, 'L', 'Red', 3);
      for (const body of [{ sizes: ['M'] }, { colors: [{ name: 'Black', hex: '#000000' }] }]) {
        const r = await patch(p.id, { ...body, name: 'Must Not Rename' });
        assert.equal(r.status, 409, JSON.stringify(body)); assert.deepEqual(r.body.errors.map((e) => [e.size, e.color, e.current]), [['L', 'Red', 3]]);
      }
      const s = await stored(p.id); assert.equal(s.name, p.name); assert.equal(s.variants.length, 4); assert.equal(s.variants.find((v) => v.size === 'L' && v.color === 'Red').stock, 3);
    });
    test('allowed once its stock is 0, and the other rows keep their stock', async () => {
      const p = await make({ sizes: ['M', 'L'] }); await setStock(p, 'M', 'Black', 8);
      const r = await patch(p.id, { sizes: ['M'] }); assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.body.data.stock), ['M|Black']); assert.equal(r.body.data.stock['M|Black'], 8);
    });
    test('a restock that lands between the check and the write still blocks the removal (the guard is inside the atomic write)', async () => {
      const p = await make({ sizes: ['M', 'L'] });
      const { Product } = t.models; const real = Product.findOneAndUpdate.bind(Product); let injected = false;
      Product.findOneAndUpdate = async (...a) => { if (!injected) { injected = true; await Product.updateOne({ _id: p.id, 'variants.size': 'L' }, { $set: { 'variants.$.stock': 4 } }); } return real(...a); };
      try {
        const r = await patch(p.id, { sizes: ['M'] });
        assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.errors[0].current, 4);
      } finally { Product.findOneAndUpdate = real; }
      assert.equal((await stored(p.id)).variants.find((v) => v.size === 'L').stock, 4, 'the restocked row was NOT deleted');
    });
    test('adding sizes/colours adds empty rows and never touches existing ones', async () => {
      const p = await make(); await setStock(p, 'M', 'Black', 6);
      const r = await patch(p.id, { sizes: ['M', 'L'], colors: [{ name: 'Black', hex: '#000000' }, { name: 'Blue', hex: '#0000ff' }] });
      assert.equal(r.status, 200); assert.deepEqual(r.body.data.stock, { 'M|Black': 6, 'M|Blue': 0, 'L|Black': 0, 'L|Blue': 0 });
    });
  });

  test('stockChanges are validated: unknown size/colour, duplicates and incomplete rows are 400 and change nothing', async () => {
    const p = await make();
    for (const stockChanges of [
      [{ size: 'XXL', color: 'Black', stock: 1, expectedStock: 0 }],
      [{ size: 'M', color: 'Black', stock: 1, expectedStock: 0 }, { size: 'M', color: 'Black', stock: 2, expectedStock: 0 }],
      [{ size: 'M', color: 'Black', stock: 1 }], [{ size: 'M', color: 'Black', expectedStock: 0 }], [{ size: 'M', color: 'Black', stock: -1, expectedStock: 0 }],
    ]) { const r = await patch(p.id, { price: 9, stockChanges }); assert.equal(r.status, 400, JSON.stringify(stockChanges)); }
    assert.equal((await stored(p.id)).price, 50);
  });

  test('values that look like MongoDB expressions are stored as plain text', async () => {
    const p = await make({ sizes: ['M', '$M'] });
    const r = await patch(p.id, { name: '$name', description: '$$ROOT and $price are just words here.', sizeGuide: '$variants' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = await stored(p.id); assert.deepEqual([s.name, s.description], ['$name', '$$ROOT and $price are just words here.']);
    assert.equal(s.sizes.includes('$M'), true); assert.equal(s.variants.length, 2);
    const grown = await patch(p.id, { sizes: ['M', '$M', '$$NOW'] }); assert.equal(grown.status, 200, JSON.stringify(grown.body));
    assert.ok((await stored(p.id)).variants.some((v) => v.size === '$$NOW'), 'a "$$NOW" size is the text, not the clock');
  });

  test('reactivating a soft-deleted product clears deletedAt in the same write', async () => {
    const p = await make(); assert.equal((await t.call('DELETE', `/products/${p.id}`, admin())).status, 200);
    assert.ok((await stored(p.id)).deletedAt);
    assert.equal((await patch(p.id, { isActive: true })).status, 200); const s = await stored(p.id); assert.deepEqual([s.isActive, s.deletedAt], [true, null]);
  });

  test('model validation still applies (a sale price above the price is refused, nothing written)', async () => {
    const p = await make(); const r = await patch(p.id, { salePrice: 500 });
    assert.equal(r.status, 400); assert.equal((await stored(p.id)).revision ?? 0, 0);
  });
});
