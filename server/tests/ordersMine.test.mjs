// GET /api/orders/mine: the REAL page limits, pagination maths, ordering and authorization.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';
import { MAX_LIMIT } from '../src/utils/productQuery.js';

const skip = !testUri('ordersMine') && 'set MONGO_TEST_URI to run database tests';
// Read from the real controller once setupApi() has set the environment (see before() below); 23 with the current constants: two full pages and a short last page.
let ORDERS_PER_PAGE; let COUNT;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // 24 symbols, all valid in the order-number alphabet
const numberFor = (i) => `VTX-260101-${Array.from(i.toString(24).padStart(8, '0'), (ch) => LETTERS[Number.parseInt(ch, 24)]).join('')}`;

describe('GET /orders/mine', { skip }, () => {
  let t; let aliceNumbers; let guestNumber; // alice's, newest first
  const mine = (qs = '', cookie) => t.call('GET', `/orders/mine${qs}`, { cookie: cookie === undefined ? t.aliceCookie : cookie });

  before(async () => {
    t = await setupApi('ordersMine'); const { Order } = t.models;
    ({ ORDERS_PER_PAGE } = await import('../src/controllers/orderController.js')); COUNT = 2 * ORDERS_PER_PAGE + 3;
    const mk = (user, i, email) => ({
      orderNumber: numberFor(i), user: user?._id, status: 'pending', paymentMethod: 'cod', paymentStatus: 'pending',
      customer: { fullName: 'Test Customer', email, phone: '+20 100 123 4567' }, shippingAddress: { address: '12 Nile St', city: 'Cairo' },
      items: [{ product: new t.mongoose.Types.ObjectId(), name: 'Tee', slug: 'tee', image: '', size: 'M', color: 'Black', unitPrice: 10, quantity: 1, lineTotal: 10 }],
      subtotal: 10, discount: 0, shippingCost: 0, total: 10, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)), statusHistory: [{ status: 'pending', at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) }],
    });
    await Order.deleteMany({});
    const alice = Array.from({ length: COUNT }, (_, i) => mk(t.users.alice, i + 1, 'alice@x.test')); // order i+1 is the (i+1)th OLDEST
    const bob = Array.from({ length: 4 }, (_, i) => mk(t.users.bob, 1000 + i, 'bob@x.test'));
    const guest = mk(null, 2000, 'alice@x.test'); // a guest order that used Alice's e-mail address is NOT part of her account history
    await Order.insertMany([...alice, ...bob, guest], { timestamps: false });
    aliceNumbers = alice.map((o) => o.orderNumber).reverse(); guestNumber = guest.orderNumber;
  });
  after(async () => { if (t) await t.close(); });

  test('the real constants: 10 per page by default, never more than 50', () => { assert.equal(ORDERS_PER_PAGE, 10); assert.equal(MAX_LIMIT, 50); });

  test('page 1 holds exactly ORDERS_PER_PAGE orders, newest first, with correct metadata', async () => {
    const r = await mine(); assert.equal(r.status, 200);
    assert.equal(r.body.data.length, ORDERS_PER_PAGE); assert.deepEqual(r.body.data.map((o) => o.orderNumber), aliceNumbers.slice(0, ORDERS_PER_PAGE));
    assert.deepEqual(r.body.meta, { page: 1, limit: ORDERS_PER_PAGE, total: COUNT, totalPages: 3, hasNext: true, hasPrev: false });
  });
  test('walking every page yields all of the user\'s orders exactly once, in order, and the last page is the remainder', async () => {
    const seen = []; const sizes = [];
    for (let p = 1; p <= 3; p++) { const r = await mine(`?page=${p}`); sizes.push(r.body.data.length); seen.push(...r.body.data.map((o) => o.orderNumber)); assert.equal(r.body.meta.page, p); }
    assert.deepEqual(sizes, [ORDERS_PER_PAGE, ORDERS_PER_PAGE, COUNT - 2 * ORDERS_PER_PAGE]); assert.deepEqual(seen, aliceNumbers); assert.equal(new Set(seen).size, COUNT);
    const last = await mine('?page=3'); assert.deepEqual([last.body.meta.hasNext, last.body.meta.hasPrev], [false, true]);
  });
  test('a page past the end answers with the LAST page (not an empty list, not an error)', async () => {
    for (const p of ['4', '500', '99999999999999999999999']) { const r = await mine(`?page=${p}`); assert.equal(r.status, 200, p); assert.equal(r.body.meta.page, 3, p); assert.equal(r.body.data.length, COUNT - 2 * ORDERS_PER_PAGE, p); }
  });
  test('nonsense page values fall back to page 1', async () => { for (const p of ['abc', '-5', '0', '', 'NaN']) assert.equal((await mine(`?page=${encodeURIComponent(p)}`)).body.meta.page, 1, p); });

  test('limit: honoured, capped at MAX_LIMIT, and anything that is not a whole number of 1 or more means the ORDERS default (10), same as no limit', async () => {
    assert.equal((await mine('?limit=5')).body.data.length, 5); assert.equal((await mine('?limit=5')).body.meta.totalPages, Math.ceil(COUNT / 5)); assert.equal((await mine('?limit=1')).body.data.length, 1);
    const huge = await mine('?limit=100000'); assert.equal(huge.body.meta.limit, MAX_LIMIT); assert.equal(huge.body.data.length, COUNT, 'all 23 fit on one page of 50');
    assert.equal((await mine(`?limit=${MAX_LIMIT}`)).body.meta.limit, MAX_LIMIT); assert.equal((await mine(`?limit=${MAX_LIMIT + 1}`)).body.meta.limit, MAX_LIMIT);
    for (const bad of ['0', '-3', 'abc', '', 'NaN']) { const r = await mine(`?limit=${encodeURIComponent(bad)}`); assert.equal(r.body.meta.limit, ORDERS_PER_PAGE, `limit=${bad}`); assert.equal(r.body.data.length, ORDERS_PER_PAGE, `limit=${bad}`); }
    assert.equal((await mine('?limit=1&limit=2')).status, 200, 'repeated parameters do not crash');
  });
  test('page and limit combine: page 2 of 7-per-page starts at the 8th order', async () => {
    const r = await mine('?page=2&limit=7'); assert.deepEqual(r.body.data.map((o) => o.orderNumber), aliceNumbers.slice(7, 14)); assert.equal(r.body.meta.totalPages, Math.ceil(COUNT / 7));
  });

  test('AUTHORIZATION: no session is 401, and an invalid cookie is 401', async () => {
    assert.equal((await mine('', null)).status, 401); assert.equal((await mine('', 'vortex_token=not-a-real-token')).status, 401);
  });
  test('each user sees only their own orders; nothing in the query can change that', async () => {
    const bob = await mine('', t.bobCookie); assert.equal(bob.body.meta.total, 4); assert.ok(bob.body.data.every((o) => !aliceNumbers.includes(o.orderNumber)));
    for (const qs of [`?user=${t.users.alice._id}`, `?userId=${t.users.alice._id}`, '?email=alice@x.test', `?user[$ne]=${t.users.bob._id}`, '?user[$exists]=true', '?role=admin']) {
      const r = await mine(qs, t.bobCookie); assert.equal(r.status, 200, qs); assert.equal(r.body.meta.total, 4, qs); assert.ok(r.body.data.every((o) => !aliceNumbers.includes(o.orderNumber)), qs);
    }
  });
  test('a guest order placed with the same e-mail address is not in the account history', async () => {
    const all = (await mine('?limit=50')).body.data.map((o) => o.orderNumber); assert.equal(all.length, COUNT); assert.ok(!all.includes(guestNumber), 'the guest order is not listed'); assert.deepEqual(all, aliceNumbers);
  });
  test('the summary shape carries no internal fields and no other people\'s data', async () => {
    const o = (await mine()).body.data[0]; const json = JSON.stringify(o);
    for (const bad of ['"user"', 'paymentLedger', 'idempotencyKey', 'statusHistory', '"note"', '"customer"', 'alice@x.test']) assert.ok(!json.includes(bad), bad);
    for (const k of ['id', 'orderNumber', 'status', 'total', 'canCancel', 'itemCount', 'items', 'createdAt']) assert.ok(k in o, k);
  });
  test('a user with no orders gets an empty first page with sane metadata, not an error', async () => {
    await t.models.Order.deleteMany({ user: t.users.bob._id });
    const r = await mine('?page=3&limit=5', t.bobCookie); assert.equal(r.status, 200); assert.deepEqual(r.body.data, []);
    assert.deepEqual(r.body.meta, { page: 1, limit: 5, total: 0, totalPages: 1, hasNext: false, hasPrev: false });
  });
});
