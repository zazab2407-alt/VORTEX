// Gender sections: Men products appear under Men only, Women under Women only, Unisex under Unisex only. Unisex is never listed under Men or
// Women, not in the shop, search, categories or the "you may also like" suggestions, and a product is never listed twice. Runs on a
// disposable database (vortex_test_gendersec) seeded from the demo catalogue.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { testUri, makeCall } from './helpers.mjs';

const uri = testUri('gendersec');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.NODE_ENV = 'test';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { Product, Category, Review } = await import('../src/models/index.js');
const { seedCatalog } = await import('../src/seed/seed.js');
const { PRODUCTS } = await import('../src/seed/catalog.js');

const seedNames = (g) => PRODUCTS.filter((p) => p.gender === g).map((p) => p.name);

describe('gender sections never mix Unisex into Men or Women', { skip }, () => {
  let server, call;
  const get = (p) => call('GET', p);
  const names = (r) => r.body.data.map((p) => p.name);
  const genders = (r) => r.body.data.map((p) => p.gender);
  const ids = (r) => r.body.data.map((p) => p.id);

  before(async () => {
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    await Promise.all([Category, Product, Review].map((m) => m.init()));
    await seedCatalog();
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  // Case 1: Men products show in Men only
  test('case 1: Men products appear in the Men section, and only there', async () => {
    const men = await get('/products?gender=men&limit=50');
    assert.equal(men.body.meta.total, seedNames('men').length);
    assert.ok(genders(men).every((g) => g === 'men'), 'nothing but men in the men section');
  });

  // Case 2: Women products show in Women only
  test('case 2: Women products appear in the Women section, and only there', async () => {
    const women = await get('/products?gender=women&limit=50');
    assert.equal(women.body.meta.total, seedNames('women').length);
    assert.ok(genders(women).every((g) => g === 'women'), 'nothing but women in the women section');
  });

  // Case 3: Unisex products show in their own section, never in Men or Women, and never twice
  test('case 3: Unisex products appear in the Unisex section only, each exactly once', async () => {
    const unisex = await get('/products?gender=unisex&limit=50');
    assert.equal(unisex.body.meta.total, seedNames('unisex').length);
    assert.ok(genders(unisex).every((g) => g === 'unisex'));
    assert.equal(new Set(ids(unisex)).size, ids(unisex).length, 'no product is listed twice');
    const men = new Set(ids(await get('/products?gender=men&limit=50')));
    const women = new Set(ids(await get('/products?gender=women&limit=50')));
    for (const id of ids(unisex)) {
      assert.ok(!men.has(id) && !women.has(id), 'a Unisex product is not in Men or Women');
    }
  });

  test('the three sections together cover the catalogue, with no overlap', async () => {
    const all = await Promise.all(['men', 'women', 'unisex'].map((g) => get(`/products?gender=${g}&limit=50`)));
    const counts = all.map((r) => r.body.meta.total);
    assert.equal(counts.reduce((a, b) => a + b, 0), PRODUCTS.length, 'every product is in exactly one section');
  });

  test('search keeps the section: a Unisex product found by name never appears under Men or Women', async () => {
    for (const name of seedNames('unisex').slice(0, 3)) {
      for (const g of ['men', 'women']) {
        assert.ok(!genders(await get(`/products?q=${encodeURIComponent(name)}&gender=${g}`)).includes('unisex'), `${name} under ${g}`);
      }
      assert.ok(names(await get(`/products?q=${encodeURIComponent(name)}&gender=unisex`)).includes(name), `${name} is found under Unisex`);
    }
  });

  test('categories keep the section: a category made only of Unisex products is empty under Men and Women', async () => {
    const unisexOnly = await get('/products?category=accessories&gender=unisex&limit=50');
    assert.ok(unisexOnly.body.meta.total > 0, 'the Accessories category has Unisex products');
    assert.equal((await get('/products?category=accessories&gender=men')).body.meta.total, 0);
    assert.equal((await get('/products?category=accessories&gender=women')).body.meta.total, 0);
  });

  test('suggestions follow the product: a Men product is suggested only Men products, Women only Women, Unisex only Unisex', async () => {
    for (const g of ['men', 'women', 'unisex']) {
      const base = (await get(`/products?gender=${g}&limit=1`)).body.data[0];
      const related = await get(`/products/${base.id}/related?limit=12`);
      assert.equal(related.status, 200);
      assert.ok(related.body.data.every((p) => p.gender === g), `${g} suggestions hold ${g} only`);
      assert.ok(!ids(related).includes(base.id), 'a product is never suggested to itself');
      assert.equal(new Set(ids(related)).size, related.body.data.length, 'no duplicate suggestions');
    }
  });
});
