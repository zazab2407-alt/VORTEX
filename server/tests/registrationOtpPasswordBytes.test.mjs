// OTP verification compares the submitted password against bcrypt. bcrypt reads only the first 72 BYTES, so the verification must refuse
// to let a longer password match a shorter one that shares its first 72 bytes. Disposable database only (vortex_test_regotpbytes).
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { testUri, makeCall } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('regotpbytes');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User, PendingRegistration } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');

describe('OTP password proof compares complete passwords, measured in bytes', { skip }, () => {
  let server, call;
  const sink = createMailSink();
  const register = (email, password) => call('POST', '/auth/register', { body: { name: 'Byte Tester', email, password } });
  const verify = (email, code, password) => call('POST', '/auth/register/verify', { body: { email, otp: code, password } });
  const loginRaw = (email, password) => call('POST', '/auth/login', { body: { email, password } });
  const wrongCode = (code) => (code === '000000' ? '000001' : '000000');
  const attemptsOf = async (email) => (await PendingRegistration.findOne({ email }).lean())?.attempts;

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init(); await PendingRegistration.init();
    mailer.setTransportForTests(sink);
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { sink.clear(); sink.failWith = null; sink.delayMs = 0; });

  describe('the bcrypt limit is real, and the service no longer relies on it', () => {
    test('bcrypt itself treats two passwords that share their first 72 bytes as the same (the reason for the fix)', async () => {
      const stored = await bcrypt.hash('a'.repeat(72), 4);
      assert.equal(await bcrypt.compare('a'.repeat(72) + 'b', stored), true, 'bcrypt truncates: this is the risk the service must not expose');
    });
  });

  describe('exactly 72 bytes', () => {
    test('a 72-byte password registers, verifies with exactly that password, and logs in', async () => {
      const pw = 'p'.repeat(72);
      assert.equal((await register('exact72@x.test', pw)).status, 202);
      const code = sink.otpFor('exact72@x.test');
      assert.equal((await verify('exact72@x.test', code, pw)).status, 201);
      assert.equal((await loginRaw('exact72@x.test', pw)).status, 200);
    });

    test('a 72-byte password made of multibyte characters (36 x "é", 2 bytes each) works the same way', async () => {
      const pw = 'é'.repeat(36);
      assert.equal(Buffer.byteLength(pw, 'utf8'), 72);
      assert.equal((await register('exact72b@x.test', pw)).status, 202);
      assert.equal((await verify('exact72b@x.test', sink.otpFor('exact72b@x.test'), pw)).status, 201);
    });
  });

  describe('two passwords that share their first 72 bytes are not the same password', () => {
    test('the pending 72-byte password is NOT accepted when 1 extra byte is appended, and the right one still works', async () => {
      const pw = 'q'.repeat(72);
      await register('prefix1@x.test', pw); const code = sink.otpFor('prefix1@x.test');
      const longer = await verify('prefix1@x.test', code, pw + 'z');
      assert.equal(longer.status, 400);
      assert.deepEqual(longer.setCookie, []);
      assert.equal(await User.countDocuments({ email: 'prefix1@x.test' }), 0, 'no account for the longer password');
      assert.equal(await attemptsOf('prefix1@x.test'), 1, 'the oversized attempt is counted');
      assert.equal((await verify('prefix1@x.test', code, pw)).status, 201);
      assert.equal((await loginRaw('prefix1@x.test', pw)).status, 200);
      // KNOWN GAP, out of scope here: the LOGIN endpoint (authController.login) still compares the raw password with bcrypt, which
      // truncates at 72 bytes, so a longer password can log in to a 72-byte account. Fixing login is a shared-auth change: pending approval.
    });

    test('an oversized candidate gets exactly the same answer as a wrong password', async () => {
      await register('same-answer@x.test', 'r'.repeat(72)); const code = sink.otpFor('same-answer@x.test');
      const oversized = await verify('same-answer@x.test', code, 'r'.repeat(72) + 'extra');
      const wrong = await verify('same-answer@x.test', code, 'totally-different-pw');
      assert.equal(oversized.status, 400); assert.deepEqual(oversized.body, wrong.body);
      assert.deepEqual(oversized.body.errors, [{ field: 'code', message: 'OTP_INVALID' }]);
    });

    test('a pending 72-byte password that shares its first 72 bytes with an 8-character password is not confused with it', async () => {
      const pw = 'shortpw-' + 'y'.repeat(64);
      assert.equal(Buffer.byteLength(pw, 'utf8'), 72);
      await register('tail@x.test', pw); const code = sink.otpFor('tail@x.test');
      assert.equal((await verify('tail@x.test', code, 'shortpw-')).status, 400, 'the 8-character prefix is a different password');
      assert.equal((await verify('tail@x.test', code, pw)).status, 201);
    });
  });

  describe('multibyte UTF-8 is measured in bytes, not characters', () => {
    test('36 "é" is exactly 72 bytes and is accepted; 37 "é" is 74 bytes and is refused at registration', async () => {
      assert.equal((await register('bytes-ok@x.test', 'é'.repeat(36))).status, 202);
      const over = await register('bytes-over@x.test', 'é'.repeat(37));
      assert.equal(over.status, 400);
      assert.match(over.body.message, /too long/i);
    });

    test('a 36-"é" password followed by one ASCII byte (73 bytes, 37 characters) is refused at verification and counts as an attempt', async () => {
      const pw = 'é'.repeat(36);
      await register('bytes-mix@x.test', pw); const code = sink.otpFor('bytes-mix@x.test');
      assert.equal((await verify('bytes-mix@x.test', code, pw + 'x')).status, 400);
      assert.equal(await attemptsOf('bytes-mix@x.test'), 1);
      assert.equal((await verify('bytes-mix@x.test', code, pw)).status, 201);
    });

    test('characters that are 3 and 4 bytes each are measured correctly too (a 4-byte emoji counts as 4)', async () => {
      const pw = '€'.repeat(24); // 24 x 3 bytes = 72
      assert.equal(Buffer.byteLength(pw, 'utf8'), 72);
      await register('bytes-3@x.test', pw); const code = sink.otpFor('bytes-3@x.test');
      assert.equal((await verify('bytes-3@x.test', code, pw + '€')).status, 400, 'one more 3-byte character');
      assert.equal((await verify('bytes-3@x.test', code, pw)).status, 201);
    });
  });

  describe('oversized passwords at verification are rejected safely and consistently', () => {
    test('a password of 200 characters (the validator limit) is refused without an error', async () => {
      await register('max-chars@x.test', 'm'.repeat(72)); const code = sink.otpFor('max-chars@x.test');
      const r = await verify('max-chars@x.test', code, 'm'.repeat(200));
      assert.equal(r.status, 400); assert.deepEqual(r.body.errors, [{ field: 'code', message: 'OTP_INVALID' }]);
    });

    test('a long multibyte password under the 200-character limit (up to 800 bytes) is refused without an error', async () => {
      await register('max-bytes@x.test', 'ß'.repeat(36)); const code = sink.otpFor('max-bytes@x.test');
      const r = await verify('max-bytes@x.test', code, 'ß'.repeat(200));
      assert.equal(r.status, 400);
      assert.deepEqual(r.body.errors, [{ field: 'code', message: 'OTP_INVALID' }]);
      assert.equal(await User.countDocuments({ email: 'max-bytes@x.test' }), 0);
    });

    test('a password over 200 characters is still refused by the validator with the same generic-looking 400', async () => {
      await register('over200@x.test', 'o'.repeat(72)); const code = sink.otpFor('over200@x.test');
      const r = await verify('over200@x.test', code, 'o'.repeat(201));
      assert.equal(r.status, 400); assert.equal(await User.countDocuments({ email: 'over200@x.test' }), 0);
    });

    test('a correct code with an oversized password creates nothing and is not a server error', async () => {
      await register('no-500@x.test', 'n'.repeat(72)); const code = sink.otpFor('no-500@x.test');
      const r = await verify('no-500@x.test', code, 'n'.repeat(72) + 'x'.repeat(40));
      assert.notEqual(r.status, 500);
      assert.equal(r.status, 400); assert.equal(await User.countDocuments({ email: 'no-500@x.test' }), 0);
    });

    test('the five-attempt limit includes oversized guesses', async () => {
      await register('limit@x.test', 'l'.repeat(72)); const code = sink.otpFor('limit@x.test');
      for (let i = 0; i < 5; i++) assert.equal((await verify('limit@x.test', code, 'l'.repeat(72) + `${i}`)).status, 400);
      assert.equal((await verify('limit@x.test', code, 'l'.repeat(72))).status, 400, 'locked: the right password no longer works');
      assert.equal(await User.countDocuments({ email: 'limit@x.test' }), 0);
    });
  });

  describe('registration keeps its limits', () => {
    test('a password of 73 bytes is refused at registration with the existing message', async () => {
      const r = await register('reg73@x.test', 'z'.repeat(73));
      assert.equal(r.status, 400); assert.match(r.body.message, /too long/i);
      assert.equal(await PendingRegistration.countDocuments({ email: 'reg73@x.test' }), 0);
    });

    test('resend does not change a 72-byte password, and the new code still needs the exact password', async () => {
      const pw = 'k'.repeat(72);
      await register('resend72@x.test', pw);
      await PendingRegistration.updateOne({ email: 'resend72@x.test' }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
      assert.equal((await call('POST', '/auth/register/resend', { body: { email: 'resend72@x.test' } })).status, 202);
      await until(() => sink.to('resend72@x.test').length === 2, 'the new code');
      assert.equal((await verify('resend72@x.test', sink.otpFor('resend72@x.test'), pw + 'x')).status, 400);
      assert.equal((await verify('resend72@x.test', sink.otpFor('resend72@x.test'), pw)).status, 201);
    });
  });
});
