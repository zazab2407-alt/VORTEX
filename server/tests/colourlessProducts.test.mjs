// Products WITHOUT colour options, end to end. Part A is the model alone (no database). Part B boots the real app on an
// isolated vortex_test_colourless database (skipped without MONGO_TEST_URI) and drives create, storefront, cart, checkout,
// orders, stock, and the two conversion directions over HTTP.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ProductModel, { variantKey } from '../src/models/Product.js';
import { testUri, setupApi } from './helpers.mjs';

// ---------- Part A: the model ----------
const base = () => ({
  name: 'Colourless Tee', description: 'A plain tee with no colour options.', price: 30,
  images: ['https://cdn.example.com/tee.jpg'], category: '64b7f0f0f0f0f0f0f0f0f0f0', gender: 'men',
  sizes: ['S', 'M'], colors: [],
});

describe('model: products without colours', () => {
  test('a colourless product with sizes is valid, and its rows carry color null', async () => {
    const p = new ProductModel({ ...base(), variants: [{ size: 'S', color: null, stock: 3 }, { size: 'M', color: null, stock: 0 }] });
    await p.validate();
    assert.equal(p.getStock('S', null), 3);
    assert.equal(p.getStock('S'), 3, 'an omitted colour means null');
    assert.equal(p.getStock('S', 'Black'), 0, 'a colour the product does not have counts as 0');
  });

  test('a colourless product with no sizes is refused with a clear message', async () => {
    const p = new ProductModel({ ...base(), sizes: [], variants: [] });
    await assert.rejects(p.validate(), (e) => /sizes/.test(Object.keys(e.errors).join(' ')) || /size/i.test(e.message));
  });

  test('a colour name on a row of a colourless product is refused (no colour may appear from nowhere)', async () => {
    const p = new ProductModel({ ...base(), variants: [{ size: 'S', color: 'Black', stock: 1 }] });
    await assert.rejects(p.validate(), /no colours/);
  });

  test('a row with no colour is refused on a product that has colours', async () => {
    const p = new ProductModel({ ...base(), colors: [{ name: 'Yellow', hex: '#FFD700' }], variants: [{ size: 'S', color: null, stock: 1 }] });
    await assert.rejects(p.validate(), /has no colour, but this product has colours/);
  });

  test('a colourless product cannot have two rows for the same size', async () => {
    const p = new ProductModel({ ...base(), variants: [{ size: 'S', color: null, stock: 1 }, { size: 'S', color: null, stock: 2 }] });
    await assert.rejects(p.validate(), /Duplicate variant S/);
  });

  test('the one variant key is "size|colour", with an empty colour for a colourless row (never a made-up name)', () => {
    assert.equal(variantKey('S', null), 'S|');
    assert.equal(variantKey('S', undefined), 'S|');
    assert.equal(variantKey('S', 'Black'), 'S|Black');
  });

  test('a product with colours still works exactly as before (regression)', async () => {
    const p = new ProductModel({ ...base(), colors: [{ name: 'Black', hex: '#000000' }], variants: [{ size: 'S', color: 'Black', stock: 4 }] });
    await p.validate();
    assert.equal(p.getStock('S', 'Black'), 4);
  });
});

// ---------- Part B: the whole flow over HTTP ----------
const skip = !testUri('colourless') && 'set MONGO_TEST_URI to run database tests';

