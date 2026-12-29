// Pluggable photo storage: SigV4 signing, the local and S3-compatible drivers (against an in-process fake bucket), the /uploads handler,
// image saving through the interface, catalogue photos fetched from the site, and the configuration rules.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import express from 'express';
import sharp from 'sharp';

process.env.MONGO_URI ||= 'mongodb://127.0.0.1:1/vortex_test_storage';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL ||= 'http://localhost:5173';
const { signV4, sha256Hex, EMPTY_PAYLOAD_SHA256, encodePath, amzDateOf } = await import('../src/services/storage/sigv4.js');
const { createLocalStorage } = await import('../src/services/storage/localDriver.js');
const { createS3Storage, StorageError } = await import('../src/services/storage/s3Driver.js');
const { createUploadsMiddleware } = await import('../src/services/storage/serve.js');
const { setStorageForTests, resetStorage } = await import('../src/services/storage/index.js');
const { readCatalogPhoto } = await import('../src/services/catalogImages.js');
const { saveProductImage, snapshotCatalogPhoto, removeUploadFile } = await import('../src/services/imageService.js');
const { parseSettings } = await import('../src/config/settings.js');

const hex32 = (c) => c.repeat(32);
const key = (c = 'a') => `products/${hex32(c)}.webp`;
const png = () => sharp({ create: { width: 40, height: 50, channels: 3, background: '#336699' } }).png().toBuffer();
const webp = () => sharp({ create: { width: 40, height: 50, channels: 3, background: '#336699' } }).webp().toBuffer();
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const get = (port, p, headers = {}) => new Promise((resolve, reject) => http.get({ port, path: p, headers }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) })); }).on('error', reject));

