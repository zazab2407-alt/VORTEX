// Issue #13: registration must not reveal whether an email address already has an account.
// Disposable database only (vortex_test_regenum). Mail goes to an in-memory sink.
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { testUri, makeCall } from './helpers.mjs';
import { createMailSink } from './mailSink.mjs';

const uri = testUri('regenum');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');

describe('Registration does not describe existing accounts (#13)', { skip }, () => {
  let server, call;
  const sink = createMailSink();
  const password = 'password-12345';
  const register = (email, over = {}) => call('POST', '/auth/register', { body: { name: 'Someone Else', email, password: 'another-pass-99', ...over } });
  const setSentAtBack = (email) => User.updateOne({ email }, { $set: { registrationEmailSentAt: new Date(Date.now() - 10 * 60_000) } });

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init();
    mailer.setTransportForTests(sink);
    await User.create({ name: 'Active Customer', email: 'active@x.test', password });
    await User.create({ name: 'Blocked Customer', email: 'blocked@x.test', password, isActive: false });
    await User.create({ name: 'Store Admin', email: 'admin@x.test', password, role: 'admin' });
    await User.create({ name: 'Confirmed Customer', email: 'confirmed@x.test', password, emailVerified: true });
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(async () => { sink.clear(); sink.failWith = null; sink.delayMs = 0; await User.updateMany({}, { $set: { registrationEmailSentAt: null } }); }); // each test starts outside the two-minute window: the cooldown is tested on its own

  test('a new address and every kind of existing address get the identical answer, with no session', async () => {
    await User.create({ name: 'Waiting', email: 'waiting@x.test', password, emailVerified: false, emailVerificationTokenHash: 'a'.repeat(64), emailVerificationExpires: new Date(Date.now() + 3_600_000) });
    const addresses = ['brand-new@x.test', 'active@x.test', 'blocked@x.test', 'admin@x.test', 'confirmed@x.test', 'waiting@x.test', '  ACTIVE@X.TEST  '];
    const results = [];
    for (const email of addresses) results.push(await register(email));
    for (const [i, r] of results.entries()) {
      assert.equal(r.status, 202, addresses[i]);
      assert.deepEqual(r.body, results[0].body, `${addresses[i]} must look exactly like a new address`);
      assert.deepEqual(r.setCookie, [], `${addresses[i]}: no cookie`);
    }
    assert.deepEqual(Object.keys(results[0].body).sort(), ['message', 'success'], 'no user, no data, nothing that identifies an account');
    assert.deepEqual([...results[0].headers.keys()].filter((h) => /set-cookie|location/.test(h)), []);
  });

  test('both kinds of address cause exactly one email, and an existing account gets a notice with no token', async () => {
    await setSentAtBack('active@x.test'); // the first test already emailed this address; outside the two-minute window it is emailed again
    await register('another-new@x.test'); await register('active@x.test');
    assert.equal(sink.to('another-new@x.test').length, 1);
    assert.equal(sink.to('active@x.test').length, 1);
    assert.match(sink.to('another-new@x.test')[0].subject, /^Confirm your/);
    const notice = sink.to('active@x.test')[0];
    assert.match(notice.subject, /already have/i);
    assert.ok(!/token/i.test(notice.text + notice.html), 'the notice carries no secret');
    assert.equal(sink.tokenFor('active@x.test'), null);
    assert.ok(sink.tokenFor('another-new@x.test'));
  });

  test('a refused registration leaves the existing account untouched and still able to log in', async () => {
    const read = () => User.findOne({ email: 'active@x.test' }).select('+password').lean();
    const before = await read();
    await register('active@x.test', { name: 'Intruder', password: 'intruder-pass-1' });
    const after = await read();
    assert.equal(after.name, before.name); assert.equal(after.password, before.password); assert.equal(after.role, before.role); assert.equal(after.tokenVersion, before.tokenVersion);
    assert.equal((await call('POST', '/auth/login', { body: { email: 'active@x.test', password } })).status, 200);
    assert.equal((await call('POST', '/auth/login', { body: { email: 'active@x.test', password: 'intruder-pass-1' } })).status, 401);
    assert.equal(await User.countDocuments({ email: 'active@x.test' }), 1);
  });

  test('timing: a new and an existing address both pay for exactly one password hash and one email send', async () => {
    const hash = mock.method(bcrypt, 'hash');
    const send = mock.method(sink, 'sendMail');
    try {
      assert.equal((await register('timing-new@x.test')).status, 202);
      assert.deepEqual([hash.mock.callCount(), send.mock.callCount()], [1, 1]);
      assert.equal((await register('confirmed@x.test')).status, 202);
      assert.deepEqual([hash.mock.callCount(), send.mock.callCount()], [2, 2]);
    } finally { hash.mock.restore(); send.mock.restore(); }
  });

  test('timing: the response waits for the email in BOTH cases, so a slow mail server cannot tell them apart', async () => {
    sink.delayMs = 300;
    const timed = async (email) => { const t = Date.now(); const r = await register(email); return { status: r.status, ms: Date.now() - t }; };
    // An address emailed in the last two minutes is not emailed again (by design), which would make its answer fast. So the
    // "existing" account here is one that has never been emailed.
    await User.create({ name: 'Known Person', email: 'slow-known@x.test', password: 'known-pass-99', emailVerified: true });
    const fresh = await timed('slow-new@x.test'); const known = await timed('slow-known@x.test');
    assert.deepEqual([fresh.status, known.status], [202, 202]);
    assert.ok(fresh.ms >= 280 && known.ms >= 280, `both wait for the send (new ${fresh.ms} ms, existing ${known.ms} ms)`);
  });

  test('an address that was emailed moments ago is not emailed again, for new and existing accounts alike', async () => {
    await register('burst-new@x.test'); await register('burst-new@x.test'); await register('burst-new@x.test');
    assert.equal(sink.to('burst-new@x.test').length, 1, 'one email per address per two minutes');
    await register('active@x.test'); const a = await register('active@x.test');
    assert.equal(sink.to('active@x.test').length, 1);
    assert.equal(a.status, 202); assert.deepEqual(a.body, (await register('burst-new@x.test')).body);
    await setSentAtBack('active@x.test');
    await register('active@x.test');
    assert.equal(sink.to('active@x.test').length, 2, 'after the cooldown it may be emailed again');
  });

  test('simultaneous sign-ups for one new address create exactly one account and send exactly one email', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => register('race@x.test')));
    assert.ok(results.every((r) => r.status === 202), JSON.stringify(results.map((r) => r.status)));
    assert.ok(results.every((r) => JSON.stringify(r.body) === JSON.stringify(results[0].body)));
    assert.equal(await User.countDocuments({ email: 'race@x.test' }), 1);
    assert.equal(sink.to('race@x.test').length, 1);
  });

  test('a case or whitespace variant of an existing address cannot create a second account', async () => {
    for (const v of ['ACTIVE@x.test', ' Active@X.test ']) await register(v);
    assert.equal(await User.countDocuments({ email: /^active@x\.test$/i }), 1);
  });

  describe('when the email service is not working, new and existing addresses still look the same', () => {
    test('email not configured: 503 with one fixed message for any address, and nothing is created or changed', async () => {
      mailer.setTransportForTests(null);
      try {
        const before = await User.countDocuments();
        const results = [await register('nobody-yet@x.test'), await register('active@x.test'), await register('waiting@x.test')];
        for (const r of results) { assert.equal(r.status, 503); assert.deepEqual(r.body, results[0].body); assert.deepEqual(r.setCookie, []); }
        assert.equal(await User.countDocuments(), before);
        assert.equal(await User.exists({ email: 'nobody-yet@x.test' }), null, 'no account that could skip verification');
      } finally { mailer.setTransportForTests(sink); }
    });

    test('email sending fails: the same 503 for a new and an existing address, and the new account is removed again', async () => {
      sink.failWith = 'ECONNECTION';
      const results = [await register('fails-new@x.test'), await register('confirmed@x.test'), await register('fails-new@x.test'), await register('confirmed@x.test')];
      for (const r of results) { assert.equal(r.status, 503); assert.deepEqual(r.body, results[0].body); assert.deepEqual(r.setCookie, []); }
      assert.equal(await User.exists({ email: 'fails-new@x.test' }), null, 'a failed send leaves nothing behind');
      const kept = await User.findOne({ email: 'confirmed@x.test' }).select('+registrationEmailSentAt');
      assert.ok(kept && kept.registrationEmailSentAt === undefined, 'the existing account is intact and not left in a cooldown, so a retry behaves like the first try');
      sink.failWith = null;
      assert.equal((await register('fails-new@x.test')).status, 202, 'once email works again, registration works');
    });

    test('email sending fails for a still-unconfirmed address: the pending account is removed, not left to be confirmed by an old link', async () => {
      assert.equal((await register('pending-fail@x.test')).status, 202);
      const oldToken = sink.tokenFor('pending-fail@x.test');
      await setSentAtBack('pending-fail@x.test');
      sink.failWith = 'ECONNECTION';
      assert.equal((await register('pending-fail@x.test')).status, 503);
      sink.failWith = null;
      assert.equal(await User.exists({ email: 'pending-fail@x.test' }), null);
      assert.equal((await call('POST', '/auth/verify-email', { body: { token: oldToken } })).status, 400, 'the old link no longer confirms anything');
    });
  });

  test('malformed input is refused the same way for every address (it never depends on an account)', async () => {
    for (const email of ['active@x.test"', 'a b@x.test', '<x>@x.test', 'active@x', '']) {
      const r = await register(email); assert.equal(r.status, 400, email); assert.match(r.body.message, /email/i);
    }
    assert.equal(sink.sent.length, 0);
  });
});
