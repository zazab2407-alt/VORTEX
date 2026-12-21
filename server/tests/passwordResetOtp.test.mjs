// Password reset by emailed code: the backend rules. Disposable database only (vortex_test_pwreset). Mail goes to an in-memory sink.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { testUri, makeCall } from './helpers.mjs';
import { createMailSink, until } from './mailSink.mjs';

const uri = testUri('pwreset');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/index.js');
const mailer = await import('../src/services/mailer.js');

const PW = 'old-password-123';
const NEW_PW = 'brand-new-password-1';

describe('password reset by emailed code', { skip }, () => {
  let server, call;
  const sink = createMailSink();
  const forgot = (email) => call('POST', '/auth/forgot-password', { body: { email } });
  const verify = (email, otp) => call('POST', '/auth/forgot-password/verify', { body: { email, otp } });
  const reset = (token, password) => call('POST', '/auth/reset-password', { body: { token, password } });
  const login = (email, password) => call('POST', '/auth/login', { body: { email, password } });
  const codeMails = (email) => sink.to(email).filter((m) => /password reset code/.test(m.subject));
  const codeOf = (email) => /^(\d{6})$/m.exec(codeMails(email).at(-1).text)[1];
  const wrongCode = (code) => (code === '000000' ? '000001' : '000000');
  const row = (email) => User.findOne({ email }).select('+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetAttempts +passwordResetResendAvailableAt +passwordResetTokenHash +passwordResetExpires').lean();
  const makeUser = (email, extra = {}) => User.create({ name: 'Reset Tester', email, password: PW, ...extra });
  /** Pulls the resend cooldown back so a second code may be issued now (the real cooldown is covered by its own test). */
  const passCooldown = (email) => User.updateOne({ email }, { $set: { passwordResetResendAvailableAt: new Date(Date.now() - 1000) } });

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init();
    mailer.setTransportForTests(sink);
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { mailer.setTransportForTests(null); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { sink.clear(); sink.failWith = null; });

  describe('the request step reveals nothing about the address', () => {
    test('a real and an unknown address get the same answer; only the real one gets a code', async () => {
      await makeUser('real@x.test');
      const [a, b] = [await forgot('real@x.test'), await forgot('nobody@x.test')];
      assert.equal(a.status, 200); assert.deepEqual(a.body, b.body);
      await until(() => codeMails('real@x.test').length === 1, 'the code email');
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(codeMails('nobody@x.test').length, 0);
      assert.equal(await User.countDocuments({ email: 'nobody@x.test' }), 0, 'no account is created');
    });

    test('an inactive account and an unconfirmed sign-up get no code', async () => {
      await makeUser('off@x.test', { isActive: false });
      await makeUser('unconfirmed@x.test', { emailVerified: false });
      assert.equal((await forgot('off@x.test')).status, 200);
      assert.equal((await forgot('unconfirmed@x.test')).status, 200);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(codeMails('off@x.test').length, 0);
      assert.equal(codeMails('unconfirmed@x.test').length, 0);
    });

    test('the code is a 6-digit number from the email, and it is the only secret the email carries', async () => {
      await makeUser('shape@x.test');
      await forgot('shape@x.test');
      await until(() => codeMails('shape@x.test').length === 1, 'the code email');
      const m = codeMails('shape@x.test')[0];
      assert.match(codeOf('shape@x.test'), /^\d{6}$/);
      assert.ok(!m.subject.includes(codeOf('shape@x.test')), 'the code is not in the subject line');
      assert.doesNotMatch(m.text, /https?:\/\//, 'no link in the plain-text version');
    });
  });

  describe('the code is never stored in the clear, logged, or returned', () => {
    test('no code, token, or password appears in the database, in logs, or in API answers', async () => {
      await makeUser('secret@x.test');
      const logged = [];
      const origLog = console.log, origErr = console.error, origWarn = console.warn;
      console.log = (...a) => { logged.push(a.join(' ')); }; console.error = (...a) => { logged.push(a.join(' ')); }; console.warn = (...a) => { logged.push(a.join(' ')); };
      let answers, code, hashWhilePending;
      try {
        answers = [await forgot('secret@x.test')];
        await until(() => codeMails('secret@x.test').length === 1, 'the code email');
        code = codeOf('secret@x.test');
        hashWhilePending = (await row('secret@x.test')).passwordResetOtpHash; // read while the code is still pending: it is deleted once used
        answers.push(await verify('secret@x.test', code));
      } finally { console.log = origLog; console.error = origErr; console.warn = origWarn; }
      assert.ok(!logged.some((l) => l.includes(code)), 'the code is not logged');
      assert.ok(!logged.some((l) => l.includes(PW)), 'the password is not logged');
      const body = JSON.stringify(answers.map((a) => a.body));
      assert.ok(!body.includes(code), 'the code is not returned by the API');
      assert.ok(!body.includes(PW));
      const doc = JSON.stringify(await User.findOne({ email: 'secret@x.test' }).select('+password +passwordResetOtpHash +passwordResetTokenHash').lean());
      assert.ok(!doc.includes(`"${code}"`), 'the code is not stored');
      assert.ok(!doc.includes(PW), 'the password is not stored in the clear');
      assert.match(hashWhilePending, /^[a-f0-9]{64}$/, 'only a keyed hash is stored, never the code');
      assert.notEqual(hashWhilePending, code);
    });
  });

  describe('correct, wrong, expired and used codes', () => {
    test('a correct code gives a reset token once; the code is then used up', async () => {
      await makeUser('once@x.test');
      await forgot('once@x.test'); await until(() => codeMails('once@x.test').length === 1, 'code');
      const code = codeOf('once@x.test');
      const ok = await verify('once@x.test', code);
      assert.equal(ok.status, 200); assert.match(ok.body.data.resetToken, /^[A-Za-z0-9_-]{40,}$/);
      assert.equal((await verify('once@x.test', code)).status, 400, 'a used code does not work again');
    });

    test('a wrong code gets the generic answer; five wrong guesses lock the code, even the right one', async () => {
      await makeUser('lock@x.test');
      await forgot('lock@x.test'); await until(() => codeMails('lock@x.test').length === 1, 'code');
      const code = codeOf('lock@x.test');
      const answers = [];
      for (let i = 0; i < 5; i++) answers.push(await verify('lock@x.test', wrongCode(code)));
      assert.deepEqual(answers.map((r) => r.status), [400, 400, 400, 400, 400]);
      assert.deepEqual(answers[0].body, answers[4].body, 'the same answer every time');
      assert.equal((await verify('lock@x.test', code)).status, 400, 'the right code is locked after five wrong guesses');
    });

    test('concurrent wrong guesses cannot exceed the five-attempt limit', async () => {
      await makeUser('race@x.test');
      await forgot('race@x.test'); await until(() => codeMails('race@x.test').length === 1, 'code');
      const code = codeOf('race@x.test');
      await Promise.all(Array.from({ length: 8 }, () => verify('race@x.test', wrongCode(code))));
      const r = await row('race@x.test');
      assert.ok(r.passwordResetAttempts <= 5, `counted ${r.passwordResetAttempts}`);
      assert.equal((await verify('race@x.test', code)).status, 400);
    });

    test('concurrent verification of the right code: exactly one request gets a token', async () => {
      await makeUser('two@x.test');
      await forgot('two@x.test'); await until(() => codeMails('two@x.test').length === 1, 'code');
      const code = codeOf('two@x.test');
      const rs = await Promise.all([verify('two@x.test', code), verify('two@x.test', code)]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 400]);
    });

    test('an expired code is refused with the same answer as a wrong one', async () => {
      await makeUser('late@x.test');
      await forgot('late@x.test'); await until(() => codeMails('late@x.test').length === 1, 'code');
      const code = codeOf('late@x.test');
      await User.updateOne({ email: 'late@x.test' }, { $set: { passwordResetOtpExpiresAt: new Date(Date.now() - 1000) } });
      const expired = await verify('late@x.test', code);
      const wrong = await verify('late@x.test', wrongCode(code));
      assert.equal(expired.status, 400); assert.deepEqual(expired.body, wrong.body);
    });

    test('the code lasts about 10 minutes', async () => {
      await makeUser('ten@x.test');
      await forgot('ten@x.test'); await until(() => codeMails('ten@x.test').length === 1, 'code');
      const minutes = ((await row('ten@x.test')).passwordResetOtpExpiresAt - Date.now()) / 60000;
      assert.ok(minutes > 9 && minutes <= 10, String(minutes));
    });
  });

  describe('resend', () => {
    test('a second request inside the 60-second cooldown sends nothing new', async () => {
      await makeUser('cool@x.test');
      await forgot('cool@x.test'); await until(() => codeMails('cool@x.test').length === 1, 'code');
      const first = codeOf('cool@x.test');
      await forgot('cool@x.test'); await new Promise((r) => setTimeout(r, 300));
      assert.equal(codeMails('cool@x.test').length, 1, 'no second code inside the cooldown');
      assert.equal((await verify('cool@x.test', first)).status, 200, 'the first code still works');
    });

    test('a new code replaces the old one at once: the old code stops working', async () => {
      await makeUser('replace@x.test');
      await forgot('replace@x.test'); await until(() => codeMails('replace@x.test').length === 1, 'code 1');
      const old = codeOf('replace@x.test');
      await passCooldown('replace@x.test');
      await forgot('replace@x.test'); await until(() => codeMails('replace@x.test').length === 2, 'code 2');
      const fresh = codeOf('replace@x.test');
      if (fresh !== old) assert.equal((await verify('replace@x.test', old)).status, 400, 'the old code no longer works');
      assert.equal((await verify('replace@x.test', fresh)).status, 200);
    });

    test('a reset token issued from an older code dies when a newer code is issued', async () => {
      await makeUser('stale@x.test');
      await forgot('stale@x.test'); await until(() => codeMails('stale@x.test').length === 1, 'code 1');
      const tokenFromOld = (await verify('stale@x.test', codeOf('stale@x.test'))).body.data.resetToken;
      await passCooldown('stale@x.test');
      await forgot('stale@x.test'); await until(() => codeMails('stale@x.test').length === 2, 'code 2');
      assert.equal((await reset(tokenFromOld, NEW_PW)).status, 400, 'an old reset token cannot change the password');
      assert.equal((await login('stale@x.test', PW)).status, 200, 'the password did not change');
    });

    test('a failed send releases the cooldown, so the customer can ask again straight away', async () => {
      await makeUser('down@x.test');
      sink.failWith = 'ECONNECTION';
      assert.equal((await forgot('down@x.test')).status, 200, 'the answer is the same whatever the mail server does');
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(codeMails('down@x.test').length, 0);
      sink.failWith = null;
      await forgot('down@x.test');
      await until(() => codeMails('down@x.test').length === 1, 'code after recovery');
    });
  });

  describe('the password changes only through the reset token', () => {
    test('asking for a code does not change the password; the token does, and the old password stops working', async () => {
      await makeUser('change@x.test');
      await forgot('change@x.test'); await until(() => codeMails('change@x.test').length === 1, 'code');
      assert.equal((await login('change@x.test', PW)).status, 200, 'the password is still the old one before any code is entered');
      const token = (await verify('change@x.test', codeOf('change@x.test'))).body.data.resetToken;
      assert.equal((await reset(token, NEW_PW)).status, 200);
      assert.equal((await login('change@x.test', PW)).status, 401);
      assert.equal((await login('change@x.test', NEW_PW)).status, 200, 'the new password logs in');
    });

    test('the reset token is single-use and can never be guessed', async () => {
      await makeUser('guess@x.test');
      await forgot('guess@x.test'); await until(() => codeMails('guess@x.test').length === 1, 'code');
      const token = (await verify('guess@x.test', codeOf('guess@x.test'))).body.data.resetToken;
      assert.equal((await reset(token, NEW_PW)).status, 200);
      assert.equal((await reset(token, 'third-password-789')).status, 400, 'used token');
      assert.equal((await reset('x'.repeat(43), NEW_PW)).status, 400, 'invented token');
      assert.equal((await reset({ $ne: null }, NEW_PW)).status, 400, 'operator injection is refused');
    });

    test('a password change signs out every older session', async () => {
      await makeUser('sessions@x.test');
      const cookie = (await login('sessions@x.test', PW)).cookie;
      await forgot('sessions@x.test'); await until(() => codeMails('sessions@x.test').length === 1, 'code');
      const token = (await verify('sessions@x.test', codeOf('sessions@x.test'))).body.data.resetToken;
      assert.equal((await reset(token, NEW_PW)).status, 200);
      assert.equal((await call('GET', '/auth/me', { cookie })).status, 401);
    });

    test('the new password follows the password policy, measured in bytes', async () => {
      await makeUser('policy@x.test');
      const reset1 = async (pw) => {
        await passCooldown('policy@x.test');
        const before = codeMails('policy@x.test').length;
        await forgot('policy@x.test'); await until(() => codeMails('policy@x.test').length > before, 'a new code');
        const mails = codeMails('policy@x.test');
        const code = /^(\d{6})$/m.exec(mails.at(-1).text)[1];
        const token = (await verify('policy@x.test', code)).body.data.resetToken;
        return reset(token, pw);
      };
      assert.equal((await reset1('short')).status, 400, 'under 8 characters');
      assert.equal((await reset1('z'.repeat(73))).status, 400, '73 bytes');
      assert.equal((await reset1('é'.repeat(37))).status, 400, '37 characters, 74 bytes');
      assert.equal((await reset1('é'.repeat(36))).status, 200, '36 characters, 72 bytes: accepted');
      assert.equal((await login('policy@x.test', 'é'.repeat(36))).status, 200, 'and it logs in');
    });

    test('a reset cannot change a password for an address with no account', async () => {
      const before = await User.countDocuments();
      assert.equal((await verify('nobody-at-all@x.test', '123456')).status, 400);
      assert.equal((await reset('y'.repeat(43), NEW_PW)).status, 400);
      assert.equal(await User.countDocuments(), before, 'nothing is created');
    });
  });
});
