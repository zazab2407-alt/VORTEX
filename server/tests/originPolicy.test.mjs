// Origin policy for CORS and CSRF: development allows localhost on any port (Vite picks free ports); production is strict.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createOriginPolicy, normalizeOrigin } from '../src/utils/originPolicy.js';
import { createCsrfGuard } from '../src/middleware/csrf.js';

const CLIENTS = ['http://localhost:5173', 'https://shop.example.com/'];
const dev = createOriginPolicy({ clientUrls: CLIENTS, isProd: false });
const prod = createOriginPolicy({ clientUrls: CLIENTS, isProd: true });

describe('normalizeOrigin', () => {
  test('keeps scheme, host and port, drops paths and trailing slashes', () => {
    assert.equal(normalizeOrigin('https://shop.example.com/'), 'https://shop.example.com');
    assert.equal(normalizeOrigin('http://localhost:5174'), 'http://localhost:5174');
  });
  test('rejects the opaque "null", other schemes and garbage', () => {
    for (const v of ['null', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', '', '   ', undefined]) assert.equal(normalizeOrigin(v), null, String(v));
  });
});

describe('development: allowed localhost origins', () => {
  for (const origin of ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5180', 'http://127.0.0.1:5174', 'http://localhost', 'https://localhost:5174', 'HTTP://LOCALHOST:5175']) {
    test(`allows ${origin}`, () => assert.equal(dev.isAllowed(origin), true));
  }
  test('still allows the configured CLIENT_URL origins', () => {
    assert.equal(dev.isAllowed('https://shop.example.com'), true);
  });
});

describe('rejected origins (development and production)', () => {
  const hostile = [
    'https://evil.example', 'http://localhost.evil.example', 'http://localhost.evil.example:5174', 'http://evil.example:5174',
    'http://192.168.1.20:5174', 'http://10.0.0.5:5174', 'null', 'file:///etc/passwd', 'not a url', '',
    'https://shop.example.com.evil.example', 'http://shop.example.com', 'https://evilshop.example.com',
  ];
  for (const origin of hostile) {
    test(`development refuses ${JSON.stringify(origin)}`, () => assert.equal(dev.isAllowed(origin), false));
    test(`production refuses ${JSON.stringify(origin)}`, () => assert.equal(prod.isAllowed(origin), false));
  }
});

describe('production restrictions', () => {
  test('production allows the configured CLIENT_URL origins exactly', () => {
    assert.equal(prod.isAllowed('http://localhost:5173'), true);
    assert.equal(prod.isAllowed('https://shop.example.com'), true);
  });
  test('production refuses localhost on any port that is not configured', () => {
    for (const origin of ['http://localhost:5174', 'http://localhost:3000', 'http://127.0.0.1:5173']) assert.equal(prod.isAllowed(origin), false, origin);
  });
  test('production never enables the development rule', () => {
    assert.equal(prod.allowsLocalDev, false);
    assert.equal(dev.allowsLocalDev, true);
  });
  test('no wildcard: an empty CLIENT_URL list allows no cross-origin browser origin in production', () => {
    const none = createOriginPolicy({ clientUrls: [], isProd: true });
    assert.equal(none.isAllowed('http://localhost:5173'), false);
    assert.equal(none.isAllowed('https://shop.example.com'), false);
  });
});

describe('CSRF guard: development localhost rule and production strictness', () => {
  let devServer; let prodServer; let devBase; let prodBase;
  const make = (opts) => {
    const app = express();
    app.use(createCsrfGuard({ allowedOrigins: CLIENTS, ...opts }));
    app.all('/api/thing', (_req, res) => res.json({ ok: true }));
    // eslint-disable-next-line no-unused-vars
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ success: false, message: err.message }));
    return app;
  };
  test('setup', async () => {
    devServer = make({ allowLocalDev: true }).listen(0); prodServer = make({ allowLocalDev: false }).listen(0);
    await Promise.all([new Promise((r) => devServer.once('listening', r)), new Promise((r) => prodServer.once('listening', r))]);
    devBase = `http://127.0.0.1:${devServer.address().port}/api/thing`; prodBase = `http://127.0.0.1:${prodServer.address().port}/api/thing`;
  });
  const post = (base, origin) => fetch(base, { method: 'POST', headers: { 'x-requested-with': 'vortex-web', 'content-type': 'application/json', origin }, body: '{}' });

  test('development: a POST from localhost:5174 is accepted (Vite picked the next port)', async () => {
    assert.equal((await post(devBase, 'http://localhost:5174')).status, 200);
  });
  test('development: unauthorized origins are still refused with the same message', async () => {
    const r = await post(devBase, 'https://evil.example');
    assert.equal(r.status, 403); assert.match((await r.json()).message, /origin is not allowed/);
  });
  test('production: localhost:5174 is refused', async () => {
    assert.equal((await post(prodBase, 'http://localhost:5174')).status, 403);
  });
  test('production: the configured client origin is still accepted', async () => {
    assert.equal((await post(prodBase, 'https://shop.example.com')).status, 200);
  });
  test('production: a missing custom header is refused even from a valid origin', async () => {
    const r = await fetch(prodBase, { method: 'POST', headers: { origin: 'https://shop.example.com', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
  });
  test('teardown', async () => {
    await Promise.all([new Promise((r) => devServer.close(r)), new Promise((r) => prodServer.close(r))]);
  });
});