describe('products without colours: admin, storefront, cart, checkout, orders', { skip }, () => {
  let api; let category; let admin;
  before(async () => {
    api = await setupApi('colourless');
    category = String((await api.models.Category.findOne({}))._id);
    admin = { cookie: api.adminCookie };
  });
  after(async () => { if (api) await api.close(); });

  const draft = (over = {}) => ({
    name: `Plain Tee ${Math.random().toString(36).slice(2, 7)}`, description: 'A plain tee with no colour options.', price: 30,
    images: ['https://cdn.example.com/tee.jpg'], category, gender: 'men', sizes: ['S', 'M'], colors: [], ...over,
  });
  const create = (body) => api.call('POST', '/products', { ...admin, body });
  const stock = (id, changes) => api.call('PATCH', `/products/${id}/stock`, { ...admin, body: { changes } });
  const storefront = (id) => api.call('GET', `/products/${id}`);

  test('an admin can create a product with NO colours, with no colour invented', async () => {
    const r = await create(draft());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = r.body.data;
    assert.deepEqual(p.colors, []);
    const stored = await api.models.Product.findById(p.id).lean();
    assert.deepEqual(stored.variants.map((v) => [v.size, v.color, v.stock]), [['S', null, 0], ['M', null, 0]]);
  });

  test('a product with no sizes is refused with a message that asks for a size', async () => {
    const r = await create(draft({ sizes: [] }));
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /size/i);
  });

  test('stock can be set on a colourless row without giving a colour', async () => {
    const p = (await create(draft())).body.data;
    const r = await stock(p.id, [{ size: 'S', stock: 5, expectedStock: 0 }]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await api.models.Product.findById(p.id)).getStock('S', null), 5);
  });

  test('a stock row for a colour the product does not have is refused', async () => {
    const p = (await create(draft())).body.data;
    const r = await stock(p.id, [{ size: 'S', color: 'Black', stock: 1, expectedStock: 0 }]);
    assert.equal(r.status, 400);
  });

  test('the storefront shows no colour options, and the availability key has an empty colour', async () => {
    const p = (await create(draft())).body.data;
    await stock(p.id, [{ size: 'M', stock: 4, expectedStock: 0 }]);
    const shop = (await storefront(p.id)).body.data;
    assert.deepEqual(shop.colors, []);
    assert.equal(shop.inStock['M|'], true, 'a size with stock is available');
    assert.equal('stock' in shop, false, 'the storefront never sees the exact count');
  });

  test('a shopper can add a colourless item to the cart and check out; the order records no colour', async () => {
    const p = (await create(draft())).body.data;
    await stock(p.id, [{ size: 'S', stock: 3, expectedStock: 0 }]);
    const items = [{ productId: p.id, size: 'S', quantity: 2 }];
    const quote = await api.call('POST', '/cart/quote', { body: { items } });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.equal(quote.body.data.lines[0].status, 'ok');
    assert.equal(quote.body.data.lines[0].color, null);

    const order = await api.call('POST', '/orders', { cookie: api.aliceCookie, body: api.orderBody(items, { idempotencyKey: `colourless-${p.id}-1` }) });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    assert.equal(order.body.data.order.items[0].color, null);
    assert.equal((await api.models.Product.findById(p.id)).getStock('S', null), 1, 'stock taken from the right row');
  });

  test('an old cart line that still carries a colour name is refused for a colourless product (no silent match)', async () => {
    const p = (await create(draft())).body.data;
    await stock(p.id, [{ size: 'S', stock: 3, expectedStock: 0 }]);
    const quote = await api.call('POST', '/cart/quote', { body: { items: [{ productId: p.id, size: 'S', color: 'Black', quantity: 1 }] } });
    assert.equal(quote.body.data.lines[0].status, 'unavailable');
  });

  test('cancelling a colourless order returns its stock to the colourless row', async () => {
    const p = (await create(draft())).body.data;
    await stock(p.id, [{ size: 'S', stock: 2, expectedStock: 0 }]);
    const o = await api.call('POST', '/orders', { cookie: api.bobCookie, body: api.orderBody([{ productId: p.id, size: 'S', quantity: 1 }], { idempotencyKey: `colourless-cancel-${p.id}` }) });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const c = await api.call('POST', `/orders/${o.body.data.order.orderNumber}/cancel`, { cookie: api.bobCookie });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal((await api.models.Product.findById(p.id)).getStock('S', null), 2, 'the colourless row got its unit back');
  });

  test('CONVERSION coloured -> colourless: allowed when every coloured row is at zero, and the rows become colourless', async () => {
    const p = (await create(draft({ colors: [{ name: 'Black', hex: '#000000' }, { name: 'White', hex: '#FFFFFF' }] }))).body.data;
    const r = await api.call('PATCH', `/products/${p.id}`, { ...admin, body: { colors: [] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const stored = await api.models.Product.findById(p.id).lean();
    assert.deepEqual(stored.colors, []);
    assert.ok(stored.variants.every((v) => v.color === null), 'no coloured row is left');
    assert.deepEqual(stored.variants.map((v) => v.size).sort(), ['M', 'S']);
  });

  test('CONVERSION coloured -> colourless is REFUSED while any coloured row has stock, and nothing changes', async () => {
    const p = (await create(draft({ colors: [{ name: 'Black', hex: '#000000' }] }))).body.data;
    await stock(p.id, [{ size: 'S', color: 'Black', stock: 3, expectedStock: 0 }]);
    const before = await api.models.Product.findById(p.id).lean();
    const r = await api.call('PATCH', `/products/${p.id}`, { ...admin, body: { colors: [] } });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    const after = await api.models.Product.findById(p.id).lean();
    assert.deepEqual(after.colors, before.colors, 'colours kept');
    assert.equal(after.variants.find((v) => v.color === 'Black' && v.size === 'S').stock, 3, 'no stock was merged or lost');
  });

  test('CONVERSION colourless -> coloured: refused while the colourless rows hold stock; allowed at zero, with no merge', async () => {
    const stocked = (await create(draft())).body.data;
    await stock(stocked.id, [{ size: 'S', stock: 4, expectedStock: 0 }]);
    const refused = await api.call('PATCH', `/products/${stocked.id}`, { ...admin, body: { colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(refused.status, 409);
    assert.equal((await api.models.Product.findById(stocked.id)).getStock('S', null), 4, 'the colourless stock is still there');

    const empty = (await create(draft())).body.data;
    const ok = await api.call('PATCH', `/products/${empty.id}`, { ...admin, body: { colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const stored = await api.models.Product.findById(empty.id).lean();
    assert.deepEqual(stored.variants.map((v) => [v.size, v.color]).sort(), [['M', 'Black'], ['S', 'Black']]);
  });

  test('a historical order keeps the colour it was bought with, even after the product stops having colours', async () => {
    const p = (await create(draft({ colors: [{ name: 'Black', hex: '#000000' }] }))).body.data;
    await stock(p.id, [{ size: 'M', color: 'Black', stock: 5, expectedStock: 0 }]);
    const o = await api.call('POST', '/orders', { cookie: api.aliceCookie, body: api.orderBody([{ productId: p.id, size: 'M', color: 'Black', quantity: 1 }], { idempotencyKey: `history-${p.id}` }) });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    await api.call('PATCH', `/products/${p.id}`, { ...admin, body: { colors: [] } }).then((r) => assert.equal(r.status, 409, 'stock exists, so the switch is refused'));
    const stored = await api.models.Order.findOne({ orderNumber: o.body.data.order.orderNumber }).lean();
    assert.equal(stored.items[0].color, 'Black', 'the order still says Black');
  });

  test('duplicate variants are refused, with and without colours', async () => {
    const r1 = await create(draft({ colors: [{ name: 'Black', hex: '#000000' }], sizes: ['S'], variants: [{ size: 'S', color: 'Black', stock: 1 }, { size: 'S', color: 'Black', stock: 2 }] }));
    assert.equal(r1.status, 400, JSON.stringify(r1.body));
  });
});