describe('SigV4', () => {
  test("matches AWS's published 'get-vanilla' test vector", () => {
    const out = signV4({
      method: 'GET', path: '/', query: '', headers: { host: 'example.amazonaws.com' }, payloadHash: EMPTY_PAYLOAD_SHA256,
      accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service', amzDate: '20150830T123600Z',
    });
    assert.equal(out.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  });
  test('helpers: empty-body hash, one-time path encoding, timestamp format', () => {
    assert.equal(EMPTY_PAYLOAD_SHA256, sha256Hex(''));
    assert.equal(encodePath('/bucket/products/a b!.webp'), '/bucket/products/a%20b%21.webp');
    assert.equal(amzDateOf(new Date('2015-08-30T12:36:00.000Z')), '20150830T123600Z');
  });
});

describe('local storage driver', () => {
  let dir; let s;
  before(async () => { dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vx-storage-')); s = createLocalStorage(dir); });
  after(async () => { await fsp.rm(dir, { recursive: true, force: true }); });

  test('put / get / stat / delete round trip, with the files exactly where the project always kept them', async () => {
    const bytes = Buffer.from('picture-1');
    assert.deepEqual(await s.put(key('1'), bytes), { created: true });
    assert.deepEqual(await s.get(key('1')), bytes);
    assert.deepEqual(await s.stat(key('1')), { size: bytes.length });
    assert.ok((await fsp.stat(path.join(dir, 'products', `${hex32('1')}.webp`))).isFile());
    await s.delete(key('1'));
    assert.equal(await s.get(key('1')), null);
    assert.equal(await s.stat(key('1')), null);
    await s.delete(key('1')); // deleting a missing file is fine
  });
  test('create-only: an existing file is left untouched; without the flag it is replaced', async () => {
    await s.put(key('2'), Buffer.from('first'));
    assert.deepEqual(await s.put(key('2'), Buffer.from('second'), { ifAbsent: true }), { created: false });
    assert.equal((await s.get(key('2'))).toString(), 'first');
    await s.put(key('2'), Buffer.from('third'));
    assert.equal((await s.get(key('2'))).toString(), 'third');
  });
  test('no temporary files are left behind', async () => {
    await s.put(key('3'), Buffer.from('x'), { ifAbsent: true }); await s.put(key('3'), Buffer.from('y'), { ifAbsent: true });
    const names = await fsp.readdir(path.join(dir, 'products'));
    assert.ok(names.every((n) => !n.endsWith('.tmp')), names.join(','));
  });
  test('older pictures stored directly in the folder can still be read, but never written or deleted', async () => {
    await fsp.writeFile(path.join(dir, `${hex32('4')}.webp`), Buffer.from('old'));
    assert.equal((await s.get(`${hex32('4')}.webp`)).toString(), 'old');
    await assert.rejects(() => s.put(`${hex32('4')}.webp`, Buffer.from('x')), /invalid storage key/);
    await assert.rejects(() => s.delete(`${hex32('4')}.webp`), /invalid storage key/);
  });
  test('keys that are not exactly a generated name are refused before touching the disk', async () => {
    for (const bad of ['../x.webp', 'products/../../x.webp', 'products/ABCDEF.webp', `products/${hex32('a')}.png`, `/products/${hex32('a')}.webp`, `products/${hex32('a')}.webp\0`, 'products/', '', undefined, 42]) {
      await assert.rejects(() => s.get(bad), /invalid storage key/, String(bad));
      await assert.rejects(() => s.put(bad, Buffer.from('x')), /invalid storage key/, String(bad));
    }
  });
});

describe('S3-compatible driver (against an in-process fake bucket)', () => {
  const CREDS = { accessKeyId: 'AKIAFAKEKEY0123', secretAccessKey: 'fake-secret-fake-secret-fake-secret-1234' };
  let server; let port; const objects = new Map(); let seen = []; let delayMs = 0;
  const verify = (req, bodyHash) => {
    const sent = req.headers;
    const headers = {}; for (const n of sent.authorization.match(/SignedHeaders=([^,]+)/)[1].split(';')) if (n !== 'x-amz-date') headers[n] = sent[n];
    const expected = signV4({ method: req.method, path: req.url.split('?')[0], headers, payloadHash: bodyHash, ...CREDS, region: 'auto', amzDate: sent['x-amz-date'] });
    return expected.authorization === sent.authorization;
  };
  before(async () => {
    server = http.createServer((req, res) => {
      const chunks = []; req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks); const k = decodeURIComponent(req.url.split('?')[0]);
        seen.push({ method: req.method, url: k, headers: req.headers });
        setTimeout(() => {
          if (!req.headers.authorization || !verify(req, sha256Hex(body)) || req.headers['x-amz-content-sha256'] !== sha256Hex(body)) { res.writeHead(403); return res.end('<Error>SignatureDoesNotMatch</Error>'); }
          if (req.method === 'PUT') {
            if (req.headers['if-none-match'] === '*' && objects.has(k)) { res.writeHead(412); return res.end(); }
            objects.set(k, { body, type: req.headers['content-type'] }); res.writeHead(200); return res.end();
          }
          const o = objects.get(k);
          if (req.method === 'DELETE') { objects.delete(k); res.writeHead(204); return res.end(); }
          if (!o) { res.writeHead(404); return res.end('<Error>NoSuchKey</Error>'); }
          res.writeHead(200, { 'content-length': o.body.length, 'content-type': o.type }); return res.end(req.method === 'HEAD' ? undefined : o.body);
        }, delayMs);
      });
    });
    port = await listen(server);
  });
  after(() => server.close());
  const mk = (extra = {}) => createS3Storage({ endpoint: `http://127.0.0.1:${port}`, bucket: 'shop', ...CREDS, region: 'auto', timeoutMs: 2000, ...extra });

  test('needs endpoint, bucket and both keys', () => {
    for (const miss of ['endpoint', 'bucket', 'accessKeyId', 'secretAccessKey']) assert.throws(() => createS3Storage({ endpoint: 'http://x', bucket: 'b', ...CREDS, [miss]: '' }), /needs an endpoint/);
  });
  test('put / get / stat / delete with signed requests, path-style bucket, and the content type is sent', async () => {
    const s = mk(); const bytes = await webp();
    assert.deepEqual(await s.put(key('b'), bytes, { contentType: 'image/webp' }), { created: true });
    assert.ok(objects.has(`/shop/${key('b')}`));
    assert.equal(objects.get(`/shop/${key('b')}`).type, 'image/webp');
    assert.deepEqual(await s.get(key('b')), bytes);
    assert.deepEqual(await s.stat(key('b')), { size: bytes.length });
    await s.delete(key('b'));
    assert.equal(await s.get(key('b')), null);
    assert.equal(await s.stat(key('b')), null);
    await s.delete(key('b'));
  });
  test('create-only uses If-None-Match: a second create reports created:false and keeps the first object', async () => {
    const s = mk();
    await s.put(key('c'), Buffer.from('one'), { ifAbsent: true });
    assert.deepEqual(await s.put(key('c'), Buffer.from('two'), { ifAbsent: true }), { created: false });
    assert.equal(objects.get(`/shop/${key('c')}`).body.toString(), 'one');
    assert.deepEqual(await s.put(key('c'), Buffer.from('three')), { created: true });
    assert.equal(objects.get(`/shop/${key('c')}`).body.toString(), 'three');
  });
  test('an optional prefix is added in front of every key', async () => {
    const s = mk({ prefix: '/vortex/' });
    await s.put(key('d'), Buffer.from('p'));
    assert.ok(objects.has(`/shop/vortex/${key('d')}`));
  });
  test('the Host header and the secret never leave through anything but the signature; the secret is not in any request header', async () => {
    seen = []; await mk().get(key('e'));
    const h = seen.at(-1).headers;
    assert.ok(!JSON.stringify(h).includes(CREDS.secretAccessKey));
    assert.match(h.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAFAKEKEY0123\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=.*host.*x-amz-date/);
  });
  test('virtual-hosted style puts the bucket in the host name instead of the path', async () => {
    let called;
    const s = createS3Storage({ endpoint: 'https://s3.example-region.test', bucket: 'shop', ...CREDS, region: 'r1', forcePathStyle: false, fetchImpl: async (url) => { called = String(url); return new Response(null, { status: 404 }); } });
    await s.get(key('f'));
    assert.equal(called, `https://shop.s3.example-region.test/${key('f')}`);
  });
  test('bad credentials: a clear storage error with the HTTP status, never the response body or the keys', async () => {
    const s = mk({ secretAccessKey: 'wrong-secret' });
    await assert.rejects(() => s.get(key('a')), (e) => e instanceof StorageError && e.status === 403 && /GET failed \(HTTP 403\)/.test(e.message) && !e.message.includes('wrong-secret') && !e.message.includes('SignatureDoesNotMatch'));
    await assert.rejects(() => s.put(key('a'), Buffer.from('x')), (e) => e instanceof StorageError && e.status === 403);
  });
  test('a storage that cannot be reached, and one that is too slow, are reported as storage errors', async () => {
    const dead = http.createServer(); const deadPort = await listen(dead); await new Promise((r) => dead.close(r));
    await assert.rejects(() => createS3Storage({ endpoint: `http://127.0.0.1:${deadPort}`, bucket: 'shop', ...CREDS, timeoutMs: 1000 }).get(key('a')), (e) => e instanceof StorageError && /network error/.test(e.message));
    delayMs = 400;
    try { await assert.rejects(() => mk({ timeoutMs: 100 }).get(key('a')), (e) => e instanceof StorageError && /timed out/.test(e.message)); } finally { delayMs = 0; }
  });
  test('keys are validated before any request is made', async () => {
    seen = []; const s = mk();
    await assert.rejects(() => s.get('../etc/passwd'), /invalid storage key/);
    await assert.rejects(() => s.put(`${hex32('a')}.webp`, Buffer.from('x')), /invalid storage key/);
    assert.equal(seen.length, 0);
  });
});

