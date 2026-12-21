// Privilege escalation and cross-customer access (IDOR / broken object-level authorization), with real accounts.
// Needs MONGO_TEST_URI (a database named vortex_test); each file uses its own throwaway database vortex_test_escalation.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi } from './helpers.mjs';

const ctx = await setupApi('escalation');
const skip = !ctx && 'set MONGO_TEST_URI to run database tests';

describe('Privilege escalation and object-level authorization', { skip }, () => {
  let orderOfAlice;
  before(async () => {
    if (!ctx) return;
    const p = await ctx.models.Product.findOne({ isActive: true, variants: { $elemMatch: { stock: { $gt: 5 } } } });
    const v = p.variants.find((x) => x.stock > 5);
    const items = [{ productId: String(p._id), size: v.size, color: v.color, quantity: 1 }];
    const r = await ctx.call('POST', '/orders', { body: ctx.orderBody(items, { customer: { fullName: 'Alice Adams', email: 'alice@x.test', phone: '+20 100 123 4567' } }), cookie: ctx.aliceCookie });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    orderOfAlice = r.body.data.order;
  });
  after(async () => { if (ctx) await ctx.close(); });

  test('registering with role/isActive/tokenVersion in the body still creates an ordinary customer', async () => {
    const mailer = await import('../src/services/mailer.js'); const { createMailSink } = await import('./mailSink.mjs');
    const sink = createMailSink(); mailer.setTransportForTests(sink);
    let r;
    try {
      r = await ctx.call('POST', '/auth/register', { body: { name: 'Mallory Evil', email: 'mallory@x.test', password: 'password-12345', role: 'admin', isActive: true, tokenVersion: 99 } });
      assert.equal(r.status, 202); // registration never signs anyone in: no user and no cookie in the answer
      assert.equal(r.body.data?.user, undefined);
      assert.equal(await ctx.models.User.countDocuments({ email: 'mallory@x.test' }), 0, 'no account exists before the code is entered');
      assert.equal((await ctx.call('POST', '/auth/register/verify', { body: { email: 'mallory@x.test', otp: sink.otpFor('mallory@x.test'), password: 'password-12345' } })).status, 201);
    } finally { mailer.setTransportForTests(null); }
    const row = await ctx.models.User.findOne({ email: 'mallory@x.test' });
    assert.equal(row.role, 'customer'); assert.equal(row.tokenVersion, 0); assert.equal(row.isActive, true);
    assert.equal((await ctx.call('GET', '/admin/stats')).status, 401, 'an unconfirmed account has no session at all');
  });

  test('PATCH /auth/me ignores role, email, isActive, tokenVersion and password; allowed fields still update', async () => {
    const r = await ctx.call('PATCH', '/auth/me', { cookie: ctx.bobCookie, body: { name: 'Bob Renamed', city: 'Giza', role: 'admin', email: 'admin@x.test', isActive: false, tokenVersion: 7, password: 'hacked-password-1' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.user.name, 'Bob Renamed'); assert.equal(r.body.data.user.city, 'Giza');
    const row = await ctx.models.User.findById(ctx.users.bob._id).select('+password');
    assert.equal(row.role, 'customer'); assert.equal(row.email, 'bob@x.test'); assert.equal(row.isActive, true); assert.equal(row.tokenVersion, 0);
    assert.ok(await row.comparePassword('password-12345'), 'password unchanged');
    assert.equal((await ctx.call('GET', '/admin/stats', { cookie: ctx.bobCookie })).status, 403);
  });

  test('a customer cannot read another customer\'s order by number: identical 404 to a number that does not exist', async () => {
    const notMine = await ctx.call('GET', `/orders/${orderOfAlice.orderNumber}`, { cookie: ctx.bobCookie });
    const missing = await ctx.call('GET', '/orders/VTX-261111-ABCD2345', { cookie: ctx.bobCookie });
    assert.equal(notMine.status, 404); assert.equal(missing.status, 404);
    assert.deepEqual(notMine.body, { ...missing.body, message: notMine.body.message }, 'no extra information about the real order');
    assert.ok(!JSON.stringify(notMine.body).includes('alice'), 'nothing about the owner leaks');
    assert.equal((await ctx.call('GET', `/orders/${orderOfAlice.orderNumber}`, { cookie: ctx.aliceCookie })).status, 200, 'the owner still can');
  });

  test('a customer cannot cancel another customer\'s order, and the order is untouched', async () => {
    const r = await ctx.call('POST', `/orders/${orderOfAlice.orderNumber}/cancel`, { cookie: ctx.bobCookie });
    assert.equal(r.status, 404);
    assert.equal((await ctx.models.Order.findOne({ orderNumber: orderOfAlice.orderNumber })).status, 'pending');
  });

  test('anonymous visitors cannot use the signed-in order endpoints', async () => {
    for (const [m, p] of [['GET', '/orders/mine'], ['GET', `/orders/${orderOfAlice.orderNumber}`], ['POST', `/orders/${orderOfAlice.orderNumber}/cancel`], ['GET', '/auth/me'], ['PATCH', '/auth/me'], ['PUT', '/auth/password']]) {
      assert.equal((await ctx.call(m, p, { body: m === 'GET' ? undefined : {} })).status, 401, `${m} ${p}`);
    }
  });

  test('guest lookup needs BOTH the order number and the matching email; a wrong email gives the same generic 404', async () => {
    const wrong = await ctx.call('POST', '/orders/lookup', { body: { orderNumber: orderOfAlice.orderNumber, email: 'bob@x.test' } });
    const none = await ctx.call('POST', '/orders/lookup', { body: { orderNumber: 'VTX-261111-ABCD2345', email: 'alice@x.test' } });
    assert.equal(wrong.status, 404); assert.equal(none.status, 404);
    assert.equal(wrong.body.message, none.body.message);
    // Alice is a REGISTERED customer: her order is not reachable by number + email at all, even with the right email. She signs in.
    assert.equal((await ctx.call('POST', '/orders/lookup', { body: { orderNumber: orderOfAlice.orderNumber, email: 'alice@x.test' } })).status, 404);
  });

  test('admin-only identifiers cannot be reached by customers even with a valid id', async () => {
    const id = orderOfAlice.id;
    for (const [m, p] of [['GET', `/admin/orders/${id}`], ['PATCH', `/admin/orders/${id}/status`], ['GET', `/admin/customers/${ctx.users.alice._id}`], ['PATCH', `/admin/customers/${ctx.users.alice._id}/status`]]) {
      assert.equal((await ctx.call(m, p, { cookie: ctx.bobCookie, body: m === 'PATCH' ? { status: 'confirmed', isActive: false } : undefined })).status, 403, `${m} ${p}`);
    }
  });

  test('responses never contain password hashes, token versions or other secrets', async () => {
    const bodies = [
      await ctx.call('GET', '/auth/me', { cookie: ctx.aliceCookie }), await ctx.call('GET', '/auth/session', { cookie: ctx.aliceCookie }),
      await ctx.call('GET', '/admin/customers', { cookie: ctx.adminCookie }), await ctx.call('GET', `/admin/customers/${ctx.users.alice._id}`, { cookie: ctx.adminCookie }),
      await ctx.call('GET', `/admin/orders/${orderOfAlice.id}`, { cookie: ctx.adminCookie }),
    ];
    for (const r of bodies) assert.doesNotMatch(JSON.stringify(r.body), /\$2[aby]\$|"password"|tokenVersion|passwordHash/);
  });

  test('a demoted admin loses access immediately (the role is re-read from the database on every request)', async () => {
    const tmp = await ctx.models.User.create({ name: 'Temp Admin', email: 'temp-admin@x.test', password: 'password-12345', role: 'admin' });
    const login = await ctx.call('POST', '/auth/login', { body: { email: 'temp-admin@x.test', password: 'password-12345' } });
    assert.equal((await ctx.call('GET', '/admin/stats', { cookie: login.cookie })).status, 200);
    await ctx.models.User.updateOne({ _id: tmp._id }, { role: 'customer' });
    assert.equal((await ctx.call('GET', '/admin/stats', { cookie: login.cookie })).status, 403);
  });

  test('a deactivated customer\'s existing session stops working immediately', async () => {
    const off = await ctx.call('PATCH', `/admin/customers/${ctx.users.alice._id}/status`, { cookie: ctx.adminCookie, body: { isActive: false } });
    assert.equal(off.status, 200);
    assert.equal((await ctx.call('GET', '/auth/me', { cookie: ctx.aliceCookie })).status, 401);
    await ctx.call('PATCH', `/admin/customers/${ctx.users.alice._id}/status`, { cookie: ctx.adminCookie, body: { isActive: true } });
  });

  test('an admin cannot deactivate their own account, and admin accounts are not manageable as customers', async () => {
    assert.equal((await ctx.call('PATCH', `/admin/customers/${ctx.users.admin._id}/status`, { cookie: ctx.adminCookie, body: { isActive: false } })).status, 400);
    const other = await ctx.models.User.create({ name: 'Second Admin', email: 'second-admin@x.test', password: 'password-12345', role: 'admin' });
    assert.equal((await ctx.call('PATCH', `/admin/customers/${other._id}/status`, { cookie: ctx.adminCookie, body: { isActive: false } })).status, 404);
    assert.equal((await ctx.models.User.findById(other._id)).isActive, true);
  });

  test('changing the password signs out every other session', async () => {
    const second = await ctx.call('POST', '/auth/login', { body: { email: 'bob@x.test', password: 'password-12345' } });
    assert.equal((await ctx.call('GET', '/auth/me', { cookie: second.cookie })).status, 200);
    const change = await ctx.call('PUT', '/auth/password', { cookie: ctx.bobCookie, body: { currentPassword: 'password-12345', newPassword: 'a-brand-new-password-1' } });
    assert.equal(change.status, 200);
    assert.equal((await ctx.call('GET', '/auth/me', { cookie: second.cookie })).status, 401, 'old session ended');
    assert.equal((await ctx.call('GET', '/auth/me', { cookie: change.cookie })).status, 200, 'this device stays signed in');
  });

  test('CSRF through the real app: a state-changing request without the custom header, or from a foreign origin, is refused and changes nothing', async () => {
    const noHeader = await ctx.call('PATCH', '/auth/me', { cookie: ctx.aliceCookie, csrf: false, body: { name: 'Hijacked Name' } });
    assert.equal(noHeader.status, 403);
    const foreign = await ctx.call('PATCH', '/auth/me', { cookie: ctx.aliceCookie, headers: { origin: 'https://evil.example' }, body: { name: 'Hijacked Name' } });
    assert.equal(foreign.status, 403);
    assert.notEqual((await ctx.models.User.findById(ctx.users.alice._id)).name, 'Hijacked Name');
    const legit = await ctx.call('PATCH', '/auth/me', { cookie: ctx.aliceCookie, headers: { origin: 'http://localhost:5173' }, body: { name: 'Alice Renamed' } });
    assert.equal(legit.status, 200);
  });

  test('the real app sends the security headers on API responses', async () => {
    const r = await ctx.call('GET', '/health');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    assert.ok(r.headers.get('permissions-policy'));
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('strict-transport-security'), null, 'no HSTS outside production');
  });
});
