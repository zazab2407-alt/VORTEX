// Rate limits for the password reset by code. The limiter factories are used with small limits on a throwaway express app, so the
// behaviour is checked without a database. NODE_ENV is "development" here: the limiters are switched off only when NODE_ENV=test.
process.env.NODE_ENV = 'development';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'http://localhost:5173';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

const { createResetRequestEmailLimiter, createResetVerifyEmailLimiter } = await import('../src/middleware/rateLimiter.js');

describe('password reset by code: rate limits are per address, and only failures count where stated', () => {
  let server, base;
  before(async () => {
    const app = express();
    app.use(express.json());
    app.post('/request', createResetRequestEmailLimiter({ windowMs: 60_000, limit: 2 }), (_req, res) => res.json({ ok: true }));
    app.post('/verify', createResetVerifyEmailLimiter({ windowMs: 60_000, limit: 3 }), (req, res) => (req.body.ok ? res.json({ ok: true }) : res.status(400).json({ ok: false })));
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((r) => server.close(r)));

  const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  test('code requests are limited per address, however the address is written', async () => {
    const statuses = [];
    for (const email of ['Limit@X.test', ' limit@x.TEST ', 'LIMIT@x.test']) statuses.push((await post('/request', { email })).status);
    assert.deepEqual(statuses, [200, 200, 429], 'the same address after normalisation shares one budget');
  });

  test('another address has its own budget', async () => {
    assert.equal((await post('/request', { email: 'other@x.test' })).status, 200);
  });

  test('failed code checks are limited per address', async () => {
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await post('/verify', { email: 'v@x.test', ok: false })).status);
    assert.deepEqual(statuses, [400, 400, 400]);
    assert.equal((await post('/verify', { email: 'v@x.test', ok: false })).status, 429, 'the fourth failed check is refused');
  });

  test('successful checks are not counted against the budget', async () => {
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await post('/verify', { email: 'ok@x.test', ok: true })).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200]);
  });
});
