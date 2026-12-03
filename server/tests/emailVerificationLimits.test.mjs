// Rate limits for the two new endpoints, and that they are wired to the routes. No database is used.
// The limiters switch themselves off when NODE_ENV=test, so run as development.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'development';

const { verifyEmailLimiter, resendVerificationLimiter } = await import('../src/middleware/rateLimiter.js');

const serve = (build) => new Promise((resolve) => {
  const app = express(); app.use(express.json()); build(app);
  const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
});
const post = (url, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('verifyEmailLimiter: 10 FAILED attempts per 15 minutes per IP', () => {
  let ctx;
  before(async () => { ctx = await serve((app) => app.post('/v', verifyEmailLimiter, (req, res) => (req.body.ok ? res.json({ success: true }) : res.status(400).json({ success: false })))); });
  after(() => ctx.server.close());

  test('successful confirmations are not counted; the 11th failure is blocked with the JSON error shape and Retry-After', async () => {
    for (let i = 0; i < 25; i++) assert.equal((await post(`${ctx.url}/v`, { ok: true })).status, 200, `success ${i}`);
    for (let i = 0; i < 10; i++) assert.equal((await post(`${ctx.url}/v`, {})).status, 400, `failure ${i + 1}`);
    const blocked = await post(`${ctx.url}/v`, {});
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.success, false); assert.match(body.message, /Too many attempts/);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0 && Number(blocked.headers.get('retry-after')) <= 900);
  });
});

describe('resendVerificationLimiter: 5 requests per hour per IP, all counted', () => {
  let ctx;
  before(async () => { ctx = await serve((app) => app.post('/r', resendVerificationLimiter, (_req, res) => res.json({ success: true }))); });
  after(() => ctx.server.close());

  test('the 6th request is blocked even though every earlier one succeeded', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await post(`${ctx.url}/r`, { email: 'a@x.test' })).status, 200, `request ${i + 1}`);
    const blocked = await post(`${ctx.url}/r`, { email: 'a@x.test' });
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.success, false); assert.match(body.message, /Too many verification email requests/);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0 && Number(blocked.headers.get('retry-after')) <= 3600);
  });
});

describe('wiring', () => {
  const routes = fs.readFileSync(new URL('../src/routes/authRoutes.js', import.meta.url), 'utf8');
  test('each new endpoint applies its limiter BEFORE validation and the handler', () => {
    assert.match(routes, /router\.post\('\/verify-email', verifyEmailLimiter, verifyEmailBody, validate, verification\.verifyEmail\)/);
    assert.match(routes, /router\.post\('\/resend-verification', resendVerificationLimiter, resendVerificationBody, validate, verification\.resendVerification\)/);
  });
  test('registration still has both its limiters', () => {
    assert.match(routes, /router\.post\('\/register', authLimiter, registerLimiter, registerBody, validate, ctrl\.register\)/);
  });
  test('no endpoint hands out a session: the verification controller never sets a cookie', () => {
    const ctrl = fs.readFileSync(new URL('../src/controllers/emailVerificationController.js', import.meta.url), 'utf8');
    assert.doesNotMatch(ctrl, /setAuthCookie|signToken|res\.cookie/);
    const svc = fs.readFileSync(new URL('../src/controllers/authController.js', import.meta.url), 'utf8');
    const reg = svc.slice(svc.indexOf('export const register'), svc.indexOf('export const login'));
    assert.doesNotMatch(reg, /setAuthCookie|signToken|res\.cookie|status\(201\)/, 'registration cannot create a session');
  });
});
