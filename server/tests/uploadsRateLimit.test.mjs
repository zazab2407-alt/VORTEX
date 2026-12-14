// /uploads (public product photos) is rate limited per IP, BEFORE any file is read. No database is used.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import express from 'express';

const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-uploads-'));
fs.mkdirSync(path.join(uploads, 'products'), { recursive: true });
const FILE = `${'a'.repeat(32)}.webp`;
fs.writeFileSync(path.join(uploads, 'products', FILE), Buffer.from('RIFFxxxxWEBPVP8 '));

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'development'; // limiters switch off only when NODE_ENV=test
process.env.UPLOADS_DIR = uploads;
process.env.UPLOADS_RATE_LIMIT = '30'; // the smallest value the config accepts, so the real app can be exercised quickly

const { uploadsLimiter, createUploadsLimiter } = await import('../src/middleware/rateLimiter.js');
const { config } = await import('../src/config/env.js');
const { default: app } = await import('../src/app.js');

describe('the real app limits /uploads', () => {
  let server; let base;
  before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
  after(() => { server.close(); fs.rmSync(uploads, { recursive: true, force: true }); });

  test('the configured limit is in force (UPLOADS_RATE_LIMIT=30)', () => { assert.equal(config.uploadsRateLimit, 30); });
  test('a real uploaded photo is served normally, with caching headers, until the limit', async () => {
    const r = await fetch(`${base}/uploads/products/${FILE}`);
    assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /max-age=604800/); assert.equal(r.headers.get('ratelimit-limit'), '30');
  });
  test('request 31 from the same address is refused with 429, JSON, Retry-After, and no file is sent', async () => {
    let last;
    for (let i = 0; i < 29; i++) { last = await fetch(`${base}/uploads/products/${FILE}`); assert.equal(last.status, 200, `request ${i + 2}`); } // 1 (above) + 29 = 30
    const r = await fetch(`${base}/uploads/products/${FILE}`);
    assert.equal(r.status, 429); assert.match(r.headers.get('content-type'), /application\/json/); assert.ok(Number(r.headers.get('retry-after')) > 0);
    const body = await r.json(); assert.equal(body.success, false); assert.match(body.message, /too many image requests/i);
  });
  test('missing files count too (so probing for files is limited), and once limited even a real file is refused', async () => {
    assert.equal((await fetch(`${base}/uploads/products/${'b'.repeat(32)}.webp`)).status, 429);
    assert.equal((await fetch(`${base}/uploads/products/${FILE}`)).status, 429);
  });
  test('the limit is only for /uploads: the API is not affected by it', async () => {
    const r = await fetch(`${base}/api/does-not-exist`); assert.notEqual(r.status, 429);
  });
  test('middleware order: the limiter sits BEFORE the static file handler', () => {
    const layers = app._router.stack.filter((l) => l.regexp.test('/uploads/products/x.webp') && !l.regexp.test('/api/x'));
    const names = layers.map((l) => (l.handle === uploadsLimiter ? 'uploadsLimiter' : l.handle.name));
    assert.ok(names.includes('uploadsLimiter') && names.includes('serveStatic'), names.join(','));
    assert.ok(names.indexOf('uploadsLimiter') < names.indexOf('serveStatic'));
  });
});

describe('createUploadsLimiter', () => {
  test('enforces exactly the limit it is given, then 429', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-static-')); fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
    const a = express(); a.use('/uploads', createUploadsLimiter({ limit: 3 }), express.static(dir));
    const server = await new Promise((r) => { const s = a.listen(0, () => r(s)); }); const url = `http://127.0.0.1:${server.address().port}/uploads/a.txt`;
    try { for (let i = 0; i < 3; i++) assert.equal((await fetch(url)).status, 200); assert.equal((await fetch(url)).status, 429); } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('UPLOADS_RATE_LIMIT configuration', () => {
  const read = (v) => Number(execFileSync(process.execPath, ['-e', "import('./src/config/env.js').then((m)=>console.log(m.config.uploadsRateLimit))"], {
    cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, MONGO_URI: 'mongodb://127.0.0.1:1/x', JWT_SECRET: 'test-secret-test-secret-test-secret-123', NODE_ENV: 'test', VORTEX_SKIP_DOTENV: '1', ...(v === undefined ? {} : { UPLOADS_RATE_LIMIT: v }) },
  }).toString().trim().split('\n').pop());
  test('default 600 per minute; valid values are used; junk and out-of-range values fall back to 600', () => {
    assert.equal(read(undefined), 600); assert.equal(read('250'), 250); assert.equal(read('30'), 30);
    for (const bad of ['abc', '29', '0', '-5', '1e9', '12.5', '100001', '']) assert.equal(read(bad), 600, bad);
  });
});
