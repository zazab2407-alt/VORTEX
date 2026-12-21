// Response compression: the public catalogue is compressed; anything that can carry session or personal data never is (BREACH).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('compression') && 'set MONGO_TEST_URI to run database tests';

describe('API response compression', { skip }, () => {
  let t;
  before(async () => { t = await setupApi('compression'); });
  after(async () => { if (t) await t.close(); });
  const get = (path, enc = 'gzip', cookie) => t.call('GET', path, { headers: { 'accept-encoding': enc }, cookie });

  test('the public product list is gzip-compressed when the client accepts it, and says so in Vary', async () => {
    const r = await get('/products?limit=50');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-encoding') || '', /gzip/);
    assert.match(r.headers.get('vary') || '', /Accept-Encoding/i);
    assert.ok(r.body.data.length > 10, 'the body still decodes to the full catalogue');
  });

  test('it is NOT compressed when the client does not ask for it', async () => {
    const r = await get('/products?limit=50', 'identity');
    assert.equal(r.status, 200);
    assert.ok(!r.headers.get('content-encoding'));
  });

  test('responses that carry account, order, wishlist or admin data are never compressed', async () => {
    for (const [path, cookie] of [['/auth/me', t.aliceCookie], ['/orders/mine', t.aliceCookie], ['/wishlist', t.aliceCookie], ['/admin/orders', t.adminCookie]]) {
      const r = await get(path, 'gzip', cookie);
      assert.ok(r.status < 500, `${path} answered ${r.status}`);
      assert.ok(!r.headers.get('content-encoding'), `${path} must not be compressed`);
    }
  });
});
