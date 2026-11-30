// Admin/customer separation: admins cannot shop (quote, checkout, direct service calls), keep full store management,
// and are excluded from customer counts. Customers keep their complete shopping experience.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('adminshop') && 'set MONGO_TEST_URI to run database tests';

describe('Admin accounts are separated from shopping', { skip }, () => {
  let t, call, models;
  const FLUX = ['flux-high-waist-leggings', 'M', 'Black'];
  const ADMIN_MESSAGE = /Admin accounts cannot add items to a cart or place orders/;

  before(async () => { t = await setupApi('adminshop'); call = t.call; models = t.models; });
  after(async () => { if (t) await t.close(); });

  const quote = (items, cookie) => call('POST', '/cart/quote', { body: { items }, cookie });
  const checkout = (body, cookie) => call('POST', '/orders', { body, cookie });

  describe('admin cannot add to cart or buy through the API', () => {
    test('cart quote is refused for an admin with a clear 403', async () => {
      const r = await quote([await t.line(...FLUX)], t.adminCookie);
      assert.equal(r.status, 403); assert.match(r.body.message, ADMIN_MESSAGE);
    });

    test('checkout is refused for an admin, and no order or stock change is created', async () => {
      const before = [await models.Order.countDocuments(), await t.stockOf(...FLUX)];
      const r = await checkout(t.orderBody([await t.line(...FLUX, 2)]), t.adminCookie);
      assert.equal(r.status, 403); assert.match(r.body.message, ADMIN_MESSAGE);
      assert.deepEqual([await models.Order.countDocuments(), await t.stockOf(...FLUX)], before);
    });

    test('an admin cannot order for themselves by sending their own details or a user id in the body', async () => {
      const body = t.orderBody([await t.line(...FLUX)], {
        customer: { fullName: 'Admin Amy', email: 'admin@x.test', phone: '0100 000 0000' },
        user: String(t.users.admin._id), userId: String(t.users.admin._id),
      });
      const r = await checkout(body, t.adminCookie);
      assert.equal(r.status, 403);
      assert.equal(await models.Order.countDocuments({ user: t.users.admin._id }), 0);
    });

    test('bypass attempt: the admin cookie combined with a guest-style request is still refused', async () => {
      const r = await checkout(t.orderBody([await t.line(...FLUX)]), t.adminCookie);
      assert.equal(r.status, 403);
    });

    test('the service itself refuses an admin user, even if a route forgot the guard', async () => {
      const { createOrder } = await import('../src/services/orderService.js');
      const stock = await t.stockOf(...FLUX);
      await assert.rejects(
        createOrder({ items: [await t.line(...FLUX)], customer: { fullName: 'Admin Amy', email: 'admin@x.test', phone: '0100 000 0000' }, shippingAddress: { address: '12 Nile Corniche, Maadi', city: 'Cairo' } }, t.users.admin),
        (err) => err.status === 403 && ADMIN_MESSAGE.test(err.message)
      );
      assert.equal(await t.stockOf(...FLUX), stock);
    });

    test('an admin with an invalid or expired cookie is treated as a guest by the guard (no false refusals)', async () => {
      const r = await checkout(t.orderBody([await t.line(...FLUX)]), 'vortex_token=garbage');
      assert.equal(r.status, 201);
    });
  });

  describe('admin keeps store management', () => {
    test('the admin dashboard and its statistics are still reachable', async () => {
      const r = await call('GET', '/admin/stats', { cookie: t.adminCookie });
      assert.equal(r.status, 200); assert.ok(r.body.data.totals);
    });

    test('an admin can list and open customer orders and change their status', async () => {
      const placed = await checkout(t.orderBody([await t.line(...FLUX)], { customer: { fullName: 'Alice Adams', email: 'alice@x.test', phone: '0100 000 0000' } }), t.aliceCookie);
      assert.equal(placed.status, 201);
      const id = placed.body.data.order.id;
      const list = await call('GET', '/admin/orders', { cookie: t.adminCookie });
      assert.equal(list.status, 200); assert.ok(list.body.data.some((o) => o.id === id));
      const one = await call('GET', `/admin/orders/${id}`, { cookie: t.adminCookie });
      assert.equal(one.status, 200);
      const status = await call('PATCH', `/admin/orders/${id}/status`, { cookie: t.adminCookie, body: { status: 'confirmed' } });
      assert.equal(status.status, 200); assert.equal(status.body.data.status, 'confirmed');
    });

    test('customers cannot use admin endpoints (unchanged)', async () => {
      assert.equal((await call('GET', '/admin/orders', { cookie: t.aliceCookie })).status, 403);
    });
  });

  describe('customers keep the full shopping experience', () => {
    test('a customer can quote, check out, see the order in their history and cancel it', async () => {
      assert.equal((await quote([await t.line(...FLUX)], t.aliceCookie)).status, 200);
      const placed = await checkout(t.orderBody([await t.line(...FLUX)], { customer: { fullName: 'Alice Adams', email: 'alice@x.test', phone: '0100 000 0000' } }), t.aliceCookie);
      assert.equal(placed.status, 201);
      const mine = (await call('GET', '/orders/mine', { cookie: t.aliceCookie })).body.data;
      assert.ok(mine.some((o) => o.orderNumber === placed.body.data.order.orderNumber));
      const cancel = await call('POST', `/orders/${placed.body.data.order.orderNumber}/cancel`, { cookie: t.aliceCookie });
      assert.equal(cancel.status, 200);
    });

    test('guests can still quote and check out', async () => {
      assert.equal((await quote([await t.line(...FLUX)])).status, 200);
      assert.equal((await checkout(t.orderBody([await t.line(...FLUX)]))).status, 201);
    });
  });

  describe('admin accounts are excluded from customer counts', () => {
    test('dashboard customer count equals active customer accounts only (admin not counted)', async () => {
      const stats = (await call('GET', '/admin/stats', { cookie: t.adminCookie })).body.data;
      const expected = await models.User.countDocuments({ role: 'customer', isActive: true });
      assert.equal(stats.totals.customers, expected);
      const adminsActive = await models.User.countDocuments({ role: 'admin', isActive: true });
      assert.ok(adminsActive >= 1);
      assert.equal(stats.totals.customers, (await models.User.countDocuments({ isActive: true })) - adminsActive);
    });

    test('the customer list does not show admin accounts', async () => {
      const r = await call('GET', '/admin/customers?limit=50', { cookie: t.adminCookie });
      assert.equal(r.status, 200);
      assert.ok(!r.body.data.some((c) => c.email === 'admin@x.test'));
      assert.ok(r.body.data.some((c) => c.email === 'alice@x.test'));
    });
  });
});
