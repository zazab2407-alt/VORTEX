// Wishlist privacy on the server: each customer has one private list, tied to the account that the login cookie proves.
// Needs a throwaway MongoDB (set MONGO_TEST_URI, database name "vortex_test"); skips itself otherwise, like the other DB suites.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { login, setupApi, testUri } from './helpers.mjs';

const skip = !testUri('wishlist') && 'set MONGO_TEST_URI to run database tests';

describe('Wishlist is private to each account', { skip }, () => {
  let t, call, models, p1, p2, p3;
  const ids = (r) => r.body.data.ids;

  before(async () => {
    t = await setupApi('wishlist'); call = t.call; models = t.models;
    [p1, p2, p3] = (await models.Product.find({ isActive: true }).sort({ slug: 1 }).limit(3)).map((p) => String(p._id));
  });
  after(async () => { if (t) await t.close(); });
  const reset = () => models.Wishlist.deleteMany({});
  const get = (cookie, path = '') => call('GET', `/wishlist${path}`, { cookie });
  const put = (cookie, productId, extra = {}) => call('PUT', `/wishlist/${productId}`, { cookie, ...extra });
  const del = (cookie, productId) => call('DELETE', `/wishlist/${productId}`, { cookie });

  describe('who may use it', () => {
    test('a visitor who is not signed in gets 401 for every wishlist route', async () => {
      assert.equal((await get(undefined)).status, 401);
      assert.equal((await put(undefined, p1)).status, 401);
      assert.equal((await del(undefined, p1)).status, 401);
    });
    test('a broken, forged or empty cookie is a 401 too', async () => {
      for (const cookie of ['vortex_token=garbage', 'vortex_token=', 'vortex_token=a.b.c']) {
        assert.equal((await get(cookie)).status, 401, cookie);
        assert.equal((await put(cookie, p1)).status, 401, cookie);
      }
    });
    test('an admin account has no wishlist: 403 on every route', async () => {
      assert.equal((await get(t.adminCookie)).status, 403);
      assert.equal((await put(t.adminCookie, p1)).status, 403);
      assert.equal((await del(t.adminCookie, p1)).status, 403);
      assert.equal(await models.Wishlist.countDocuments({ user: t.users.admin._id }), 0);
    });
    test('a logged-out session cookie can no longer read or change a list', async () => {
      const cookie = await login(call, 'alice@x.test', 'password-12345');
      assert.equal((await put(cookie, p1)).status, 200);
      assert.equal((await call('POST', '/auth/logout', { cookie })).status, 200);
      assert.equal((await get(cookie)).status, 401);
      assert.equal((await put(cookie, p2)).status, 401);
      await reset();
    });
    test('state-changing requests still need the CSRF header', async () => {
      assert.equal((await call('PUT', `/wishlist/${p1}`, { cookie: t.aliceCookie, csrf: false })).status, 403);
      assert.equal((await call('DELETE', `/wishlist/${p1}`, { cookie: t.aliceCookie, csrf: false })).status, 403);
      assert.equal(await models.Wishlist.countDocuments(), 0);
    });
    test('wishlist responses are never cached', async () => {
      const r = await get(t.aliceCookie);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('cache-control') ?? '', /no-store/);
    });
  });

  describe('two customers, two private lists', () => {
    test('what Alice saves, Bob does not see, and the other way round', async () => {
      await reset();
      assert.deepEqual(ids(await put(t.aliceCookie, p1)), [p1]);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
      assert.deepEqual(ids(await get(t.bobCookie)), [], 'Bob has his own, empty list');
      assert.deepEqual(ids(await put(t.bobCookie, p2)), [p2]);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1], 'Bob saving did not change Alice\'s list');
      assert.deepEqual(ids(await get(t.bobCookie)), [p2]);
    });

    test('removing a product for Alice never removes it for Bob', async () => {
      await reset();
      await put(t.aliceCookie, p1); await put(t.aliceCookie, p2);
      await put(t.bobCookie, p1); await put(t.bobCookie, p2);
      assert.deepEqual(ids(await del(t.aliceCookie, p1)), [p2]);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p2]);
      assert.deepEqual(ids(await get(t.bobCookie)), [p1, p2]);
    });

    test('each customer has exactly one wishlist record, tied to their own account', async () => {
      await reset();
      await put(t.aliceCookie, p1); await put(t.aliceCookie, p2); await put(t.bobCookie, p1);
      const docs = await models.Wishlist.find().lean();
      assert.equal(docs.length, 2);
      const byUser = Object.fromEntries(docs.map((d) => [String(d.user), d.products.map(String)]));
      assert.deepEqual(byUser[String(t.users.alice._id)], [p1, p2]);
      assert.deepEqual(byUser[String(t.users.bob._id)], [p1]);
    });

    test('the list survives logging out and back in (a new session sees the same list)', async () => {
      await reset();
      await put(t.aliceCookie, p1);
      const again = await login(call, 'alice@x.test', 'password-12345');
      assert.deepEqual(ids(await get(again)), [p1]);
      const bobSession = await login(call, 'bob@x.test', 'password-12345');
      assert.deepEqual(ids(await get(bobSession)), []);
    });

    test('lists are not exposed through the account endpoints', async () => {
      await reset(); await put(t.aliceCookie, p1);
      const me = await call('GET', '/auth/session', { cookie: t.aliceCookie });
      assert.ok(!JSON.stringify(me.body).includes('wishlist'));
      const customers = await call('GET', '/admin/customers?limit=50', { cookie: t.adminCookie });
      assert.ok(!JSON.stringify(customers.body).includes(p1), 'the admin customer list does not carry wishlists');
    });
  });

  describe('the owner is never taken from the request', () => {
    test('user ids in the body, query string or headers are ignored: only the cookie decides', async () => {
      await reset();
      const bobId = String(t.users.bob._id);
      const r = await call('PUT', `/wishlist/${p1}?user=${bobId}&userId=${bobId}&owner=${bobId}`, {
        cookie: t.aliceCookie, body: { user: bobId, userId: bobId, owner: bobId, products: [p2, p3] }, headers: { 'x-user-id': bobId },
      });
      assert.equal(r.status, 200);
      assert.deepEqual(ids(r), [p1]);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
      assert.deepEqual(ids(await get(t.bobCookie)), [], 'Bob\'s list was not touched');
      const read = await get(t.aliceCookie, `?user=${bobId}&userId=${bobId}`);
      assert.deepEqual(ids(read), [p1], 'reading with Bob\'s id still returns Alice\'s own list');
    });

    test('Bob\'s account id cannot be used as a "list id": there is no such route, and it never reaches his list', async () => {
      await reset(); await put(t.bobCookie, p2);
      const bobId = String(t.users.bob._id);
      assert.equal((await get(t.aliceCookie, `/${bobId}`)).status, 404, 'no per-user read route exists');
      assert.equal((await put(t.aliceCookie, bobId)).status, 404, 'an account id is not a product');
      assert.equal((await del(t.aliceCookie, bobId)).status, 200, 'it is only treated as a product id to remove from Alice\'s own list');
      assert.deepEqual(ids(await get(t.bobCookie)), [p2]);
    });

    test('a body cannot replace or overwrite a list in bulk', async () => {
      await reset(); await put(t.aliceCookie, p1);
      const r = await call('PUT', '/wishlist', { cookie: t.aliceCookie, body: { ids: [p2, p3] } });
      assert.equal(r.status, 404);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
    });
  });

  describe('input and product rules', () => {
    test('a malformed product id is refused with 400 and nothing is saved', async () => {
      await reset();
      for (const bad of ['abc', '123', 'zzzzzzzzzzzzzzzzzzzzzzzz', `${p1}0`, '%24ne']) {
        assert.equal((await put(t.aliceCookie, bad)).status, 400, bad);
        assert.equal((await del(t.aliceCookie, bad)).status, 400, bad);
      }
      assert.equal(await models.Wishlist.countDocuments(), 0);
    });

    test('a product that does not exist or is hidden cannot be saved', async () => {
      await reset();
      assert.equal((await put(t.aliceCookie, 'a'.repeat(24))).status, 404);
      await models.Product.updateOne({ _id: p3 }, { isActive: false });
      assert.equal((await put(t.aliceCookie, p3)).status, 404);
      await models.Product.updateOne({ _id: p3 }, { isActive: true });
      assert.equal(await models.Wishlist.countDocuments(), 0);
    });

    test('saving twice keeps one entry, and removing something that is not saved is harmless', async () => {
      await reset();
      await put(t.aliceCookie, p1); await put(t.aliceCookie, p1);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
      assert.equal((await del(t.aliceCookie, p2)).status, 200);
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
      assert.equal((await del(t.bobCookie, p1)).status, 200, 'Bob removing a product he never saved changes nothing');
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
    });

    test('products that become hidden are left out of the response but stay saved, and return in their old place when available again', async () => {
      await reset();
      await put(t.aliceCookie, p1); await put(t.aliceCookie, p3); await put(t.aliceCookie, p2);
      await models.Product.updateOne({ _id: p3 }, { isActive: false });
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1, p2], 'the unavailable product is not shown');
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1, p2], 'reading twice changes nothing');
      assert.deepEqual((await models.Wishlist.findOne({ user: t.users.alice._id })).products.map(String), [p1, p3, p2], 'still in the stored list');
      await models.Product.updateOne({ _id: p3 }, { isActive: true });
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1, p3, p2], 'back in its original place');
      assert.deepEqual(ids(await get(t.bobCookie)), [], 'and it was only ever Alice\'s');
    });

    test('only the owner removing a product takes it out of the stored list', async () => {
      await reset();
      await put(t.aliceCookie, p1); await put(t.aliceCookie, p3);
      await models.Product.updateOne({ _id: p3 }, { isActive: false });
      assert.deepEqual(ids(await del(t.aliceCookie, p3)), [p1], 'an explicit removal works even while the product is unavailable');
      await models.Product.updateOne({ _id: p3 }, { isActive: true });
      assert.deepEqual(ids(await get(t.aliceCookie)), [p1]);
    });

    test('a list is capped (500) and a full list refuses more, while removal still works', async () => {
      await reset();
      const { default: mongoose } = await import('mongoose');
      const full = Array.from({ length: 500 }, () => new mongoose.Types.ObjectId());
      await models.Wishlist.create({ user: t.users.bob._id, products: full });
      const refused = await put(t.bobCookie, p1);
      assert.equal(refused.status, 409);
      assert.match(refused.body.message, /full/i);
      assert.equal((await models.Wishlist.findOne({ user: t.users.bob._id })).products.length, 500);
      assert.equal((await del(t.bobCookie, String(full[0]))).status, 200);
      assert.equal((await put(t.bobCookie, p1)).status, 200, 'after removing one there is room again');
    });

    test('two simultaneous first saves by the same customer both succeed and leave one list', async () => {
      await reset();
      const results = await Promise.all([put(t.aliceCookie, p1), put(t.aliceCookie, p2), put(t.aliceCookie, p3)]);
      assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
      assert.equal(await models.Wishlist.countDocuments({ user: t.users.alice._id }), 1);
      assert.deepEqual([...ids(await get(t.aliceCookie))].sort(), [p1, p2, p3].sort());
    });
  });
});
