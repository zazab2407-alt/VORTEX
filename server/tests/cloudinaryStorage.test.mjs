import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createCloudinaryStorage } from '../src/services/storage/cloudinaryDriver.js';
import { createLocalStorage } from '../src/services/storage/localDriver.js';
import { parseSettings } from '../src/config/settings.js';

function fakeCloudinary() {
  const assets = new Map();
  const client = {
    config() {},
    url(publicId) { return `https://cdn.example.invalid/${publicId}.webp`; },
    api: {
      async resource(publicId) {
        const body = assets.get(publicId);
        if (!body) throw Object.assign(new Error('not found'), { http_code: 404 });
        return { bytes: body.length };
      },
    },
    uploader: {
      upload_stream(options, callback) {
        const stream = new PassThrough();
        const chunks = [];
        stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        stream.on('end', () => {
          const body = Buffer.concat(chunks);
          if (!options.overwrite && assets.has(options.public_id)) {
            callback(Object.assign(new Error('already exists'), { http_code: 409 }));
            return;
          }
          assets.set(options.public_id, body);
          callback(null, { public_id: options.public_id, bytes: body.length });
        });
        return stream;
      },
      async destroy(publicId) {
        const existed = assets.delete(publicId);
        return { result: existed ? 'ok' : 'not found' };
      },
    },
  };
  const fetchImpl = async (url) => {
    const publicId = new URL(url).pathname.slice(1).replace(/\.webp$/, '');
    const body = assets.get(publicId);
    return body ? new Response(body, { status: 200, headers: { 'content-type': 'image/webp' } }) : new Response(null, { status: 404 });
  };
  return { client, fetchImpl, assets };
}

const creds = { cloudName: 'test-cloud', apiKey: 'test-key', apiSecret: 'test-secret' };
const key = (n) => `products/${String(n).padStart(32, '0')}.webp`;

test('Cloudinary storage preserves upload keys and supports create-only put, read, stat, and delete', async () => {
  const fake = fakeCloudinary();
  const storage = createCloudinaryStorage(creds, { sdk: fake.client, fetchImpl: fake.fetchImpl });
  const first = Buffer.from('first webp bytes');
  assert.deepEqual(await storage.put(key(1), first, { ifAbsent: true }), { created: true });
  assert.equal(fake.assets.has(`products/${String(1).padStart(32, '0')}`), true);
  assert.deepEqual(await storage.put(key(1), Buffer.from('replacement'), { ifAbsent: true }), { created: false });
  assert.deepEqual(await storage.get(key(1)), first);
  assert.deepEqual(await storage.stat(key(1)), { size: first.length });
  await storage.delete(key(1));
  assert.equal(await storage.get(key(1)), null);
});

test('legacy /uploads keys read from Cloudinary and fall back to the existing local uploads folder', async (t) => {
  const fake = fakeCloudinary();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vortex-cloudinary-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const local = createLocalStorage(root);
  const oldKey = `${String(2).padStart(32, '0')}.webp`;
  const original = Buffer.from('old local upload');
  await fs.writeFile(path.join(root, oldKey), original);
  const storage = createCloudinaryStorage(creds, { sdk: fake.client, fetchImpl: fake.fetchImpl, fallback: local });
  assert.deepEqual(await storage.get(oldKey), original);
  assert.deepEqual(await storage.stat(oldKey), { size: original.length });
  await storage.put(key(2), Buffer.from('migrated upload'), { ifAbsent: true });
  assert.deepEqual(await storage.get(key(2)), Buffer.from('migrated upload'));
  assert.deepEqual(await storage.get(oldKey), original);
});

test('invalid keys are rejected and missing Cloudinary credentials fail closed', async () => {
  const fake = fakeCloudinary();
  const storage = createCloudinaryStorage(creds, { sdk: fake.client, fetchImpl: fake.fetchImpl });
  assert.throws(() => createCloudinaryStorage({}), /CLOUDINARY_CLOUD_NAME/);
  await assert.rejects(() => storage.get('../secret.webp'), /invalid storage key/);
  await assert.rejects(() => storage.put(`${String(3).padStart(32, '0')}.webp`, Buffer.from('x')), /invalid storage key/);
});

test('production storage configuration requires all Cloudinary credentials without exposing values', () => {
  const base = {
    NODE_ENV: 'production',
    CLIENT_URL: 'https://vortex-client-nu.vercel.app',
    MONGO_URI: 'mongodb+srv://user:secret@cluster.example.net/vortex',
    JWT_SECRET: 'a-test-only-secret-long-enough-to-pass-validation',
    STORE_EMAIL: 'shop@vortexwear.com',
    STORE_PHONE: '+20 100 000 0000',
    STORE_ADDRESS: '1 Nile St, Cairo',
    RETURN_WINDOW_DAYS: '14',
    SHIPPING_FLAT_RATE: '5',
    FREE_SHIPPING_THRESHOLD: '100',
    STORAGE_DRIVER: 'cloudinary',
    CLOUDINARY_CLOUD_NAME: 'fixture-cloud',
    CLOUDINARY_API_KEY: 'fixture-key',
    CLOUDINARY_API_SECRET: 'fixture-secret',
  };
  const valid = parseSettings(base);
  assert.deepEqual(valid.errors, []);
  const missing = parseSettings({ ...base, CLOUDINARY_API_SECRET: '' });
  assert.match(missing.errors.join(' '), /CLOUDINARY_API_SECRET/);
  assert.equal(missing.errors.join(' ').includes('fixture-secret'), false);
});
