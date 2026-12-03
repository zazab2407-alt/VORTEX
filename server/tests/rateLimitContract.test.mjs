// The general API limiter (applied to every /api request) and the 429 contract the web app depends on. No database is used.
// Limits are NOT changed by this file: it pins the current budget and the response shape.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'development'; // limiters switch off only when NODE_ENV=test

const { apiLimiter, createApiLimiter, trackLimiter, writeLimiter, contactLimiter, authLimiter } = await import('../src/middleware/rateLimiter.js');
const { config } = await import('../src/config/env.js');
const API_LIMIT = config.apiRateLimit; // 600 unless API_RATE_LIMIT says otherwise

const serve = (build) => new Promise((resolve) => {
  const app = express();
  app.use(express.json());
  build(app);
  const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
});

describe('apiLimiter: API_RATE_LIMIT (default 600) requests per 15 minutes per IP', () => {
  let ctx; let last;
  before(async () => { ctx = await serve((app) => app.use('/api', apiLimiter, (_req, res) => res.json({ success: true }))); });
  after(() => ctx.server.close());

  test('a heavy but realistic browsing session (the whole budget) is never blocked', async () => {
    for (let i = 0; i < API_LIMIT; i++) { last = await fetch(`${ctx.url}/api/products?page=${i}`); assert.equal(last.status, 200, `request ${i + 1}`); }
    assert.equal(last.headers.get('ratelimit-remaining'), '0');
  });
  test('the next request is answered with the contract the web app relies on: 429 + JSON + Retry-After + RateLimit headers', async () => {
    const r = await fetch(`${ctx.url}/api/products`);
    assert.equal(r.status, 429);
    assert.match(r.headers.get('content-type'), /application\/json/);
    const body = await r.json();
    assert.equal(body.success, false);
    assert.match(body.message, /Too many requests/);
    const retry = Number(r.headers.get('retry-after'));
    assert.ok(retry > 0 && retry <= 900, `Retry-After should be within the 15 minute window, got ${retry}`);
    assert.equal(r.headers.get('ratelimit-limit'), String(API_LIMIT));
  });
});

describe('every limiter answers with the same JSON error shape (so the client can always show a message)', () => {
  const cases = { trackLimiter, writeLimiter, contactLimiter, authLimiter };
  for (const [name, limiter] of Object.entries(cases)) {
    test(`${name}: 429 body is { success:false, message } with Retry-After`, async () => {
      // failing handler so the failure-only limiters (authLimiter, trackLimiter) count each request
      const ctx = await serve((app) => app.post('/x', limiter, (_req, res) => res.status(401).json({ success: false, message: 'nope' })));
      try {
        let r;
        for (let i = 0; i < 40; i++) { r = await fetch(`${ctx.url}/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); if (r.status === 429) break; }
        assert.equal(r.status, 429, 'limit was reached');
        const body = await r.json();
        assert.equal(body.success, false);
        assert.equal(typeof body.message, 'string');
        assert.ok(Number(r.headers.get('retry-after')) > 0);
      } finally { ctx.server.close(); }
    });
  }
});

describe('the limiter budget does not count things it should not', () => {
  test('/uploads images are outside /api and therefore never use the API budget (wiring check)', async () => {
    const fs = await import('node:fs');
    const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
    const uploadsAt = app.indexOf("app.use('/uploads'"); const apiAt = app.indexOf("app.use('/api'");
    assert.ok(uploadsAt > -1 && apiAt > -1);
    assert.doesNotMatch(app.slice(uploadsAt, apiAt), /apiLimiter/, 'static images must not be rate limited by the API limiter');
  });
  test('the CORS config exposes Retry-After so a web app on another origin can read it (wiring check)', async () => {
    const fs = await import('node:fs');
    assert.match(fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8'), /exposedHeaders:\s*\['Retry-After'\]/);
  });
});

describe('apiLimiter configuration', () => {
  test('defaults to 600 (not the old 300) when API_RATE_LIMIT is not set', () => { assert.equal(config.apiRateLimit, 600); });
  test('createApiLimiter({ limit }) enforces exactly that many requests, then 429', async () => {
    const ctx = await serve((app) => app.use('/api', createApiLimiter({ limit: 3 }), (_req, res) => res.json({ success: true })));
    try {
      for (let i = 0; i < 3; i++) assert.equal((await fetch(`${ctx.url}/api/x`)).status, 200);
      assert.equal((await fetch(`${ctx.url}/api/x`)).status, 429);
    } finally { ctx.server.close(); }
  });
  test('API_RATE_LIMIT is read from the environment; junk and out-of-range values fall back to 600', async () => {
    const { execFileSync } = await import('node:child_process');
    const read = (v) => Number(execFileSync(process.execPath, ['-e', "import('./src/config/env.js').then((m)=>console.log(m.config.apiRateLimit))"], {
      cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, MONGO_URI: 'mongodb://127.0.0.1:1/x', JWT_SECRET: 'test-secret-test-secret-test-secret-123', NODE_ENV: 'test', ...(v === undefined ? {} : { API_RATE_LIMIT: v }) },
    }).toString().trim().split('\n').pop());
    assert.equal(read('1500'), 1500); assert.equal(read('abc'), 600); assert.equal(read('10'), 600); assert.equal(read('1e9'), 600); assert.equal(read('12.5'), 600); assert.equal(read(undefined), 600);
  });
});