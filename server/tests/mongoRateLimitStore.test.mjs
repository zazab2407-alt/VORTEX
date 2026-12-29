// Shared rate-limit counters (MongoRateLimitStore): atomic across instances, persistent across restarts, windows expire, and a database failure
// degrades to per-instance counting instead of blocking customers. The database half runs only with MONGO_TEST_URI (isolated vortex_test_* database).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { MongoRateLimitStore, RATE_LIMIT_COLLECTION } from '../src/middleware/mongoRateLimitStore.js';
import { testUri } from './helpers.mjs';

describe('MongoRateLimitStore without a database', () => {
  test('a name is required', () => assert.throws(() => new MongoRateLimitStore({}), /needs a name/));

  test('when the database fails it counts in memory, warns once a minute, and keeps limiting', async () => {
    const warnings = [];
    let t = 1_000_000;
    const broken = { findOneAndUpdate: async () => { throw new Error('down'); }, createIndex: async () => { throw new Error('down'); }, updateOne: async () => { throw new Error('down'); }, deleteOne: async () => { throw new Error('down'); } };
    const store = new MongoRateLimitStore({ name: 'x', collection: () => broken, now: () => t, warn: (m) => warnings.push(m) });
    store.init({ windowMs: 60_000 });
    assert.equal((await store.increment('a')).totalHits, 1);
    assert.equal((await store.increment('a')).totalHits, 2);
    assert.equal((await store.increment('b')).totalHits, 1, 'keys are separate');
    assert.equal(warnings.length, 1, 'one warning, not one per request');
    t += 61_000;
    assert.equal((await store.increment('a')).totalHits, 1, 'the in-memory window also expires');
    assert.equal(warnings.length, 2, 'a minute later the problem is reported again');
    await store.decrement('a'); await store.resetKey('b');
    assert.equal((await store.increment('b')).totalHits, 1, 'resetKey restarts the count');
  });
});

const uri = testUri('ratestore');
describe('MongoRateLimitStore against MongoDB', { skip: !uri && 'set MONGO_TEST_URI to run database tests' }, () => {
  before(async () => { await mongoose.connect(uri); await mongoose.connection.collection(RATE_LIMIT_COLLECTION).deleteMany({}); });
  after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const mk = (name, extra = {}) => { const s = new MongoRateLimitStore({ name, ...extra }); s.init({ windowMs: 60_000 }); return s; };

  test('counts hits and reports the reset time', async () => {
    const s = mk('basic');
    const a = await s.increment('1.2.3.4'); const b = await s.increment('1.2.3.4');
    assert.equal(a.totalHits, 1); assert.equal(b.totalHits, 2);
    assert.ok(b.resetTime instanceof Date && b.resetTime.getTime() > Date.now());
    assert.equal((await s.increment('5.6.7.8')).totalHits, 1);
  });

  test('two API instances counting the same client at the same moment lose no hit (atomic update)', async () => {
    const one = mk('shared'); const two = mk('shared');
    await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? one : two).increment('client')));
    const total = await one.increment('client');
    assert.equal(total.totalHits, 61);
  });

  test('a restart does not reset the count (a new store object continues from the database)', async () => {
    await mk('restart').increment('k'); await mk('restart').increment('k');
    assert.equal((await mk('restart').increment('k')).totalHits, 3);
  });

  test('limiters with different names never share a counter', async () => {
    await mk('login').increment('same'); await mk('login').increment('same');
    assert.equal((await mk('orders').increment('same')).totalHits, 1);
  });

  test('when the window has ended the count starts again at 1', async () => {
    let t = Date.now();
    const s = mk('expiry', { now: () => t });
    await s.increment('k'); assert.equal((await s.increment('k')).totalHits, 2);
    t += 61_000;
    assert.equal((await s.increment('k')).totalHits, 1);
  });

  test('decrement and resetKey', async () => {
    const s = mk('dec');
    await s.increment('k'); await s.increment('k'); await s.decrement('k');
    assert.equal((await s.increment('k')).totalHits, 2);
    await s.resetKey('k');
    assert.equal((await s.increment('k')).totalHits, 1);
  });

  test('the optional TTL index is created (housekeeping) and its absence would not matter', async () => {
    await mk('idx').increment('k');
    const idx = await mongoose.connection.collection(RATE_LIMIT_COLLECTION).indexes();
    assert.ok(idx.some((i) => i.name === 'expiresAt_ttl' && i.expireAfterSeconds === 0));
  });

  test('end to end: two Express "instances" behind one limiter name share the limit (the 4th request overall is refused with 429)', async () => {
    const build = () => {
      const app = express();
      app.use(rateLimit({ windowMs: 60_000, limit: 3, standardHeaders: true, legacyHeaders: false, store: mk('e2e'), message: { success: false, message: 'slow down' } }));
      app.get('/x', (req, res) => res.json({ ok: true }));
      return new Promise((resolve) => { const srv = app.listen(0, () => resolve(srv)); });
    };
    const [a, b] = [await build(), await build()];
    const hit = (srv) => new Promise((resolve, reject) => http.get({ port: srv.address().port, path: '/x' }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject));
    try {
      assert.deepEqual([await hit(a), await hit(b), await hit(a)], [200, 200, 200]);
      assert.equal(await hit(b), 429, 'the instance that has not seen the earlier requests still refuses');
      assert.equal(await hit(a), 429);
    } finally { a.close(); b.close(); }
  });
});
