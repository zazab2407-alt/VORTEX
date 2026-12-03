import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

// The limiters switch themselves off when NODE_ENV=test, so run as development. No database is used or contacted.
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'development';

const { createRegisterLimiter, createAccountLoginLimiter, REGISTER_LIMIT, REGISTER_WINDOW_MS, ACCOUNT_LOGIN_LIMIT } = await import('../src/middleware/rateLimiter.js');
/**
 * Moves the clock forward instead of waiting for it: Date is mocked (starting at the real time) and advanced just past the
 * limiter window, so "the block expires" is checked deterministically, with no real sleeping and no timing flakiness.
 * The mock is restored automatically when the test ends.
 */
async function pastWindow(t, windowMs) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(windowMs + 1);
}

const serve = (build) => new Promise((resolve) => {
  const app = express();
  app.use(express.json());
  build(app);
  const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
});
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('Registration limiter', () => {
  let ctx;
  before(async () => {
    ctx = await serve((app) => app.post('/register', createRegisterLimiter({ windowMs: 400, limit: 3 }), (_req, res) => res.status(201).json({ ok: true })));
  });
  after(() => ctx.server.close());

  test('production defaults: 20 sign-ups per hour per IP', () => {
    assert.equal(REGISTER_LIMIT, 20);
    assert.equal(REGISTER_WINDOW_MS, 60 * 60 * 1000);
  });
  test('SUCCESSFUL registrations are counted (the old failures-only limiter let them through unlimited)', async () => {
    for (let i = 0; i < 3; i++) assert.equal((await post(`${ctx.url}/register`, { n: i })).status, 201);
    const blocked = await post(`${ctx.url}/register`, { n: 4 });
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.success, false);
    assert.match(body.message, /Too many accounts/);
    assert.ok(blocked.headers.get('ratelimit-limit'), 'standard RateLimit headers are sent');
  });
  test('the block expires by itself: no permanent lockout', async (t) => {
    await pastWindow(t, 400);
    assert.equal((await post(`${ctx.url}/register`, { n: 5 })).status, 201);
  });
});

describe('Per-account login throttle', () => {
  let ctx;
  const PASSWORD = 'right-password';
  before(async () => {
    ctx = await serve((app) => app.post('/login', createAccountLoginLimiter({ windowMs: 400, limit: 3 }), (req, res) => (req.body.password === PASSWORD ? res.json({ ok: true }) : res.status(401).json({ message: 'Invalid email or password' }))));
  });
  after(() => ctx.server.close());

  test('design limit is 30 failed attempts per account per 15 minutes', () => assert.equal(ACCOUNT_LOGIN_LIMIT, 30));

  test('normal use: any number of successful logins is never counted', async () => {
    for (let i = 0; i < 8; i++) assert.equal((await post(`${ctx.url}/login`, { email: 'ok@example.com', password: PASSWORD })).status, 200);
  });
  test('repeated wrong passwords for one account end in 429 even if the case or spacing of the email changes', async () => {
    const variants = ['victim@example.com', ' VICTIM@example.com', 'Victim@Example.com '];
    for (const email of variants) assert.equal((await post(`${ctx.url}/login`, { email, password: 'wrong' })).status, 401);
    const blocked = await post(`${ctx.url}/login`, { email: 'victim@example.COM', password: 'wrong' });
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).message, /Too many attempts/);
  });
  test('other accounts are unaffected by one account being throttled', async () => {
    assert.equal((await post(`${ctx.url}/login`, { email: 'someone-else@example.com', password: PASSWORD })).status, 200);
  });
  test('an unknown email is throttled exactly like a real one, so the response never reveals whether an account exists', async () => {
    for (let i = 0; i < 3; i++) assert.equal((await post(`${ctx.url}/login`, { email: 'does-not-exist@example.com', password: 'wrong' })).status, 401);
    assert.equal((await post(`${ctx.url}/login`, { email: 'does-not-exist@example.com', password: 'wrong' })).status, 429);
  });
  test('limit expiration: after the window the account can log in again (no permanent lockout)', async (t) => {
    await pastWindow(t, 400);
    assert.equal((await post(`${ctx.url}/login`, { email: 'victim@example.com', password: PASSWORD })).status, 200);
  });
  test('requests without an email share a per-IP bucket instead of bypassing the limit', async () => {
    for (let i = 0; i < 3; i++) await post(`${ctx.url}/login`, { password: 'wrong' });
    assert.equal((await post(`${ctx.url}/login`, { password: 'wrong' })).status, 429);
  });
});