describe('/uploads served from a remote storage', () => {
  let srv; let port; let calls = 0;
  const store = new Map([[key('a'), Buffer.from('RIFFwebp-bytes')], [`${hex32('b')}.webp`, Buffer.from('legacy')]]);
  const fake = { name: 's3', get: async (k) => { calls += 1; if (k === 'products/' + hex32('e') + '.webp') throw new StorageError('storage GET failed (HTTP 500)'); return store.get(k) ?? null; } };
  before(async () => {
    const app = express(); app.use('/uploads', createUploadsMiddleware(fake)); app.use((req, res) => res.status(404).send('nf')); app.use((err, req, res, next) => res.status(500).send('err')); // eslint-disable-line no-unused-vars
    srv = http.createServer(app); port = await listen(srv);
  });
  after(() => srv.close());

  test('serves the picture at its usual address with a content type, a week of caching and an ETag', async () => {
    const r = await get(port, `/uploads/${key('a')}`);
    assert.equal(r.status, 200); assert.equal(r.headers['content-type'], 'image/webp');
    assert.match(r.headers['cache-control'], /max-age=604800/); assert.ok(r.headers.etag);
    assert.equal(r.body.toString(), 'RIFFwebp-bytes');
    const again = await get(port, `/uploads/${key('a')}`, { 'if-none-match': r.headers.etag });
    assert.equal(again.status, 304); assert.equal(again.body.length, 0);
  });
  test('older pictures directly under /uploads still work', async () => assert.equal((await get(port, `/uploads/${hex32('b')}.webp`)).status, 200));
  test('missing pictures and any name that is not exactly a generated one are 404 and never reach the storage', async () => {
    calls = 0;
    for (const p of [`/uploads/products/${hex32('c')}.webp`, '/uploads/products/..%2Fsecret.webp', '/uploads/products/ABC.webp', `/uploads/products/${hex32('a')}.png`, '/uploads/products/', '/uploads/email/x.jpg']) {
      assert.equal((await get(port, p)).status, 404, p);
    }
    assert.equal(calls, 1, 'only the well-formed missing name asked the storage');
  });
  test('a storage outage is a plain 500, with no detail in the body', async () => {
    const r = await get(port, `/uploads/products/${hex32('e')}.webp`);
    assert.equal(r.status, 500); assert.equal(r.body.toString(), 'err');
  });
});

