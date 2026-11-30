import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { securityHeaders } from '../src/middleware/securityHeaders.js';

const start = (isProd) => new Promise((resolve) => {
  const app = express();
  app.use(securityHeaders({ isProd }));
  app.get('/x', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/x` }));
});

describe('HTTP security headers (development)', () => {
  let ctx; let res;
  before(async () => { ctx = await start(false); res = await fetch(ctx.url); });
  after(() => ctx.server.close());

  test('strict Content-Security-Policy for an API that never serves pages', () => {
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'none'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  });
  test('nosniff, frame denial, no referrer', () => {
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  });
  test('Permissions-Policy disables powerful browser features', () => {
    const pp = res.headers.get('permissions-policy');
    for (const f of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()']) assert.ok(pp.includes(f), `${f} missing`);
  });
  test('uploaded images can still be embedded by the web app (cross-origin resource policy)', () => {
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  });
  test('HSTS is NOT sent in development (it would poison http://localhost)', () => {
    assert.equal(res.headers.get('strict-transport-security'), null);
  });
  test('no X-Powered-By style leaks from the helmet layer', () => {
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});

describe('HTTP security headers (production)', () => {
  let ctx; let res;
  before(async () => { ctx = await start(true); res = await fetch(ctx.url); });
  after(() => ctx.server.close());

  test('HSTS is sent, 180 days, without includeSubDomains or preload (deployment decisions)', () => {
    const h = res.headers.get('strict-transport-security');
    assert.match(h, /max-age=15552000/);
    assert.doesNotMatch(h, /includeSubDomains|preload/i);
  });
  test('all other protections are still present', () => {
    assert.ok(res.headers.get('content-security-policy'));
    assert.ok(res.headers.get('permissions-policy'));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });
});
