// End to end: an order keeps the product photo it was placed with. Real API, real database (vortex_test_orderimgsnap), real uploads in a
// temporary folder. The confirmation e-mail is rendered from the STORED order document, as the outbox worker does, after the catalogue changed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('orderimgsnap') && 'set MONGO_TEST_URI to run database tests';
const uploadsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-orderimgsnap-'));
process.env.UPLOADS_DIR = uploadsRoot;

const STORE = 'https://store.vortex-shop.com';
const API = 'https://api.vortex-shop.com';
// Product thumbnails only; the brand hero banner is a separate fixed image.
const srcs = (html) => [...html.matchAll(/<img[^>]*\ssrc="([^"]*)"[^>]*width="72"/g)].map((m) => m[1]);
// An e-mail links the JPEG copy of a stored upload (services/emailImages.js), written out here on purpose rather than imported from the code under test.
const jpeg = (p) => p.replace(/^\/uploads\/(?:products\/)?([a-f0-9]{32})\.webp$/, '/uploads/email/$1.jpg');

describe('an order keeps the product image it was placed with', { skip }, () => {
  let t; let cat; let origin; let n = 0; let render; let buildEmail;
  const png = (c) => sharp({ create: { width: 40, height: 30, channels: 3, background: c } }).png().toBuffer();
  const exists = (url) => fs.existsSync(path.join(uploadsRoot, 'products', path.basename(url)));
  const served = async (url) => (await fetch(origin + url)).status;
  const admin = () => ({ cookie: t.adminCookie });
  const upload = async (colour = '#2a9d8f') => {
    const form = new FormData(); form.append('image', new Blob([await png(colour)], { type: 'image/png' }), 'photo.png');
    const r = await t.call('POST', '/admin/uploads', { form, ...admin() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.url;
  };
  const stocked = async (images) => {
    const c = await t.call('POST', '/products', { ...admin(), body: { name: `Snapshot Product ${++n}`, description: 'A product used by the order image snapshot tests.', price: 20, images, category: cat, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }] } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const s = await t.call('PATCH', `/products/${c.body.data.id}/stock`, { ...admin(), body: { size: 'M', color: 'Black', stock: 5, expectedStock: 0 } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return c.body.data;
  };
  const buy = async (p) => {
    const r = await t.call('POST', '/orders', { body: t.orderBody([{ productId: p.id, size: 'M', color: 'Black', quantity: 1 }]) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.order;
  };
  const stored = (id) => t.models.Order.findById(id).lean();
  const emailOf = (order) => render(order, { base: STORE, apiBase: API, orderUrl: `${STORE}/orders/x` });

  before(async () => {
    t = await setupApi('orderimgsnap');
    cat = String((await t.models.Category.findOne({ slug: 'tops' }))._id);
    origin = t.base.replace(/\/api$/, '');
    ({ renderOrderConfirmation: render } = await import('../src/services/emailTemplates.js'));
    ({ buildConfirmationEmail: buildEmail } = await import('../src/services/mailer.js'));
  });
  after(async () => { if (t) await t.close(); fs.rmSync(uploadsRoot, { recursive: true, force: true }); });

  test('1. checkout records the product image in the order, and the e-mail from that order shows it', async () => {
    const a = await upload();
    const p = await stocked([a]);
    const order = await buy(p);
    assert.equal(order.items[0].image, a, 'API response carries the snapshot');
    const row = await stored(order.id);
    assert.equal(row.items[0].image, a, 'database holds the snapshot');
    assert.ok(srcs(emailOf(row)).includes(`${API}${jpeg(a)}`), 'the e-mail uses the order image under the public API address');
  });

  test('2. replacing the product image afterwards changes neither the order nor its e-mail', async () => {
    const a = await upload('#e76f51'); const b = await upload('#264653');
    const p = await stocked([a]);
    const order = await buy(p);
    const edit = await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { images: [b] } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal((await t.models.Product.findById(p.id).lean()).images[0], b, 'the catalogue now shows the new photo');
    const row = await stored(order.id);
    assert.equal(row.items[0].image, a, 'the order still holds the photo it was placed with');
    const view = await t.call('GET', `/admin/orders/${order.id}`, admin());
    assert.equal(view.body.data.items[0].image, a);
    const html = emailOf(row);
    assert.ok(srcs(html).includes(`${API}${jpeg(a)}`), 'e-mail shows the ORIGINAL photo');
    assert.ok(!html.includes(b), 'and nothing of the new catalogue photo');
    const built = buildEmail(row, { base: STORE, apiBase: API });
    assert.ok(srcs(built.html).includes(`${API}${jpeg(a)}`), 'the real mail builder behaves the same');
    assert.match(built.text, /Snapshot Product/);
  });

  test('3. deleting the original catalogue image and then the product itself leaves the order, its photo file and its e-mail intact', async () => {
    const a = await upload('#8ab17d'); const b = await upload('#b5838d');
    const p = await stocked([a]);
    const order = await buy(p);
    const swap = await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { images: [b] } });
    assert.equal(swap.status, 200, JSON.stringify(swap.body));
    assert.equal(exists(a), true, 'dropping the photo from the product did not delete a file an order shows');
    const discard = await t.call('DELETE', '/admin/uploads', { ...admin(), body: { url: a } });
    assert.deepEqual(discard.body.data, { deleted: false, inUse: true });
    const del = await t.call('DELETE', `/products/${p.id}`, admin());
    assert.ok([200, 204].includes(del.status), JSON.stringify(del.body));
    await t.models.Product.deleteOne({ _id: p.id }); // even a hard delete of the catalogue record
    assert.equal(await t.models.Product.findById(p.id).lean(), null);
    assert.equal(exists(a), true);
    assert.equal(await served(a), 200, 'order history can still load the photo');
    const row = await stored(order.id);
    assert.equal(row.items[0].image, a);
    assert.ok(srcs(emailOf(row)).includes(`${API}${jpeg(a)}`), 'the confirmation still renders from the snapshot with no product record at all');
    const view = await t.call('GET', `/admin/orders/${order.id}`, admin());
    assert.equal(view.status, 200);
    assert.equal(view.body.data.items[0].image, a);
  });

  test('4. each order keeps ITS photo: two orders of one product, with the photo replaced between them', async () => {
    const a = await upload('#f4a261'); const b = await upload('#2a9d8f');
    const p = await stocked([a]);
    const first = await buy(p);
    await t.call('PATCH', `/products/${p.id}`, { ...admin(), body: { images: [b] } });
    const second = await buy(p);
    assert.equal((await stored(first.id)).items[0].image, a);
    assert.equal((await stored(second.id)).items[0].image, b);
  });

  test('5. an order from before snapshots existed (no image on its lines) still loads and its e-mail uses only that product\'s own placeholder', async () => {
    const old = await t.models.Order.collection.insertOne({
      orderNumber: 'VX-LEGACY-IMG', status: 'delivered', paymentMethod: 'cod', paymentStatus: 'paid',
      customer: { fullName: 'Legacy Customer', email: 'legacy@x.test', phone: '+20 100 123 4567' }, shippingAddress: { address: '1 Old St', city: 'Cairo' },
      items: [{ product: new t.mongoose.Types.ObjectId(), name: 'Legacy Tee', slug: 'legacy-tee', size: 'M', color: 'Black', unitPrice: 10, quantity: 1, lineTotal: 10 }],
      subtotal: 10, discount: 0, shippingCost: 0, total: 10, createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01'),
    });
    const view = await t.call('GET', `/admin/orders/${old.insertedId}`, admin());
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.ok(!view.body.data.items[0].image, 'no image is invented for the old line');
    const row = await stored(old.insertedId);
    assert.deepEqual(srcs(emailOf(row)), [`${STORE}/images/products/placeholders/legacy-tee.webp`]);
  });

  test('6. a snapshot whose file is gone from disk still renders (a mail client shows its own broken-image alt text), never another picture', async () => {
    const gone = `/uploads/products/${'0f'.repeat(16)}.webp`;
    const row = { orderNumber: 'VX-GONE-1', status: 'confirmed', paymentMethod: 'cod', customer: { fullName: 'Gone', phone: '' }, shippingAddress: { address: 'x', city: 'y' },
      items: [{ name: 'Gone Product', slug: 'gone-product', size: 'M', color: 'Black', image: gone, quantity: 1, unitPrice: 5, lineTotal: 5 }], subtotal: 5, discount: 0, shippingCost: 0, total: 5 };
    assert.deepEqual(srcs(emailOf(row)), [`${API}${jpeg(gone)}`]);
  });
});
