// Registration with an emailed 6-digit code. Disposable database only (vortex_test_regotp); mail goes to an in-memory sink.
// Replaces the tests of the retired verification-link flow (emailVerification / registrationEnumeration).
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import bcrypt from 'bcryptjs';
import { testUri, makeCall, login } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('regotp');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User, PendingRegistration } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');
const otp = await import('../src/services/registrationOtp.js');
const { signToken } = await import('../src/utils/tokens.js');

const sha = (t) => createHash('sha256').update(t).digest('hex');
/** Makes crypto.randomInt return `n` until the returned function is called (test only: production code is never changed). */
const forceRandom = (n) => {
  const m = mock.method(crypto, 'randomInt', () => n);
  syncBuiltinESMExports();
  return () => { m.mock.restore(); syncBuiltinESMExports(); };
};

describe('Registration with an emailed 6-digit code', { skip }, () => {
  let server, call;
  const sink = createMailSink();
  const PW = 'password-12345';
  const register = (email, over = {}) => call('POST', '/auth/register', { body: { name: 'New Customer', email, password: PW, ...over } });
  const verify = (email, code, password = PW) => call('POST', '/auth/register/verify', { body: { email, otp: code, password } });
  const resend = (email) => call('POST', '/auth/register/resend', { body: { email } });
  const loginRaw = (email, password = PW) => call('POST', '/auth/login', { body: { email, password } });
  const pendingRow = (email) => PendingRegistration.findOne({ email }).select('+otpHash +passwordHash').lean();
  /** Lets the per-address cooldown pass without waiting 60 seconds. */
  const cooldownOver = (email) => PendingRegistration.updateOne({ email }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  const userSentBack = (email) => User.updateOne({ email }, { $set: { registrationEmailSentAt: new Date(Date.now() - 61 * 60_000) } }); // an account notice is repeated only after an hour
  const wrongCode = (code) => (code === '000000' ? '000001' : '000000');
  const anon = (r) => ({ ...r.body, data: { ...r.body.data, email: null } }); // the response echoes the address; everything else must be identical
  /** Registers and verifies. Returns the code that was used. */
  const signUp = async (email, over) => { assert.equal((await register(email, over)).status, 202); const c = sink.otpFor(email); assert.equal((await verify(email, c, over?.password ?? PW)).status, 201); return c; };

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init(); await PendingRegistration.init();
    mailer.setTransportForTests(sink);
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { sink.clear(); sink.failWith = null; sink.delayMs = 0; });

  describe('the happy path', () => {
    test('register -> code emailed -> verify -> the account exists -> log in. No step before the login creates a session', async () => {
      const r = await register('happy@x.test');
      assert.equal(r.status, 202); assert.deepEqual(r.setCookie, []);
      assert.deepEqual(r.body.data, { email: 'happy@x.test', codeLength: 6, expiresInSeconds: 600, resendInSeconds: 60 });
      assert.equal(await User.countDocuments({ email: 'happy@x.test' }), 0, 'NO account exists before the code is verified');
      assert.equal(await PendingRegistration.countDocuments({ email: 'happy@x.test' }), 1);
      assert.equal((await loginRaw('happy@x.test')).status, 401, 'nothing can log in yet');

      const code = sink.otpFor('happy@x.test');
      assert.match(code, /^\d{6}$/);
      const v = await verify('happy@x.test', code);
      assert.equal(v.status, 201); assert.deepEqual(v.setCookie, [], 'verifying does not log anyone in'); assert.deepEqual(Object.keys(v.body.data), ['email']);
      const user = await User.findOne({ email: 'happy@x.test' }).select('+password').lean();
      assert.deepEqual([user.name, user.role, user.emailVerified, user.isActive], ['New Customer', 'customer', true, true]);
      assert.equal(await PendingRegistration.countDocuments({ email: 'happy@x.test' }), 0, 'the pending sign-up is consumed');

      const ok = await loginRaw('happy@x.test');
      assert.equal(ok.status, 200); assert.equal(ok.body.data.user.role, 'customer');
      assert.equal((await call('GET', '/auth/me', { cookie: ok.cookie })).status, 200);
    });

    test('the password chosen at registration is the one that works, and it is hashed exactly once', async () => {
      await signUp('pw@x.test', { password: 'my-own-password-77' });
      assert.equal((await loginRaw('pw@x.test', 'my-own-password-77')).status, 200);
      assert.equal((await loginRaw('pw@x.test', PW)).status, 401);
      const stored = (await User.findOne({ email: 'pw@x.test' }).select('+password').lean()).password;
      assert.match(stored, /^\$2[aby]\$/);
      assert.equal(await bcrypt.compare('my-own-password-77', stored), true, 'a double hash would make this false');
    });

    test('address case and spaces are normalised, for registering and for verifying', async () => {
      assert.equal((await register('  Mixed.Case@X.Test ')).status, 202);
      const code = sink.otpFor('mixed.case@x.test');
      assert.equal((await verify(' MIXED.case@x.test ', code)).status, 201);
      assert.equal(await User.countDocuments({ email: 'mixed.case@x.test' }), 1);
    });

    test('mass assignment: role, isActive, tokenVersion and emailVerified in the body are ignored', async () => {
      await signUp('mallory@x.test', { role: 'admin', isActive: false, tokenVersion: 99, emailVerified: false });
      const row = await User.findOne({ email: 'mallory@x.test' }).lean();
      assert.deepEqual([row.role, row.isActive, row.tokenVersion, row.emailVerified], ['customer', true, 0, true]);
      assert.equal((await loginRaw('mallory@x.test')).status, 200);
    });
  });

  describe('the code', () => {
    test('has 6 digits, is random, and only a keyed hash is stored (never the code, never its plain SHA-256)', async () => {
      await register('t1@x.test'); await register('t2@x.test');
      const [a, b] = [sink.otpFor('t1@x.test'), sink.otpFor('t2@x.test')];
      assert.match(a, /^\d{6}$/); assert.match(b, /^\d{6}$/);
      const row = await pendingRow('t1@x.test');
      assert.equal(row.otpHash, otp.hashOtp('t1@x.test', a));
      assert.notEqual(row.otpHash, sha(a), 'not an unkeyed hash that could be reversed by trying a million numbers');
      assert.notEqual(row.otpHash, otp.hashOtp('t2@x.test', a), 'bound to the address');
      for (const [k, v] of Object.entries(row)) assert.notEqual(String(v), a, `field ${k} must not hold the code`);
      assert.match(row.passwordHash, /^\$2[aby]\$/, 'the password is stored only as a bcrypt hash');
      assert.ok(!JSON.stringify(row).includes(PW), 'the plain password is nowhere in the row');
    });

    test('codes come from a uniform CSPRNG: leading zeros survive and many codes are not all alike', async () => {
      assert.equal(otp.OTP_LENGTH, 6);
      const src = (await import('node:fs')).readFileSync(new URL('../src/services/registrationOtp.js', import.meta.url), 'utf8');
      assert.match(src, /randomInt\(0, 10 \*\* OTP_LENGTH\)\)\.padStart\(OTP_LENGTH, '0'\)/);
      assert.doesNotMatch(src, /Math\.random/);
      const seen = new Set();
      for (let i = 0; i < 12; i++) { await PendingRegistration.deleteMany({}); await register(`rand${i}@x.test`); seen.add(sink.otpFor(`rand${i}@x.test`)); }
      assert.ok(seen.size >= 10, `12 codes gave ${seen.size} different ones`);
    });

    test('expires after 10 minutes', async () => {
      await register('life@x.test');
      const ms = (await pendingRow('life@x.test')).otpExpiresAt.getTime() - Date.now();
      assert.ok(ms > 9.9 * 60_000 && ms <= 10 * 60_000, `${ms} ms`);
    });

    test('an expired code is refused, no account is created, and a fresh code still works', async () => {
      await register('expired@x.test'); const code = sink.otpFor('expired@x.test');
      await PendingRegistration.updateOne({ email: 'expired@x.test' }, { $set: { otpExpiresAt: new Date(Date.now() - 1000) } });
      const r = await verify('expired@x.test', code);
      assert.equal(r.status, 400); assert.deepEqual(r.setCookie, []);
      assert.equal(await User.countDocuments({ email: 'expired@x.test' }), 0);
      await cooldownOver('expired@x.test'); await resend('expired@x.test'); await until(() => sink.to('expired@x.test').length === 2, 'the new code');
      assert.equal((await verify('expired@x.test', sink.otpFor('expired@x.test'))).status, 201);
    });

    test('works once: a second use is refused, in sequence and at the same instant', async () => {
      await register('once@x.test'); const code = sink.otpFor('once@x.test');
      assert.equal((await verify('once@x.test', code)).status, 201);
      assert.equal((await verify('once@x.test', code)).status, 400, 'a used code is dead');
      assert.equal(await User.countDocuments({ email: 'once@x.test' }), 1);

      await register('once2@x.test'); const c2 = sink.otpFor('once2@x.test');
      const statuses = (await Promise.all(Array.from({ length: 6 }, () => verify('once2@x.test', c2)))).map((r) => r.status).sort();
      assert.deepEqual(statuses, [201, 400, 400, 400, 400, 400]);
      assert.equal(await User.countDocuments({ email: 'once2@x.test' }), 1, 'parallel requests never make two accounts');
    });

    test('a code belongs to one address: it cannot verify another pending sign-up', async () => {
      await register('owner-a@x.test'); await register('owner-b@x.test');
      const a = sink.otpFor('owner-a@x.test');
      assert.equal((await verify('owner-b@x.test', a)).status, 400);
      assert.equal(await User.countDocuments({ email: 'owner-b@x.test' }), 0);
      assert.equal((await verify('owner-a@x.test', a)).status, 201);
      assert.equal(await User.countDocuments({ email: 'owner-b@x.test' }), 0);
    });

    test('malformed codes are refused before the database and do not use up attempts', async () => {
      await register('shape@x.test'); const code = sink.otpFor('shape@x.test');
      for (const bad of ['', '12345', '1234567', 'abcdef', '12 456', '１２３４５６', 123456, null, { $ne: 1 }, ['123456'], ' 123456']) {
        const r = await verify('shape@x.test', bad); assert.equal(r.status, 400, JSON.stringify(bad));
      }
      assert.equal((await pendingRow('shape@x.test')).attempts, 0);
      assert.equal((await verify('shape@x.test', code)).status, 201);
    });
  });

  describe('wrong codes and the attempt limit', () => {
    test('a wrong code is refused with the same answer as an unknown address, and counts as an attempt', async () => {
      await register('guess@x.test'); const code = sink.otpFor('guess@x.test');
      const wrong = await verify('guess@x.test', wrongCode(code)); const unknown = await verify('nobody@x.test', '123456');
      assert.equal(wrong.status, 400); assert.deepEqual(wrong.body, unknown.body); assert.deepEqual(wrong.setCookie, []);
      assert.deepEqual(wrong.body.errors, [{ field: 'code', message: 'OTP_INVALID' }]);
      assert.equal((await pendingRow('guess@x.test')).attempts, 1);
      assert.equal(await User.countDocuments({ email: 'guess@x.test' }), 0);
      assert.equal((await verify('guess@x.test', code)).status, 201, 'the right code still works while attempts remain');
    });

    test('5 wrong guesses lock the code: even the CORRECT code is then refused', async () => {
      assert.equal(otp.OTP_MAX_ATTEMPTS, 5);
      await register('locked@x.test'); const code = sink.otpFor('locked@x.test');
      for (let i = 0; i < 5; i++) assert.equal((await verify('locked@x.test', wrongCode(code))).status, 400);
      const r = await verify('locked@x.test', code);
      assert.equal(r.status, 400); assert.equal(await User.countDocuments({ email: 'locked@x.test' }), 0);
      assert.equal((await pendingRow('locked@x.test')).attempts, 5, 'refused requests do not keep counting');
    });

    test('4 wrong guesses followed by the right code succeed (the limit is 5 guesses per code)', async () => {
      await register('almost@x.test'); const code = sink.otpFor('almost@x.test');
      for (let i = 0; i < 4; i++) await verify('almost@x.test', wrongCode(code));
      assert.equal((await verify('almost@x.test', code)).status, 201);
    });

    test('guesses made at the same instant cannot exceed the limit', async () => {
      await register('burst@x.test'); const code = sink.otpFor('burst@x.test');
      // 20 parallel WRONG guesses: at most 5 are evaluated, the rest never reach the comparison
      await Promise.all(Array.from({ length: 20 }, () => verify('burst@x.test', wrongCode(code))));
      assert.equal((await pendingRow('burst@x.test')).attempts, 5);
      assert.equal((await verify('burst@x.test', code)).status, 400, 'locked');
    });

    test('a new code unlocks the sign-up and invalidates the old one', async () => {
      await register('unlock@x.test'); const old = sink.otpFor('unlock@x.test');
      for (let i = 0; i < 5; i++) await verify('unlock@x.test', wrongCode(old));
      await cooldownOver('unlock@x.test'); await resend('unlock@x.test'); await until(() => sink.to('unlock@x.test').length === 2, 'the new code');
      const fresh = sink.otpFor('unlock@x.test');
      assert.equal((await pendingRow('unlock@x.test')).attempts, 0);
      if (fresh !== old) assert.equal((await verify('unlock@x.test', old)).status, 400);
      assert.equal((await verify('unlock@x.test', fresh)).status, 201);
    });
  });

  describe('resend and the 60 second cooldown', () => {
    test('a second email is not sent inside the cooldown, but the answer is the same', async () => {
      assert.equal(otp.OTP_RESEND_SECONDS, 60);
      const first = await register('cool@x.test'); const early = await resend('cool@x.test'); const again = await register('cool@x.test');
      assert.deepEqual([early.status, again.status], [202, 202]);
      assert.deepEqual(early.body.data, { email: 'cool@x.test', resendInSeconds: 60, expiresInSeconds: 600 });
      assert.deepEqual(anon(again), anon(first));
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(sink.to('cool@x.test').length, 1, 'one email per address per 60 seconds, however it is asked for');
      const ms = (await pendingRow('cool@x.test')).resendAvailableAt.getTime() - Date.now();
      assert.ok(ms > 55_000 && ms <= 60_000, `${ms} ms`);
    });

    test('after the cooldown a new code is sent, the OLD one stops working at once and the NEW one works', async () => {
      await register('swap@x.test'); const old = sink.otpFor('swap@x.test');
      await cooldownOver('swap@x.test');
      assert.equal((await resend('swap@x.test')).status, 202);
      await until(() => sink.to('swap@x.test').length === 2, 'the second email');
      const fresh = sink.otpFor('swap@x.test');
      assert.equal((await pendingRow('swap@x.test')).otpHash, otp.hashOtp('swap@x.test', fresh));
      if (fresh !== old) assert.equal((await verify('swap@x.test', old)).status, 400, 'the previous code is invalidated');
      assert.equal((await verify('swap@x.test', fresh)).status, 201);
    });

    test('the answer is identical for a pending, a verified, an older and an unknown address, and only the pending one is emailed', async () => {
      await register('pending@x.test'); await cooldownOver('pending@x.test');
      await signUp('done@x.test'); await User.create({ name: 'Old', email: 'older@x.test', password: PW }); sink.clear();
      const answers = [];
      for (const e of ['pending@x.test', 'done@x.test', 'older@x.test', 'ghost@x.test', ' PENDING@X.TEST ']) answers.push(await resend(e));
      for (const [i, r] of answers.entries()) { assert.equal(r.status, 202); assert.deepEqual(r.setCookie, []); if (i < 4) assert.deepEqual(anon(r), anon(answers[0])); }
      await until(() => sink.to('pending@x.test').length >= 1, 'the new code');
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(sink.to('pending@x.test').length, 1, 'the cooldown stops the second request');
      for (const e of ['done@x.test', 'older@x.test', 'ghost@x.test']) assert.equal(sink.to(e).length, 0, e);
    });

    test('it answers before touching the sign-up, so the response time says nothing either', async () => {
      await register('slowpoke@x.test'); await cooldownOver('slowpoke@x.test'); sink.clear(); sink.delayMs = 400;
      const t0 = Date.now(); const known = await resend('slowpoke@x.test'); const knownMs = Date.now() - t0;
      const t1 = Date.now(); const unknown = await resend('who@x.test'); const unknownMs = Date.now() - t1;
      assert.deepEqual([known.status, unknown.status], [202, 202]);
      assert.ok(knownMs < 300 && unknownMs < 300, `answered without waiting for mail (${knownMs} / ${unknownMs} ms)`);
      await until(() => sink.to('slowpoke@x.test').length === 1, 'the delayed email');
    });

    test('simultaneous resend requests send exactly one code', async () => {
      await register('twice@x.test'); await cooldownOver('twice@x.test'); sink.clear();
      await Promise.all(Array.from({ length: 6 }, () => resend('twice@x.test')));
      await until(() => sink.to('twice@x.test').length >= 1, 'the code');
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(sink.to('twice@x.test').length, 1);
    });

    test('a failed send re-opens the window, so the customer can ask again at once', async () => {
      await register('retry@x.test'); await cooldownOver('retry@x.test'); sink.clear(); sink.failWith = 'ECONNECTION';
      assert.equal((await resend('retry@x.test')).status, 202);
      await until(async () => (await pendingRow('retry@x.test')).resendAvailableAt.getTime() <= Date.now(), 'the window to re-open');
      sink.failWith = null; assert.equal((await resend('retry@x.test')).status, 202);
      await until(() => sink.to('retry@x.test').length === 1, 'the email');
      assert.equal((await verify('retry@x.test', sink.otpFor('retry@x.test'))).status, 201);
    });

    test('email not configured: 503 with a fixed message for every address', async () => {
      mailer.setTransportForTests(null);
      try {
        const a = await resend('pending@x.test'); const b = await resend('ghost@x.test');
        assert.deepEqual([a.status, b.status], [503, 503]); assert.deepEqual(a.body, b.body);
      } finally { mailer.setTransportForTests(sink); }
    });

    test('it never makes a verified account pending, or touches its password', async () => {
      await signUp('stable@x.test'); const before = await User.findOne({ email: 'stable@x.test' }).select('+password').lean();
      await resend('stable@x.test'); await new Promise((r) => setTimeout(r, 150));
      const after = await User.findOne({ email: 'stable@x.test' }).select('+password').lean();
      assert.deepEqual([after.emailVerified, after.password], [true, before.password]);
      assert.equal(await PendingRegistration.countDocuments({ email: 'stable@x.test' }), 0);
    });

    test('input is validated the same way for everyone', async () => {
      for (const body of [{}, { email: 5 }, { email: 'nope' }, { email: { $ne: 1 } }]) assert.equal((await call('POST', '/auth/register/resend', { body })).status, 400, JSON.stringify(body));
      for (const body of [{}, { email: 'a@x.test' }, { otp: '123456' }, { email: { $ne: 1 }, otp: '123456', password: PW }, { email: 'a@x.test', otp: '123456' }, { email: 'a@x.test', otp: '123456', password: '' }, { email: 'a@x.test', otp: '123456', password: { $ne: 1 } }, { email: 'a@x.test', otp: '123456', password: 'x'.repeat(201) }]) assert.equal((await call('POST', '/auth/register/verify', { body })).status, 400, JSON.stringify(body));
    });
  });

  describe('pre-hijacking: a stranger cannot make the real owner inherit a password', () => {
    const ATTACKER = 'attackers-password-1'; const OWNER = 'owners-own-password-22';

    test('the stranger registers first; the owner registers inside the cooldown and uses the emailed code: the stranger\'s password is NOT inherited', async () => {
      await register('prey@x.test', { name: 'Attacker', password: ATTACKER });
      await register('prey@x.test', { name: 'Real Owner', password: OWNER }); // ignored inside the cooldown: no second email
      assert.equal(sink.to('prey@x.test').length, 1);
      const code = sink.otpFor('prey@x.test'); // the owner reads the only code that exists
      const asOwner = await verify('prey@x.test', code, OWNER);
      assert.equal(asOwner.status, 400, 'the owner typed a different password than the pending one, so nothing is created');
      assert.equal(await User.countDocuments({ email: 'prey@x.test' }), 0, 'NO account with the stranger\'s password was created for the owner');
      assert.equal((await loginRaw('prey@x.test', ATTACKER)).status, 401);
      assert.equal((await loginRaw('prey@x.test', OWNER)).status, 401);
    });

    test('the stranger cannot finish their own sign-up: the code only goes to the owner\'s mailbox', async () => {
      await register('prey2@x.test', { password: ATTACKER });
      for (const guess of ['000000', '123456']) if (guess !== sink.otpFor('prey2@x.test')) assert.equal((await verify('prey2@x.test', guess, ATTACKER)).status, 400);
      assert.equal(await User.countDocuments({ email: 'prey2@x.test' }), 0);
    });

    test('the right code with the wrong password is refused, counts as an attempt, and leaves the sign-up intact for the right password', async () => {
      await register('mixed@x.test', { password: OWNER }); const code = sink.otpFor('mixed@x.test');
      const wrong = await verify('mixed@x.test', code, ATTACKER); const unknown = await verify('nobody-here@x.test', code, ATTACKER);
      assert.equal(wrong.status, 400); assert.deepEqual(wrong.body, unknown.body, 'the answer does not say which half was wrong, or whether a sign-up exists');
      assert.equal((await pendingRow('mixed@x.test')).attempts, 1);
      assert.equal(await User.countDocuments({ email: 'mixed@x.test' }), 0);
      assert.equal((await verify('mixed@x.test', code, OWNER)).status, 201);
      assert.equal((await loginRaw('mixed@x.test', OWNER)).status, 200);
    });

    test('guessing the password together with the code is limited by the same 5 attempts', async () => {
      await register('brute@x.test', { password: OWNER }); const code = sink.otpFor('brute@x.test');
      for (let i = 0; i < 5; i++) assert.equal((await verify('brute@x.test', code, `wrong-password-${i}`)).status, 400);
      assert.equal((await verify('brute@x.test', code, OWNER)).status, 400, 'locked, even with everything right');
      assert.equal(await User.countDocuments({ email: 'brute@x.test' }), 0);
    });

    test('after the cooldown the owner registers again: the sign-up is replaced, the stranger\'s password and old code are dead, and the owner\'s account works', async () => {
      await register('recover@x.test', { name: 'Attacker', password: ATTACKER }); const strangerCode = sink.otpFor('recover@x.test');
      await cooldownOver('recover@x.test');
      await register('recover@x.test', { name: 'Real Owner', password: OWNER });
      assert.equal(await PendingRegistration.countDocuments({ email: 'recover@x.test' }), 1);
      const ownerCode = sink.otpFor('recover@x.test');
      if (ownerCode !== strangerCode) assert.equal((await verify('recover@x.test', strangerCode, ATTACKER)).status, 400, 'the old proof no longer works');
      assert.equal((await verify('recover@x.test', ownerCode, ATTACKER)).status, 400, 'the stranger\'s password is gone from the sign-up');
      assert.equal((await verify('recover@x.test', ownerCode, OWNER)).status, 201);
      const ok = await loginRaw('recover@x.test', OWNER);
      assert.equal(ok.status, 200); assert.equal(ok.body.data.user.name, 'Real Owner');
      assert.equal((await loginRaw('recover@x.test', ATTACKER)).status, 401);
    });

    test('a resend never changes the pending password, so it cannot be used to swap one in', async () => {
      await register('resent@x.test', { password: OWNER }); await cooldownOver('resent@x.test');
      const before = (await pendingRow('resent@x.test')).passwordHash;
      await resend('resent@x.test'); await until(() => sink.to('resent@x.test').length === 2, 'the new code');
      assert.equal((await pendingRow('resent@x.test')).passwordHash, before);
      assert.equal((await verify('resent@x.test', sink.otpFor('resent@x.test'), ATTACKER)).status, 400);
      assert.equal((await verify('resent@x.test', sink.otpFor('resent@x.test'), OWNER)).status, 201);
    });

    test('simultaneous registrations with different passwords leave ONE sign-up; only the password that is stored can ever finish it', async () => {
      const passwords = Array.from({ length: 6 }, (_, i) => `racing-password-${i}${i}${i}`);
      const results = await Promise.all(passwords.map((password) => register('racer@x.test', { password })));
      assert.ok(results.every((r) => r.status === 202));
      assert.equal(await PendingRegistration.countDocuments({ email: 'racer@x.test' }), 1);
      assert.equal(sink.to('racer@x.test').length, 1);
      const code = sink.otpFor('racer@x.test');
      const stored = (await pendingRow('racer@x.test')).passwordHash;
      const winners = [];
      for (const p of passwords) if (await bcrypt.compare(p, stored)) winners.push(p);
      assert.equal(winners.length, 1, 'exactly one of the submitted passwords is the pending one');
      const losers = passwords.filter((p) => p !== winners[0]).slice(0, 3);
      for (const p of losers) assert.equal((await verify('racer@x.test', code, p)).status, 400, p);
      assert.equal((await verify('racer@x.test', code, winners[0])).status, 201);
      assert.equal(await User.countDocuments({ email: 'racer@x.test' }), 1);
      assert.equal((await loginRaw('racer@x.test', winners[0])).status, 200);
      for (const p of losers) assert.equal((await loginRaw('racer@x.test', p)).status, 401);
    });

    test('simultaneous verifications with different passwords create one account, and only with the pending password', async () => {
      await register('twin@x.test', { password: OWNER }); const code = sink.otpFor('twin@x.test');
      const tries = [OWNER, OWNER, ATTACKER, ATTACKER, 'another-guess-1', OWNER];
      const statuses = (await Promise.all(tries.map((p) => verify('twin@x.test', code, p)))).map((r) => r.status);
      assert.equal(statuses.filter((x) => x === 201).length, 1, JSON.stringify(statuses));
      assert.equal(await User.countDocuments({ email: 'twin@x.test' }), 1);
      assert.equal((await loginRaw('twin@x.test', OWNER)).status, 200);
      assert.equal((await loginRaw('twin@x.test', ATTACKER)).status, 401);
    });

    test('a sign-up replaced while a verification is in flight cannot be completed with the old proof', async () => {
      await register('swapped@x.test', { password: ATTACKER }); const oldCode = sink.otpFor('swapped@x.test');
      await cooldownOver('swapped@x.test');
      const [a, b] = await Promise.all([verify('swapped@x.test', oldCode, ATTACKER), register('swapped@x.test', { password: OWNER })]);
      assert.equal(b.status, 202);
      const created = await User.findOne({ email: 'swapped@x.test' }).select('+password').lean();
      if (created) { // verification won the race: it completed with the proof it was given, and the replacement then had nothing to replace
        assert.equal(a.status, 201); assert.equal(await bcrypt.compare(ATTACKER, created.password), true);
      } else {
        assert.equal(a.status, 400); const pending = await pendingRow('swapped@x.test');
        assert.equal(await bcrypt.compare(OWNER, pending.passwordHash), true, 'the replacement stands and holds the OWNER\'s password');
      }
    });

    test('nothing is created before verification, whatever is registered', async () => {
      const before = await User.countDocuments();
      for (const [i, p] of [ATTACKER, OWNER, 'third-password-333'].entries()) await register(`inert${i}@x.test`, { password: p });
      assert.equal(await User.countDocuments(), before);
    });
  });

  describe('registering again, and duplicates', () => {
    test('an address with an account gets the SAME answer, creates nothing, changes nothing, and is emailed a notice with no code', async () => {
      await User.create({ name: 'Active Customer', email: 'active@x.test', password: PW });
      await User.create({ name: 'Blocked Customer', email: 'blocked@x.test', password: PW, isActive: false });
      await User.create({ name: 'Store Admin', email: 'admin@x.test', password: PW, role: 'admin' });
      await User.create({ name: 'Confirmed', email: 'confirmed@x.test', password: PW, emailVerified: true });
      const addresses = ['brand-new@x.test', 'active@x.test', 'blocked@x.test', 'admin@x.test', 'confirmed@x.test', '  ACTIVE@X.TEST  '];
      const results = [];
      for (const email of addresses) results.push(await register(email, { name: 'Intruder', password: 'intruder-pass-1' }));
      for (const [i, r] of results.entries()) {
        assert.equal(r.status, 202, addresses[i]); assert.deepEqual(anon(r), anon(results[0]), `${addresses[i]} must look exactly like a new address`); assert.deepEqual(r.setCookie, []);
      }
      assert.deepEqual(Object.keys(results[0].body).sort(), ['data', 'message', 'success']);
      assert.equal(sink.otpFor('active@x.test'), null, 'no code is sent for an existing account');
      assert.match(sink.to('active@x.test')[0].subject, /already have/i);
      assert.ok(sink.otpFor('brand-new@x.test'));
      for (const e of ['active', 'blocked', 'admin', 'confirmed']) assert.equal(await PendingRegistration.countDocuments({ email: `${e}@x.test` }), 0, e);
      const row = await User.findOne({ email: 'active@x.test' }).select('+password').lean();
      assert.equal(row.name, 'Active Customer'); assert.equal(await bcrypt.compare(PW, row.password), true);
      assert.equal((await loginRaw('active@x.test')).status, 200);
      assert.equal((await loginRaw('active@x.test', 'intruder-pass-1')).status, 401);
      assert.equal(await User.countDocuments({ email: /^active@x\.test$/i }), 1);
    });

    test('a new and an existing address both pay for exactly one password hash and one email send', async () => {
      await User.create({ name: 'Known', email: 'known@x.test', password: PW });
      const hash = mock.method(bcrypt, 'hash'); const send = mock.method(sink, 'sendMail');
      try {
        assert.equal((await register('timing-new@x.test')).status, 202);
        assert.deepEqual([hash.mock.callCount(), send.mock.callCount()], [1, 1]);
        assert.equal((await register('known@x.test')).status, 202);
        assert.deepEqual([hash.mock.callCount(), send.mock.callCount()], [2, 2]);
      } finally { hash.mock.restore(); send.mock.restore(); }
    });

    test('the response waits for the email in BOTH cases, so a slow mail server cannot tell them apart', async () => {
      await User.create({ name: 'Known Person', email: 'slow-known@x.test', password: PW });
      sink.delayMs = 300;
      const timed = async (email) => { const t = Date.now(); const r = await register(email); return { status: r.status, ms: Date.now() - t }; };
      const fresh = await timed('slow-new@x.test'); const known = await timed('slow-known@x.test');
      assert.deepEqual([fresh.status, known.status], [202, 202]);
      assert.ok(fresh.ms >= 280 && known.ms >= 280, `new ${fresh.ms} ms, existing ${known.ms} ms`);
    });

    test('an existing account is not mailed again inside the cooldown either (no mail bombing through the sign-up form)', async () => {
      await User.create({ name: 'Bombed', email: 'bombed@x.test', password: PW });
      for (let i = 0; i < 3; i++) await register('bombed@x.test');
      assert.equal(sink.to('bombed@x.test').length, 1);
      await userSentBack('bombed@x.test'); await register('bombed@x.test');
      assert.equal(sink.to('bombed@x.test').length, 2);
    });

    test('registering the same pending address again after the cooldown replaces name, password and code', async () => {
      await register('again@x.test', { name: 'First Try', password: 'first-password-123' }); const first = sink.otpFor('again@x.test');
      await cooldownOver('again@x.test');
      await register('again@x.test', { name: 'Second Try', password: 'second-password-45' });
      assert.equal(await PendingRegistration.countDocuments({ email: 'again@x.test' }), 1);
      if (sink.otpFor('again@x.test') !== first) assert.equal((await verify('again@x.test', first, 'first-password-123')).status, 400);
      assert.equal((await verify('again@x.test', sink.otpFor('again@x.test'), 'second-password-45')).status, 201);
      assert.equal((await loginRaw('again@x.test', 'first-password-123')).status, 401);
      const ok = await loginRaw('again@x.test', 'second-password-45'); assert.equal(ok.status, 200); assert.equal(ok.body.data.user.name, 'Second Try');
    });

    test('inside the cooldown a second registration cannot swap the pending password', async () => {
      await register('inside@x.test', { password: 'first-password-123' });
      await register('inside@x.test', { password: 'swapped-password-9' });
      assert.equal(sink.to('inside@x.test').length, 1);
      assert.equal((await verify('inside@x.test', sink.otpFor('inside@x.test'), 'swapped-password-9')).status, 400, 'the ignored password cannot finish the sign-up');
      assert.equal((await verify('inside@x.test', sink.otpFor('inside@x.test'), 'first-password-123')).status, 201);
      assert.equal((await loginRaw('inside@x.test', 'first-password-123')).status, 200);
    });

    test('simultaneous sign-ups for one new address create one pending row, send one email, and answer identically', async () => {
      const results = await Promise.all(Array.from({ length: 8 }, () => register('race@x.test')));
      assert.ok(results.every((r) => r.status === 202), JSON.stringify(results.map((r) => r.status)));
      assert.ok(results.every((r) => JSON.stringify(r.body) === JSON.stringify(results[0].body)));
      assert.equal(await PendingRegistration.countDocuments({ email: 'race@x.test' }), 1);
      assert.equal(await User.countDocuments({ email: 'race@x.test' }), 0);
      assert.equal(sink.to('race@x.test').length, 1);
      assert.equal((await verify('race@x.test', sink.otpFor('race@x.test'))).status, 201);
      assert.equal(await User.countDocuments({ email: 'race@x.test' }), 1);
    });

    test('an account created while a code was outstanding wins: verifying then fails and no second account exists', async () => {
      await register('late@x.test'); const code = sink.otpFor('late@x.test');
      await User.create({ name: 'Got There First', email: 'late@x.test', password: PW });
      const r = await verify('late@x.test', code);
      assert.equal(r.status, 400); assert.equal(await User.countDocuments({ email: 'late@x.test' }), 1);
      assert.equal((await User.findOne({ email: 'late@x.test' }).lean()).name, 'Got There First');
    });

    test('malformed input is refused the same way for every address and sends nothing', async () => {
      const pendingBefore = await PendingRegistration.countDocuments();
      for (const email of ['active@x.test"', 'a b@x.test', '<x>@x.test', 'active@x', '']) {
        const r = await register(email); assert.equal(r.status, 400, email); assert.match(r.body.message, /email/i);
      }
      for (const over of [{ name: 'x' }, { password: 'short' }, { password: 'x'.repeat(80) }]) assert.equal((await register('valid-shape@x.test', over)).status, 400, JSON.stringify(over));
      assert.equal(sink.sent.length, 0); assert.equal(await PendingRegistration.countDocuments(), pendingBefore);
    });
  });

  describe('email delivery failures', () => {
    test('email not configured: 503 with one fixed message for any address, and nothing is stored', async () => {
      await User.create({ name: 'Existing', email: 'existing-nc@x.test', password: PW });
      mailer.setTransportForTests(null);
      try {
        const before = [await User.countDocuments(), await PendingRegistration.countDocuments()];
        const results = [await register('nobody-yet@x.test'), await register('existing-nc@x.test')];
        for (const r of results) { assert.equal(r.status, 503); assert.deepEqual(r.body, results[0].body); assert.deepEqual(r.setCookie, []); }
        assert.deepEqual([await User.countDocuments(), await PendingRegistration.countDocuments()], before);
      } finally { mailer.setTransportForTests(sink); }
    });

    test('sending fails: the same 503 for a new and an existing address; the pending sign-up is removed and the existing account is intact', async () => {
      await User.create({ name: 'Existing', email: 'existing-fail@x.test', password: PW });
      sink.failWith = 'ECONNECTION';
      const results = [await register('fails-new@x.test'), await register('existing-fail@x.test'), await register('fails-new@x.test')];
      for (const r of results) { assert.equal(r.status, 503); assert.deepEqual(r.body, results[0].body); assert.deepEqual(r.setCookie, []); }
      assert.equal(await PendingRegistration.countDocuments({ email: 'fails-new@x.test' }), 0, 'a failed send leaves nothing behind');
      assert.equal(await User.countDocuments({ email: 'fails-new@x.test' }), 0);
      const kept = await User.findOne({ email: 'existing-fail@x.test' }).select('+registrationEmailSentAt');
      assert.ok(kept && kept.registrationEmailSentAt === undefined, 'not left in a cooldown, so a retry behaves like the first try');
      sink.failWith = null;
      assert.equal((await register('fails-new@x.test')).status, 202, 'once email works again, registration works');
    });

    test('sending fails when re-registering a pending address: the unsent code is invalid and the earlier sign-up is restored exactly', async () => {
      const first = forceRandom(246810);
      try { assert.equal((await register('pending-fail@x.test')).status, 202); } finally { first(); }
      assert.equal(sink.otpFor('pending-fail@x.test'), '246810', 'the first code (forced for the test)');
      assert.equal((await verify('pending-fail@x.test', wrongCode('246810'))).status, 400);
      assert.equal((await verify('pending-fail@x.test', wrongCode('246810'))).status, 400);
      const snapshot = async () => PendingRegistration.findOne({ email: 'pending-fail@x.test' }).select('+otpHash +otpExpiresAt +attempts +passwordHash').lean();
      const before = await snapshot();
      assert.equal(before.attempts, 2, 'two wrong guesses are on record before the failed attempt');

      await cooldownOver('pending-fail@x.test');
      sink.failWith = 'ECONNECTION';
      const unsent = forceRandom(135791);
      let failed;
      try { failed = await register('pending-fail@x.test', { password: 'other-password-99' }); } finally { unsent(); }
      assert.equal(failed.status, 503, 'the send failed, so the answer is the unavailable one');
      sink.failWith = null;

      const after = await snapshot();
      assert.ok(after, 'the earlier sign-up was RESTORED, not deleted');
      assert.equal(after.otpHash, before.otpHash, 'its code is the one it had before the attempt');
      assert.equal(after.otpExpiresAt.getTime(), before.otpExpiresAt.getTime(), 'its original expiry is kept');
      assert.equal(after.attempts, 2, 'its attempt count is kept, so the failed attempt gave no extra guesses');
      assert.equal(await bcrypt.compare(PW, after.passwordHash), true, 'it still has the password chosen with the first code');
      assert.equal(await bcrypt.compare('other-password-99', after.passwordHash), false, 'the failed attempt\'s password was never stored');
      assert.equal((await verify('pending-fail@x.test', '135791')).status, 400, 'the UNSENT code is invalid');
      assert.equal((await verify('pending-fail@x.test', '246810')).status, 201, 'the earlier code, still valid, completes the sign-up');
    });

    test('a late undo of a failed attempt never overwrites a newer challenge for the same address', async () => {
      await register('late-undo@x.test'); await cooldownOver('late-undo@x.test');
      const stale = await otp.startRegistration({ name: 'Stale Attempt', email: 'late-undo@x.test', password: PW });
      await cooldownOver('late-undo@x.test');
      const newer = await otp.startRegistration({ name: 'Newer Attempt', email: 'late-undo@x.test', password: PW });
      await stale.undo();
      const row = await PendingRegistration.findOne({ email: 'late-undo@x.test' }).select('+otpHash').lean();
      assert.ok(row, 'the newer sign-up still exists');
      assert.equal(row.otpHash, otp.hashOtp('late-undo@x.test', newer.code), 'the newer code is untouched by the stale undo');
    });
  });

  describe('abandoned and legacy sign-ups', () => {
    test('pending sign-ups are removed by the database after an hour (TTL index), and never match a User', async () => {
      const idx = (await PendingRegistration.collection.indexes()).find((i) => i.key.expireAt === 1);
      assert.ok(idx); assert.equal(idx.expireAfterSeconds, 0);
      await register('abandoned@x.test');
      const ms = (await pendingRow('abandoned@x.test')).expireAt.getTime() - Date.now();
      assert.ok(ms > 59 * 60_000 && ms <= 60 * 60_000, `${ms} ms`);
      assert.equal(await User.countDocuments({ email: 'abandoned@x.test' }), 0, 'an abandoned sign-up never became an account');
      assert.equal((await PendingRegistration.collection.indexes()).filter((i) => i.unique).some((i) => i.key.email === 1), true, 'one row per address');
    });

    test('an unconfirmed account left by the old link flow does not block the address: registering with a code replaces it', async () => {
      await User.create({ name: 'Legacy', email: 'legacy@x.test', password: 'legacy-password-1', emailVerified: false, emailVerificationTokenHash: 'a'.repeat(64), emailVerificationExpires: new Date(Date.now() + 3_600_000) });
      assert.equal((await loginRaw('legacy@x.test', 'legacy-password-1')).status, 403, 'it still cannot log in');
      assert.equal((await register('legacy@x.test', { name: 'Fresh Start', password: 'fresh-password-22' })).status, 202);
      assert.ok(sink.otpFor('legacy@x.test'), 'a code (not a notice) was sent');
      assert.equal((await verify('legacy@x.test', sink.otpFor('legacy@x.test'), 'fresh-password-22')).status, 201);
      assert.equal(await User.countDocuments({ email: 'legacy@x.test' }), 1);
      assert.equal((await loginRaw('legacy@x.test', 'legacy-password-1')).status, 401);
      assert.equal((await loginRaw('legacy@x.test', 'fresh-password-22')).status, 200);
    });

    test('the legacy account is untouched until a code is verified', async () => {
      await User.create({ name: 'Legacy Two', email: 'legacy2@x.test', password: PW, emailVerified: false, emailVerificationTokenHash: 'b'.repeat(64), emailVerificationExpires: new Date(Date.now() + 3_600_000) });
      await register('legacy2@x.test');
      assert.equal((await User.findOne({ email: 'legacy2@x.test' }).lean()).name, 'Legacy Two');
      assert.equal((await verify('legacy2@x.test', wrongCode(sink.otpFor('legacy2@x.test')))).status, 400);
      assert.equal((await User.findOne({ email: 'legacy2@x.test' }).lean()).name, 'Legacy Two');
    });

    test('the login refusal for such an account tells the customer to sign up again, and only after the right password', async () => {
      await User.create({ name: 'Legacy Three', email: 'legacy3@x.test', password: PW, emailVerified: false });
      const early = await loginRaw('legacy3@x.test');
      assert.equal(early.status, 403); assert.deepEqual(early.body.errors, [{ field: 'code', message: 'EMAIL_NOT_VERIFIED' }]); assert.match(early.body.message, /sign up again/i); assert.doesNotMatch(early.body.message, /link/i);
      const wrong = await loginRaw('legacy3@x.test', 'not-the-password'); const missing = await loginRaw('nobody-here@x.test', 'not-the-password');
      assert.equal(wrong.status, 401); assert.deepEqual(wrong.body, missing.body);
    });
  });

  describe('accounts that existed before, and the rest of authentication', () => {
    test('older accounts (no emailVerified value) and admins log in exactly as before', async () => {
      await User.create({ name: 'Old Timer', email: 'old@x.test', password: PW });
      await User.create({ name: 'Admin', email: 'boss@x.test', password: PW, role: 'admin' });
      assert.equal((await User.findOne({ email: 'old@x.test' }).lean()).emailVerified, undefined);
      const r = await loginRaw('old@x.test'); assert.equal(r.status, 200);
      assert.equal((await call('GET', '/auth/session', { cookie: r.cookie })).body.data.user.email, 'old@x.test');
      assert.equal((await call('GET', '/admin/stats', { cookie: await login(call, 'boss@x.test', PW) })).status, 200);
    });

    test('password reset still works end to end (by code), for older accounts and for accounts made with a code', async () => {
      await User.create({ name: 'Resetter', email: 'reset@x.test', password: PW }); await signUp('reset2@x.test');
      for (const email of ['reset@x.test', 'reset2@x.test']) {
        assert.equal((await call('POST', '/auth/forgot-password', { body: { email } })).status, 200);
        await until(() => sink.last(email, /password reset code/), 'the reset code email');
        const code = /\n(\d{6})\n/.exec(sink.last(email, /password reset code/).text)[1];
        const verified = await call('POST', '/auth/forgot-password/verify', { body: { email, otp: code } });
        assert.equal(verified.status, 200);
        assert.equal((await call('POST', '/auth/reset-password', { body: { token: verified.body.data.resetToken, password: 'a-new-password-9' } })).status, 200);
        assert.equal((await loginRaw(email, 'a-new-password-9')).status, 200);
      }
    });

    test('a pending sign-up has no account: no session, no password reset, no login', async () => {
      await register('ghost@x.test'); sink.clear();
      assert.equal((await loginRaw('ghost@x.test')).status, 401);
      assert.equal((await call('POST', '/auth/forgot-password', { body: { email: 'ghost@x.test' } })).status, 200);
      await new Promise((r) => setTimeout(r, 200)); assert.equal(sink.to('ghost@x.test').length, 0, 'no reset email for something that is not an account');
    });

    test('an unconfirmed legacy account still cannot use a validly signed session cookie', async () => {
      const user = await User.create({ name: 'Forged', email: 'forged@x.test', password: PW, emailVerified: false });
      const cookie = `vortex_token=${signToken(user)}`;
      assert.equal((await call('GET', '/auth/me', { cookie })).status, 401);
    });

    test('user JSON never exposes password or verification fields', async () => {
      await signUp('json@x.test');
      const me = await call('GET', '/auth/me', { cookie: (await loginRaw('json@x.test')).cookie });
      assert.ok(!/otp|passwordHash|registrationEmail|Verification/i.test(JSON.stringify(me.body)));
    });
  });

  describe('the email', () => {
    test('is branded, shows the code, says 10 minutes, warns not to share, has no verification link, and has a plain-text fallback', async () => {
      await register('mail@x.test', { name: 'Sara Ali' });
      const m = sink.last('mail@x.test'); const code = sink.otpFor('mail@x.test');
      assert.equal(m.subject, 'Your VORTEX verification code'); assert.ok(!m.subject.includes(code), 'the code is not in the subject line (lock screens show it)');
      const plain = m.html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
      for (const d of code) assert.ok(m.html.includes(`>${d}</td>`), 'each digit has its own cell');
      assert.ok(plain.includes('VERIFY YOUR EMAIL') && plain.includes('expires in 10 minutes') && /never share this code/i.test(plain));
      assert.ok(/VORTEX/i.test(m.html) && m.html.includes('#FF5A1F'), 'brand name and colour');
      assert.match(m.html, /width=device-width|max-width/i, 'responsive');
      for (const body of [m.html, m.text]) assert.doesNotMatch(body, /verify-email|#token=|[?&]token=|confirm my email/i, 'no verification link');
      assert.ok(m.text.includes(code) && /expires in 10 minutes/.test(m.text) && /never share/i.test(m.text));
      assert.ok(m.text.includes('Hello Sara Ali'));
    });
    test('a name with markup cannot inject HTML into the email', async () => {
      await register('inj@x.test', { name: '<img src=x onerror=alert(1)>' });
      assert.ok(!sink.last('inj@x.test').html.includes('<img src=x'));
    });
  });

  describe('the code is never leaked', () => {
    test('not in any API response, any cookie, or the server log; not stored in clear text', async (t) => {
      const logged = []; for (const m of ['log', 'error', 'warn', 'info', 'debug']) t.mock.method(console, m, (...a) => logged.push(a.join(' ')));
      const responses = [await register('quiet@x.test')];
      const code = sink.otpFor('quiet@x.test');
      responses.push(await resend('quiet@x.test'), await verify('quiet@x.test', wrongCode(code)), await verify('nobody@x.test', code), await register('quiet@x.test'));
      sink.failWith = 'ECONNECTION'; await cooldownOver('quiet@x.test'); responses.push(await register('quiet@x.test')); sink.failWith = null;
      await register('quiet2@x.test'); const code2 = sink.otpFor('quiet2@x.test');
      responses.push(await verify('quiet2@x.test', code2), await verify('quiet2@x.test', code2));
      for (const r of responses) assert.ok(![code, code2].some((c) => JSON.stringify(r.body).includes(c) || r.setCookie.join().includes(c) || JSON.stringify([...r.headers]).includes(c)));
      const log = logged.join('\n');
      assert.ok(!log.includes(code) && !log.includes(code2), 'not logged (including the failed send)');
      for (const row of await PendingRegistration.collection.find({}).toArray()) for (const v of Object.values(row)) assert.notEqual(String(v), code);
    });
    test('the source never logs the code or a request body', async () => {
      const fs = await import('node:fs');
      for (const f of ['services/registrationOtp.js', 'controllers/registrationController.js']) {
        const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
        assert.doesNotMatch(src, /console\.[a-z]+\([^)]*(code|otp|req\.body)/i, f);
      }
    });
  });
});
