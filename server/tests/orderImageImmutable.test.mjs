// An order's picture is an IMMUTABLE COPY of the photo the shopper saw, for approved catalogue photos as well as admin uploads.
// Real API + real database (vortex_test_orderimgimm). The site's static photo folder is replaced by a TEMPORARY catalogue folder holding
// synthetic WebP files (CATALOG_IMAGES_DIR), so a test can replace or delete "the catalogue photo" without touching any real product photo.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('orderimgimm') && 'set MONGO_TEST_URI to run database tests';
const uploadsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-imm-up-'));
const catalogRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-imm-cat-'));
process.env.UPLOADS_DIR = uploadsRoot;
process.env.CATALOG_IMAGES_DIR = catalogRoot;

const STORE = 'https://store.vortex-shop.com';
const API = 'https://api.vortex-shop.com';
const JOGGERS = '/images/products/demo/velocity-joggers.webp';
const TANK = '/images/products/demo/titan-compression-tank.webp';
const SHORTS = '/images/products/demo/surge-training-shorts.webp';
const SNAP = /^\/uploads\/products\/[a-f0-9]{32}\.webp$/;
const srcs = (html) => [...html.matchAll(/<img[^>]*\ssrc="([^"]*)"[^>]*width="72"/g)].map((m) => m[1]);
// An e-mail links the JPEG copy of a stored upload (services/emailImages.js), written out here on purpose rather than imported from the code under test.
const jpeg = (p) => p.replace(/^\/uploads\/(?:products\/)?([a-f0-9]{32})\.webp$/, '/uploads/email/$1.jpg');
const webp = (colour, w = 40, h = 50) => sharp({ create: { width: w, height: h, channels: 3, background: colour } }).webp().toBuffer();
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const catalogFile = (p) => path.join(catalogRoot, p);
const putCatalog = async (p, colour) => { fs.mkdirSync(path.dirname(catalogFile(p)), { recursive: true }); const b = await webp(colour); fs.writeFileSync(catalogFile(p), b); return b; };
const copyOnDisk = (url) => path.join(uploadsRoot, 'products', path.basename(url));

