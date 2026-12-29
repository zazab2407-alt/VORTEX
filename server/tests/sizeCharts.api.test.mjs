// Size charts and recommendations through the real app and a throwaway database. All ranges are FICTIONAL test data.
// Needs MONGO_TEST_URI (skips without it).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('sizefinder') && 'set MONGO_TEST_URI to run database tests';
const r = (min, max) => ({ min, max });

describe('Size charts API', { skip }, () => {
  let t; let tee; let other; let chartId;
  const body = (over = {}) => ({
    name: 'Test tee chart', target: tee.gender, unit: 'cm', isActive: true, products: [String(tee._id)],
    measurements: [{ key: 'chest', required: true, instructions: 'Around the fullest part.' }],
    sizes: tee.sizes.map((label, i) => ({ label, ranges: { chest: r(80 + i * 7, 86 + i * 7) } })),
    ...over,
  });
  const admin = (method, path, b) => t.call(method, `/admin/size-charts${path}`, { cookie: t.adminCookie, body: b });
  const chartFor = (slug) => t.call('GET', `/products/${slug}/size-chart`);
  const recommend = (over = {}) => t.call('POST', '/size-recommendations', { body: { productId: String(tee._id), lengthUnit: 'cm', measurements: { chest: 90 }, ...over } });

  before(async () => {
    t = await setupApi('sizefinder');
    tee = await t.product('apex-performance-tee');
    other = await t.models.Product.findOne({ category: tee.category, _id: { $ne: tee._id } });
  });
  after(async () => { if (t) await t.close(); });

  test('only an admin can manage charts', async () => {
    for (const cookie of [undefined, t.aliceCookie]) {
      for (const [method, path] of [['GET', ''], ['POST', ''], ['PATCH', '/64b000000000000000000001'], ['DELETE', '/64b000000000000000000001']]) {
        const res = await t.call(method, `/admin/size-charts${path}`, { cookie, body: method === 'GET' ? undefined : body() });
        assert.ok([401, 403].includes(res.status), `${method} ${path}: ${res.status}`);
      }
    }
    assert.equal(await t.models.SizeChart.countDocuments(), 0);
  });

  test('no chart yet: the public answer says so, and a recommendation is refused', async () => {
    const res = await chartFor('apex-performance-tee');
    assert.deepEqual(res.body.data, { available: false, reason: 'no_chart' });
    assert.equal((await recommend()).status, 404);
  });

  test('bad charts are refused', async () => {
    const good = body();
    const cases = {
      'duplicate size': { sizes: [good.sizes[0], good.sizes[0]] },
      'min above max': { sizes: [{ label: 'M', ranges: { chest: r(100, 90) } }] },
      'not a number': { sizes: [{ label: 'M', ranges: { chest: r('90', 100) } }] },
      'missing range': { sizes: [{ label: 'M', ranges: {} }] },
      'unsupported unit': { unit: 'mm' },
      'no sizes': { sizes: [] },
      'no measurements': { measurements: [] },
      'height only': { measurements: [{ key: 'height' }], sizes: [{ label: 'M', ranges: { height: r(170, 180) } }] },
      'no regular fit': { fits: ['slim'] },
      'unknown product': { products: ['64b000000000000000000001'] },
      'unknown category': { category: '64b000000000000000000001' },
      'sizes the product does not sell': { sizes: [{ label: '99', ranges: { chest: r(90, 100) } }] },
    };
    for (const [name, over] of Object.entries(cases)) {
      const res = await admin('POST', '', body(over));
      assert.equal(res.status, 400, `${name}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    assert.equal(await t.models.SizeChart.countDocuments(), 0);
  });

  test('an admin creates a chart and the shopper sees only what is needed', async () => {
    const made = await admin('POST', '', body());
    assert.equal(made.status, 201, JSON.stringify(made.body));
    chartId = made.body.data.id;
    const res = await chartFor('apex-performance-tee');
    assert.equal(res.body.data.available, true);
    assert.equal(res.body.data.chart.sizes.length, tee.sizes.length);
    assert.doesNotMatch(JSON.stringify(res.body), /"products"|"category"|"isActive"|"id"|stock|sold/);
  });

  test('a recommendation is calculated on the server and never exposes inventory or echoes measurements', async () => {
    const res = await recommend({ measurements: { chest: 90 } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.status, 'recommended');
    assert.equal(res.body.data.size, tee.sizes[1]);
    assert.equal(typeof res.body.data.available, 'boolean');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(JSON.stringify(res.body), /stock"|totalStock|sold|\b90\b/);
  });

  test('availability follows the real stock of the chosen colour', async () => {
    const color = tee.colors[0].name;
    const size = tee.sizes[1];
    await t.models.Product.updateOne({ _id: tee._id, variants: { $elemMatch: { size, color } } }, { $set: { 'variants.$.stock': 0 } });
    assert.equal((await recommend({ color })).body.data.available, false);
    await t.models.Product.updateOne({ _id: tee._id, variants: { $elemMatch: { size, color } } }, { $set: { 'variants.$.stock': 5 } });
    assert.equal((await recommend({ color })).body.data.available, true);
  });

  test('hostile and invalid input is refused', async () => {
    for (const over of [{ productId: { $ne: null } }, { productId: 'abc' }, { measurements: { chest: { $gt: 0 } } }, { measurements: [90] }, { measurements: { chest: 5000 } }, { lengthUnit: 'ft' }, { fit: 'tight' }, { color: 'Nope' }]) {
      const res = await recommend(over);
      assert.equal(res.status, 400, `${JSON.stringify(over)}: ${res.status}`);
    }
  });

  test('a product links to one chart only; a category chart covers the rest, by target', async () => {
    const dup = await admin('POST', '', body({ name: 'Second chart' }));
    assert.equal(dup.status, 400, JSON.stringify(dup.body));
    const cat = await admin('POST', '', body({ name: 'Category chart', products: [], category: String(tee.category), target: 'unisex', sizes: other.sizes.map((label, i) => ({ label, ranges: { chest: r(60 + i * 7, 66 + i * 7) } })) }));
    assert.equal(cat.status, 201, JSON.stringify(cat.body));
    if (other.sizes.length > 1) assert.equal((await chartFor(other.slug)).body.data.chart.name, 'Category chart');
    assert.equal((await chartFor('apex-performance-tee')).body.data.chart.name, 'Test tee chart', 'the product\'s own chart wins');
    const clash = await admin('POST', '', body({ name: 'Third chart', products: [], category: String(tee.category), target: 'unisex' }));
    assert.equal(clash.status, 400);
  });

  test('edit, deactivate and protected delete', async () => {
    const off = await admin('PATCH', `/${chartId}`, { isActive: false });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.notEqual((await chartFor('apex-performance-tee')).body.data.chart?.name, 'Test tee chart');
    assert.equal((await admin('DELETE', `/${chartId}`)).status, 409, 'still linked');
    assert.equal((await admin('PATCH', `/${chartId}`, { products: [] })).status, 200);
    assert.equal((await admin('DELETE', `/${chartId}`)).status, 200);
    assert.equal((await admin('GET', `/${chartId}`)).status, 404);
  });

  test('hidden or deleted products reveal nothing', async () => {
    await t.models.Product.updateOne({ _id: tee._id }, { $set: { isActive: false } });
    assert.equal((await chartFor('apex-performance-tee')).status, 404);
    assert.equal((await recommend()).status, 404);
    await t.models.Product.updateOne({ _id: tee._id }, { $set: { isActive: true } });
  });
});

describe('Size recommendation rate limit', () => {
  test('the limiter is attached to the recommendation route', async () => {
    const { readFileSync } = await import('node:fs');
    assert.match(readFileSync(new URL('../src/routes/sizeRoutes.js', import.meta.url), 'utf8'), /router\.post\('\/', sizeLimiter,/);
    assert.match(readFileSync(new URL('../src/middleware/rateLimiter.js', import.meta.url), 'utf8'), /sizeLimiter = make\(15 \* 60 \* 1000, 60,/);
  });
});
