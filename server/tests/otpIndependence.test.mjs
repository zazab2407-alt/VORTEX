// Every emailed code is generated per challenge and bound to its own account, in BOTH flows (registration and password reset).
// Proves: concurrent requests for different accounts cannot cross-wire codes; two accounts that happen to hold the SAME six digits stay
// independent (the stored hash is keyed by the address, and verification is scoped to the address, so one account's code, token or
// password never opens another); the cooldown belongs to one address; and OTP e-mail never goes through the order outbox (whose
// de-duplication could otherwise swallow a legitimate resend). Deterministic randomness is used ONLY inside this test file.
// Disposable database vortex_test_otpindep; mail goes to an in-memory sink. No code or password is printed.
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { testUri, makeCall } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('otpindep');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User, PendingRegistration, EmailOutbox } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');
const reg = await import('../src/services/registrationOtp.js');
const rst = await import('../src/services/passwordResetOtp.js');

/** Makes crypto.randomInt return `n` until the returned function is called (test-only; production code is never changed). */
const forceRandom = (n) => {
  const m = mock.method(crypto, 'randomInt', () => n);
  syncBuiltinESMExports();
  return () => { m.mock.restore(); syncBuiltinESMExports(); };
};

describe('OTP challenges are independent and bound to their account', { skip }, () => {
  let server; let call;
  const sink = createMailSink();
  const PW = 'password-12345';
  const regRegister = (email, password = PW) => call('POST', '/auth/register', { body: { name: 'Indep Tester', email, password } });
  const regVerify = (email, code, password = PW) => call('POST', '/auth/register/verify', { body: { email, otp: code, password } });
  const regResend = (email) => call('POST', '/auth/register/resend', { body: { email } });
  const pending = (email) => PendingRegistration.findOne({ email }).select('+otpHash +passwordHash').lean();
  const regCooldownOver = (email) => PendingRegistration.updateOne({ email }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  const forgot = (email) => call('POST', '/auth/forgot-password', { body: { email } });
  const verifyReset = (email, otp) => call('POST', '/auth/forgot-password/verify', { body: { email, otp } });
  const resetPw = (token, password) => call('POST', '/auth/reset-password', { body: { token, password } });
  const login = (email, password) => call('POST', '/auth/login', { body: { email, password } });
  const resetCodeOf = (email) => /^(\d{6})$/m.exec(sink.to(email).filter((m) => /password reset code/.test(m.subject)).at(-1).text)[1];
  const resetRow = (email) => User.findOne({ email }).select('+passwordResetOtpHash +passwordResetResendAvailableAt').lean();
  const resetCooldownOver = (email) => User.updateOne({ email }, { $set: { passwordResetResendAvailableAt: new Date(Date.now() - 1000) } });
  const makeUser = (email) => User.create({ name: 'Reset Indep', email, password: PW });

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init(); await PendingRegistration.init(); await EmailOutbox.init();
    mailer.setTransportForTests(sink);
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { sink.clear(); sink.failWith = null; sink.delayMs = 0; });

  describe('registration', () => {
    test('concurrent sign-ups for different addresses: each address gets exactly ONE mail, and its stored hash matches ITS OWN code only', async () => {
      const emails = Array.from({ length: 12 }, (_, i) => `conc${i}@indep.test`);
      const answers = await Promise.all(emails.map((e) => regRegister(e)));
      for (const r of answers) assert.equal(r.status, 202);
      await until(() => emails.every((e) => sink.to(e).length === 1), 'one mail per address');
      const codes = new Map(emails.map((e) => [e, sink.otpFor(e)]));
      for (const e of emails) {
        assert.equal(sink.to(e).length, 1, `${e} received exactly one mail`);
        const row = await pending(e);
        assert.equal(row.otpHash, reg.hashOtp(e, codes.get(e)), 'the stored hash is the hash of the code that was mailed to THIS address');
        for (const other of emails) if (other !== e && codes.get(other) !== codes.get(e)) assert.notEqual(row.otpHash, reg.hashOtp(e, codes.get(other)), 'and of no other address\'s code');
      }
    });

    test('a code mailed to one address does not open another address\'s sign-up, even with the right password for it', async () => {
      await regRegister('own-a@indep.test'); await regRegister('own-b@indep.test');
      await until(() => sink.to('own-a@indep.test').length === 1 && sink.to('own-b@indep.test').length === 1, 'both mails');
      const [a, b] = [sink.otpFor('own-a@indep.test'), sink.otpFor('own-b@indep.test')];
      if (a !== b) assert.equal((await regVerify('own-b@indep.test', a)).status, 400, 'A\'s code on B\'s sign-up');
      assert.equal((await regVerify('own-a@indep.test', a)).status, 201);
      assert.equal((await regVerify('own-b@indep.test', b)).status, 201);
    });

    test('FORCED identical code for two accounts (deterministic randomness, test only): hashes still differ, and each account needs its OWN password', async () => {
      const restore = forceRandom(424242);
      try {
        await regRegister('same-a@indep.test', 'alpha-password-1'); await regRegister('same-b@indep.test', 'bravo-password-2');
        await until(() => sink.to('same-a@indep.test').length === 1 && sink.to('same-b@indep.test').length === 1, 'both mails');
      } finally { restore(); }
      assert.equal(sink.otpFor('same-a@indep.test'), '424242'); assert.equal(sink.otpFor('same-b@indep.test'), '424242');
      const [ra, rb] = [await pending('same-a@indep.test'), await pending('same-b@indep.test')];
      assert.notEqual(ra.otpHash, rb.otpHash, 'the same digits hash differently for different addresses');
      assert.equal((await regVerify('same-a@indep.test', '424242', 'bravo-password-2')).status, 400, 'A\'s sign-up with B\'s password');
      assert.equal((await regVerify('same-b@indep.test', '424242', 'alpha-password-1')).status, 400, 'B\'s sign-up with A\'s password');
      assert.equal((await regVerify('same-a@indep.test', '424242', 'alpha-password-1')).status, 201);
      assert.ok(await pending('same-b@indep.test'), 'completing A left B\'s sign-up untouched');
      assert.equal((await regVerify('same-b@indep.test', '424242', 'bravo-password-2')).status, 201);
      assert.equal((await login('same-a@indep.test', 'alpha-password-1')).status, 200);
      assert.equal((await login('same-a@indep.test', 'bravo-password-2')).status, 401);
    });

    test('simultaneous resends for two addresses: each gets its own NEW code, the other\'s state is untouched', async () => {
      await regRegister('rs-a@indep.test'); await regRegister('rs-b@indep.test');
      await until(() => sink.to('rs-a@indep.test').length === 1 && sink.to('rs-b@indep.test').length === 1, 'first mails');
      const [oldA, oldB] = [sink.otpFor('rs-a@indep.test'), sink.otpFor('rs-b@indep.test')];
      const bBefore = (await pending('rs-b@indep.test')).otpHash;
      await regCooldownOver('rs-a@indep.test'); // only A is past its cooldown
      await Promise.all([regResend('rs-a@indep.test'), regResend('rs-b@indep.test')]);
      await until(() => sink.to('rs-a@indep.test').length === 2, 'A\'s new mail');
      await new Promise((r) => { setTimeout(r, 250); });
      assert.equal(sink.to('rs-b@indep.test').length, 1, 'B is still inside ITS cooldown: nothing was sent');
      assert.equal((await pending('rs-b@indep.test')).otpHash, bBefore, 'and B\'s code was not touched by A\'s resend');
      const newA = sink.otpFor('rs-a@indep.test');
      assert.equal((await pending('rs-a@indep.test')).otpHash, reg.hashOtp('rs-a@indep.test', newA));
      if (newA !== oldA) assert.equal((await regVerify('rs-a@indep.test', oldA)).status, 400, 'A\'s old code is dead');
      assert.equal((await regVerify('rs-b@indep.test', oldB)).status, 201, 'B\'s code still works');
    });

    test('the cooldown stored for an address is the 60 seconds the API announces', async () => {
      const t0 = Date.now();
      const r = await regRegister('cool@indep.test');
      assert.equal(r.body.data.resendInSeconds, 60);
      const left = ((await pending('cool@indep.test')).resendAvailableAt.getTime() - t0) / 1000;
      assert.ok(left >= 59.5 && left <= 61, `stored cooldown is ${left}s`);
      assert.equal(reg.OTP_RESEND_SECONDS, 60);
    });

    test('one second inside the cooldown nothing is sent; one second past it a new code is sent', async () => {
      await regRegister('edge@indep.test'); await until(() => sink.to('edge@indep.test').length === 1, 'first mail');
      await PendingRegistration.updateOne({ email: 'edge@indep.test' }, { $set: { resendAvailableAt: new Date(Date.now() + 1500) } });
      assert.equal((await regResend('edge@indep.test')).status, 202);
      await new Promise((r) => { setTimeout(r, 300); });
      assert.equal(sink.to('edge@indep.test').length, 1, 'inside the cooldown: refused silently, as designed');
      await regCooldownOver('edge@indep.test');
      assert.equal((await regResend('edge@indep.test')).status, 202);
      await until(() => sink.to('edge@indep.test').length === 2, 'the second mail after the cooldown');
    });

    test('a failed send is retryable at once, and a later resend delivers a working new code', async () => {
      await regRegister('fail@indep.test'); await until(() => sink.to('fail@indep.test').length === 1, 'first mail');
      await regCooldownOver('fail@indep.test'); sink.failWith = 'ECONNECTION';
      assert.equal((await regResend('fail@indep.test')).status, 202, 'the page cannot tell, by design');
      await until(async () => (await pending('fail@indep.test')).resendAvailableAt.getTime() <= Date.now(), 'the cooldown to be released after the failed send');
      sink.failWith = null; sink.clear();
      assert.equal((await regResend('fail@indep.test')).status, 202);
      await until(() => sink.to('fail@indep.test').length === 1, 'the retried mail');
      assert.equal((await regVerify('fail@indep.test', sink.otpFor('fail@indep.test'))).status, 201);
    });
  });

  describe('password reset', () => {
    test('concurrent requests for different accounts: each gets one mail and a hash that matches only its own code', async () => {
      const emails = Array.from({ length: 10 }, (_, i) => `rconc${i}@indep.test`);
      for (const e of emails) await makeUser(e);
      await Promise.all(emails.map((e) => forgot(e)));
      await until(() => emails.every((e) => sink.to(e).filter((m) => /password reset code/.test(m.subject)).length === 1), 'one mail per account');
      const codes = new Map(emails.map((e) => [e, resetCodeOf(e)]));
      for (const e of emails) {
        const row = await resetRow(e);
        assert.equal(row.passwordResetOtpHash, rst.hashResetOtp(e, codes.get(e)));
        for (const other of emails) if (other !== e && codes.get(other) !== codes.get(e)) assert.notEqual(row.passwordResetOtpHash, rst.hashResetOtp(e, codes.get(other)));
      }
    });

    test('FORCED identical code for two accounts: independent hashes, and A\'s reset token changes only A\'s password', async () => {
      await makeUser('rsame-a@indep.test'); await makeUser('rsame-b@indep.test');
      const restore = forceRandom(135790);
      try {
        await forgot('rsame-a@indep.test'); await forgot('rsame-b@indep.test');
        await until(() => sink.to('rsame-a@indep.test').length === 1 && sink.to('rsame-b@indep.test').length === 1, 'both mails');
      } finally { restore(); }
      assert.equal(resetCodeOf('rsame-a@indep.test'), '135790'); assert.equal(resetCodeOf('rsame-b@indep.test'), '135790');
      assert.notEqual((await resetRow('rsame-a@indep.test')).passwordResetOtpHash, (await resetRow('rsame-b@indep.test')).passwordResetOtpHash);
      const a = await verifyReset('rsame-a@indep.test', '135790'); assert.equal(a.status, 200);
      const b = await verifyReset('rsame-b@indep.test', '135790'); assert.equal(b.status, 200);
      assert.notEqual(a.body.data.resetToken, b.body.data.resetToken);
      assert.equal((await resetPw(a.body.data.resetToken, 'a-brand-new-pass-1')).status, 200);
      assert.equal((await login('rsame-a@indep.test', 'a-brand-new-pass-1')).status, 200);
      assert.equal((await login('rsame-b@indep.test', 'a-brand-new-pass-1')).status, 401, 'B was not changed by A\'s reset');
      assert.equal((await login('rsame-b@indep.test', PW)).status, 200, 'B still has its own password');
    });

    test('a code mailed to one account does not open another account\'s reset', async () => {
      await makeUser('rx-a@indep.test'); await makeUser('rx-b@indep.test');
      await forgot('rx-a@indep.test'); await forgot('rx-b@indep.test');
      await until(() => sink.to('rx-a@indep.test').length === 1 && sink.to('rx-b@indep.test').length === 1, 'both mails');
      const [a, b] = [resetCodeOf('rx-a@indep.test'), resetCodeOf('rx-b@indep.test')];
      if (a !== b) assert.equal((await verifyReset('rx-b@indep.test', a)).status, 400);
      assert.equal((await verifyReset('rx-a@indep.test', a)).status, 200);
      assert.equal((await verifyReset('rx-b@indep.test', b)).status, 200, 'B\'s code still works');
    });

    test('resend after the cooldown: a NEW code is mailed, the OLD one is dead, the NEW one works; before the cooldown nothing is sent', async () => {
      await makeUser('rr@indep.test');
      await forgot('rr@indep.test'); await until(() => sink.to('rr@indep.test').length === 1, 'first mail');
      const old = resetCodeOf('rr@indep.test');
      await forgot('rr@indep.test'); await new Promise((r) => { setTimeout(r, 300); });
      assert.equal(sink.to('rr@indep.test').length, 1, 'inside the 60 s cooldown: nothing new');
      await resetCooldownOver('rr@indep.test');
      await forgot('rr@indep.test'); await until(() => sink.to('rr@indep.test').length === 2, 'the resent mail');
      const fresh = resetCodeOf('rr@indep.test');
      assert.equal((await resetRow('rr@indep.test')).passwordResetOtpHash, rst.hashResetOtp('rr@indep.test', fresh));
      if (fresh !== old) assert.equal((await verifyReset('rr@indep.test', old)).status, 400);
      assert.equal((await verifyReset('rr@indep.test', fresh)).status, 200);
    });

    test('the stored cooldown is the 60 seconds the API announces; a failed send releases it and a retry delivers', async () => {
      await makeUser('rf@indep.test');
      const t0 = Date.now(); const r = await forgot('rf@indep.test');
      assert.equal(r.body.data.resendInSeconds, 60);
      await until(() => sink.to('rf@indep.test').length === 1, 'first mail');
      const left = ((await resetRow('rf@indep.test')).passwordResetResendAvailableAt.getTime() - t0) / 1000;
      assert.ok(left >= 59.5 && left <= 61, `stored cooldown is ${left}s`);
      await resetCooldownOver('rf@indep.test'); sink.failWith = 'ECONNECTION';
      await forgot('rf@indep.test');
      await until(async () => (await resetRow('rf@indep.test')).passwordResetResendAvailableAt.getTime() <= Date.now(), 'cooldown released after the failed send');
      sink.failWith = null; sink.clear();
      await forgot('rf@indep.test'); await until(() => sink.to('rf@indep.test').length === 1, 'the retried mail');
      assert.equal((await verifyReset('rf@indep.test', resetCodeOf('rf@indep.test'))).status, 200);
    });
  });

  describe('both flows', () => {
    test('code e-mails never touch the order outbox, so its de-duplication cannot swallow a resend', async () => {
      const before = await EmailOutbox.countDocuments({});
      await makeUser('ob@indep.test'); await forgot('ob@indep.test'); await regRegister('ob2@indep.test');
      await until(() => sink.to('ob@indep.test').length === 1 && sink.to('ob2@indep.test').length === 1, 'both mails');
      await resetCooldownOver('ob@indep.test'); await regCooldownOver('ob2@indep.test');
      await forgot('ob@indep.test'); await regResend('ob2@indep.test');
      await until(() => sink.to('ob@indep.test').length === 2 && sink.to('ob2@indep.test').length === 2, 'both resent mails');
      assert.equal(await EmailOutbox.countDocuments({}), before, 'no outbox job was created or reused for a code e-mail');
    });

    test('the source of both flows uses crypto.randomInt and no fixed, cached or module-level code', async () => {
      const fs = await import('node:fs');
      for (const f of ['registrationOtp.js', 'passwordResetOtp.js']) {
        const src = fs.readFileSync(new URL(`../src/services/${f}`, import.meta.url), 'utf8');
        assert.match(src, /const newCode = \(\) => String\(randomInt\(0, 10 \*\* \w+\)\)\.padStart\(/, `${f}: a fresh randomInt per call`);
        assert.doesNotMatch(src, /Math\.random|\b(123456|000000|111111|654321)\b/, `${f}: no weak or fixed code`);
        assert.doesNotMatch(src, /^(let|var)\s+\w*(code|otp)\w*\s*[=;]/im, `${f}: no module-level code variable`);
      }
    });

    test('no code or password is returned by any request, and none is written to the console', async (t) => {
      const logs = []; for (const k of ['log', 'warn', 'error', 'info']) t.mock.method(console, k, (...a) => { logs.push(a.map(String).join(' ')); });
      await makeUser('lg@indep.test');
      const answers = [await forgot('lg@indep.test'), await regRegister('lg2@indep.test', 'log-test-password-9')];
      await until(() => sink.to('lg@indep.test').length === 1 && sink.to('lg2@indep.test').length === 1, 'both mails');
      const [c1, c2] = [resetCodeOf('lg@indep.test'), sink.otpFor('lg2@indep.test')];
      answers.push(await verifyReset('lg@indep.test', c1), await regVerify('lg2@indep.test', c2, 'log-test-password-9'));
      const everything = JSON.stringify(answers.map((r) => r.body)) + logs.join('\n');
      for (const secret of [c1, c2, 'log-test-password-9', PW]) assert.ok(!everything.includes(secret), 'a secret leaked into a response or the log');
    });
  });
});
