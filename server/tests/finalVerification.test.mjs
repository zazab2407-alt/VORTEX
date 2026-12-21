// Real-API regression tests for GET /products/:idOrSlug/related and GET /products/price-range.
// Runs only when MONGO_TEST_URI is set. Owns ONE disposable database: vortex_test_finalverify.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { testUri, makeCall } from './helpers.mjs';

const uri = testUri('finalverify');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.NODE_ENV = 'test';
process.env.SMTP_HOST = ''; process.env.SMTP_USER = ''; process.env.SMTP_PASS = '';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const models = await import('../src/models/index.js');
const { seedCatalog } = await import('../src/seed/seed.js');
const { isTestDatabase } = await import('../src/seed/databaseGuard.js');
const { Product, Category } = models;

describe('Related products and price range (real API)', { skip }, () => {
  let server, call;
  const get = (p) => call('GET', p);

  before(async () => {
    await mongoose.connect(uri);
    assert.ok(mongoose.connection.name === 'vortex_test_finalverify' && isTestDatabase(mongoose.connection.name), `refusing to use "${mongoose.connection.name}"`);
    await mongoose.connection.dropDatabase();
    await Promise.all([Category, Product].map((m) => m.init()));
    await seedCatalog();
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (mongoose.connection.name === 'vortex_test_finalverify') await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  // Each block puts back exactly the rows it changed, so blocks do not depend on order.
  const snapshotProducts = () => Product.collection.find({}, { projection: { isActive: 1, deletedAt: 1, category: 1, effectivePrice: 1 } }).toArray();
  const restoreProducts = async (rows) => {
    for (const r of rows) {
      await Product.collection.updateOne({ _id: r._id }, { $set: { isActive: r.isActive, deletedAt: r.deletedAt ?? null, category: r.category, effectivePrice: r.effectivePrice } });
    }
  };
  const withCatalogue = async (change, fn) => {
    const saved = await snapshotProducts();
    try { await change(); await fn(); } finally { await restoreProducts(saved); }
  };

  describe('GET /products/:idOrSlug/related', () => {
    test('returns products from the same category first, never the product itself', async () => {
      const r = await get('/products/flux-high-waist-leggings/related?limit=4');
      assert.equal(r.status, 200);
      assert.equal(r.body.data.length, 4);
      assert.ok(!r.body.data.some((p) => p.slug === 'flux-high-waist-leggings'));
      assert.equal(r.body.data[0].category, 'Bottoms', 'the same category comes first');
      assert.ok(r.body.data.every((p) => p.gender === 'women'), 'suggestions follow the product gender: women only, never men or unisex');
    });

    test('a soft-deleted product is never recommended', async () => {
      const base = await Product.findOne({ slug: 'flux-high-waist-leggings' }).lean();
      const victim = await Product.findOne({ category: base.category, isActive: true, _id: { $ne: base._id } }).lean();
      await withCatalogue(() => Product.updateOne({ _id: victim._id }, { $set: { isActive: false, deletedAt: new Date() } }), async () => {
        const r = await get(`/products/${base.slug}/related?limit=12`);
        assert.equal(r.status, 200);
        assert.ok(!r.body.data.some((p) => p.id === String(victim._id)), 'deleted product leaked into related');
      });
    });

    test('an inactive same-category product is not shown, and the list falls back to visible products', async () => {
      const cat = await Category.findOne({ slug: 'swimwear' }).lean();
      const swim = await Product.find({ category: cat._id }).select('_id slug').lean();
      await withCatalogue(() => Product.updateMany({ category: cat._id, _id: { $ne: swim[0]._id } }, { $set: { isActive: false } }), async () => {
        const r = await get(`/products/${swim[0].slug}/related?limit=4`);
        assert.equal(r.status, 200);
        assert.equal(r.body.data.length, 4, 'fallback fills the list from visible products');
        assert.ok(!r.body.data.some((p) => p.slug === swim[0].slug));
        assert.ok(r.body.data.every((p) => p.category !== 'Swimwear'), 'inactive same-category products are not shown');
      });
    });

    test('a hidden (inactive) product is not found, so it has no related list', async () => {
      const p = await Product.findOne({ slug: 'apex-performance-tee' }).lean();
      await withCatalogue(() => Product.updateOne({ _id: p._id }, { $set: { isActive: false } }), async () => {
        assert.equal((await get('/products/apex-performance-tee/related')).status, 404);
      });
    });

    test('an empty result is an empty list with 200, not an error', async () => {
      await withCatalogue(async () => {
        await Product.updateMany({}, { $set: { isActive: false } });
        await Product.updateOne({ slug: 'flux-high-waist-leggings' }, { $set: { isActive: true } });
      }, async () => {
        const r = await get('/products/flux-high-waist-leggings/related?limit=4');
        assert.equal(r.status, 200);
        assert.deepEqual(r.body.data, []);
      });
    });

    test('invalid limit values are a clear 400', async () => {
      for (const q of ['limit=0', 'limit=13', 'limit=abc']) assert.equal((await get(`/products/flux-high-waist-leggings/related?${q}`)).status, 400, q);
    });

    test('an unknown product is 404', async () => {
      assert.equal((await get('/products/no-such-product-xyz/related')).status, 404);
    });
  });

  describe('GET /products/price-range', () => {
    test('min and max are the lowest and highest price a shopper pays (sale-aware), over active products only', async () => {
      const visible = await Product.find({ isActive: true, deletedAt: null }).select('effectivePrice').lean();
      const prices = visible.map((p) => p.effectivePrice);
      const r = await get('/products/price-range');
      assert.equal(r.status, 200);
      assert.equal(r.body.data.min, Math.min(...prices));
      assert.equal(r.body.data.max, Math.max(...prices));
    });

    test('a removed product no longer sets the range', async () => {
      const top = await Product.findOne({ isActive: true }).sort({ effectivePrice: -1 }).lean();
      await withCatalogue(() => Product.updateOne({ _id: top._id }, { $set: { isActive: false, deletedAt: new Date() } }), async () => {
        const visible = await Product.find({ isActive: true, deletedAt: null }).select('effectivePrice').lean();
        assert.equal((await get('/products/price-range')).body.data.max, Math.max(...visible.map((p) => p.effectivePrice)));
        assert.ok((await get('/products/price-range')).body.data.max < top.effectivePrice);
      });
    });

    test('products in a hidden category do not set the range', async () => {
      const cat = await Category.findOne({ slug: 'swimwear' }).lean();
      await withCatalogue(() => Category.updateOne({ _id: cat._id }, { isActive: false }), async () => {
        const visible = await Product.find({ isActive: true, deletedAt: null, category: { $ne: cat._id } }).select('effectivePrice').lean();
        assert.equal((await get('/products/price-range')).body.data.max, Math.max(...visible.map((p) => p.effectivePrice)));
      });
      await Category.updateOne({ _id: cat._id }, { isActive: true });
    });

    test('an empty catalogue returns null/null, not an error', async () => {
      await withCatalogue(() => Product.updateMany({}, { $set: { isActive: false } }), async () => {
        const r = await get('/products/price-range');
        assert.equal(r.status, 200);
        assert.deepEqual(r.body.data, { min: null, max: null });
      });
    });

    test('a product with no stored effectivePrice does not break the range', async () => {
      await withCatalogue(() => Product.collection.updateOne({ slug: 'flux-high-waist-leggings' }, { $unset: { effectivePrice: '' } }), async () => {
        const r = await get('/products/price-range');
        assert.equal(r.status, 200);
        assert.ok(r.body.data.min === null || typeof r.body.data.min === 'number');
      });
    });
  });
});
