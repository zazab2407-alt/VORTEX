// Rate limits for the registration-code endpoints, and that they are wired to the routes. No database is used.
// The limiters switch themselves off when NODE_ENV=test, so run as development.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'development';

const { createOtpVerifyLimiter, createOtpResendLimiter, OTP_VERIFY_LIMIT, OTP_VERIFY_WINDOW_MS, OTP_RESEND_LIMIT, OTP_RESEND_WINDOW_MS } = await import('../src/middleware/rateLimiter.js');

const serve = (build) => new Promise((resolve) => {
  const app = express(); app.use(express.json()); build(app);
  const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
});
const post = (url, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('otp verify limiter: FAILED attempts per IP', () => {
  let ctx;
  before(async () => { ctx = await serve((app) => app.post('/v', createOtpVerifyLimiter({ limit: 4 }), (req, res) => (req.body.ok ? res.json({ success: true }) : res.status(400).json({ success: false })))); });
  after(() => ctx.server.close());

  test('successful verifications are not counted; the failure after the limit is blocked with the JSON error shape and Retry-After', async () => {
    for (let i = 0; i < 12; i++) assert.equal((await post(`${ctx.url}/v`, { ok: true })).status, 200, `success ${i}`);
    for (let i = 0; i < 4; i++) assert.equal((await post(`${ctx.url}/v`, {})).status, 400, `failure ${i + 1}`);
    const blocked = await post(`${ctx.url}/v`, {});
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.success, false); assert.match(body.message, /Too many attempts/);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  });
  test('the shipped defaults: 10 failures per 15 minutes', () => { assert.deepEqual([OTP_VERIFY_LIMIT, OTP_VERIFY_WINDOW_MS], [10, 15 * 60 * 1000]); });
});

describe('otp resend limiter: every request counted', () => {
  let ctx;
  before(async () => { ctx = await serve((app) => app.post('/r', createOtpResendLimiter({ limit: 3 }), (_req, res) => res.json({ success: true }))); });
  after(() => ctx.server.close());

  test('the request after the limit is blocked even though every earlier one succeeded', async () => {
    for (let i = 0; i < 3; i++) assert.equal((await post(`${ctx.url}/r`, { email: 'a@x.test' })).status, 200, `request ${i + 1}`);
    const blocked = await post(`${ctx.url}/r`, { email: 'a@x.test' });
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.success, false); assert.match(body.message, /Too many code requests/);
  });
  test('the shipped defaults: 10 requests per hour', () => { assert.deepEqual([OTP_RESEND_LIMIT, OTP_RESEND_WINDOW_MS], [10, 60 * 60 * 1000]); });
});

describe('wiring', () => {
  const routes = fs.readFileSync(new URL('../src/routes/authRoutes.js', import.meta.url), 'utf8');
  test('each endpoint applies its limiter BEFORE validation and the handler', () => {
    assert.match(routes, /router\.post\('\/register\/verify', otpVerifyLimiter, verifyRegistrationBody, validate, registration\.verifyRegistrationCode\)/);
    assert.match(routes, /router\.post\('\/register\/resend', otpResendLimiter, resendRegistrationCodeBody, validate, registration\.resendRegistrationCode\)/);
  });
  test('registration still has both its limiters', () => {
    assert.match(routes, /router\.post\('\/register', authLimiter, registerLimiter, registerBody, validate, ctrl\.register\)/);
  });
  test('the old link endpoints are gone', () => {
    assert.doesNotMatch(routes, /verify-email|resend-verification|emailVerificationController/);
  });
  test('no endpoint hands out a session: the controllers never set a cookie', () => {
    const ctrl = fs.readFileSync(new URL('../src/controllers/registrationController.js', import.meta.url), 'utf8');
    assert.doesNotMatch(ctrl, /setAuthCookie|signToken|res\.cookie/);
    const svc = fs.readFileSync(new URL('../src/controllers/authController.js', import.meta.url), 'utf8');
    const reg = svc.slice(svc.indexOf('export const register'), svc.indexOf('export const login'));
    assert.doesNotMatch(reg, /setAuthCookie|signToken|res\.cookie|status\(201\)/, 'registration cannot create a session');
  });
});
