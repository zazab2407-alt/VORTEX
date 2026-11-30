// CORS and CSRF must give the same answer for the same origin, in development and production, and nothing may be a wildcard.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createOriginPolicy } from '../src/utils/originPolicy.js';
import { createCsrfGuard } from '../src/middleware/csrf.js';

const CLIENTS = ['http://localhost:5173', 'https://shop.example.com'];
const ORIGINS = [
  'http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5180', 'https://localhost:5174', 'https://shop.example.com',
  'http://shop.example.com', 'https://shop.example.com.evil.example', 'http://localhost.evil.example:5174', 'https://evil.example',
  'http://192.168.1.10:5174', 'null', 'file:///x', '*', '', 'not a url',
];

const build = (isProd) => {
  const policy = createOriginPolicy({ clientUrls: CLIENTS, isProd });
  const app = express();
  app.use(createCsrfGuard({ allowedOrigins: CLIENTS, allowLocalDev: policy.allowsLocalDev, isOriginAllowed: policy.isAllowed }));
  app.all('/api/x', (_req, res) => res.json({ ok: true }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ success: false, message: err.message }));
  return { policy, app };
};

describe('CORS and CSRF agree on every origin', () => {
  for (const isProd of [false, true]) {
    test(`${isProd ? 'production' : 'development'}: a POST from an origin passes CSRF exactly when the shared policy allows it`, async () => {
      const { policy, app } = build(isProd);
      const server = app.listen(0);
      await new Promise((r) => server.once('listening', r));
      const url = `http://127.0.0.1:${server.address().port}/api/x`;
      try {
        for (const origin of ORIGINS) {
          const r = await fetch(url, { method: 'POST', headers: { 'x-requested-with': 'vortex-web', 'content-type': 'application/json', origin }, body: '{}' });
          assert.equal(r.status === 200, policy.isAllowed(origin), `${origin} (${isProd ? 'prod' : 'dev'}): csrf ${r.status}, policy ${policy.isAllowed(origin)}`);
        }
      } finally { await new Promise((r) => server.close(r)); }
    });
  }

  test('wildcard and "null" origins are never allowed, in any mode', () => {
    for (const isProd of [false, true]) {
      const { policy } = build(isProd);
      assert.equal(policy.isAllowed('*'), false);
      assert.equal(policy.isAllowed('null'), false);
    }
  });
});
