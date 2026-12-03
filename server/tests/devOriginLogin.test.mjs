// Real app, disposable database: login and authenticated requests from a Vite dev server on a non-default port.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('devorigin') && 'set MONGO_TEST_URI to run database tests';
const PORT_5174 = 'http://localhost:5174';
const EVIL = 'https://evil.example';

describe('development origins: login and authenticated requests', { skip }, () => {
  let t, call;
  before(async () => { t = await setupApi('devorigin'); call = t.call; });
  after(async () => { if (t) await t.close(); });

  const login = (origin, email = 'alice@x.test') => call('POST', '/auth/login', { body: { email, password: 'password-12345' }, headers: { origin } });

  test('login from http://localhost:5174 succeeds and sets the session cookie', async () => {
    const r = await login(PORT_5174);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.cookie && r.cookie.startsWith('vortex_token='), 'session cookie issued');
  });

  test('the login response allows that origin for credentialed CORS (the browser can read it)', async () => {
    const r = await login(PORT_5174);
    assert.equal(r.headers.get('access-control-allow-origin'), PORT_5174);
    assert.equal(r.headers.get('access-control-allow-credentials'), 'true');
  });

  test('CORS preflight for login from localhost:5174 is answered for that origin', async () => {
    const r = await call('OPTIONS', '/auth/login', { headers: { origin: PORT_5174, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-requested-with' } });
    assert.ok(r.status < 300, `preflight status ${r.status}`);
    assert.equal(r.headers.get('access-control-allow-origin'), PORT_5174);
  });

  test('authenticated requests from localhost:5174 work: profile, session probe and cart quote', async () => {
    const cookie = (await login(PORT_5174)).cookie;
    const me = await call('GET', '/auth/me', { cookie, headers: { origin: PORT_5174 } });
    assert.equal(me.status, 200); assert.equal(me.body.data.user.email, 'alice@x.test');
    const probe = await call('GET', '/auth/session', { cookie, headers: { origin: PORT_5174 } });
    assert.equal(probe.status, 200);
    const line = await t.line('flux-high-waist-leggings', 'M', 'Black');
    const quote = await call('POST', '/cart/quote', { cookie, body: { items: [line] }, headers: { origin: PORT_5174 } });
    assert.equal(quote.status, 200);
  });

  test('an authenticated state change (profile update) from localhost:5174 works', async () => {
    const cookie = (await login(PORT_5174)).cookie;
    const r = await call('PATCH', '/auth/me', { cookie, body: { city: 'Cairo' }, headers: { origin: PORT_5174 } });
    assert.equal(r.status, 200); assert.equal(r.body.data.user.city, 'Cairo');
  });

  test('a state change from localhost:5174 WITHOUT the custom header is still refused', async () => {
    const cookie = (await login(PORT_5174)).cookie;
    const r = await call('PATCH', '/auth/me', { cookie, body: { city: 'Cairo' }, csrf: false, headers: { origin: PORT_5174 } });
    assert.equal(r.status, 403);
  });

  test('login from an unauthorized origin is refused with the origin message and sets no cookie', async () => {
    const r = await login(EVIL);
    assert.equal(r.status, 403); assert.match(r.body.message, /origin is not allowed/);
    assert.equal(r.cookie, undefined);
  });

  test('an unauthorized origin gets no CORS grant', async () => {
    const r = await call('OPTIONS', '/auth/login', { headers: { origin: EVIL, 'access-control-request-method': 'POST' } });
    assert.notEqual(r.headers.get('access-control-allow-origin'), EVIL);
  });

  test('a look-alike of a local origin is refused', async () => {
    const r = await login('http://localhost.evil.example:5174');
    assert.equal(r.status, 403);
  });
});
