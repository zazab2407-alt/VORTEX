import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createCsrfGuard } from '../src/middleware/csrf.js';

const HEADER = { 'x-requested-with': 'vortex-web' };
const ALLOWED = ['http://localhost:5173', 'https://shop.example.com/']; // trailing slash on purpose: normalised

let server; let base;
before(async () => {
  const app = express();
  app.use(createCsrfGuard({ allowedOrigins: ALLOWED }));
  app.all('/api/thing', (_req, res) => res.json({ ok: true })); // stands in for any state-changing endpoint
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ success: false, message: err.message }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/thing`;
});
after(() => server.close());

const send = (method, headers = {}, body) => fetch(base, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body });

describe('CSRF guard: legitimate requests keep working', () => {
  test('the web app (allowed origin + custom header) can POST, PUT, PATCH and DELETE', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal((await send(m, { ...HEADER, origin: 'http://localhost:5173' }, m === 'DELETE' ? undefined : '{}')).status, 200, m);
    }
  });
  test('an allowed origin written with a trailing slash in CLIENT_URL still matches', async () => {
    assert.equal((await send('POST', { ...HEADER, origin: 'https://shop.example.com' }, '{}')).status, 200);
  });
  test('a same-origin request (Origin host equals Host) passes even if CLIENT_URL does not list it', async () => {
    const host = new URL(base).host;
    assert.equal((await send('POST', { ...HEADER, origin: `http://${host}` }, '{}')).status, 200);
  });
  test('requests with no Origin (curl, server to server) still pass when they carry the header', async () => {
    assert.equal((await send('POST', HEADER, '{}')).status, 200);
  });
  test('safe methods are never blocked, whatever the origin', async () => {
    assert.equal((await send('GET', { origin: 'https://evil.example' })).status, 200);
    assert.equal((await send('HEAD', { origin: 'https://evil.example' })).status, 200);
  });
});

describe('CSRF guard: simulated cross-site attacks are refused', () => {
  test('a cross-site <form> post (no custom header) is refused', async () => {
    const r = await send('POST', { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, 'a=b');
    assert.equal(r.status, 403);
  });
  test('a form post that omits the header is refused even from an allowed origin', async () => {
    assert.equal((await send('POST', { origin: 'http://localhost:5173' }, '{}')).status, 403);
  });
  test('a script on another site that somehow adds the custom header is refused by the Origin check', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await send(m, { ...HEADER, origin: 'https://evil.example' }, m === 'DELETE' ? undefined : '{}');
      assert.equal(r.status, 403, m);
      assert.match((await r.json()).message, /origin/i);
    }
  });
  test('look-alike origins are refused (suffix, other scheme, other port)', async () => {
    for (const origin of ['https://shop.example.com.evil.example', 'http://shop.example.com', 'http://localhost:5174', 'https://evilshop.example.com']) {
      assert.equal((await send('POST', { ...HEADER, origin }, '{}')).status, 403, origin);
    }
  });
  test('the opaque "null" origin (sandboxed iframe, redirect chain) is refused', async () => {
    assert.equal((await send('POST', { ...HEADER, origin: 'null' }, '{}')).status, 403);
  });
  test('a wrong header value is refused', async () => {
    assert.equal((await send('POST', { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:5173' }, '{}')).status, 403);
  });
});
