// Phase 2 regression: guest tracking is for genuine guest orders only. A registered customer's order needs sign-in,
// whether it is read or cancelled. Covers guest, owner, other customer, and admin, on both lookup and account routes.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('guesttrack') && 'set MONGO_TEST_URI to run database tests';

describe('Guest tracking authorization', { skip }, () => {
  let t;
  before(async () => { t = await setupApi('guesttrack'); });
  after(async () => { if (t) await t.close(); });

  const place = async ({ cookie, email, name }) => {
    const items = [await t.line('apex-performance-tee', 'M', 'Black')];
    const body = t.orderBody(items, { customer: { fullName: name, email, phone: '+20 100 000 0001' } });
    const r = await t.call('POST', '/orders', { cookie, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.order;
  };
  const lookup = (orderNumber, email) => t.call('POST', '/orders/lookup', { body: { orderNumber, email } });
  const lookupCancel = (orderNumber, email) => t.call('POST', '/orders/lookup/cancel', { body: { orderNumber, email } });
  const status = async (id) => (await t.models.Order.findById(id).lean()).status;
  const stock = () => t.stockOf('apex-performance-tee', 'M', 'Black');

  test('a guest can look up and cancel their own eligible guest order', async () => {
    const o = await place({ email: 'guest.ok@example.com', name: 'Guest Ok' });
    assert.equal((await lookup(o.orderNumber, 'guest.ok@example.com')).status, 200, 'lookup');
    const before = await stock();
    const r = await lookupCancel(o.orderNumber, 'guest.ok@example.com');
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(await status(o.id), 'cancelled');
    assert.equal(await stock(), before + 1, 'stock restored once');
  });

  test('a guest CANNOT see a registered customer\'s order with its number and email', async () => {
    const o = await place({ cookie: t.aliceCookie, email: 'alice@x.test', name: 'Alice Adams' });
    const r = await lookup(o.orderNumber, 'alice@x.test');
    assert.equal(r.status, 404);
    assert.ok(!JSON.stringify(r.body).includes(o.orderNumber), 'the 404 must not echo the order');
  });

  test('a guest CANNOT cancel a registered customer\'s order with its number and email, and nothing changes', async () => {
    const o = await place({ cookie: t.aliceCookie, email: 'alice@x.test', name: 'Alice Adams' });
    const before = await stock();
    const r = await lookupCancel(o.orderNumber, 'alice@x.test');
    assert.equal(r.status, 404);
    assert.equal(await status(o.id), 'pending', 'status untouched');
    assert.equal(await stock(), before, 'stock untouched');
  });

  test('the owner can read and cancel her own order through the account routes', async () => {
    const o = await place({ cookie: t.aliceCookie, email: 'alice@x.test', name: 'Alice Adams' });
    assert.equal((await t.call('GET', `/orders/${o.orderNumber}`, { cookie: t.aliceCookie })).status, 200);
    const r = await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.aliceCookie, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(await status(o.id), 'cancelled');
  });

  test('another customer CANNOT read or cancel Alice\'s order through the account routes (404, not 403, so existence is not revealed)', async () => {
    const o = await place({ cookie: t.aliceCookie, email: 'alice@x.test', name: 'Alice Adams' });
    assert.equal((await t.call('GET', `/orders/${o.orderNumber}`, { cookie: t.bobCookie })).status, 404);
    assert.equal((await t.call('POST', `/orders/${o.orderNumber}/cancel`, { cookie: t.bobCookie, body: {} })).status, 404);
    assert.equal(await status(o.id), 'pending');
  });

  test('an unauthenticated request for a registered customer\'s order is refused (401)', async () => {
    const o = await place({ cookie: t.bobCookie, email: 'bob@x.test', name: 'Bob Brown' });
    assert.equal((await t.call('GET', `/orders/${o.orderNumber}`)).status, 401);
    assert.equal((await t.call('POST', `/orders/${o.orderNumber}/cancel`, { body: {} })).status, 401);
  });

  test('admin access is unchanged: admin can read a registered customer\'s order', async () => {
    const o = await place({ cookie: t.bobCookie, email: 'bob@x.test', name: 'Bob Brown' });
    const r = await t.call('GET', `/admin/orders/${o.id}`, { cookie: t.adminCookie });
    assert.equal(r.status, 200); assert.equal(r.body.data.orderNumber, o.orderNumber);
  });
});
