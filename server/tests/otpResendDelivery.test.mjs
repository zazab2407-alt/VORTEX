// Resend and delivery failure, for registration and password reset. Proves: (1) the server's cooldown is already in force when the answer is
// sent (the browser's countdown starts from that answer, so it can never end first); (2) a resend whose e-mail cannot be delivered puts the
// PREVIOUS code back, so the customer still holds a working code, and the cooldown re-opens for a safe retry; (3) a failed re-registration
// restores the earlier sign-up; (4) no code or password is logged on the failure path. Disposable database vortex_test_otpresend;
// mail goes to an in-memory sink. Nothing here prints a code or a password.
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { testUri, makeCall } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('otpresend');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User, PendingRegistration } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');
const reg = await import('../src/services/registrationOtp.js');
const rst = await import('../src/services/passwordResetOtp.js');

describe('resend: cooldown before the answer, safe delivery failure, and no code in logs', { skip }, () => {
  let server; let call;
  const sink = createMailSink();
  const PW = 'resend-password-1';
  const register = (email, password = PW) => call('POST', '/auth/register', { body: { name: 'Resend Tester', email, password } });
  const verify = (email, otp, password = PW) => call('POST', '/auth/register/verify', { body: { email, otp, password } });
  const resend = (email) => call('POST', '/auth/register/resend', { body: { email } });
  const pending = (email) => PendingRegistration.findOne({ email }).select('+otpHash +passwordHash +attempts +otpExpiresAt').lean();
  const regCooldownOver = (email) => PendingRegistration.updateOne({ email }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  const forgot = (email) => call('POST', '/auth/forgot-password', { body: { email } });
  const verifyReset = (email, otp) => call('POST', '/auth/forgot-password/verify', { body: { email, otp } });
  const resetRow = (email) => User.findOne({ email }).select('+passwordResetOtpHash +passwordResetResendAvailableAt +passwordResetAttempts').lean();
  const resetCooldownOver = (email) => User.updateOne({ email }, { $set: { passwordResetResendAvailableAt: new Date(Date.now() - 1000) } });
  const makeUser = (email) => User.create({ name: 'Reset Resend', email, password: PW });
  const resetCodeOf = (email) => /^(\d{6})$/m.exec(sink.to(email).filter((m) => /password reset code/.test(m.subject)).at(-1).text)[1];

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init(); await PendingRegistration.init();
    mailer.setTransportForTests(sink);
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { sink.clear(); sink.failWith = null; sink.delayMs = 0; });

  describe('the cooldown is in force before the browser can count down from the answer', () => {
    test('a registration resend starts the 60-second cooldown before its answer is sent', async () => {
      await register('ord@x.test'); await until(() => sink.to('ord@x.test').length === 1, 'first mail');
      await regCooldownOver('ord@x.test');
      const r = await resend('ord@x.test');
      const answeredAt = Date.now();
      assert.equal(r.status, 202);
      const row = await pending('ord@x.test');
      assert.ok(row.resendAvailableAt.getTime() - answeredAt >= 55_000, 'the server already refuses a new code for the full countdown the browser starts now');
    });

    test('a password reset resend starts the 60-second cooldown before its answer is sent', async () => {
      await makeUser('rord@x.test');
      await forgot('rord@x.test'); await until(() => sink.to('rord@x.test').length === 1, 'first mail');
      await resetCooldownOver('rord@x.test');
      const r = await forgot('rord@x.test');
      const answeredAt = Date.now();
      assert.equal(r.status, 200);
      const row = await resetRow('rord@x.test');
      assert.ok(row.passwordResetResendAvailableAt.getTime() - answeredAt >= 55_000, 'the reset cooldown already covers the countdown');
    });
  });

  describe('a failed delivery never leaves the customer without a working code', () => {
    test('a failed registration resend keeps the previous code working, re-opens the cooldown, and a retry sends one new code that works', async () => {
      await register('keep@x.test'); await until(() => sink.to('keep@x.test').length === 1, 'first mail');
      const codeA = sink.otpFor('keep@x.test');
      await regCooldownOver('keep@x.test');
      sink.failWith = 'ECONNECTION';
      assert.equal((await resend('keep@x.test')).status, 202, 'the answer is the same whatever the mail server does');
      await until(async () => (await pending('keep@x.test')).resendAvailableAt.getTime() <= Date.now(), 'the cooldown re-opens after the failed send');
      const restored = await pending('keep@x.test');
      assert.equal(restored.otpHash, reg.hashOtp('keep@x.test', codeA), 'the PREVIOUS code is the current one again');
      assert.equal(restored.attempts, 0, 'its attempt count is kept, not reset');
      sink.failWith = null; sink.clear();
      assert.equal((await resend('keep@x.test')).status, 202);
      await until(() => sink.to('keep@x.test').length === 1, 'the retried code');
      const codeB = sink.otpFor('keep@x.test');
      if (codeB !== codeA) assert.equal((await verify('keep@x.test', codeA)).status, 400, 'once the new code is sent, the old one is dead');
      assert.equal((await verify('keep@x.test', codeB)).status, 201, 'the new code creates the account');
    });

    test('a failed re-registration puts the earlier sign-up and its code back exactly as they were', async () => {
      await register('redo@x.test', 'first-password-9'); await until(() => sink.to('redo@x.test').length === 1, 'first mail');
      const codeA = sink.otpFor('redo@x.test');
      await regCooldownOver('redo@x.test');
      sink.failWith = 'ECONNECTION';
      assert.equal((await register('redo@x.test', 'second-password-9')).status, 503, 'a sign-up whose code cannot be sent is reported as unavailable');
      sink.failWith = null;
      const row = await pending('redo@x.test');
      assert.ok(row, 'the earlier sign-up was NOT deleted');
      assert.equal(row.otpHash, reg.hashOtp('redo@x.test', codeA), 'its code is unchanged');
      assert.equal(await bcrypt.compare('first-password-9', row.passwordHash), true, 'and it still has the password the customer chose first');
      assert.equal(await bcrypt.compare('second-password-9', row.passwordHash), false, 'the failed attempt did not replace it');
      assert.equal((await verify('redo@x.test', codeA, 'first-password-9')).status, 201, 'the first code still completes the sign-up');
    });

    test('a failed password reset resend keeps the previous code working, and the cooldown re-opens', async () => {
      await makeUser('rkeep@x.test');
      await forgot('rkeep@x.test'); await until(() => sink.to('rkeep@x.test').length === 1, 'first mail');
      const codeA = resetCodeOf('rkeep@x.test');
      await resetCooldownOver('rkeep@x.test');
      sink.failWith = 'ECONNECTION';
      assert.equal((await forgot('rkeep@x.test')).status, 200);
      await until(async () => (await resetRow('rkeep@x.test')).passwordResetResendAvailableAt.getTime() <= Date.now(), 'cooldown re-opened');
      assert.equal((await resetRow('rkeep@x.test')).passwordResetOtpHash, rst.hashResetOtp('rkeep@x.test', codeA), 'the previous code is still the current one');
      sink.failWith = null;
      assert.equal((await verifyReset('rkeep@x.test', codeA)).status, 200, 'the code the customer already holds still works');
    });

    test('a failed resend does not give the attacker more guesses: the attempt count of the previous code is kept', async () => {
      await makeUser('rcount@x.test');
      await forgot('rcount@x.test'); await until(() => sink.to('rcount@x.test').length === 1, 'first mail');
      const codeA = resetCodeOf('rcount@x.test');
      for (let i = 0; i < 3; i++) assert.equal((await verifyReset('rcount@x.test', codeA === '000000' ? '000001' : '000000')).status, 400);
      await resetCooldownOver('rcount@x.test');
      sink.failWith = 'ECONNECTION';
      await forgot('rcount@x.test');
      await until(async () => (await resetRow('rcount@x.test')).passwordResetResendAvailableAt.getTime() <= Date.now(), 'cooldown re-opened');
      sink.failWith = null;
      assert.equal((await resetRow('rcount@x.test')).passwordResetAttempts, 3, 'three wrong guesses are still counted against the code');
    });
  });

  describe('the failure path logs nothing secret', () => {
    test('no code and no password appears in the console while sends fail and retry', async (t) => {
      const logs = [];
      for (const k of ['log', 'warn', 'error', 'info']) t.mock.method(console, k, (...a) => { logs.push(a.map(String).join(' ')); });
      await register('quiet@x.test', 'quiet-password-77'); await until(() => sink.to('quiet@x.test').length === 1, 'first mail');
      const codeA = sink.otpFor('quiet@x.test');
      await regCooldownOver('quiet@x.test'); sink.failWith = 'ECONNECTION';
      await resend('quiet@x.test');
      await until(async () => (await pending('quiet@x.test')).resendAvailableAt.getTime() <= Date.now(), 'cooldown re-opened');
      sink.failWith = null;
      const everything = logs.join('\n');
      assert.ok(!everything.includes(codeA), 'the code is not logged');
      assert.ok(!everything.includes('quiet-password-77'), 'the password is not logged');
    });
  });
});
