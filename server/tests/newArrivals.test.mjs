// Real-API regression tests for the 30-day New Arrivals rule. Database: vortex_test_newarrivals (disposable).
// A product is a "new arrival" for 30 days counted from its createdAt (set once, when the admin adds it).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { testUri, makeCall } from './helpers.mjs';

const uri = testUri('newarrivals');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.NODE_ENV = 'test';

const DAY = 864e5;
const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { Product, Category } = await import('../src/models/index.js');
const { seedCatalog } = await import('../src/seed/seed.js');
const { isTestDatabase } = await import('../src/seed/databaseGuard.js');

describe('New arrivals: 30 days from when the admin added the product (real API)', { skip }, () => {
  let server, call;
  const get = (p) => call('GET', p);
  const setCreated = (slug, date) => Product.collection.updateOne({ slug }, { $set: { createdAt: date } });

  before(async () => {
    await mongoose.connect(uri);
    assert.ok(mongoose.connection.name === 'vortex_test_newarrivals' && isTestDatabase(mongoose.connection.name), `refusing "${mongoose.connection.name}"`);
    await mongoose.connection.dropDatabase();
    await Promise.all([Category, Product].map((m) => m.init()));
    await seedCatalog();
    await setCreated('apex-performance-tee', new Date(Date.now() - 31 * DAY)); // added 31 days ago: must expire
    await setCreated('flux-high-waist-leggings', new Date(Date.now() - 10 * DAY)); // added 10 days ago: still new
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (mongoose.connection.name === 'vortex_test_newarrivals') await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('a product added 31 days ago is not in the New Arrivals collection', async () => {
    const r = await get('/products?collection=new&limit=50');
    assert.equal(r.status, 200);
    assert.ok(!r.body.data.some((p) => p.slug === 'apex-performance-tee'), 'expired product still listed as new');
  });

  test('a product added 10 days ago is in the New Arrivals collection and is flagged isNew', async () => {
    const r = await get('/products?collection=new&limit=50');
    const hit = r.body.data.find((p) => p.slug === 'flux-high-waist-leggings');
    assert.ok(hit, 'recent product missing from new arrivals');
    assert.equal(hit.isNew, true);
  });

  test('the isNew flag on a single product follows the same 30-day cutoff', async () => {
    assert.equal((await get('/products/apex-performance-tee')).body.data.isNew, false);
    assert.equal((await get('/products/flux-high-waist-leggings')).body.data.isNew, true);
  });

  test('the collection matches exactly the active products added within the last 30 days', async () => {
    const cutoff = Date.now() - 30 * DAY;
    const expected = (await Product.collection.find({ isActive: true, deletedAt: null, createdAt: { $gte: new Date(cutoff) } }).project({ slug: 1 }).toArray()).map((p) => p.slug).sort();
    const got = (await get('/products?collection=new&limit=50')).body.data.map((p) => p.slug).sort();
    assert.deepEqual(got, expected);
  });

  test('editing a product does not restart its 30 days (createdAt is set only once)', async () => {
    await setCreated('apex-performance-tee', new Date(Date.now() - 31 * DAY));
    await Product.updateOne({ slug: 'apex-performance-tee' }, { $set: { price: 55 } });
    const row = await Product.collection.findOne({ slug: 'apex-performance-tee' }, { projection: { createdAt: 1 } });
    assert.ok(Date.now() - row.createdAt.getTime() > 30 * DAY, 'editing reset createdAt');
  });
});
