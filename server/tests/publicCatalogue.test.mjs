// Which products the PUBLIC catalogue API exposes: this is what the sitemap lists, so it must be exactly the publicly visible ones.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('publicCatalogue') && 'set MONGO_TEST_URI to run database tests';

describe('public catalogue visibility (what a sitemap may list)', { skip }, () => {
  let t; let cat; const HEX = 'c'.repeat(32); let seq = 0;
  const admin = () => ({ cookie: t.adminCookie });
  const make = async (name) => { const r = await t.call('POST', '/products', { ...admin(), body: { name, description: 'A product used by the catalogue visibility tests.', price: 25, images: [`/uploads/products/${HEX}.webp`], category: cat, gender: 'unisex', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data; };
  const allPublic = async () => { const slugs = []; let total = 1; for (let page = 1; page <= total; page++) { const r = await t.call('GET', `/products?limit=50&page=${page}`); assert.equal(r.status, 200); total = r.body.meta.totalPages; slugs.push(...r.body.data.map((p) => p.slug)); } return slugs; };

  before(async () => { t = await setupApi('publicCatalogue'); cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id); });
  after(async () => { if (t) await t.close(); });

  test('paging through the public list returns every active product exactly once (no duplicate slugs)', async () => {
    const slugs = await allPublic(); assert.equal(new Set(slugs).size, slugs.length); assert.equal(slugs.length, await t.models.Product.countDocuments({ isActive: true, deletedAt: null }));
  });
  test('an INACTIVE product is absent from the list and its page is 404', async () => {
    const p = await make(`Hidden Inactive ${++seq}`); assert.ok((await allPublic()).includes(p.slug));
    assert.equal((await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { isActive: false } })).status, 200);
    assert.ok(!(await allPublic()).includes(p.slug), 'gone from the list'); assert.equal((await t.call('GET', `/products/${p.slug}`)).status, 404, 'and its page does not exist for the public');
  });
  test('a SOFT-DELETED product is absent and 404, and it returns when restored', async () => {
    const p = await make(`Deleted ${++seq}`); assert.equal((await t.call('DELETE', `/products/${p.id}`, admin())).status, 200);
    assert.ok(!(await allPublic()).includes(p.slug)); assert.equal((await t.call('GET', `/products/${p.slug}`)).status, 404);
    assert.equal((await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { isActive: true } })).status, 200); assert.ok((await allPublic()).includes(p.slug));
  });
  test('every slug the list publishes opens its own product page, and its canonical path is /product/<slug>', async () => {
    for (const slug of (await allPublic()).slice(0, 60)) { const r = await t.call('GET', `/products/${encodeURIComponent(slug)}`); assert.equal(r.status, 200, slug); assert.equal(r.body.data.slug, slug); assert.match(slug, /^[^\s/\\?#%<>"'&]+$/, 'safe in a URL and in XML'); }
  });
  test('the public list never carries private fields that a sitemap or anything built on it could leak', async () => {
    const r = await t.call('GET', '/products?limit=5'); const json = JSON.stringify(r.body); for (const bad of ['"sold"', '"revision"', 'deletedAt', 'paymentLedger', 'costPrice']) assert.ok(!json.includes(bad), bad);
  });
  test('an admin-only view (?deleted=true) is not available to the public: hidden products cannot be listed by guessing parameters', async () => {
    const p = await make(`Probe ${++seq}`); await t.call('DELETE', `/products/${p.id}`, admin());
    for (const qs of ['?deleted=true', '?isActive=false', '?includeInactive=true', '?status=all']) { const slugs = (await t.call('GET', `/products${qs}&limit=50`)).body.data?.map((x) => x.slug) ?? []; assert.ok(!slugs.includes(p.slug), qs); }
  });
  test('EMPTY catalogue: a valid empty list, not an error', async () => {
    const { Product } = t.models; const real = Product.find.bind(Product); Product.find = (filter, ...rest) => real({ _id: null }, ...rest);
    try { const r = await t.call('GET', '/products?limit=50&page=1'); assert.equal(r.status, 200); assert.deepEqual(r.body.data, []); assert.ok(r.body.meta.totalPages >= 1); } finally { Product.find = real; }
  });
  test('a DATABASE ERROR gives a clean JSON error with no stack trace, so a build can detect it and skip products (production masking: errorHandlerModes.test)', async () => {
    const { Product } = t.models; const real = Product.find.bind(Product); Product.find = () => { throw new Error('connection pool destroyed'); };
    const orig = console.error; console.error = () => {};
    try { const r = await t.call('GET', '/products?limit=50&page=1'); assert.ok(r.status >= 500, String(r.status)); assert.equal(r.body.success, false); assert.equal(typeof r.body.message, 'string'); assert.ok(!('stack' in r.body), 'never a stack trace outside development'); assert.ok(!/node_modules|\.js:\d+/.test(JSON.stringify(r.body))); }
    finally { Product.find = real; console.error = orig; }
  });
});
