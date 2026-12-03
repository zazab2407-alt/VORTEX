// Issue #13: the email verification lifecycle. Disposable database only (vortex_test_emailverify); mail goes to an in-memory sink.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { testUri, makeCall, login } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('emailverify');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');
const { signToken } = await import('../src/utils/tokens.js');

const sha = (t) => createHash('sha256').update(t).digest('hex');

describe('Email verification (#13)', { skip }, () => {
  let server, call;
  const sink = createMailSink();
  const PW = 'password-12345';
  const register = (email, over = {}) => call('POST', '/auth/register', { body: { name: 'New Customer', email, password: PW, ...over } });
  const verify = (token) => call('POST', '/auth/verify-email', { body: { token } });
  const resend = (email) => call('POST', '/auth/resend-verification', { body: { email } });
  const loginRaw = (email, password = PW) => call('POST', '/auth/login', { body: { email, password } });
  const raw = (email) => User.findOne({ email }).select('+emailVerificationTokenHash +emailVerificationExpires +registrationEmailSentAt +password').lean();
  const sentBack = (email) => User.updateOne({ email }, { $set: { registrationEmailSentAt: new Date(Date.now() - 10 * 60_000) } });
  /** Registers, opens the emailed link, returns the token. */
  const signUp = async (email, over) => { assert.equal((await register(email, over)).status, 202); const t = sink.tokenFor(email); assert.equal((await verify(t)).status, 200); return t; };

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init();
    mailer.setTransportForTests(sink);
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { sink.clear(); sink.failWith = null; sink.delayMs = 0; });

  describe('the happy path', () => {
    test('register -> cannot log in -> open link -> log in; no step before the login creates a session', async () => {
      const r = await register('happy@x.test');
      assert.equal(r.status, 202); assert.deepEqual(r.setCookie, []); assert.equal(r.body.data, undefined);
      const row = await raw('happy@x.test');
      assert.equal(row.emailVerified, false); assert.equal(row.role, 'customer');

      const early = await loginRaw('happy@x.test');
      assert.equal(early.status, 403); assert.equal(early.cookie, undefined); assert.deepEqual(early.setCookie, []);
      assert.deepEqual(early.body.errors, [{ field: 'code', message: 'EMAIL_NOT_VERIFIED' }]);

      const token = sink.tokenFor('happy@x.test');
      const v = await verify(token);
      assert.equal(v.status, 200); assert.deepEqual(v.setCookie, [], 'opening the link does not log anyone in'); assert.equal(v.body.data, undefined);
      const after = await raw('happy@x.test');
      assert.equal(after.emailVerified, true);
      assert.equal(after.emailVerificationTokenHash, undefined); assert.equal(after.emailVerificationExpires, undefined); assert.equal(after.registrationEmailSentAt, undefined);

      const ok = await loginRaw('happy@x.test');
      assert.equal(ok.status, 200); assert.equal(ok.body.data.user.role, 'customer');
      assert.equal((await call('GET', '/auth/me', { cookie: ok.cookie })).status, 200);
    });

    test('the password chosen at registration is the one that works, and it is stored hashed', async () => {
      await signUp('pw@x.test', { password: 'my-own-password-77' });
      assert.equal((await loginRaw('pw@x.test', 'my-own-password-77')).status, 200);
      assert.equal((await loginRaw('pw@x.test', PW)).status, 401);
      assert.match((await raw('pw@x.test')).password, /^\$2[aby]\$/);
    });

    test('mass assignment: role, isActive, tokenVersion and emailVerified in the body are ignored', async () => {
      await register('mallory@x.test', { role: 'admin', isActive: false, tokenVersion: 99, emailVerified: true });
      const row = await raw('mallory@x.test');
      assert.deepEqual([row.role, row.isActive, row.tokenVersion, row.emailVerified], ['customer', true, 0, false]);
      assert.equal((await loginRaw('mallory@x.test')).status, 403, 'still cannot log in: the client cannot mark itself verified');
    });
  });

  describe('the token', () => {
    test('is random, long, unique, and only its SHA-256 hash is stored', async () => {
      await register('t1@x.test'); await register('t2@x.test');
      const [a, b] = [sink.tokenFor('t1@x.test'), sink.tokenFor('t2@x.test')];
      assert.match(a, /^[A-Za-z0-9_-]{43}$/, '32 random bytes, base64url'); assert.notEqual(a, b);
      const row = await raw('t1@x.test');
      assert.equal(row.emailVerificationTokenHash, sha(a));
      assert.ok(!JSON.stringify(await User.collection.find({ email: 't1@x.test' }).toArray()).includes(a), 'the token itself is nowhere in the database');
    });

    test('expires after 24 hours', async () => {
      await register('exp-life@x.test');
      const ms = (await raw('exp-life@x.test')).emailVerificationExpires.getTime() - Date.now();
      assert.ok(ms > 23.9 * 3_600_000 && ms <= 24 * 3_600_000, `${ms} ms`);
    });

    test('an expired token is refused, and the account stays unable to log in', async () => {
      await register('expired@x.test'); const token = sink.tokenFor('expired@x.test');
      await User.updateOne({ email: 'expired@x.test' }, { $set: { emailVerificationExpires: new Date(Date.now() - 1000) } });
      const r = await verify(token);
      assert.equal(r.status, 400); assert.deepEqual(r.setCookie, []);
      assert.equal((await raw('expired@x.test')).emailVerified, false);
      assert.equal((await loginRaw('expired@x.test')).status, 403);
    });

    test('works once: a second use of the same link is refused, in sequence and at the same instant', async () => {
      await register('once@x.test'); const token = sink.tokenFor('once@x.test');
      assert.equal((await verify(token)).status, 200);
      assert.equal((await verify(token)).status, 400);
      await register('once2@x.test'); const t2 = sink.tokenFor('once2@x.test');
      const statuses = (await Promise.all(Array.from({ length: 6 }, () => verify(t2)))).map((r) => r.status).sort();
      assert.deepEqual(statuses, [200, 400, 400, 400, 400, 400]);
    });

    test('invalid tokens all fail with the same message: random, empty, short, wrong type, operator injection, the stored hash', async () => {
      await register('victim@x.test'); const hash = (await raw('victim@x.test')).emailVerificationTokenHash;
      const attempts = ['x'.repeat(43), '', 'short', 12345, null, { $ne: null }, { $gt: '' }, ['a'.repeat(43)], 'A'.repeat(300), hash];
      const messages = new Set();
      for (const token of attempts) {
        const r = await verify(token);
        assert.equal(r.status, 400, JSON.stringify(token)); assert.deepEqual(r.setCookie, []); messages.add(r.body.message.replace(/ is not valid.*/, ''));
      }
      assert.equal((await raw('victim@x.test')).emailVerified, false, 'none of them confirmed the account');
      const wellFormedUnknown = await verify('z'.repeat(43));
      assert.equal(wellFormedUnknown.body.message, (await verify(sink.tokenFor('victim@x.test') + 'x')).body.message, 'unknown and near-miss tokens read the same');
    });

    test('a link confirms only the account it was sent for', async () => {
      await register('owner-a@x.test'); await register('owner-b@x.test');
      const a = sink.tokenFor('owner-a@x.test');
      assert.equal((await verify(a)).status, 200);
      assert.equal((await raw('owner-a@x.test')).emailVerified, true);
      assert.equal((await raw('owner-b@x.test')).emailVerified, false, 'the other pending account is unchanged');
      assert.equal((await loginRaw('owner-b@x.test')).status, 403);
    });

    test('the token never appears in any API response or in the server log', async (t) => {
      const logged = []; for (const m of ['log', 'error', 'warn', 'info']) t.mock.method(console, m, (...a) => logged.push(a.join(' ')));
      const responses = [await register('quiet@x.test'), await resend('quiet@x.test')];
      await sentBack('quiet@x.test'); responses.push(await resend('quiet@x.test'));
      await until(() => sink.to('quiet@x.test').length >= 2, 'the resent email');
      const token = sink.tokenFor('quiet@x.test');
      responses.push(await verify(token), await verify(token));
      for (const r of responses) assert.ok(!JSON.stringify(r.body).includes(token) && !r.setCookie.join().includes(token));
      assert.ok(!logged.join('\n').includes(token), 'not logged');
    });

    test('an unconfirmed account that is not confirmed in time is removed by the database (TTL index on unconfirmed accounts only)', async () => {
      const idx = (await User.collection.indexes()).find((i) => i.key.emailVerificationExpires === 1);
      assert.ok(idx, 'index exists');
      assert.equal(idx.expireAfterSeconds, 0);
      assert.deepEqual(idx.partialFilterExpression, { emailVerified: false }, 'it can never match a confirmed or older account');
    });
  });

  describe('accounts that existed before verification (no emailVerified value)', () => {
    test('log in exactly as before, with no verification step, and keep working sessions', async () => {
      await User.create({ name: 'Old Timer', email: 'old@x.test', password: PW });
      assert.equal((await User.findOne({ email: 'old@x.test' }).lean()).emailVerified, undefined);
      const r = await loginRaw('old@x.test');
      assert.equal(r.status, 200);
      assert.equal((await call('GET', '/auth/me', { cookie: r.cookie })).status, 200);
      assert.equal((await call('GET', '/auth/session', { cookie: r.cookie })).body.data.user.email, 'old@x.test');
      assert.equal((await call('PATCH', '/auth/me', { cookie: r.cookie, body: { city: 'Cairo' } })).status, 200);
    });
    test('admins created directly (seed / createAdmin style) log in as before', async () => {
      await User.create({ name: 'Admin', email: 'boss@x.test', password: PW, role: 'admin' });
      assert.equal((await call('GET', '/admin/stats', { cookie: await login(call, 'boss@x.test', PW) })).status, 200);
    });
    test('their password reset still works end to end (the completed #15 flow is untouched)', async () => {
      await User.create({ name: 'Resetter', email: 'reset@x.test', password: PW });
      assert.equal((await call('POST', '/auth/forgot-password', { body: { email: 'reset@x.test' } })).status, 200);
      await until(() => sink.last('reset@x.test', /Reset your/), 'the reset email');
      const token = /#token=([A-Za-z0-9_-]+)/.exec(sink.last('reset@x.test', /Reset your/).text)[1];
      assert.equal((await call('POST', '/auth/reset-password', { body: { token, password: 'a-new-password-9' } })).status, 200);
      assert.equal((await loginRaw('reset@x.test', 'a-new-password-9')).status, 200);
    });
    test('registering with their address changes nothing and does not make them re-verify', async () => {
      await User.create({ name: 'Old Two', email: 'old2@x.test', password: PW });
      await register('old2@x.test');
      assert.equal((await User.findOne({ email: 'old2@x.test' }).lean()).emailVerified, undefined);
      assert.equal((await loginRaw('old2@x.test')).status, 200);
    });
  });

  describe('unconfirmed accounts cannot be used', () => {
    test('even a validly signed session cookie for one is refused', async () => {
      await register('forged@x.test'); const user = await User.findOne({ email: 'forged@x.test' });
      const cookie = `vortex_token=${signToken(user)}`;
      assert.equal((await call('GET', '/auth/me', { cookie })).status, 401);
      assert.equal((await call('GET', '/auth/session', { cookie })).body.data.user, null);
      assert.equal((await call('PUT', '/auth/password', { cookie, body: { currentPassword: PW, newPassword: 'whatever-123456' } })).status, 401);
    });
    test('a wrong password for an unconfirmed account is the ordinary 401, so the 403 is only ever shown to someone who knows the password', async () => {
      await register('guess@x.test');
      const wrong = await loginRaw('guess@x.test', 'not-the-password'); const missing = await loginRaw('nobody-here@x.test', 'not-the-password');
      assert.equal(wrong.status, 401); assert.deepEqual(wrong.body, missing.body);
    });
    test('resetting the password of an unconfirmed account does not confirm it', async () => {
      await register('resets@x.test');
      await call('POST', '/auth/forgot-password', { body: { email: 'resets@x.test' } });
      await until(() => sink.last('resets@x.test', /Reset your/), 'the reset email');
      const token = /#token=([A-Za-z0-9_-]+)/.exec(sink.last('resets@x.test', /Reset your/).text)[1];
      assert.equal((await call('POST', '/auth/reset-password', { body: { token, password: 'a-new-password-9' } })).status, 200);
      assert.equal((await loginRaw('resets@x.test', 'a-new-password-9')).status, 403, 'a reset proves nothing about being verified');
    });
  });

  describe('someone registers another person\'s address first (pre-hijacking)', () => {
    test('the real owner registering later takes over the pending account; the stranger\'s password stops working', async () => {
      await register('victim2@x.test', { name: 'Attacker', password: 'attackers-password-1' });
      await sentBack('victim2@x.test');
      await register('victim2@x.test', { name: 'Real Owner', password: 'owners-password-22' });
      assert.equal(await User.countDocuments({ email: 'victim2@x.test' }), 1);
      assert.equal((await verify(sink.tokenFor('victim2@x.test'))).status, 200);
      assert.equal((await loginRaw('victim2@x.test', 'attackers-password-1')).status, 401);
      const ok = await loginRaw('victim2@x.test', 'owners-password-22');
      assert.equal(ok.status, 200); assert.equal(ok.body.data.user.name, 'Real Owner');
    });
    test('the stranger\'s older link stops working once a newer one has been issued', async () => {
      await register('victim3@x.test'); const old = sink.tokenFor('victim3@x.test');
      await sentBack('victim3@x.test'); await register('victim3@x.test');
      assert.equal((await verify(old)).status, 400);
      assert.equal((await verify(sink.tokenFor('victim3@x.test'))).status, 200);
    });
    test('inside the 2 minute cooldown a second registration cannot swap the pending password', async () => {
      await register('victim4@x.test', { password: 'first-password-123' });
      await register('victim4@x.test', { password: 'swapped-password-9' });
      assert.equal(sink.to('victim4@x.test').length, 1);
      assert.equal((await verify(sink.tokenFor('victim4@x.test'))).status, 200);
      assert.equal((await loginRaw('victim4@x.test', 'first-password-123')).status, 200);
      assert.equal((await loginRaw('victim4@x.test', 'swapped-password-9')).status, 401);
    });
  });

  describe('asking for a new link', () => {
    test('the answer is identical for a pending, a confirmed, an older and an unknown address, and only the pending one is emailed', async () => {
      await register('pending@x.test'); sink.clear(); await sentBack('pending@x.test');
      await signUp('done@x.test'); await User.create({ name: 'Old', email: 'older@x.test', password: PW }); sink.clear();
      const answers = [];
      for (const e of ['pending@x.test', 'done@x.test', 'older@x.test', 'ghost@x.test', ' PENDING@X.TEST ']) answers.push(await resend(e));
      for (const r of answers) { assert.equal(r.status, 200); assert.deepEqual(r.body, answers[0].body); assert.deepEqual(r.setCookie, []); }
      await until(() => sink.to('pending@x.test').length >= 1, 'the new link');
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(sink.to('pending@x.test').length, 1, 'the cooldown stops the second pending request');
      for (const e of ['done@x.test', 'older@x.test', 'ghost@x.test']) assert.equal(sink.to(e).length, 0, e);
    });
    test('it answers before touching the account, so the response time says nothing either', async () => {
      await register('slowpoke@x.test'); await sentBack('slowpoke@x.test'); sink.clear(); sink.delayMs = 400;
      const t0 = Date.now(); const known = await resend('slowpoke@x.test'); const knownMs = Date.now() - t0;
      const t1 = Date.now(); const unknown = await resend('who@x.test'); const unknownMs = Date.now() - t1;
      assert.deepEqual([known.status, unknown.status], [200, 200]);
      assert.ok(knownMs < 300 && unknownMs < 300, `answered without waiting for mail (${knownMs} / ${unknownMs} ms)`);
      await until(() => sink.to('slowpoke@x.test').length === 1, 'the delayed email');
    });
    test('the new link replaces the old one; the old one stops working and the new one works', async () => {
      await register('swap@x.test'); const old = sink.tokenFor('swap@x.test'); await sentBack('swap@x.test');
      await resend('swap@x.test'); await until(() => sink.to('swap@x.test').length === 2, 'the second email');
      const fresh = sink.tokenFor('swap@x.test'); assert.notEqual(fresh, old);
      assert.equal((await verify(old)).status, 400);
      assert.equal((await verify(fresh)).status, 200);
    });
    test('email not configured: 503 with a fixed message for every address', async () => {
      mailer.setTransportForTests(null);
      try {
        const a = await resend('pending@x.test'); const b = await resend('ghost@x.test');
        assert.deepEqual([a.status, b.status], [503, 503]); assert.deepEqual(a.body, b.body);
      } finally { mailer.setTransportForTests(sink); }
    });
    test('a failed send re-opens the window, so the customer can try again at once', async () => {
      await register('retry@x.test'); await sentBack('retry@x.test'); sink.clear(); sink.failWith = 'ECONNECTION';
      assert.equal((await resend('retry@x.test')).status, 200);
      await until(async () => (await raw('retry@x.test')).registrationEmailSentAt === undefined, 'the window to re-open');
      sink.failWith = null; assert.equal((await resend('retry@x.test')).status, 200);
      await until(() => sink.to('retry@x.test').length === 1, 'the email');
    });
    test('it never makes a confirmed account unconfirmed, or touches its password', async () => {
      await signUp('stable@x.test'); const before = await raw('stable@x.test');
      await resend('stable@x.test'); await new Promise((r) => setTimeout(r, 150));
      const after = await raw('stable@x.test');
      assert.deepEqual([after.emailVerified, after.password, after.emailVerificationTokenHash], [true, before.password, undefined]);
      assert.equal((await loginRaw('stable@x.test')).status, 200);
    });
    test('input is validated the same way for everyone', async () => {
      for (const body of [{}, { email: 5 }, { email: 'nope' }, { email: { $ne: 1 } }]) assert.equal((await call('POST', '/auth/resend-verification', { body })).status, 400, JSON.stringify(body));
    });
  });

  test('user JSON never exposes verification fields', async () => {
    await signUp('json@x.test'); const user = await User.findOne({ email: 'json@x.test' }).select('+emailVerificationTokenHash +emailVerificationExpires +registrationEmailSentAt');
    for (const k of ['emailVerificationTokenHash', 'emailVerificationExpires', 'registrationEmailSentAt', 'password', 'tokenVersion']) assert.ok(!(k in user.toJSON()), k);
    const me = await call('GET', '/auth/me', { cookie: (await loginRaw('json@x.test')).cookie });
    assert.ok(!/Verif|registrationEmail/i.test(JSON.stringify(me.body)));
  });
});
