// Phase 1 regression: price guards. Zero and negative prices are refused, a sale price must stay strictly below the base price,
// and the price PAIR is re-checked on every save so lowering the base price alone cannot break it.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';
import Product from '../src/models/Product.js';

// Pure model checks (no database needed)
describe('Product model: price rules (no database)', () => {
  const base = (over = {}) => ({
    name: 'Price Tee', description: 'A tee used to test price rules.', images: ['/images/products/placeholder.webp'],
    category: '64b7f0f0f0f0f0f0f0f0f0f0', gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }],
    variants: [{ size: 'M', color: 'Black', stock: 1 }], ...over,
  });
  const errorsFor = (over) => Object.keys(new Product(base(over)).validateSync()?.errors ?? {});

  test('a positive price and a lower positive sale price are valid', () => {
    assert.deepEqual(errorsFor({ price: 40, salePrice: 30 }), []);
    assert.deepEqual(errorsFor({ price: 0.01 }), []);
  });
  test('a zero or negative base price is refused', () => {
    assert.ok(errorsFor({ price: 0 }).includes('price'));
    assert.ok(errorsFor({ price: -5 }).includes('price'));
  });
  test('a zero or negative sale price is refused', () => {
    assert.ok(errorsFor({ price: 40, salePrice: 0 }).includes('salePrice'), 'zero sale price would make the item free');
    assert.ok(errorsFor({ price: 40, salePrice: -1 }).includes('salePrice'));
  });
  test('a sale price equal to or above the base price is refused', () => {
    assert.ok(errorsFor({ price: 40, salePrice: 40 }).includes('salePrice'));
    assert.ok(errorsFor({ price: 40, salePrice: 45 }).includes('salePrice'));
  });
  test('effectivePrice is the sale price when there is one, otherwise the base price', async () => {
    // effectivePrice is computed in the pre('validate') hook, which only the async validate() runs.
    const withSale = new Product(base({ price: 40, salePrice: 30 })); await withSale.validate();
    const plain = new Product(base({ price: 40 })); await plain.validate();
    assert.equal(withSale.effectivePrice, 30); assert.equal(plain.effectivePrice, 40);
  });
});

const skip = !testUri('pricingguards') && 'set MONGO_TEST_URI to run database tests';

describe('Product API: price guards on create and update', { skip }, () => {
  let t, catId;
  before(async () => { t = await setupApi('pricingguards'); catId = String((await t.models.Category.findOne({ slug: 'tops' }))._id); });
  after(async () => { if (t) await t.close(); });

  const valid = (over = {}) => ({
    name: 'Price Guard Singlet', description: 'A singlet used to test price guards.', price: 40, images: ['https://images.example.com/a.jpg'],
    category: catId, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }], ...over,
  });
  const create = (over) => t.call('POST', '/products', { cookie: t.adminCookie, body: valid(over) });
  const patch = (id, body) => t.call('PATCH', `/products/${id}`, { cookie: t.adminCookie, body });
  const stored = async (id) => t.models.Product.findById(id).lean();

  test('create refuses a zero base price, a negative base price, and a zero or negative sale price', async () => {
    assert.equal((await create({ price: 0 })).status, 400, 'zero base price');
    assert.equal((await create({ price: -5 })).status, 400, 'negative base price');
    assert.equal((await create({ price: 40, salePrice: 0 })).status, 400, 'zero sale price');
    assert.equal((await create({ price: 40, salePrice: -1 })).status, 400, 'negative sale price');
    assert.equal(await t.models.Product.countDocuments({ name: 'Price Guard Singlet' }), 0, 'nothing was saved');
  });
  test('create refuses a sale price equal to or above the base price', async () => {
    assert.equal((await create({ price: 40, salePrice: 40 })).status, 400);
    assert.equal((await create({ price: 40, salePrice: 55 })).status, 400);
  });
  test('create accepts valid positive prices and stores the sale price', async () => {
    const r = await create({ price: 40, salePrice: 30 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await stored(r.body.data.id)).salePrice, 30);
  });
  test('a price-only update below the existing sale price is refused and changes nothing', async () => {
    const id = (await create({ price: 40, salePrice: 30, name: 'Pair Guard Tee' })).body.data.id;
    const r = await patch(id, { price: 25 });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    const doc = await stored(id);
    assert.equal(doc.price, 40, 'base price unchanged'); assert.equal(doc.salePrice, 30, 'sale price unchanged');
  });
  test('a price-only update that stays above the sale price is accepted', async () => {
    const id = (await create({ price: 40, salePrice: 30, name: 'Stay Above Tee' })).body.data.id;
    assert.equal((await patch(id, { price: 35 })).status, 200);
    assert.equal((await stored(id)).price, 35);
  });
  test('updating the sale price to a valid value still works, and an invalid one is refused', async () => {
    const id = (await create({ price: 40, salePrice: 30, name: 'Sale Edit Tee' })).body.data.id;
    assert.equal((await patch(id, { salePrice: 20 })).status, 200);
    assert.equal((await stored(id)).salePrice, 20);
    assert.equal((await patch(id, { salePrice: 0 })).status, 400, 'zero sale price');
    assert.equal((await patch(id, { salePrice: 40 })).status, 400, 'sale price equal to base');
    assert.equal((await stored(id)).salePrice, 20, 'last valid value kept');
  });
  test('removing the sale price (null) is still allowed', async () => {
    const id = (await create({ price: 40, salePrice: 30, name: 'Remove Sale Tee' })).body.data.id;
    assert.equal((await t.call('PUT', `/products/${id}`, { cookie: t.adminCookie, body: { ...valid({ name: 'Remove Sale Tee' }), salePrice: null } })).status, 200);
    assert.equal((await stored(id)).salePrice ?? null, null);
  });
});
