// Regression: two simultaneous saves by a customer who has NO wishlist yet must both be kept.
// The first save creates the document; the second hits the unique index (E11000) and must retry against the same list.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const t0 = testUri('wishlistfirst');
describe('wishlist: first-ever saves that race each other', { skip: !t0 && 'set MONGO_TEST_URI to run database tests' }, () => {
  let t;
  before(async () => { t = await setupApi('wishlistfirst'); });
  after(async () => { if (t) await t.close(); });

  test('two products saved at the same instant by a customer with no list: both are kept (repeated to hit the race)', async () => {
    const { Wishlist, Product } = t.models;
    const ids = (await Product.find({ isActive: true }).limit(2).select('_id').lean()).map((p) => String(p._id));
    assert.equal(ids.length, 2, 'seed data has two active products');
    for (let round = 1; round <= 15; round += 1) {
      await Wishlist.deleteMany({ user: t.users.alice._id });
      const results = await Promise.all(ids.map((id) => t.call('PUT', `/wishlist/${id}`, { cookie: t.aliceCookie })));
      assert.deepEqual(results.map((r) => r.status), [200, 200], `round ${round}: both saves succeed`);
      const saved = (await Wishlist.findOne({ user: t.users.alice._id }).lean()).products.map(String).sort();
      assert.deepEqual(saved, [...ids].sort(), `round ${round}: both products are stored`);
    }
  });
});
