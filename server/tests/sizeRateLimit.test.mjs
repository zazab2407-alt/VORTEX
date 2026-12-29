// The real recommendation route with its real limiter: body measurements are not stored or logged, and the 61st request in the
// window is refused. Its own file, because the limiters read NODE_ENV once. FICTIONAL ranges. Needs MONGO_TEST_URI (skips without it).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

process.env.TEST_NODE_ENV = 'development'; // rate limiters are only switched off when NODE_ENV=test
const skip = !testUri('sizelimit') && 'set MONGO_TEST_URI to run database tests';

// Distinctive values that no seeded document or timestamp can contain by chance.
const SECRET = { chest: 97.37, waist: 73.19, height: 181.83 };

describe('Size recommendation: privacy and rate limit', { skip }, () => {
  let t; let tee;
  const recommend = (measurements = SECRET) => t.call('POST', '/size-recommendations', { body: { productId: String(tee._id), lengthUnit: 'cm', measurements } });

  const dump = async () => {
    const out = {};
    for (const c of await t.mongoose.connection.db.collections()) out[c.collectionName] = JSON.stringify(await c.find().toArray());
    return out;
  };

  before(async () => {
    t = await setupApi('sizelimit');
    tee = await t.product('apex-performance-tee');
    const made = await t.call('POST', '/admin/size-charts', {
      cookie: t.adminCookie,
      body: {
        name: 'Limit test chart', target: tee.gender, unit: 'cm', isActive: true, products: [String(tee._id)],
        measurements: [{ key: 'chest', required: true }, { key: 'waist' }, { key: 'height' }],
        sizes: tee.sizes.map((label, i) => ({ label, ranges: { chest: { min: 80 + i * 7, max: 86 + i * 7 }, waist: { min: 60 + i * 7, max: 66 + i * 7 }, height: { min: 160 + i * 6, max: 170 + i * 6 } } })),
      },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  });
  after(async () => { if (t) await t.close(); });

  test('a recommendation writes nothing to the database and logs no measurement', async () => {
    const before_ = await dump();
    const written = [];
    const originals = [process.stdout.write, process.stderr.write];
    [process.stdout, process.stderr].forEach((stream, i) => {
      stream.write = (chunk, ...rest) => { written.push(String(chunk)); return originals[i].call(stream, chunk, ...rest); };
    });
    let res;
    try {
      res = await recommend();
      await new Promise((r) => setTimeout(r, 200)); // request logging happens after the response
    } finally {
      [process.stdout.write, process.stderr.write] = originals;
    }
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.headers.get('ratelimit-limit'), '60');
    const after_ = await dump();
    assert.deepEqual(after_, before_, 'the request changed the database');
    const everything = Object.values(after_).join('') + written.join('');
    for (const value of Object.values(SECRET)) assert.ok(!everything.includes(String(value)), `${value} was stored or logged`);
  });

  test('60 requests are answered, the 61st gets 429 with Retry-After (invalid requests count too)', async () => {
    for (let i = 2; i <= 59; i++) assert.equal((await recommend()).status, 200, `request ${i}`);
    assert.equal((await recommend({ chest: 5000 })).status, 400, 'request 60');
    const blocked = await recommend();
    assert.equal(blocked.status, 429, 'request 61');
    assert.equal(blocked.body.success, false);
    assert.match(blocked.body.message, /Too many size requests/);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  });
});
