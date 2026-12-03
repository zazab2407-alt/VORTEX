// Category image validation. Pure: runs the express-validator chains only, so no database or server is needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validationResult } from 'express-validator';
import { categoryBody } from '../src/validators/categoryValidators.js';

async function errorsFor(body, options) {
  const req = { body };
  for (const chain of categoryBody(options)) await chain.run(req);
  return validationResult(req).array({ onlyFirstError: true });
}
const imageErrors = async (image, options) => (await errorsFor({ name: 'Tops', image }, options)).filter((e) => e.path === 'image');

async function assertAccepted(values) {
  for (const image of values) {
    for (const partial of [false, true]) assert.deepEqual(await imageErrors(image, { partial }), [], `${JSON.stringify(image)} (partial: ${partial}) should be accepted`);
  }
}
async function assertRejected(values) {
  for (const image of values) {
    for (const partial of [false, true]) assert.equal((await imageErrors(image, { partial })).length, 1, `${JSON.stringify(image)} (partial: ${partial}) should be rejected`);
  }
}

describe('categoryBody: image', () => {
  test('accepts the approved local /images/ paths', () => assertAccepted(['/images/categories/tops.webp', '/images/categories/hoodies-and-jackets.webp', '/images/site/hero.webp', '/images/products/placeholder.webp', '  /images/categories/tops.webp  ']));

  test('accepts files this server stored (/uploads/<32 hex>.webp)', () => assertAccepted(['/uploads/0123456789abcdef0123456789abcdef.webp', '/uploads/products/0123456789abcdef0123456789abcdef.webp']));

  test('accepts external https URLs', () => assertAccepted(['https://images.unsplash.com/photo-1?auto=format&fit=crop&w=800', 'HTTPS://EXAMPLE.COM/A.JPG']));

  test('rejects plain http, javascript: and other schemes', () => assertRejected(['http://example.com/a.jpg', 'HTTP://EXAMPLE.COM/A.JPG', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'ftp://example.com/a.jpg', 'file:///etc/passwd']));

  test('rejects local paths that are not approved or not server-made', () => assertRejected([
    '/images/category.webp', '/uploads/category.webp', '/uploads/products/photo.webp', '/images/categories/unknown/deep.webp', '/images/categories/tops.png',
    '/etc/passwd', '/static/category.webp', '/image/category.webp', '/imagesx/category.webp', 'images/category.webp', 'uploads/category.webp',
    './images/category.webp', '//evil.example/images/a.webp', 'C:\\images\\category.webp',
  ]));

  test('rejects malformed values', () => assertRejected([
    '/images/', '/uploads/', '/images//category.webp', '/images/category.webp/', '/images/my category.webp', '/images\\category.webp',
    '/images/category.webp?x=1', '/images/category.webp#x', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'ftp://example.com/a.jpg',
    'https://', 123, true, { url: '/images/a.webp' }, ['/etc/passwd'],
  ]));

  test('rejects path traversal, plain and encoded', () => assertRejected([
    '/images/../secret', '/uploads/../../.env', '/images/categories/../../.env', '/images/./a.webp', '/images/..', '/images/.env',
    '/images/%2e%2e/secret', '/images/%2E%2E%2Fsecret', '/uploads/..%2f..%2f.env', '/images/%252e%252e/secret', '/images/..%5csecret', '/images/..\\secret',
  ]));

  test('the image stays optional: absent or empty values are skipped', async () => {
    assert.deepEqual(await errorsFor({ name: 'Tops' }), []);
    await assertAccepted(['', '   ', null, undefined]); // whitespace is trimmed to empty first
  });

  test('the name is still required on create and optional on update', async () => {
    assert.deepEqual((await errorsFor({ image: '/images/categories/tops.webp' })).map((e) => e.path), ['name']);
    assert.deepEqual(await errorsFor({ image: '/images/categories/tops.webp' }, { partial: true }), []);
  });
});
