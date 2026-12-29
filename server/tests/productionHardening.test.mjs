// Production hardening of the server process: connection keep-alive above a load balancer's idle timeout, a health check that visitors' traffic
// cannot rate-limit, and the shared-counter limiter wiring.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.MONGO_URI ||= 'mongodb://127.0.0.1:1/vortex_test_hardening';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL ||= 'http://localhost:5173';
const { config } = await import('../src/config/env.js');
const { isHealthCheck } = await import('../src/middleware/rateLimiter.js');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('keep-alive timeout', () => {
  test('defaults to 65 s: above the ~60 s idle timeout of common load balancers and far above Node\'s 5 s default', () => {
    assert.equal(config.keepAliveTimeoutMs, 65_000);
    assert.ok(config.keepAliveTimeoutMs > 60_000);
  });
  test('the server applies it, with headersTimeout above it (Node requires that order)', () => {
    const index = read('../src/index.js');
    assert.match(index, /server\.keepAliveTimeout = config\.keepAliveTimeoutMs;/);
    assert.match(index, /server\.headersTimeout = config\.keepAliveTimeoutMs \+ 1_000;/);
  });
  test('KEEP_ALIVE_TIMEOUT_MS is validated: out-of-range or non-numeric values fall back to the default', () => {
    const src = read('../src/config/env.js');
    assert.match(src, /n >= 5_000 && n <= 600_000 \? n : 65_000/);
  });
});

describe('health check and the API rate limit', () => {
  test('the health path is not counted by the general limiter, every other path is', () => {
    assert.equal(isHealthCheck({ path: '/health' }), true);
    for (const p of ['/products', '/auth/login', '/health/extra', '/orders']) assert.equal(isHealthCheck({ path: p }), false, p);
  });
  test('the limiter that skips it is the one mounted on /api', () => {
    const app = read('../src/app.js');
    assert.match(app, /app\.use\('\/api', apiLimiter,/);
    assert.match(read('../src/middleware/rateLimiter.js'), /skip: \(req\) => config\.env === 'test' \|\| isHealthCheck\(req\)/);
  });
});

describe('shared counters', () => {
  test('outside production the default store is memory; the mongo store is selected only by RATE_LIMIT_STORE or NODE_ENV=production', () => {
    assert.equal(config.rateLimitStore, 'memory');
    assert.match(read('../src/config/env.js'), /\(isProd \? 'mongo' : 'memory'\)/);
  });
  test('only the two high-volume limiters opt out of the shared store', () => {
    const src = read('../src/middleware/rateLimiter.js');
    const optOut = src.match(/\{ distributed: false/g) || [];
    assert.equal(optOut.length, 2, 'the general API limiter and the /uploads limiter');
    for (const name of ['authLimiter', 'registerLimiter', 'forgotPasswordLimiter', 'otpVerifyLimiter', 'trackLimiter', 'writeLimiter', 'contactLimiter', 'loginAccountLimiter']) assert.match(src, new RegExp(`export const ${name}\\b`));
  });
});

