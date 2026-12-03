// Server hardening regressions: image URL validation, Unicode search, validators, wishlist limit, logged-out admin cookie, route order.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';
import { isValidImageUrl } from '../src/validators/imageUrl.js';
import { wordStartRegex } from '../src/utils/productQuery.js';

const HEX32 = 'a'.repeat(32);

describe('image URL validator (one rule for products and categories)', () => {
  test('accepts https, our own uploads and the approved catalogue paths', () => {
    for (const ok of [
      'https://images.example.com/a/b.jpg', 'https://cdn.example.com/x?w=800&q=80',
      `/uploads/${HEX32}.webp`, `/uploads/products/${HEX32}.webp`,
      '/images/products/demo/flux-high-waist-leggings.webp', '/images/products/placeholder.webp', '/images/categories/tops.webp', '/images/site/hero.webp',
    ]) assert.equal(isValidImageUrl(ok), true, ok);
  });
  test('refuses every malicious or malformed input', () => {
    const bad = [
      'http://images.example.com/a.jpg', 'HTTP://images.example.com/a.jpg', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:image/png;base64,AAAA', 'ftp://x.example.com/a.jpg', 'file:///etc/passwd',
      '//evil.example.com/a.jpg', 'https://user:pw@images.example.com/a.jpg', 'https://localhost/a.jpg', 'https:///a.jpg', 'https://',
      '/images/../../etc/passwd', '/images/products/demo/../../../secret.webp', '/uploads/../etc/passwd', `/uploads/products/..${HEX32}.webp`,
      '/images/%2e%2e/secret.webp', '/images/%2E%2E/secret.webp', '/images/products/%2e%2e%2fsecret.webp', '/images/products/demo/x%00.webp',
      '/images\\products\\demo\\x.webp', 'https://example.com\\@evil.com/a.jpg', '\\\\server\\share\\a.webp',
      '/uploads/not-hex.webp', `/uploads/${HEX32}.png`, `/uploads/${HEX32}.webp?x=1`, `/uploads/other/${HEX32}.webp`, '/images/products/demo/x.svg', '/images/secret.webp', '/etc/passwd', 'relative/path.webp',
      '', ' ', '/images/products/demo/a b.webp', 'https://example.com/a b.jpg', 'https://example.com/a\n.jpg', `https://example.com/${'a'.repeat(500)}`,
      null, undefined, 5, {}, [], ['https://example.com/a.jpg'],
    ];
    for (const b of bad) assert.equal(isValidImageUrl(b), false, JSON.stringify(b));
  });
});

describe('product search matches any script (Unicode word start)', () => {
  const m = (term, text) => wordStartRegex(term).test(text);
  test('Latin behaviour is unchanged', () => {
    assert.ok(m('hood', 'Zip Hoodie')); assert.ok(m('tee', 'Apex Tee')); assert.equal(m('tee', 'Steel bottle'), false);
  });
  test('Arabic, Cyrillic, accented letters and digits of other scripts', () => {
    assert.ok(m('قميص', 'قميص رياضي')); assert.ok(m('رياضي', 'قميص رياضي'), 'second word');
    assert.equal(m('ميص', 'قميص رياضي'), false, 'must be the START of a word');
    assert.ok(m('куртка', 'Спортивная куртка')); assert.ok(m('café', 'Le Café Noir')); assert.ok(m('É', 'été')); assert.ok(m('٣', 'مقاس ٣'));
  });
  test('regex metacharacters in the term are literal', () => { assert.equal(m('a.c', 'abc'), false); assert.ok(m('a.c', 'a.c')); assert.doesNotThrow(() => wordStartRegex('(['));});
});

