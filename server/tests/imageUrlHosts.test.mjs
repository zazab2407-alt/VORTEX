// Regression: a product or category image must never point at a private or local machine (the visitor's browser would load it
// from inside their own network). No database needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isValidImageUrl } from '../src/validators/imageUrl.js';

describe('external image hosts', () => {
  test('normal public https images are accepted', () => {
    for (const ok of ['https://images.example-cdn.com/a.jpg', 'https://cdn.shop.com/p/tee.webp', '/uploads/0123456789abcdef0123456789abcdef.webp']) {
      assert.equal(isValidImageUrl(ok), true, ok);
    }
  });
  test('IP literals, localhost, [IPv6] and internal names are refused', () => {
    for (const bad of [
      'https://127.0.0.1/a.jpg', 'https://10.0.0.5/a.jpg', 'https://192.168.1.10/a.jpg', 'https://169.254.169.254/latest/meta-data',
      'https://localhost/a.jpg', 'https://printer.local/a.jpg', 'https://db.internal/a.jpg', 'https://[::1]/a.jpg', 'https://[fd00::1]/a.jpg',
    ]) {
      assert.equal(isValidImageUrl(bad), false, bad);
    }
  });
  test('credentials and non-https schemes are still refused', () => {
    assert.equal(isValidImageUrl('https://user:pw@cdn.shop.com/a.jpg'), false);
    assert.equal(isValidImageUrl('http://cdn.shop.com/a.jpg'), false);
    assert.equal(isValidImageUrl('javascript:alert(1)'), false);
  });
});
