// SEC-02: logout really ends the session token. Disposable test database only (setupApi refuses anything else).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { setupApi, testUri, login } from './helpers.mjs';

const skip = !testUri('logout') && 'set MONGO_TEST_URI to run database tests';
const PW = 'password-12345';
const SECRET = 'test-secret-test-secret-test-secret-123'; // the secret setupApi configures
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const tokenOf = (cookie) => cookie.slice('vortex_token='.length);

describe('SEC-02: logout revokes the session token', { skip }, () => {
  let t, call, models;
  before(async () => { t = await setupApi('logout'); call = t.call; models = t.models; });
  after(async () => { if (t) await t.close(); });

  const me = (cookie) => call('GET', '/auth/me', { cookie });
  const logout = (cookie) => call('POST', '/auth/logout', { cookie });
  const records = () => models.RevokedToken.countDocuments();
  const aliceLogin = () => login(call, 'alice@x.test', PW);
  const adminLogin = () => login(call, 'admin@x.test', PW);

  describe('successful logout', () => {
    test('logout answers 200 and clears the cookie', async () => {
      const c = await aliceLogin();
      const r = await logout(c);
      assert.equal(r.status, 200);
      assert.ok(r.setCookie.some((x) => x.startsWith('vortex_token=;')), 'cookie cleared');
    });
    test('the record holds a hash of the token, never the token itself', async () => {
      const c = await aliceLogin(); const tok = tokenOf(c);
      await logout(c);
      assert.ok(await models.RevokedToken.exists({ tokenHash: sha(tok) }), 'revocation recorded under the hash');
      const everything = JSON.stringify(await models.RevokedToken.collection.find({}).toArray());
      assert.ok(!everything.includes(tok), 'the raw token is not stored');
    });
  });

  describe('the same token is refused right after logout', () => {
    test('GET /auth/me with the old token is 401', async () => {
      const c = await aliceLogin();
      assert.equal((await me(c)).status, 200, 'valid before logout');
      await logout(c);
      assert.equal((await me(c)).status, 401);
    });
    test('the old admin token cannot reach protected endpoints', async () => {
      const c = await adminLogin();
      assert.equal((await call('GET', '/admin/stats', { cookie: c })).status, 200, 'valid before logout');
      await logout(c);
      assert.equal((await call('GET', '/admin/stats', { cookie: c })).status, 401);
      assert.equal((await call('PATCH', '/auth/me', { cookie: c, body: { city: 'Cairo' } })).status, 401);
      assert.equal((await call('GET', '/orders/mine', { cookie: c })).status, 401);
    });
    test('the session probe treats the old token as logged out (200, no user)', async () => {
      const c = await aliceLogin(); await logout(c);
      const r = await call('GET', '/auth/session', { cookie: c });
      assert.equal(r.status, 200); assert.equal(r.body.data.user, null);
    });
    test('logging out again with the same token is harmless', async () => {
      const c = await aliceLogin(); await logout(c);
      assert.equal((await logout(c)).status, 200);
    });
    test('a logged-out token cannot place an order as that customer', async () => {
      const c = await aliceLogin(); await logout(c);
      const body = t.orderBody([await t.line('flux-high-waist-leggings', 'M', 'Black')], { customer: { fullName: 'Alice Adams', email: 'alice@x.test', phone: '0100 000 0000' } });
      const r = await call('POST', '/orders', { body, cookie: c });
      assert.equal(r.status, 201, 'checkout still works as a guest');
      assert.equal((await models.Order.findById(r.body.data.order.id)).user, undefined, 'the order is not linked to the logged-out account');
    });
  });

  describe('other sessions and users are unaffected', () => {
    test('two sessions get different tokens, even when created in the same second', async () => {
      const s1 = await aliceLogin(); const s2 = await aliceLogin();
      assert.notEqual(tokenOf(s1), tokenOf(s2));
    });
    test('another session of the same account stays signed in', async () => {
      const s1 = await aliceLogin(); const s2 = await aliceLogin();
      await logout(s1);
      const other = await me(s2);
      assert.equal(other.status, 200); assert.equal(other.body.data.user.email, 'alice@x.test');
      assert.equal((await me(s1)).status, 401);
    });
    test('another user is unaffected by the logout', async () => {
      const alice = await aliceLogin(); const bob = await login(call, 'bob@x.test', PW);
      await logout(alice);
      assert.equal((await me(bob)).status, 200);
    });
  });

  describe('signing in again after logout', () => {
    test('a new login works and gives a different, working token', async () => {
      const c1 = await aliceLogin(); await logout(c1);
      const c2 = await aliceLogin();
      assert.equal((await me(c2)).status, 200);
      assert.notEqual(tokenOf(c1), tokenOf(c2));
    });
  });

  describe('expired, malformed and tampered tokens', () => {
    test('an expired token is refused (401)', async () => {
      const expired = jwt.sign({ tv: 0 }, SECRET, { subject: String(t.users.alice._id), expiresIn: -10 });
      assert.equal((await me(`vortex_token=${expired}`)).status, 401);
    });
    test('logging out with an expired token is a clean 200 and records nothing', async () => {
      const expired = jwt.sign({ tv: 0 }, SECRET, { subject: String(t.users.alice._id), expiresIn: -10 });
      const before = await records();
      assert.equal((await logout(`vortex_token=${expired}`)).status, 200);
      assert.equal(await records(), before);
    });
    test('malformed tokens are refused (401) and logging out with them records nothing', async () => {
      for (const bad of ['garbage', 'a.b.c', 'x'.repeat(40)]) {
        assert.equal((await me(`vortex_token=${bad}`)).status, 401, bad);
        const before = await records();
        assert.equal((await logout(`vortex_token=${bad}`)).status, 200, bad);
        assert.equal(await records(), before, bad);
      }
    });
    test('a tampered token is refused (401)', async () => {
      const tok = tokenOf(await aliceLogin());
      const tampered = tok.slice(0, -1) + (tok.endsWith('A') ? 'B' : 'A');
      assert.equal((await me(`vortex_token=${tampered}`)).status, 401);
    });
  });

  describe('revocation storage: expiry and cleanup', () => {
    test('each record expires exactly when its token does', async () => {
      const c = await aliceLogin(); const tok = tokenOf(c);
      const { exp } = jwt.decode(tok);
      await logout(c);
      const rec = await models.RevokedToken.findOne({ tokenHash: sha(tok) }).lean();
      assert.equal(rec.expiresAt.getTime(), exp * 1000);
    });
    test('a TTL index on expiresAt deletes records when they expire', async () => {
      const idx = await models.RevokedToken.collection.indexes();
      const ttl = idx.find((i) => i.key && i.key.expiresAt === 1);
      assert.equal(ttl?.expireAfterSeconds, 0);
    });
    test('the token hash is unique, so repeated logouts cannot pile up records', async () => {
      const idx = await models.RevokedToken.collection.indexes();
      const unique = idx.find((i) => i.key && i.key.tokenHash === 1);
      assert.equal(unique?.unique, true);
      const c = await aliceLogin(); const tok = tokenOf(c);
      await logout(c); await logout(c);
      assert.equal(await models.RevokedToken.countDocuments({ tokenHash: sha(tok) }), 1);
    });
    test('a record past its expiry does not revoke anything (defensive, before the TTL monitor runs)', async () => {
      const tok = tokenOf(await aliceLogin());
      await models.RevokedToken.create({ tokenHash: sha(tok), expiresAt: new Date(Date.now() - 60_000) });
      assert.equal((await me(`vortex_token=${tok}`)).status, 200);
    });
  });

  describe('revocation store failure fails closed', () => {
    // Swaps one model method for the duration of fn, then restores it.
    const withStub = async (method, impl, fn) => {
      const original = models.RevokedToken[method];
      models.RevokedToken[method] = impl;
      try { return await fn(); } finally { models.RevokedToken[method] = original; }
    };
    const down = async () => { throw new Error('store unavailable'); };

    test('authenticated requests are refused with 503 while the store is down, never accepted', async () => {
      const c = await aliceLogin();
      await withStub('exists', down, async () => {
        const r = await me(c);
        assert.equal(r.status, 503);
        assert.ok(!JSON.stringify(r.body).includes(tokenOf(c)), 'the token is not echoed');
      });
    });
    test('the session probe reports an error, not "logged out", while the store is down', async () => {
      const c = await aliceLogin();
      await withStub('exists', down, async () => {
        assert.equal((await call('GET', '/auth/session', { cookie: c })).status, 503);
      });
    });
    test('guest checkout with a cookie is refused while the store is down', async () => {
      const c = await aliceLogin();
      await withStub('exists', down, async () => {
        const body = t.orderBody([await t.line('flux-high-waist-leggings', 'M', 'Black')]);
        assert.equal((await call('POST', '/orders', { body, cookie: c })).status, 503);
      });
    });
    test('a logout that cannot be recorded is reported (503), the cookie is still cleared, and a retry succeeds', async () => {
      const c = await aliceLogin();
      await withStub('updateOne', down, async () => {
        const r = await logout(c);
        assert.equal(r.status, 503);
        assert.ok(r.setCookie.some((x) => x.startsWith('vortex_token=;')), 'the browser forgets the token');
      });
      assert.equal((await logout(c)).status, 200, 'retry once the store is back');
      assert.equal((await me(c)).status, 401, 'and the token is now refused');
    });
  });

  describe('existing flows still work', () => {
    test('login, profile read and profile update work as before', async () => {
      const c = await aliceLogin();
      const read = await me(c);
      assert.equal(read.status, 200); assert.equal(read.body.data.user.email, 'alice@x.test');
      assert.equal((await call('PATCH', '/auth/me', { cookie: c, body: { city: 'Cairo' } })).status, 200);
    });
    test('registration sends a code; once it is entered the account gets a working session', async () => {
      const mailer = await import('../src/services/mailer.js');
      const { createMailSink } = await import('./mailSink.mjs');
      const sink = createMailSink(); mailer.setTransportForTests(sink);
      try {
        const r = await call('POST', '/auth/register', { body: { name: 'Revoke Test', email: 'revoke-test@x.test', password: 'password-12345' } });
        assert.equal(r.status, 202); assert.ok(!r.setCookie.some((c) => c.startsWith('vortex_token=')), 'no session before confirmation');
        assert.equal((await call('POST', '/auth/register/verify', { body: { email: 'revoke-test@x.test', otp: sink.otpFor('revoke-test@x.test'), password: 'password-12345' } })).status, 201);
        const login = await call('POST', '/auth/login', { body: { email: 'revoke-test@x.test', password: 'password-12345' } });
        assert.equal(login.status, 200);
        assert.equal((await me(login.cookie)).status, 200);
      } finally { mailer.setTransportForTests(null); }
    });
  });
});