const t0 = testUri('hardening');
describe('hardening (database)', { skip: !t0 && 'set MONGO_TEST_URI to run database tests' }, () => {
  let t; let cat;
  before(async () => { t = await setupApi('hardening'); cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id); });
  after(async () => { if (t) await t.close(); });

  const body = (over = {}) => ({ name: 'Hardening Tee', description: 'A test product for validators.', price: 10, images: [`/uploads/products/${HEX32}.webp`], category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }], ...over });
  const make = (over, cookie = t.adminCookie) => t.call('POST', '/products', { cookie, body: body(over) });

  test('products: malicious image values are rejected, good ones accepted', async () => {
    for (const bad of ['http://x.example.com/a.jpg', 'javascript:alert(1)', '/images/../../etc/passwd', '/images/%2e%2e/x.webp', '/images\\x.webp', '/uploads/x.webp']) {
      const r = await make({ name: `Bad ${Math.random()}`, images: [bad] }); assert.equal(r.status, 400, bad); assert.match(JSON.stringify(r.body), /image/i);
    }
    assert.equal((await make({ name: 'Good HTTPS', images: ['https://cdn.example.com/a.jpg'] })).status, 201);
    assert.equal((await make({ name: 'Good Local', images: ['/images/products/demo/flux-high-waist-leggings.webp'] })).status, 201);
  });
  test('categories: the same validator is used', async () => {
    for (const bad of ['http://x.example.com/a.jpg', 'javascript:alert(1)', '/images/../x.webp', '/images/%2e%2e/x.webp', '/images\\x.webp']) {
      assert.equal((await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: `Cat ${Math.random().toString(36).slice(2, 8)}`, image: bad } })).status, 400, bad);
    }
    assert.equal((await t.call('POST', '/categories', { cookie: t.adminCookie, body: { name: 'Valid Image Cat', image: '/images/categories/tops.webp' } })).status, 201);
  });

  test('sizes are trimmed before the duplicate check; colour names are unique ignoring case', async () => {
    assert.equal((await make({ name: 'Dup Size A', sizes: ['M', ' M '] })).status, 400, "'M' and ' M '");
    assert.equal((await make({ name: 'Dup Size B', sizes: ['XL', 'xl'] })).status, 400, "'XL' and 'xl'");
    assert.equal((await make({ name: 'Dup Colour', colors: [{ name: 'Red', hex: '#ff0000' }, { name: 'red', hex: '#ff0001' }] })).status, 400);
    assert.equal((await make({ name: 'Dup Colour Pad', colors: [{ name: 'Red', hex: '#ff0000' }, { name: ' RED ', hex: '#ff0001' }] })).status, 400);
    const ok = await make({ name: 'Trimmed Sizes', sizes: [' S', 'M '] });
    assert.equal(ok.status, 201); assert.deepEqual(ok.body.data.sizes, ['S', 'M'], 'stored trimmed');
  });

  test('searching in Arabic finds an Arabic-named product (real MongoDB, Unicode flag)', async () => {
    assert.equal((await make({ name: 'قميص رياضي أسود', description: 'قميص رياضي مريح للتمارين اليومية.' })).status, 201);
    for (const q of ['قميص', 'رياضي']) {
      const r = await t.call('GET', `/products?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200); assert.ok(r.body.data.some((p) => p.name.startsWith('قميص')), q);
    }
    assert.equal((await t.call('GET', `/products?q=${encodeURIComponent('ميص')}`)).body.data.some((p) => p.name.startsWith('قميص')), false, 'mid-word does not match');
  });

  test('wishlist: 12 concurrent saves into a list with ONE free slot let exactly one through', async () => {
    const { Wishlist, Product } = t.models; const { MAX_WISHLIST_ITEMS } = await import('../src/models/Wishlist.js');
    const filler = Array.from({ length: MAX_WISHLIST_ITEMS - 1 }, () => new t.mongoose.Types.ObjectId());
    await Wishlist.deleteMany({ user: t.users.alice._id });
    await Wishlist.create({ user: t.users.alice._id, products: filler });
    const ids = (await Product.find({ isActive: true }).limit(12).select('_id').lean()).map((p) => String(p._id));
    const results = await Promise.all(ids.map((id) => t.call('PUT', `/wishlist/${id}`, { cookie: t.aliceCookie })));
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [200, ...Array(11).fill(409)], `statuses: ${codes}`);
    assert.equal((await Wishlist.findOne({ user: t.users.alice._id })).products.length, MAX_WISHLIST_ITEMS, 'never beyond the limit');
    // saving an already-saved product when full is still a harmless 200
    const saved = String((await Wishlist.findOne({ user: t.users.alice._id })).products.at(-1));
    assert.equal((await t.call('PUT', `/wishlist/${saved}`, { cookie: t.aliceCookie })).status, 200);
  });

  test('a logged-out admin cookie is treated as a guest at checkout, not as an admin (isRevoked, like auth.js)', async () => {
    const { default: express } = await import('express'); const { default: cookieParser } = await import('cookie-parser');
    const { blockAdminShopping } = await import('../src/middleware/shopperGuard.js');
    const app = express(); app.use(cookieParser()); app.get('/probe', blockAdminShopping, (_q, r) => r.json({ ok: true }));
    app.use((err, _q, r, _n) => r.status(err.status ?? 500).json({ message: err.message }));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); }); const url = `http://127.0.0.1:${srv.address().port}/probe`;
    try {
      const fresh = await t.call('POST', '/auth/login', { body: { email: 'admin@x.test', password: 'password-12345' } });
      assert.equal((await fetch(url, { headers: { cookie: fresh.cookie } })).status, 403, 'a live admin session is refused');
      assert.equal((await t.call('POST', '/auth/logout', { cookie: fresh.cookie })).status, 200);
      assert.equal((await fetch(url, { headers: { cookie: fresh.cookie } })).status, 200, 'after logout the same cookie is just a guest');
    } finally { srv.close(); }
  });

  test('order creation: the rate limiter runs BEFORE optionalAuth (middleware order)', async () => {
    const { default: router } = await import('../src/routes/orderRoutes.js');
    const { writeLimiter } = await import('../src/middleware/rateLimiter.js'); const { optionalAuth } = await import('../src/middleware/auth.js'); const { blockAdminShopping } = await import('../src/middleware/shopperGuard.js');
    const layer = router.stack.find((l) => l.route?.path === '/' && l.route.methods.post);
    const chain = layer.route.stack.map((s) => s.handle);
    const at = (fn) => chain.indexOf(fn);
    assert.ok(at(writeLimiter) >= 0 && at(optionalAuth) >= 0 && at(blockAdminShopping) >= 0, 'all three present');
    assert.ok(at(writeLimiter) < at(optionalAuth), 'limiter before optionalAuth'); assert.ok(at(optionalAuth) < at(blockAdminShopping));
  });
});
