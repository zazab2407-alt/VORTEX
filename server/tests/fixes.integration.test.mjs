/**
 * End-to-end checks against a real MongoDB. Uses the same MONGO_TEST_URI as every other database suite:
 *
 *   MONGO_TEST_URI=mongodb://127.0.0.1:27017/vortex_test node --test tests/fixes.integration.test.mjs
 *
 * Safety: this suite owns ONE throwaway database, "vortex_test_fixes". It refuses to run (and drops nothing) unless the
 * connected database name is a vortex_test_* name, so it can never touch "vortex" or "vortex_playground".
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeCall, login, testUri } from './helpers.mjs';
import { isTestDatabase } from '../src/seed/databaseGuard.js';

const uri = testUri('fixes');
const skip = !uri && 'set MONGO_TEST_URI to run database tests';

Object.assign(process.env, {
  MONGO_URI: uri || 'mongodb://127.0.0.1:1/unused', JWT_SECRET: 'test-secret-test-secret-test-secret-123', NODE_ENV: 'test',
  CLIENT_URL: 'http://localhost:5173', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', // no real mail can leave: empty values win over .env
});

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const models = await import('../src/models/index.js');
const { seedCatalog } = await import('../src/seed/seed.js');
const { setTransportForTests } = await import('../src/services/mailer.js');
const { Product, Category, Order, User } = models;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const key = (n) => `co_${String(n).padStart(32, '0')}`;

describe('Fixes against a real database', { skip }, () => {
  let server, call, admin, alice, bob, users, owned = false;
  const sent = [];
  let mailFails = false;
  const fakeMail = { async sendMail(m) { if (mailFails) throw Object.assign(new Error('refused'), { code: 'ECONNECTION' }); sent.push(m); } };
  const mailsTo = (to, subject) => sent.filter((m) => m.to === to && subject.test(m.subject));
  const until = async (fn) => { for (let i = 0; i < 100 && !(await fn()); i++) await wait(50); assert.ok(await fn(), 'timed out waiting'); };

  const product = (slug) => Product.findOne({ slug });
  const stockOf = async (slug, size, color) => (await product(slug)).getStock(size, color);
  const setRaw = (slug, size, color, stock) => Product.updateOne({ slug, variants: { $elemMatch: { size, color } } }, { $set: { 'variants.$.stock': stock } });
  const line = async (slug, size, color, quantity = 1) => ({ productId: String((await product(slug))._id), size, color, quantity });
  const orderBody = (items, over = {}) => ({ items, customer: { fullName: 'Guest Buyer', email: 'guest@example.com', phone: '+20 100 123 4567' }, shippingAddress: { address: '12 Nile Corniche', city: 'Cairo' }, ...over });

  before(async () => {
    await mongoose.connect(uri);
    // Positively verify the connected database is the disposable one BEFORE anything is dropped.
    assert.ok(isTestDatabase(mongoose.connection.name) && mongoose.connection.name === 'vortex_test_fixes', `refusing to touch database "${mongoose.connection.name}"`);
    await mongoose.connection.dropDatabase(); // start from empty so the checks below never depend on leftovers    owned = true;
    await Promise.all(Object.values(models).filter((m) => m?.init).map((m) => m.init()));
    await seedCatalog();
    setTransportForTests(fakeMail);
    server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    call = makeCall(`http://127.0.0.1:${server.address().port}/api`);
    const mk = (email, name, role = 'customer') => User.create({ name, email, password: 'password-12345', role });
    users = { admin: await mk('admin@x.test', 'Admin Amy', 'admin'), alice: await mk('alice@x.test', 'Alice Adams'), bob: await mk('bob@x.test', 'Bob Brown') };
    admin = await login(call, 'admin@x.test', 'password-12345');
    alice = await login(call, 'alice@x.test', 'password-12345');
    bob = await login(call, 'bob@x.test', 'password-12345');
  });
  after(async () => {
    setTransportForTests(null);
    if (server) await new Promise((r) => server.close(r));
    if (owned) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  describe('hidden categories (#9)', () => {
    let category, hidden, visible;
    before(async () => {
      category = await Category.findOne({ slug: 'swimwear' });
      hidden = await product('current-swim-shorts');
      visible = await product('apex-performance-tee');
      assert.equal((await call('PUT', `/wishlist/${hidden._id}`, { cookie: alice })).status, 200); // saved while visible
      await Category.updateOne({ _id: category._id }, { isActive: false });
    });
    after(() => Category.updateOne({ _id: category._id }, { isActive: true }));

    test('listing, search, category filter and ids leave them out', async () => {
      for (const q of ['limit=50', 'q=swim&limit=50', 'category=swimwear', `ids=${hidden._id}`]) {
        const r = await call('GET', `/products?${q}`);
        assert.equal(r.status, 200, q);
        assert.ok(!r.body.data.some((p) => p.category === 'Swimwear' || p.id === String(hidden._id)), q);
      }
      assert.equal((await call('GET', '/products?limit=50')).body.meta.total, await Product.countDocuments({ isActive: true, category: { $ne: category._id } }));
    });
    test('direct access and related products are blocked', async () => {
      assert.equal((await call('GET', `/products/${hidden.slug}`)).status, 404);
      assert.equal((await call('GET', `/products/${hidden._id}`)).status, 404);
      assert.equal((await call('GET', `/products/${hidden.slug}/related`)).status, 404);
      const related = (await call('GET', `/products/${visible.slug}/related?limit=12`)).body.data;
      assert.ok(related.length && !related.some((p) => p.category === 'Swimwear'));
    });
    test('the cart marks it unavailable and checkout refuses it, taking no stock', async () => {
      const variant = hidden.variants.find((v) => v.stock > 0);
      const item = { productId: String(hidden._id), size: variant.size, color: variant.color, quantity: 1 };
      const quote = (await call('POST', '/cart/quote', { body: { items: [item] } })).body.data;
      assert.equal(quote.lines[0].status, 'unavailable');
      assert.equal(quote.subtotal, 0);
      const count = await Order.countDocuments();
      assert.equal((await call('POST', '/orders', { body: orderBody([item]) })).status, 409);
      assert.equal(await Order.countDocuments(), count);
      assert.equal(await stockOf(hidden.slug, variant.size, variant.color), variant.stock);
    });
    test('the wishlist hides a saved one without deleting it, and refuses new saves', async () => {
      assert.deepEqual((await call('GET', '/wishlist', { cookie: alice })).body.data.ids, []);
      assert.equal((await call('PUT', `/wishlist/${hidden._id}`, { cookie: alice })).status, 404);
      await Category.updateOne({ _id: category._id }, { isActive: true });
      assert.deepEqual((await call('GET', '/wishlist', { cookie: alice })).body.data.ids, [String(hidden._id)]);
      await Category.updateOne({ _id: category._id }, { isActive: false });
    });
    test('administrators still see and open them', async () => {
      const list = await call('GET', '/admin/products?q=Current%20Swim&limit=50', { cookie: admin });
      assert.ok(list.body.data.some((p) => p.id === String(hidden._id)));
      assert.equal((await call('GET', `/admin/products/${hidden._id}`, { cookie: admin })).status, 200);
    });
  });

  describe('price range (#10)', () => {
    test('follows the data above 150 and ignores hidden products', async () => {
      const p = await product('apex-performance-tee');
      p.price = 999; await p.save();
      assert.equal((await call('GET', '/products/price-range')).body.data.max, 999);
      await Product.updateOne({ _id: p._id }, { isActive: false });
      assert.ok((await call('GET', '/products/price-range')).body.data.max < 999);
      p.price = 34; p.isActive = true; await Product.updateOne({ _id: p._id }, { price: 34, effectivePrice: 34, isActive: true });
    });
  });

  describe('order history pages (#11)', () => {
    before(async () => {
      const p = await product('apex-performance-tee');
      const make = (user, i) => ({ user: user._id, createdAt: new Date(Date.UTC(2026, 0, 1 + i)), customer: { fullName: user.name, email: user.email, phone: '0100000000' }, shippingAddress: { address: '1 Test Street', city: 'Cairo' }, items: [{ product: p._id, name: p.name, size: 'M', color: 'Black', unitPrice: 10, quantity: 1, lineTotal: 10 }], subtotal: 10, total: 10 });
      for (let i = 0; i < 23; i++) await Order.create(make(users.alice, i));
      await Order.create(make(users.bob, 40));
    });
    test('ten per page, newest first, no repeats, accurate totals', async () => {
      const pages = [];
      for (const page of [1, 2, 3]) pages.push((await call('GET', `/orders/mine?page=${page}`, { cookie: alice })).body);
      assert.deepEqual(pages.map((p) => p.data.length), [10, 10, 3]);
      assert.deepEqual(pages[0].meta, { page: 1, limit: 10, total: 23, totalPages: 3, hasNext: true, hasPrev: false });
      const all = pages.flatMap((p) => p.data);
      assert.equal(new Set(all.map((o) => o.id)).size, 23);
      assert.deepEqual(all.map((o) => o.createdAt), all.map((o) => o.createdAt).toSorted().reverse());
    });
    test('only your own orders, whatever the query says', async () => {
      const r = await call('GET', `/orders/mine?user=${users.alice._id}`, { cookie: bob });
      assert.equal(r.body.meta.total, 1);
      assert.equal((await call('GET', '/orders/mine')).status, 401);
    });
    test('invalid and out-of-range pages are handled; the page size is capped', async () => {
      for (const page of ['abc', '-5', '0', '']) assert.equal((await call('GET', `/orders/mine?page=${page}`, { cookie: alice })).body.meta.page, 1, page);
      const last = (await call('GET', '/orders/mine?page=99999999999999999999999', { cookie: alice }));
      assert.equal(last.status, 200);
      assert.equal((await call('GET', '/orders/mine?page=500', { cookie: alice })).body.meta.page, 3);
      assert.equal((await call('GET', '/orders/mine?limit=100000', { cookie: alice })).body.meta.limit, 50);
    });
    test('an account with no orders gets an empty first page', async () => {
      await User.create({ name: 'Nora New', email: 'nora@x.test', password: 'password-12345' });
      const r = await call('GET', '/orders/mine?page=4', { cookie: await login(call, 'nora@x.test', 'password-12345') });
      assert.deepEqual([r.body.data, r.body.meta.total, r.body.meta.page, r.body.meta.totalPages], [[], 0, 1, 1]);
    });
  });

  describe('registration does not name existing accounts (#13)', () => {
    test('a new address works; a taken one gets a neutral answer and no second account', async () => {
      const body = { name: 'New Person', email: 'new@x.test', password: 'password-12345' };
      assert.equal((await call('POST', '/auth/register', { body })).status, 202);
      const again = await Promise.all([1, 2, 3].map(() => call('POST', '/auth/register', { body: { ...body, email: 'NEW@x.test' } })));
      for (const r of again) {
        assert.equal(r.status, 202, 'the same answer a new address gets');
        assert.doesNotMatch(JSON.stringify(r.body), /in use|already (exists|registered|taken)/i);
        assert.ok(!r.cookie);
      }
      const { PendingRegistration } = await import('../src/models/index.js');
      assert.equal(await User.countDocuments({ email: 'new@x.test' }), 0, 'no account until the emailed code is entered');
      assert.equal(await PendingRegistration.countDocuments({ email: 'new@x.test' }), 1, 'one pending sign-up, however many requests');
    });
  });

  describe('stock edits never overwrite sales (#14)', () => {
    const slug = 'nova-training-shorts';
    const patch = async (changes) => call('PATCH', `/products/${(await product(slug))._id}/stock`, { cookie: admin, body: { changes } });
    const row = (size, stock, expectedStock) => ({ size, color: 'Black', stock, expectedStock });

    test('an edit made from an old number is refused after a sale', async () => {
      await setRaw(slug, 'M', 'Black', 10);
      const r1 = await call('POST', '/orders', { body: orderBody([await line(slug, 'M', 'Black', 3)]) });
      assert.equal(r1.status, 201);
      const r = await patch([row('M', 25, 10)]);
      assert.equal(r.status, 409);
      assert.equal(r.body.errors[0].current, 7);
      assert.equal(await stockOf(slug, 'M', 'Black'), 7);
      assert.equal((await patch([row('M', 25, 7)])).status, 200);
    });
    test('several rows change together or not at all', async () => {
      await setRaw(slug, 'S', 'Black', 5); await setRaw(slug, 'L', 'Black', 5);
      assert.equal((await patch([row('S', 50, 5), row('L', 50, 4)])).status, 409);
      assert.deepEqual([await stockOf(slug, 'S', 'Black'), await stockOf(slug, 'L', 'Black')], [5, 5]);
      assert.equal((await patch([row('S', 50, 5), row('L', 60, 5)])).status, 200);
      assert.deepEqual([await stockOf(slug, 'S', 'Black'), await stockOf(slug, 'L', 'Black')], [50, 60]);
    });
    test('expectedStock is required', async () => {
      const r = await call('PATCH', `/products/${(await product(slug))._id}/stock`, { cookie: admin, body: { size: 'M', color: 'Black', stock: 1 } });
      assert.equal(r.status, 400);
    });
    test('of two admins editing the same number, exactly one wins', async () => {
      await setRaw(slug, 'M', 'Black', 8);
      const rs = await Promise.all([patch([row('M', 20, 8)]), patch([row('M', 30, 8)])]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
      assert.equal(await stockOf(slug, 'M', 'Black'), rs[0].status === 200 ? 20 : 30);
    });
    test('an edit racing five orders neither loses a sale nor oversells', async () => {
      for (let round = 0; round < 8; round++) {
        await setRaw(slug, 'M', 'Black', 10);
        const item = await line(slug, 'M', 'Black', 1);
        const buy = () => call('POST', '/orders', { body: orderBody([item]) });
        const [edit, ...orders] = await Promise.all([patch([row('M', 50, 10)]), buy(), buy(), buy(), buy(), buy()]);
        const bought = orders.filter((o) => o.status === 201).length;
        assert.equal(bought, 5, JSON.stringify(orders.map((o) => o.body.message)));
        assert.equal(await stockOf(slug, 'M', 'Black'), edit.status === 200 ? 45 : 5, `round ${round}, edit ${edit.status}`);
      }
    });
    test('saving product details never rewrites stock, even with the same sizes and colours', async () => {
      const p = await product(slug);
      await setRaw(slug, 'M', 'Black', 9);
      const body = { name: p.name, sizes: p.sizes, colors: p.colors.map((c) => ({ name: c.name, hex: c.hex })) };
      await Product.reserveStock(p._id, 'M', 'Black', 2);
      assert.equal((await call('PATCH', `/products/${p._id}`, { cookie: admin, body })).status, 200);
      assert.equal(await stockOf(slug, 'M', 'Black'), 7);
      const added = await call('PATCH', `/products/${p._id}`, { cookie: admin, body: { sizes: [...p.sizes, 'XXL'] } });
      assert.equal(added.status, 200);
      assert.deepEqual([added.body.data.stock['XXL|Black'], added.body.data.stock['M|Black']], [0, 7]);
      const removed = await call('PATCH', `/products/${p._id}`, { cookie: admin, body: { sizes: p.sizes } });
      assert.ok(!('XXL|Black' in removed.body.data.stock));
      assert.equal(removed.body.data.stock['M|Black'], 7);
      assert.equal((await call('PATCH', `/products/${p._id}`, { cookie: admin, body: { variants: [{ size: 'M', color: 'Black', stock: 999 }] } })).status, 400);
      assert.equal(await stockOf(slug, 'M', 'Black'), 7);
    });
  });

  describe('order email honesty (#5)', () => {
    const place = async (email, n) => call('POST', '/orders', { body: orderBody([await line('drift-oversized-tee', 'M', 'Black')], { customer: { fullName: 'Mail Test', email, phone: '+20 100 123 4567' }, idempotencyKey: key(n) }) });
    const settle = async () => (await import('../src/services/orderService.js')).settleNotifications();
    before(() => setRaw('drift-oversized-tee', 'M', 'Black', 20));
    test('a mail failure does not fail the order, and nothing claims it was sent', async () => {
      mailFails = true;
      const first = await place('fail@x.test', 1);
      await settle(); // the email is sent in the background; wait for it before reading what was recorded
      mailFails = false;
      const retry = await place('fail@x.test', 1);
      assert.deepEqual([first.status, first.body.data.emailSent], [201, false]);
      assert.deepEqual([retry.status, retry.body.data.emailSent, retry.body.data.duplicate, retry.body.data.emailStatus], [200, false, true, 'failed'], 'the repeat reports the recorded failure');
      await settle();
      assert.equal(mailsTo('fail@x.test', /order/).length, 0);
    });
    test('a repeated request reports the recorded result and sends nothing again', async () => {
      const first = await place('ok@x.test', 2);
      assert.equal(first.body.data.emailStatus, 'queued');
      await settle();
      const retry = await place('ok@x.test', 2);
      assert.deepEqual([first.body.data.emailSent, retry.body.data.emailSent, retry.body.data.emailStatus], [false, true, 'sent']);
      await settle();
      assert.equal(mailsTo('ok@x.test', /order/).length, 1);
    });
  });

  describe('password reset (#15)', () => {
    const forgot = (email) => call('POST', '/auth/forgot-password', { body: { email } });
    const verify = (email, otp) => call('POST', '/auth/forgot-password/verify', { body: { email, otp } });
    const reset = (token, password) => call('POST', '/auth/reset-password', { body: { token, password } });
    const resetMails = (to) => mailsTo(to, /password reset code/);
    const codeOf = (mail) => /\n(\d{6})\n/.exec(mail.text)[1];
    const makeUser = (email) => User.create({ name: 'Reset Rita', email, password: 'old-password-123' });
    const askAndRead = async (email) => {
      const before = resetMails(email).length;
      await forgot(email);
      await until(() => resetMails(email).length > before);
      return codeOf(resetMails(email).at(-1));
    };

    test('same answer for known and unknown addresses; only the real one gets a code, once per cooldown', async () => {
      await makeUser('rita@x.test');
      const [a, b] = [await forgot('rita@x.test'), await forgot('nobody@x.test')];
      assert.deepEqual([a.status, a.body], [b.status, b.body]);
      assert.ok(!JSON.stringify(a.body).includes('token'));
      await until(() => resetMails('rita@x.test').length === 1);
      await forgot('RITA@x.test'); await wait(300);
      assert.equal(resetMails('rita@x.test').length, 1, 'a second code is not sent straight away');
      assert.equal(resetMails('nobody@x.test').length, 0);
    });
    test('the database holds a keyed hash, not the code, and the code lasts about 10 minutes', async () => {
      const code = codeOf(resetMails('rita@x.test')[0]);
      assert.match(code, /^\d{6}$/);
      const u = await User.findOne({ email: 'rita@x.test' }).select('+passwordResetOtpHash +passwordResetOtpExpiresAt').lean();
      assert.match(u.passwordResetOtpHash, /^[a-f0-9]{64}$/);
      assert.notEqual(u.passwordResetOtpHash, code);
      assert.ok(!JSON.stringify(u).includes(`"${code}"`));
      const minutes = (u.passwordResetOtpExpiresAt - Date.now()) / 60000;
      assert.ok(minutes > 8 && minutes <= 10, String(minutes));
    });
    test('password rules apply; success signs out old sessions; the reset works only once', async () => {
      const cookie = await login(call, 'rita@x.test', 'old-password-123');
      const v = await verify('rita@x.test', codeOf(resetMails('rita@x.test')[0]));
      assert.equal(v.status, 200);
      const token = v.body.data.resetToken;
      assert.equal((await reset(token, 'short')).status, 400);
      const r = await reset(token, 'new-password-456');
      assert.equal(r.status, 200);
      assert.ok(!r.cookie || r.cookie === 'vortex_token=', 'no automatic sign-in');
      assert.equal((await call('GET', '/auth/me', { cookie })).status, 401);
      assert.equal((await call('POST', '/auth/login', { body: { email: 'rita@x.test', password: 'old-password-123' } })).status, 401);
      assert.equal((await call('POST', '/auth/login', { body: { email: 'rita@x.test', password: 'new-password-456' } })).status, 200);
      assert.equal((await reset(token, 'third-password-789')).status, 400);
    });
    test('expired and invented reset tokens are refused', async () => {
      await makeUser('exp@x.test');
      const token = (await verify('exp@x.test', await askAndRead('exp@x.test'))).body.data.resetToken;
      await User.updateOne({ email: 'exp@x.test' }, { passwordResetExpires: new Date(Date.now() - 1000) });
      assert.equal((await reset(token, 'new-password-456')).status, 400);
      assert.equal((await reset('x'.repeat(43), 'new-password-456')).status, 400);
      assert.equal((await reset({ $ne: null }, 'new-password-456')).status, 400);
    });
    test('two simultaneous uses of one reset token: only one succeeds', async () => {
      await makeUser('twice@x.test');
      const token = (await verify('twice@x.test', await askAndRead('twice@x.test'))).body.data.resetToken;
      const rs = await Promise.all([reset(token, 'first-password-111'), reset(token, 'second-password-222')]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 400]);
    });
    test('changing the password cancels an outstanding reset token', async () => {
      await makeUser('chg@x.test');
      const token = (await verify('chg@x.test', await askAndRead('chg@x.test'))).body.data.resetToken;
      const cookie = await login(call, 'chg@x.test', 'old-password-123');
      assert.equal((await call('PUT', '/auth/password', { cookie, body: { currentPassword: 'old-password-123', newPassword: 'changed-password-1' } })).status, 200);
      assert.equal((await reset(token, 'new-password-456')).status, 400);
    });
    test('deactivated accounts get no code', async () => {
      await User.create({ name: 'Dee Off', email: 'off@x.test', password: 'old-password-123', isActive: false });
      await forgot('off@x.test'); await wait(300);
      assert.equal(resetMails('off@x.test').length, 0);
    });
    test('without email set up, everyone gets the same clear "unavailable" answer', async () => {
      setTransportForTests(null);
      const [a, b] = [await forgot('rita@x.test'), await forgot('nobody@x.test')];
      setTransportForTests(fakeMail);
      assert.equal(a.status, 503);
      assert.deepEqual([a.status, a.body], [b.status, b.body]);
    });
  });

  describe('logout ends the token on the server (#16)', () => {
    test('a copied cookie stops working; the user\'s other session keeps working', async () => {
      const one = await login(call, 'bob@x.test', 'password-12345');
      const two = await login(call, 'bob@x.test', 'password-12345');
      assert.equal((await call('POST', '/auth/logout', { cookie: one })).status, 200);
      assert.equal((await call('GET', '/auth/me', { cookie: one })).status, 401);
      assert.equal((await call('GET', '/orders/mine', { cookie: one })).status, 401);
      assert.equal((await call('GET', '/auth/me', { cookie: two })).status, 200);
    });
  });
});
