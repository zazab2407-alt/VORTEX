// Storefront product order is random per browsing session. Part A is pure (no database). Part B runs the real routes on an
// isolated vortex_test_randomorder database (skipped without MONGO_TEST_URI).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomPageStages, randomSeed, SEED_PATTERN, RANDOM } from '../src/utils/productQuery.js';
import { testUri, setupApi } from './helpers.mjs';

describe('random order helpers', () => {
  test('a generated seed is accepted by the seed rule and is long enough to be unguessable', () => {
    for (let i = 0; i < 50; i++) {
      const s = randomSeed();
      assert.match(s, SEED_PATTERN);
      assert.ok(s.length >= 16);
    }
    assert.notEqual(randomSeed(), randomSeed());
  });
  test('the seed rule refuses short, empty and unsafe values', () => {
    for (const bad of ['', 'abc', 'has space', 'a'.repeat(41), 'x;drop', '$where']) assert.doesNotMatch(bad, SEED_PATTERN, bad);
  });
  test('the pipeline sorts only ids and a hash, then pages (no whole-collection load)', () => {
    const stages = randomPageStages({ isActive: true }, 'seedseed', { skip: 12, limit: 12 });
    assert.equal(stages[1].$project.k !== undefined, true);
    assert.deepEqual(stages[2], { $sort: { k: 1, _id: 1 } });
    assert.deepEqual(stages.slice(3), [{ $skip: 12 }, { $limit: 12 }]);
  });
  test('"random" is the sort name the storefront sends for its default', () => assert.equal(RANDOM, 'random'));
});

const skip = !testUri('randomorder') && 'set MONGO_TEST_URI to run database tests';

describe('storefront random order over HTTP', { skip }, () => {
  let api;
  before(async () => { api = await setupApi('randomorder'); });
  after(async () => { if (api) await api.close(); });

  const list = (params) => api.call('GET', `/products?${new URLSearchParams(params).toString()}`);
  const idsOf = (r) => r.body.data.map((p) => p.id);
  const allPages = async (params, perPage) => {
    const first = await list({ ...params, limit: perPage, page: 1 });
    const out = [...idsOf(first)];
    for (let p = 2; p <= first.body.meta.totalPages; p++) out.push(...idsOf(await list({ ...params, limit: perPage, page: p })));
    return { ids: out, total: first.body.meta.total };
  };

  test('different fresh visits (different seeds) get different orders of the same products', async () => {
    const a = idsOf(await list({ seed: 'visitAAAA1', limit: 50 }));
    const b = idsOf(await list({ seed: 'visitBBBB2', limit: 50 }));
    assert.equal(a.length, b.length);
    assert.deepEqual([...a].sort(), [...b].sort(), 'same products');
    assert.notDeepEqual(a, b, 'a different order');
  });

  test('the same seed keeps the same order across every page', async () => {
    const whole = idsOf(await list({ seed: 'pagerSeed1', limit: 50 }));
    const paged = await allPages({ seed: 'pagerSeed1' }, 7);
    assert.deepEqual(paged.ids, whole, 'page by page equals the full list');
  });

  test('no product repeats or goes missing across pages', async () => {
    const paged = await allPages({ seed: 'noDupSeed1' }, 5);
    assert.equal(new Set(paged.ids).size, paged.ids.length, 'no duplicates');
    assert.equal(paged.ids.length, paged.total, 'every product appears once');
  });

  test('a fresh seed on every visit: the first page changes between visits', async () => {
    const seen = new Set();
    for (let i = 0; i < 4; i++) seen.add(idsOf(await list({ seed: randomSeed(), limit: 12 })).join(','));
    assert.ok(seen.size > 1, 'at least two different first pages');
  });

  test('search keeps working and the random order contains exactly the matching products', async () => {
    const newest = await list({ q: 'tee', sort: 'newest', limit: 50 });
    const random = await list({ q: 'tee', seed: 'searchSeed1', limit: 50 });
    assert.equal(random.body.meta.total, newest.body.meta.total);
    assert.deepEqual([...idsOf(random)].sort(), [...idsOf(newest)].sort());
  });

  test('a category filter keeps working: only that category, same products as the explicit sort', async () => {
    const newest = await list({ category: 'tops', sort: 'newest', limit: 50 });
    const random = await list({ category: 'tops', seed: 'catSeed123', limit: 50 });
    assert.equal(random.status, 200);
    assert.deepEqual([...idsOf(random)].sort(), [...idsOf(newest)].sort());
  });

  test('price and availability filters keep working on the random order', async () => {
    const f = { minPrice: 20, maxPrice: 60 };
    const newest = await list({ ...f, sort: 'newest', limit: 50 });
    const random = await list({ ...f, seed: 'priceSeed1', limit: 50 });
    assert.deepEqual([...idsOf(random)].sort(), [...idsOf(newest)].sort());
    for (const p of random.body.data) assert.ok((p.salePrice ?? p.price) >= 20 && (p.salePrice ?? p.price) <= 60, `${p.name} is in range`);
  });

  test('an explicit sort overrides the random default, whatever seed is sent', async () => {
    const byPrice = await list({ sort: 'price-asc', seed: 'ignoredSeed', limit: 50 });
    const prices = byPrice.body.data.map((p) => p.salePrice ?? p.price);
    assert.deepEqual(prices, [...prices].sort((x, y) => x - y), 'price ascending');
    const again = await list({ sort: 'price-asc', seed: 'anotherSeed', limit: 50 });
    assert.deepEqual(idsOf(again), idsOf(byPrice), 'explicit sorts do not depend on the seed');
  });

  test('an empty result is handled: no items, total 0, no error', async () => {
    const r = await list({ q: 'zzqqxxnomatch', seed: 'emptySeed1' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, []);
    assert.equal(r.body.meta.total, 0);
  });

  test('a very small result (one product) returns it once', async () => {
    const one = (await list({ sort: 'newest', limit: 1 })).body.data[0];
    const r = await list({ minPrice: (one.salePrice ?? one.price), maxPrice: (one.salePrice ?? one.price), seed: 'oneSeed123', limit: 12 });
    assert.ok(r.body.data.length >= 1);
    assert.equal(new Set(idsOf(r)).size, idsOf(r).length);
  });

  test('the admin product list is NOT randomised: it is the same order on every call', async () => {
    const a = await api.call('GET', '/admin/products?limit=50', { cookie: api.adminCookie });
    const b = await api.call('GET', '/admin/products?limit=50', { cookie: api.adminCookie });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const ids = (r) => r.body.data.map((p) => p.id);
    assert.deepEqual(ids(a), ids(b));
  });

  test('a malformed seed is refused with a clear message', async () => {
    const r = await list({ seed: 'no' });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /seed/);
  });

  test('a deleted product between pages does not duplicate or pad the next page', async () => {
    const first = await list({ seed: 'deleteSeed1', limit: 10, page: 1 });
    const victim = first.body.data[0];
    await api.models.Product.updateOne({ _id: victim.id }, { $set: { deletedAt: new Date() } });
    try {
      const second = await allPages({ seed: 'deleteSeed1' }, 10);
      assert.equal(new Set(second.ids).size, second.ids.length, 'no duplicates after the deletion');
      assert.ok(!second.ids.includes(victim.id), 'the deleted product is gone');
    } finally {
      await api.models.Product.updateOne({ _id: victim.id }, { $set: { deletedAt: null } });
    }
  });
});
