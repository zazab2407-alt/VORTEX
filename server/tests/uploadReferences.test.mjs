// After a restore (a backup does not contain the uploaded pictures) the database can point at files that are gone. findMissingUploads says which.
// Real MongoDB (isolated vortex_test_uploadrefs database) and a throw-away uploads folder. Needs MONGO_TEST_URI (skips without it).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setupApi, testUri } from './helpers.mjs';

const skip = !testUri('uploadrefs') && 'set MONGO_TEST_URI to run database tests';
const name = (c) => c.repeat(32);
const url = (c) => `/uploads/products/${name(c)}.webp`;

describe('uploaded pictures referenced by the database', { skip }, () => {
  let t; let dir; let findMissingUploads; let collectUploadReferences; let COLLECTIONS;
  const write = (c, bytes = Buffer.from('webp-bytes')) => fs.writeFileSync(path.join(dir, 'products', `${name(c)}.webp`), bytes);

  before(async () => {
    t = await setupApi('uploadrefs', { seed: false }); // no demo catalogue: the only references are the ones this test creates
    t.db = t.mongoose.connection.db;
    ({ findMissingUploads, collectUploadReferences, COLLECTIONS } = await import('../src/services/uploadReferences.js'));
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-uploadrefs-'));
    fs.mkdirSync(path.join(dir, 'products'), { recursive: true });
    const { Product, Category, Order } = t.models;
    write('a'); // present
    write('e'); // present (category)
    fs.writeFileSync(path.join(dir, 'products', `${name('f')}.webp`), Buffer.alloc(0)); // empty file
    fs.mkdirSync(path.join(dir, 'products', `${name('7')}.webp`)); // a folder with a picture's name
    // products: present, missing, remote, catalogue, odd addresses
    await Product.collection.insertOne({ slug: 'p-live', images: [url('a'), url('b'), 'https://cdn.example.com/x.webp', '/images/products/demo/a.webp', '/uploads/products/../x.webp', '/uploads/products/short.webp', url('f'), url('7'), 5, null] });
    // a soft-deleted product still shows its picture if it is ever restored
    await Product.collection.insertOne({ slug: 'p-deleted', isDeleted: true, images: [url('d')] });
    // (a category has a unique name AND a unique slug, so each raw insert needs its own of both)
    await Category.collection.insertOne({ name: 'refs-cat-e', slug: 'refs-cat-e', image: url('e') });
    await Category.collection.insertOne({ name: 'refs-cat-h', slug: 'refs-cat-h', image: url('8') });
    // orders of any status keep their own copy of the picture
    await Order.collection.insertOne({ orderNumber: 'VX-REF-1', items: [{ image: url('c') }, { image: url('a') }, { image: null }, {}] });
    await Order.collection.insertOne({ orderNumber: 'VX-REF-2', items: [{ image: url('c') }] });
    await Order.collection.insertOne({ orderNumber: 'VX-REF-3' }); // no items at all
  });
  after(async () => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); if (t) await t.close(); });

  test('the collection names it reads are the real ones (so it cannot silently read nothing)', () => {
    assert.equal(t.models.Product.collection.name, COLLECTIONS.products);
    assert.equal(t.models.Category.collection.name, COLLECTIONS.categories);
    assert.equal(t.models.Order.collection.name, COLLECTIONS.orders);
  });

  test('only this server\'s own upload addresses count as references: remote, catalogue, traversal, short, non-string and empty values are ignored', async () => {
    const refs = await collectUploadReferences(t.db);
    assert.deepEqual([...refs.keys()].sort(), ['a', 'b', 'c', 'd', 'e', 'f', '7', '8'].map(url).sort());
  });

  test('it says exactly which referenced files are missing, empty or not a file, and where each is used', async () => {
    const { referenced, missing } = await findMissingUploads(t.db, dir);
    assert.equal(referenced, 8);
    assert.deepEqual(missing.map((m) => m.url).sort(), ['b', 'c', 'd', 'f', '7', '8'].map(url).sort());
    const by = Object.fromEntries(missing.map((m) => [m.url, m]));
    assert.deepEqual(by[url('b')].usedBy, ['product:p-live']);
    assert.deepEqual(by[url('d')].usedBy, ['product:p-deleted'], 'a soft-deleted product is included');
    assert.deepEqual([...by[url('c')].usedBy].sort(), ['order:VX-REF-1', 'order:VX-REF-2']);
    assert.equal(by[url('c')].usedByCount, 2);
    assert.match(by[url('8')].usedBy[0], /^category:/);
  });

  test('once the files are put back nothing is missing', async () => {
    for (const c of ['b', 'c', 'd', '8']) write(c);
    fs.rmSync(path.join(dir, 'products', `${name('f')}.webp`)); write('f');
    fs.rmSync(path.join(dir, 'products', `${name('7')}.webp`), { recursive: true }); write('7');
    assert.deepEqual(await findMissingUploads(t.db, dir), { referenced: 8, missing: [] });
  });

  test('it only reads: the files and the documents are the same afterwards', async () => {
    const files = fs.readdirSync(path.join(dir, 'products')).sort();
    const counts = [await t.models.Product.collection.countDocuments(), await t.models.Order.collection.countDocuments(), await t.models.Category.collection.countDocuments()];
    await findMissingUploads(t.db, dir);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'products')).sort(), files);
    assert.deepEqual([await t.models.Product.collection.countDocuments(), await t.models.Order.collection.countDocuments(), await t.models.Category.collection.countDocuments()], counts);
  });

  test('an uploads folder that does not exist reports every referenced picture as missing instead of throwing', async () => {
    const r = await findMissingUploads(t.db, path.join(dir, 'nope'));
    assert.equal(r.missing.length, r.referenced);
  });
});
