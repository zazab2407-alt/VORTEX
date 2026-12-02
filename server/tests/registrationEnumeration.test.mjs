// Issue #13: what registration must not reveal about existing accounts.
// NOT covered, because it is not fixed: a new address answers 201 with a session and a taken one answers 400.
// Hiding that difference needs email verification.
import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { testUri, makeCall, login } from './helpers.mjs';

const uri = testUri('regenum');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';
process.env.MONGO_URI = uri || 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/index.js');

describe('Registration does not describe existing accounts (#13)', { skip }, () => {
  let server, call;
  const password = 'password-12345';
  const register = (email, over = {}) => call('POST', '/auth/register', { body: { name: 'Someone Else', email, password: 'another-pass-99', ...over } });

  before(async () => {
    await mongoose.connect(uri); await mongoose.connection.dropDatabase(); await User.init();
    await User.create({ name: 'Active Customer', email: 'active@x.test', password });
    await User.create({ name: 'Blocked Customer', email: 'blocked@x.test', password, isActive: false });
    await User.create({ name: 'Store Admin', email: 'admin@x.test', password, role: 'admin' });
    await new Promise((r) => { server = app.listen(0, r); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
  });
  after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  test('every kind of existing account gets the same answer, with no cookie', async () => {
    const results = [];
    for (const email of ['active@x.test', 'blocked@x.test', 'admin@x.test', '  ACTIVE@X.TEST  ']) results.push(await register(email));
    for (const r of results) {
      assert.equal(r.status, 400);
      assert.deepEqual(r.body, results[0].body);
      assert.deepEqual(r.setCookie, []);
    }
    assert.deepEqual(Object.keys(results[0].body).sort(), ['message', 'success']);
  });

  test('a refused registration leaves the existing account untouched', async () => {
    const read = () => User.findOne({ email: 'active@x.test' }).select('+password').lean();
    const before = await read();
    await register('active@x.test');
    assert.deepEqual(await read(), before);
    assert.ok(await login(call, 'active@x.test', password), 'the original password still works');
    assert.equal(await User.countDocuments({ email: 'active@x.test' }), 1);
  });

  test('new and taken addresses both pay for one password hash (timing)', async () => {
    const spy = mock.method(bcrypt, 'hash');
    try {
      assert.equal((await register('fresh@x.test')).status, 201);
      assert.equal(spy.mock.callCount(), 1);
      assert.equal((await register('active@x.test')).status, 400);
      assert.equal(spy.mock.callCount(), 2);
    } finally { spy.mock.restore(); }
  });

  test('simultaneous sign-ups for one new address create exactly one account', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => register('race@x.test')));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 400, 400, 400, 400]);
    assert.equal(await User.countDocuments({ email: 'race@x.test' }), 1);
  });
});