describe('saving and copying pictures through the storage interface', () => {
  let mem; let siteDir;
  const memory = () => { const m = new Map(); return { name: 'memory', m, async put(k, b, { ifAbsent } = {}) { if (ifAbsent && m.has(k)) return { created: false }; m.set(k, Buffer.from(b)); return { created: true }; }, async get(k) { return m.get(k) ?? null; }, async stat(k) { return m.has(k) ? { size: m.get(k).length } : null; }, async delete(k) { m.delete(k); } }; };
  before(async () => { siteDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vx-site-')); await fsp.mkdir(path.join(siteDir, 'images/products/fallback'), { recursive: true }); await fsp.writeFile(path.join(siteDir, 'images/products/fallback/pace.webp'), await webp()); });
  after(async () => { resetStorage(); await fsp.rm(siteDir, { recursive: true, force: true }); });

  test('an uploaded picture is re-encoded to WebP and stored under products/ with a random name; the address is unchanged', async () => {
    mem = memory(); setStorageForTests(mem);
    const r = await saveProductImage(await png());
    assert.match(r.url, /^\/uploads\/products\/[a-f0-9]{32}\.webp$/);
    const stored = mem.m.get(r.url.replace('/uploads/', ''));
    assert.equal((await sharp(stored).metadata()).format, 'webp');
  });
  test('a file that is not an image is refused and nothing is stored', async () => {
    mem = memory(); setStorageForTests(mem);
    await assert.rejects(() => saveProductImage(Buffer.from('<?php echo 1;')), /not a valid image/);
    assert.equal(mem.m.size, 0);
  });
  test('a storage failure while saving is an error, not a success', async () => {
    setStorageForTests({ ...memory(), put: async () => { throw new StorageError('storage PUT failed (HTTP 503)'); } });
    await assert.rejects(() => saveProductImage(await_png), /storage PUT failed/);
  });
  test('a catalogue photo copied for an order gets a content-hash name, is stored once, and the copy is reused', async () => {
    mem = memory(); setStorageForTests(mem);
    const a = await snapshotCatalogPhoto('/images/products/fallback/pace.webp', siteDir);
    const b = await snapshotCatalogPhoto('/images/products/fallback/pace.webp', siteDir);
    assert.match(a, /^\/uploads\/products\/[a-f0-9]{32}\.webp$/); assert.equal(a, b); assert.equal(mem.m.size, 1);
  });
  test('a catalogue photo that is not there (and no site address configured) leaves the order as it is: null, never an error', async () => {
    setStorageForTests(memory());
    assert.equal(await snapshotCatalogPhoto('/images/products/fallback/missing.webp', siteDir), null);
    assert.equal(await snapshotCatalogPhoto('/images/products/placeholders/x.webp', siteDir), null);
    assert.equal(await snapshotCatalogPhoto('/images/products/../../secret.webp', siteDir), null);
  });
  test('removeUploadFile deletes through the storage and is idempotent', async () => {
    mem = memory(); setStorageForTests(mem); mem.m.set(key('9'), Buffer.from('x'));
    await removeUploadFile(`/uploads/${key('9')}`); await removeUploadFile(`/uploads/${key('9')}`);
    assert.equal(mem.m.size, 0);
  });
});
const await_png = await png();

describe('catalogue photos fetched from the website (API deployed on its own)', () => {
  let srv; let port; let hits = [];
  before(async () => {
    const w = await webp();
    srv = http.createServer((req, res) => {
      hits.push(req.url);
      if (req.url === '/images/products/fallback/pace.webp') { res.writeHead(200, { 'content-type': 'image/webp' }); return res.end(w); }
      if (req.url === '/images/products/fallback/big.webp') { res.writeHead(200, { 'content-length': String(50 * 1024 * 1024) }); return res.end(); }
      if (req.url === '/images/products/fallback/moved.webp') { res.writeHead(302, { location: 'http://127.0.0.1:1/x' }); return res.end(); }
      res.writeHead(404); return res.end();
    });
    port = await listen(srv);
  });
  after(() => srv.close());
  const opts = (extra = {}) => ({ root: path.join(os.tmpdir(), 'vx-no-such-site-folder'), baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 2000, ...extra });

  test('reads the photo from the site when the local folder does not have it', async () => {
    const bytes = await readCatalogPhoto('/images/products/fallback/pace.webp', opts());
    assert.equal((await sharp(bytes).metadata()).format, 'webp');
  });
  test('without a configured site address nothing is fetched', async () => {
    hits = []; assert.equal(await readCatalogPhoto('/images/products/fallback/pace.webp', opts({ baseUrl: '' })), null); assert.equal(hits.length, 0);
  });
  test('a missing photo, an oversized one and a redirect are all "no picture"', async () => {
    assert.equal(await readCatalogPhoto('/images/products/fallback/missing.webp', opts()), null);
    assert.equal(await readCatalogPhoto('/images/products/fallback/big.webp', opts()), null);
    await assert.rejects(() => readCatalogPhoto('/images/products/fallback/moved.webp', opts()), 'a redirect is refused (the caller treats the error as no picture)');
  });
  test('only the exact path on the configured site is requested; path tricks never leave it', async () => {
    hits = [];
    assert.equal(await readCatalogPhoto('/images/products/../../etc/passwd', opts()), null);
    assert.equal(await readCatalogPhoto('//evil.example/images/products/x.webp', opts()), null);
    assert.equal(hits.length, 0);
  });
  test('a local file wins over the site (the site is only a fallback)', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vx-local-')); await fsp.mkdir(path.join(dir, 'images/products/fallback'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'images/products/fallback/pace.webp'), Buffer.from('LOCAL'));
    hits = [];
    try { assert.equal((await readCatalogPhoto('/images/products/fallback/pace.webp', opts({ root: dir }))).toString(), 'LOCAL'); assert.equal(hits.length, 0); } finally { await fsp.rm(dir, { recursive: true, force: true }); }
  });
});

describe('storage configuration rules', () => {
  const base = { MONGO_URI: 'mongodb://127.0.0.1/db', JWT_SECRET: 'x'.repeat(40) };
  const run = (extra) => parseSettings({ ...base, ...extra });
  test('local is the default and needs nothing', () => { const r = run({}); assert.equal(r.settings.storage.driver, 'local'); assert.deepEqual(r.errors, []); });
  test('an unknown driver is refused', () => assert.match(run({ STORAGE_DRIVER: 'ftp' }).errors.join('|'), /STORAGE_DRIVER must be "local" or "s3"/));
  test('s3 lists exactly what is missing, and the message never contains a key', () => {
    const r = run({ STORAGE_DRIVER: 's3', S3_BUCKET: 'shop', S3_SECRET_ACCESS_KEY: 'SUPERSECRETVALUE' });
    assert.match(r.errors.join('|'), /STORAGE_DRIVER=s3 needs S3_ENDPOINT, S3_ACCESS_KEY_ID/);
    assert.ok(!r.errors.join('|').includes('SUPERSECRETVALUE'));
  });
  test('a complete s3 configuration parses; path style is the default and "false" switches it off', () => {
    const e = { STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://s3.example-provider.com/', S3_BUCKET: 'shop', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'sec', S3_PREFIX: '/vortex/' };
    const r = run(e); assert.deepEqual(r.errors, []);
    assert.deepEqual({ ...r.settings.storage.s3, secretAccessKey: '*' }, { endpoint: 'https://s3.example-provider.com', region: 'auto', bucket: 'shop', accessKeyId: 'id', secretAccessKey: '*', prefix: 'vortex', forcePathStyle: true });
    assert.equal(run({ ...e, S3_FORCE_PATH_STYLE: 'false' }).settings.storage.s3.forcePathStyle, false);
  });
  test('the endpoint must be an address, without a user name or password, and https in production', () => {
    const e = { STORAGE_DRIVER: 's3', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'i', S3_SECRET_ACCESS_KEY: 's' };
    assert.match(run({ ...e, S3_ENDPOINT: 'not a url' }).errors.join('|'), /S3_ENDPOINT must be a full address/);
    assert.match(run({ ...e, S3_ENDPOINT: 'https://user:pw@s3.example-provider.com' }).errors.join('|'), /must not contain a user name or password/);
    assert.deepEqual(run({ ...e, S3_ENDPOINT: 'http://127.0.0.1:9000' }).errors, [], 'plain http to a local MinIO is fine outside production');
    const prod = { NODE_ENV: 'production', CLIENT_URL: 'https://shop.vortexwear.com', STORE_EMAIL: 'hello@vortexwear.com' };
    assert.match(run({ ...e, ...prod, S3_ENDPOINT: 'http://s3.example-provider.com' }).errors.join('|'), /S3_ENDPOINT must use https:\/\/ in production/);
  });
  test('CATALOG_IMAGES_URL must be https in production and a real address', () => {
    assert.match(run({ CATALOG_IMAGES_URL: '::bad' }).errors.join('|'), /CATALOG_IMAGES_URL must be a full address/);
    assert.match(run({ NODE_ENV: 'production', CLIENT_URL: 'https://shop.vortexwear.com', CATALOG_IMAGES_URL: 'http://shop.vortexwear.com' }).errors.join('|'), /CATALOG_IMAGES_URL must use https/);
    assert.equal(run({ CATALOG_IMAGES_URL: 'https://shop.vortexwear.com/' }).settings.catalogImagesUrl, 'https://shop.vortexwear.com');
  });
  test('production with the local driver warns that a temporary disk loses uploads; with s3 it does not', () => {
    const prod = { NODE_ENV: 'production', CLIENT_URL: 'https://shop.vortexwear.com', STORE_EMAIL: 'hello@vortexwear.com', STORE_PHONE: '+20 100 000 0000', STORE_ADDRESS: 'x', RETURN_WINDOW_DAYS: '14', SHIPPING_FLAT_RATE: '5', FREE_SHIPPING_THRESHOLD: '100' };
    assert.match(run(prod).warnings.join('|'), /stored on this server's disk/);
    const s3 = run({ ...prod, STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://s3.example-provider.com', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'i', S3_SECRET_ACCESS_KEY: 's' });
    assert.ok(!s3.warnings.join('|').includes("stored on this server's disk"));
  });
});
