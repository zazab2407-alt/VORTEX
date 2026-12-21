// Login compares the typed password with bcrypt, which reads only the first 72 bytes. A longer password must never log in to an account
// whose password shares those 72 bytes. Disposable database only (vortex_test_loginbytes); mail goes to an in-memory sink (not used here).
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { testUri, makeCall } from './helpers.mjs';

const uri = testUri('loginbytes');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/index.js');
const { fitsBcrypt, bcryptCandidate, BCRYPT_MAX_BYTES } = await import('../src/utils/passwordBytes.js');

describe('login compares complete passwords, measured in bytes', { skip }, () => {
  let server, call;
  const login = (email, password) => call('POST', '/auth/login', { body: { email, password } });
  const changePassword = (cookie, currentPassword, newPassword) => call('PUT', '/auth/password', { cookie, body: { currentPassword, newPassword } });
  const account = (email, password, name = 'Login Tester') => User.create({ name, email, password });

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init();
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  describe('the helper itself', () => {
    test('the limit is 72 UTF-8 bytes and is measured in bytes, not characters', () => {
      assert.equal(BCRYPT_MAX_BYTES, 72);
      assert.equal(fitsBcrypt('a'.repeat(72)), true);
      assert.equal(fitsBcrypt('a'.repeat(73)), false);
      assert.equal(fitsBcrypt('é'.repeat(36)), true, '36 characters of 2 bytes = 72 bytes');
      assert.equal(fitsBcrypt('é'.repeat(37)), false, '37 characters = 74 bytes');
      assert.equal(fitsBcrypt('€'.repeat(24)), true, '24 x 3 bytes');
      assert.equal(fitsBcrypt(undefined), false);
    });

    test('an oversized password is never truncated: it is compared as the empty string instead', () => {
      assert.equal(bcryptCandidate('a'.repeat(72)), 'a'.repeat(72));
      assert.equal(bcryptCandidate('a'.repeat(72) + 'b'), '');
    });
  });

  describe('exactly 72 bytes', () => {
    test('an account whose password is exactly 72 bytes logs in with that password', async () => {
      await account('exact72@x.test', 'p'.repeat(72));
      const ok = await login('exact72@x.test', 'p'.repeat(72));
      assert.equal(ok.status, 200);
      assert.equal(ok.body.data.user.email, 'exact72@x.test');
    });

    test('exactly 72 bytes of multibyte characters (36 x "é") logs in with that password', async () => {
      await account('exact72b@x.test', 'é'.repeat(36));
      assert.equal((await login('exact72b@x.test', 'é'.repeat(36))).status, 200);
    });
  });

  describe('73 bytes and beyond are refused, with the same generic answer as a wrong password', () => {
    test('73 bytes (the 72-byte password plus one byte) cannot log in, and the answer is the generic one', async () => {
      await account('plus1@x.test', 'p'.repeat(72));
      const longer = await login('plus1@x.test', 'p'.repeat(72) + 'z');
      const wrong = await login('plus1@x.test', 'something-else-entirely');
      assert.equal(longer.status, 401);
      assert.deepEqual(longer.body, wrong.body, 'an oversized guess looks exactly like a wrong one');
      assert.deepEqual(longer.setCookie ?? [], []);
    });

    test('two passwords that share their first 72 bytes but differ afterward are not the same password', async () => {
      const shared = 'abcdefgh' + 'x'.repeat(64);
      assert.equal(Buffer.byteLength(shared, 'utf8'), 72);
      await account('shared72@x.test', shared);
      assert.equal((await login('shared72@x.test', shared + 'y')).status, 401, 'the appended password must not log in');
      assert.equal((await login('shared72@x.test', shared + 'yyyy')).status, 401);
      assert.equal((await login('shared72@x.test', 'abcdefgh')).status, 401, 'the 8-character prefix is not the password');
      assert.equal((await login('shared72@x.test', shared)).status, 200);
    });

    test('an oversized password far beyond the limit (but within the 200-character validator) is refused generically', async () => {
      await account('huge@x.test', 'h'.repeat(72));
      const r = await login('huge@x.test', 'h'.repeat(199));
      assert.equal(r.status, 401);
      assert.deepEqual(r.body, (await login('huge@x.test', 'nope-nope-nope')).body);
    });
  });

  describe('multibyte UTF-8 is measured in bytes', () => {
    test('a short multibyte password (10 x "é", 20 bytes) logs in: the limit is not character based', async () => {
      await account('short-mb@x.test', 'é'.repeat(10));
      assert.equal((await login('short-mb@x.test', 'é'.repeat(10))).status, 200);
    });

    test('36 x "é" plus one ASCII byte (73 bytes, 37 characters) is refused', async () => {
      await account('mb-plus@x.test', 'é'.repeat(36));
      assert.equal((await login('mb-plus@x.test', 'é'.repeat(36) + 'x')).status, 401);
    });

    test('37 x "é" (74 bytes, 37 characters) is refused even though it has fewer than 72 characters', async () => {
      await account('mb-over@x.test', 'é'.repeat(36));
      assert.equal((await login('mb-over@x.test', 'é'.repeat(37))).status, 401);
    });

    test('a 3-byte character counts as 3 bytes at the boundary', async () => {
      await account('mb3@x.test', '€'.repeat(24));
      assert.equal((await login('mb3@x.test', '€'.repeat(24))).status, 200);
      assert.equal((await login('mb3@x.test', '€'.repeat(24) + '€')).status, 401);
    });
  });

  describe('existing accounts keep working, and their stored hashes are not changed', () => {
    test('an ordinary account logs in, and its stored hash is the same after logging in', async () => {
      await account('legacy@x.test', 'ordinary-password-1');
      const before = (await User.findOne({ email: 'legacy@x.test' }).select('+password').lean()).password;
      assert.match(before, /^\$2[aby]\$/);
      assert.equal((await login('legacy@x.test', 'ordinary-password-1')).status, 200);
      const after = (await User.findOne({ email: 'legacy@x.test' }).select('+password').lean()).password;
      assert.equal(after, before, 'logging in never rewrites the stored hash');
      assert.equal(await bcrypt.compare('ordinary-password-1', after), true);
    });

    test('the stored hash is a plain bcrypt hash of the password (no format change, no pre-hash)', async () => {
      await account('format@x.test', 'format-check-pass-9');
      const stored = (await User.findOne({ email: 'format@x.test' }).select('+password').lean()).password;
      assert.equal(await bcrypt.compare('format-check-pass-9', stored), true);
    });

    test('a wrong password for an existing account is refused with the generic answer', async () => {
      await account('wrong@x.test', 'correct-horse-battery');
      const wrong = await login('wrong@x.test', 'incorrect-horse-battery');
      const missing = await login('nobody-here@x.test', 'incorrect-horse-battery');
      assert.equal(wrong.status, 401);
      assert.deepEqual(wrong.body, missing.body);
    });
  });

  describe('changing the password uses the same byte rule for the current password', () => {
    test('a 73-byte "current password" cannot be used to change a 72-byte password', async () => {
      await account('change@x.test', 'c'.repeat(72));
      const session = await login('change@x.test', 'c'.repeat(72));
      const r = await changePassword(session.cookie, 'c'.repeat(72) + 'z', 'brand-new-password-1');
      assert.equal(r.status, 400);
      assert.equal(r.body.errors[0].field, 'currentPassword');
      assert.equal((await login('change@x.test', 'c'.repeat(72))).status, 200, 'the password did not change');
    });

    test('the exact 72-byte current password changes it, and the new password logs in', async () => {
      await account('change2@x.test', 'd'.repeat(72));
      const session = await login('change2@x.test', 'd'.repeat(72));
      assert.equal((await changePassword(session.cookie, 'd'.repeat(72), 'brand-new-password-2')).status, 200);
      assert.equal((await login('change2@x.test', 'brand-new-password-2')).status, 200);
      assert.equal((await login('change2@x.test', 'd'.repeat(72))).status, 401);
    });
  });
});