describe('order pictures are immutable copies', { skip }, () => {
  let t; let origin; let render; let buildEmail; let svc;
  const admin = () => ({ cookie: t.adminCookie });
  const pick = async (slug) => {
    const p = await t.product(slug);
    for (const size of p.sizes) for (const c of (p.colors.length ? p.colors.map((x) => x.name) : [null])) if (p.getStock(size, c) > 0) return { size, color: c };
    throw new Error(`no stock for ${slug}`);
  };
  const buy = async (...slugs) => {
    const lines = [];
    for (const slug of slugs) { const v = await pick(slug); lines.push(await t.line(slug, v.size, v.color)); }
    const r = await t.call('POST', '/orders', { body: t.orderBody(lines) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.order;
  };
  const stored = (id) => t.models.Order.findById(id).lean();
  const emailOf = (o) => render(o, { base: STORE, apiBase: API, orderUrl: `${STORE}/orders/x` });
  const served = async (url) => { const r = await fetch(origin + url); return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) }; };

  before(async () => {
    t = await setupApi('orderimgimm');
    origin = t.base.replace(/\/api$/, '');
    ({ renderOrderConfirmation: render } = await import('../src/services/emailTemplates.js'));
    ({ buildConfirmationEmail: buildEmail } = await import('../src/services/mailer.js'));
    svc = await import('../src/services/imageService.js');
  });
  const removeTempRoots = () => { fs.rmSync(uploadsRoot, { recursive: true, force: true }); fs.rmSync(catalogRoot, { recursive: true, force: true }); };
  // The synchronous exit hook is the safety net: even if closing the test app fails or the process is cut short, nothing is left in the temp folder.
  process.once('exit', removeTempRoots);
  after(async () => { try { if (t) await t.close(); } finally { removeTempRoots(); } });

  test('1. an approved catalogue photo is copied at checkout: the order holds the COPY (content-addressed), served by the API, byte-identical to the source', async () => {
    const bytes = await putCatalog(JOGGERS, '#2a9d8f');
    const order = await buy('velocity-joggers');
    const row = await stored(order.id);
    assert.match(row.items[0].image, SNAP, 'the order holds an uploads address, not the catalogue path');
    assert.notEqual(row.items[0].image, JOGGERS);
    assert.equal(row.items[0].imageOrigin, JOGGERS, 'the source is remembered (photo credits), never shown');
    assert.equal(path.basename(row.items[0].image, '.webp'), sha(bytes).slice(0, 32), 'the name is the hash of the bytes');
    assert.deepEqual(fs.readFileSync(copyOnDisk(row.items[0].image)), bytes);
    const s = await served(row.items[0].image);
    assert.equal(s.status, 200);
    assert.deepEqual(s.bytes, bytes);
  });

  test('2. an admin upload is snapshotted as that upload, with no copy and no origin', async () => {
    const form = new FormData(); form.append('image', new Blob([await sharp({ create: { width: 40, height: 30, channels: 3, background: '#e76f51' } }).png().toBuffer()], { type: 'image/png' }), 'p.png');
    const up = await t.call('POST', '/admin/uploads', { form, ...admin() });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const made = await t.call('POST', '/products', { ...admin(), body: { name: 'Immutable Upload Product', description: 'A product used by the immutable image tests.', price: 20, images: [up.body.data.url], category: String((await t.models.Category.findOne({ slug: 'tops' }))._id), gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    await t.call('PATCH', `/products/${made.body.data.id}/stock`, { ...admin(), body: { size: 'M', color: 'Black', stock: 5, expectedStock: 0 } });
    const o = await t.call('POST', '/orders', { body: t.orderBody([{ productId: made.body.data.id, size: 'M', color: 'Black', quantity: 1 }]) });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const row = await stored(o.body.data.order.id);
    assert.equal(row.items[0].image, up.body.data.url);
    assert.equal(row.items[0].imageOrigin, undefined);
  });

  test('3. replacing the catalogue photo afterwards: the old order keeps the original picture (URL and bytes); a NEW order gets the new one', async () => {
    const original = await putCatalog(JOGGERS, '#264653');
    const first = await buy('velocity-joggers');
    const firstRow = await stored(first.id);
    const replacement = await putCatalog(JOGGERS, '#e9c46a');
    assert.notDeepEqual(replacement, original);
    const after = await stored(first.id);
    assert.equal(after.items[0].image, firstRow.items[0].image, 'the stored reference did not move');
    assert.deepEqual((await served(after.items[0].image)).bytes, original, 'and still serves the ORIGINAL bytes');
    const html = emailOf(after);
    assert.ok(srcs(html).includes(`${API}${jpeg(after.items[0].image)}`));
    const second = await stored((await buy('velocity-joggers')).id);
    assert.notEqual(second.items[0].image, after.items[0].image, 'a later order shows the photo of its own time');
    assert.deepEqual((await served(second.items[0].image)).bytes, replacement);
  });

  test('4. deleting the catalogue file leaves the order, its picture and its e-mail intact', async () => {
    const original = await putCatalog(JOGGERS, '#8ab17d');
    const order = await buy('velocity-joggers');
    fs.rmSync(catalogFile(JOGGERS));
    const row = await stored(order.id);
    assert.deepEqual((await served(row.items[0].image)).bytes, original);
    const html = emailOf(row);
    assert.deepEqual(srcs(html), [`${API}${jpeg(row.items[0].image)}`]);
    assert.ok(!html.includes('velocity-joggers.webp'), 'no dependence on the catalogue path');
  });

  test('5. deleting the product (soft and hard) does not break the order, the admin view or the e-mail', async () => {
    const original = await putCatalog(SHORTS, '#b5838d');
    const order = await buy('surge-training-shorts');
    const p = await t.product('surge-training-shorts');
    const del = await t.call('DELETE', `/products/${p.id}`, admin());
    assert.ok([200, 204].includes(del.status), JSON.stringify(del.body));
    await t.models.Product.deleteOne({ _id: p._id });
    fs.rmSync(catalogFile(SHORTS), { force: true });
    const row = await stored(order.id);
    const view = await t.call('GET', `/admin/orders/${order.id}`, admin());
    assert.equal(view.status, 200);
    assert.equal(view.body.data.items[0].image, row.items[0].image);
    assert.deepEqual((await served(row.items[0].image)).bytes, original);
    assert.deepEqual(srcs(emailOf(row)), [`${API}${jpeg(row.items[0].image)}`]);
    const built = buildEmail(row, { base: STORE, apiBase: API });
    assert.deepEqual(srcs(built.html), [`${API}${jpeg(row.items[0].image)}`]);
    assert.match(built.text, /Surge Training Shorts/i);
  });

  test('6. the copy is protected: the discard endpoint and the cleanup refuse to delete it while the order exists', async () => {
    await putCatalog(TANK, '#6d6875');
    const order = await buy('titan-compression-tank');
    const url = (await stored(order.id)).items[0].image;
    const r = await t.call('DELETE', '/admin/uploads', { ...admin(), body: { url } });
    assert.deepEqual(r.body.data, { deleted: false, inUse: true });
    await svc.deleteUploadIfUnused(url);
    assert.equal(fs.existsSync(copyOnDisk(url)), true);
  });

  test('7. each line gets ITS OWN product\'s picture: two products, two different copies, never swapped', async () => {
    const a = await putCatalog(JOGGERS, '#2a9d8f'); const b = await putCatalog(TANK, '#e76f51');
    const order = await stored((await buy('velocity-joggers', 'titan-compression-tank')).id);
    const [x, y] = order.items;
    assert.equal(x.slug, 'velocity-joggers'); assert.equal(y.slug, 'titan-compression-tank');
    assert.notEqual(x.image, y.image);
    assert.deepEqual(fs.readFileSync(copyOnDisk(x.image)), a);
    assert.deepEqual(fs.readFileSync(copyOnDisk(y.image)), b);
    assert.deepEqual(srcs(emailOf(order)), [`${API}${jpeg(x.image)}`, `${API}${jpeg(y.image)}`]);
  });

  test('8. the same picture always maps to one file (repeat orders do not pile up copies)', async () => {
    await putCatalog(JOGGERS, '#123456');
    const one = await stored((await buy('velocity-joggers')).id); const two = await stored((await buy('velocity-joggers')).id);
    assert.equal(one.items[0].image, two.items[0].image);
  });

  test('9. the source cannot be copied (file missing): checkout still succeeds and keeps the old catalogue behaviour, with the product\'s own picture in the e-mail', async () => {
    fs.rmSync(catalogFile(JOGGERS), { force: true });
    const order = await buy('velocity-joggers');
    const row = await stored(order.id);
    assert.doesNotMatch(row.items[0].image ?? '', SNAP, 'nothing was copied');
    assert.equal(row.items[0].imageOrigin, undefined);
    assert.deepEqual(srcs(emailOf(row)), [`${STORE}${JOGGERS}`], 'falls back to the approved catalogue photo of THIS product, as before');
  });

  test('10. a product with no approved photo is not frozen: its placeholder is not copied and the e-mail keeps showing its own placeholder', async () => {
    const slug = (await t.models.Product.findOne({ slug: { $nin: ['velocity-joggers', 'titan-compression-tank'] } }).lean()).slug;
    const order = await stored((await buy(slug)).id);
    assert.doesNotMatch(order.items[0].image ?? '', SNAP);
    const found = srcs(emailOf(order));
    assert.equal(found.length, 1);
    assert.ok(!found[0].includes('/uploads/'), found[0]);
  });

  test('11. old orders (catalogue path stored, no origin, no copy) still render through the slug rules', async () => {
    const legacy = { orderNumber: 'VX-OLD-1', status: 'confirmed', paymentMethod: 'cod', customer: { fullName: 'Old', phone: '' }, shippingAddress: { address: 'x', city: 'y' },
      items: [{ name: 'Velocity Joggers', slug: 'velocity-joggers', image: JOGGERS, size: 'M', color: 'Black', quantity: 1, unitPrice: 5, lineTotal: 5 }], subtotal: 5, discount: 0, shippingCost: 0, total: 5 };
    assert.deepEqual(srcs(emailOf(legacy)), [`${STORE}${JOGGERS}`]);
  });

  test('12. the e-mail exposes only public https addresses: no file-system or temporary-folder path, and no localhost', async () => {
    await putCatalog(JOGGERS, '#445566');
    const html = emailOf(await stored((await buy('velocity-joggers')).id));
    for (const bad of [uploadsRoot, catalogRoot, os.tmpdir(), 'vortex-imm', 'C:\\']) assert.ok(!html.includes(bad), `the e-mail contains ${bad}`);
    const imgTags = [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0]).join('\n'); // (links in the footer use the configured site address; only images are checked here)
    for (const bad of ['localhost', '127.0.0.1']) assert.ok(!imgTags.includes(bad), `an image refers to ${bad}`);
    for (const s of srcs(html)) assert.match(s, /^https:\/\/api\.vortex-shop\.com\/uploads\/email\/[a-f0-9]{32}\.jpg$/);
    const dev = render(await stored((await buy('velocity-joggers')).id), { base: null, apiBase: null, orderUrl: 'http://localhost:5173/orders/x' });
    assert.equal(srcs(dev).length, 0, 'with no public address no image is claimed');
  });

  test('13. the photo credit of a CC BY photo survives the copy (it is looked up by the remembered origin)', async () => {
    const records = JSON.parse(fs.readFileSync(new URL('../src/seed/demoImages.json', import.meta.url), 'utf8')).records.filter((r) => r.licence.startsWith('CC BY '));
    if (!records.length) { // the current ledger has no CC BY photo: check that the lookup is wired to the origin
      assert.match(fs.readFileSync(new URL('../src/services/emailTemplates.js', import.meta.url), 'utf8'), /CC_BY_PHOTOS\.get\(i\.imageOrigin \?\? emailImageFor/);
      return;
    }
    const r = records[0];
    const html = render({ orderNumber: 'VX-CC', status: 'confirmed', paymentMethod: 'cod', customer: { fullName: 'C', phone: '' }, shippingAddress: { address: 'x', city: 'y' },
      items: [{ name: 'CC', slug: r.usedBy?.[0] ?? 'cc', image: `/uploads/products/${'ab'.repeat(16)}.webp`, imageOrigin: r.file, size: 'M', color: 'B', quantity: 1, unitPrice: 1, lineTotal: 1 }], subtotal: 1, discount: 0, shippingCost: 0, total: 1 }, { base: STORE, apiBase: API, orderUrl: `${STORE}/o` });
    assert.match(html, /Product photos:/);
  });
});

describe('snapshotCatalogPhoto refuses anything that is not a plain approved photo', { skip }, () => {
  let svc; let root; let up;
  before(async () => {
    process.env.MONGO_URI ??= 'mongodb://127.0.0.1:1/unused'; process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
    svc = await import('../src/services/imageService.js');
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-imm-unit-'));
    fs.mkdirSync(path.join(root, 'images/products/demo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'images/products/placeholders'), { recursive: true });
    up = path.join(uploadsRoot, 'products');
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = async (rel, buf) => { fs.writeFileSync(path.join(root, rel), buf); };

  test('traversal, placeholders, wrong extensions, odd characters and non-strings return null', async () => {
    await put('images/products/demo/ok.webp', await webp('#111111'));
    await put('images/products/placeholders/ph.webp', await webp('#222222'));
    fs.writeFileSync(path.join(root, 'secret.webp'), await webp('#333333'));
    for (const bad of ['/images/products/../../secret.webp', '../secret.webp', '/images/products/demo/../../../secret.webp', '/images/products/placeholders/ph.webp', '/images/products/demo/ok.png', '/images/products/demo/ok.webp?x=1',
      '/images/products/demo/ok.webp\u0000', '/images/products/demo/ok%2e.webp', 'images/products/demo/ok.webp', '//evil/images/products/demo/ok.webp', '/uploads/products/x.webp', '', null, undefined, 42, {}]) {
      assert.equal(await svc.snapshotCatalogPhoto(bad, root), null, String(bad));
    }
    assert.match(await svc.snapshotCatalogPhoto('/images/products/demo/ok.webp', root), SNAP, 'the good one still works');
  });

  test('a file that is not really a WebP (a PNG named .webp), an empty file, and a missing file return null', async () => {
    await put('images/products/demo/fake.webp', await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer());
    await put('images/products/demo/empty.webp', Buffer.alloc(0));
    await put('images/products/demo/junk.webp', Buffer.from('not an image at all'));
    for (const p of ['fake', 'empty', 'junk', 'missing']) assert.equal(await svc.snapshotCatalogPhoto(`/images/products/demo/${p}.webp`, root), null, p);
  });

  test('a folder or a symbolic link in place of the file is not followed', async (tc) => {
    fs.mkdirSync(path.join(root, 'images/products/demo/dir.webp'));
    assert.equal(await svc.snapshotCatalogPhoto('/images/products/demo/dir.webp', root), null);
    const target = path.join(root, 'secret2.webp'); fs.writeFileSync(target, await webp('#444444'));
    try { fs.symlinkSync(target, path.join(root, 'images/products/demo/link.webp')); } catch { tc.diagnostic('symbolic links not permitted here'); return; }
    assert.equal(await svc.snapshotCatalogPhoto('/images/products/demo/link.webp', root), null);
  });

  test('concurrent copies of one picture produce one file, one address and no temporary leftovers', async () => {
    await put('images/products/demo/race.webp', await webp('#abcdef', 64, 80));
    const urls = await Promise.all(Array.from({ length: 8 }, () => svc.snapshotCatalogPhoto('/images/products/demo/race.webp', root)));
    assert.equal(new Set(urls).size, 1);
    assert.match(urls[0], SNAP);
    assert.deepEqual(fs.readdirSync(up).filter((f) => f.endsWith('.tmp')), []);
    assert.deepEqual(fs.readFileSync(path.join(up, path.basename(urls[0]))), fs.readFileSync(path.join(root, 'images/products/demo/race.webp')));
  });

  test('orderLineImage: upload kept, approved photo copied, placeholder / remote / unknown left exactly as stored, never throws', async () => {
    await put('images/products/demo/velocity-joggers.webp', await webp('#778899'));
    const upl = `/uploads/products/${'cd'.repeat(16)}.webp`;
    assert.deepEqual(await svc.orderLineImage({ slug: 'any-product', image: upl }, root), { image: upl });
    const a = await svc.orderLineImage({ slug: 'velocity-joggers', image: '/images/products/demo/old-seed.webp' }, root);
    assert.match(a.image, SNAP); assert.equal(a.imageOrigin, JOGGERS);
    assert.deepEqual(await svc.orderLineImage({ slug: 'no-such-product', image: 'https://cdn.example.com/a.jpg' }, root), { image: 'https://cdn.example.com/a.jpg' });
    assert.deepEqual(await svc.orderLineImage({ slug: 'no-such-product' }, root), { image: undefined });
    assert.deepEqual(await svc.orderLineImage({ slug: 'velocity-joggers', image: 'x' }, path.join(root, 'nope')), { image: 'x' }, 'unreachable catalogue folder: the stored value is kept');
    await assert.doesNotReject(svc.orderLineImage(null, root));
  });
});
