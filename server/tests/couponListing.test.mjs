// Phase 5 regression: coupon listing. Covers more than 500 coupons, status filtering for records beyond the first 500,
// pagination and its metadata, invalid paging input, empty results, combined search/status/paging, and the consistency
// between the database filter (stateFilter) and the serialized state (stateOf) at the expiry boundary.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

// The controller reads configuration on import, so defaults must exist first (setupApi overrides them for database tests).
process.env.MONGO_URI ||= 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-123';
let stateFilter; let stateOf;
const loadController = async () => { if (!stateFilter) ({ stateFilter, stateOf } = await import('../src/controllers/couponController.js')); };

// Pure consistency checks (no database needed for the boundary definition itself)
describe('stateFilter and stateOf agree (no database)', () => {
  before(loadController);
  test('a coupon whose expiry is exactly now is NOT expired, under both rules', () => {
    const now = new Date('2030-06-01T12:00:00.000Z');
    const c = { isActive: true, expiresAt: now, usageLimit: null, usedCount: 0 };
    assert.equal(stateOf(c, now), 'active');
    assert.deepEqual(stateFilter('expired', now), { isActive: true, expiresAt: { $lt: now } });
    assert.ok(JSON.stringify(stateFilter('active', now)).includes(now.toISOString()), 'active keeps coupons expiring at exactly now');
  });
  test('one millisecond after the expiry instant the coupon IS expired under both rules', () => {
    const expiry = new Date('2030-06-01T12:00:00.000Z');
    const now = new Date(expiry.getTime() + 1);
    assert.equal(stateOf({ isActive: true, expiresAt: expiry, usageLimit: null, usedCount: 0 }, now), 'expired');
  });
  test('precedence: inactive beats expired beats exhausted beats active, under both rules', () => {
    const now = new Date('2030-06-01T12:00:00.000Z');
    const past = new Date(now.getTime() - 1000);
    assert.equal(stateOf({ isActive: false, expiresAt: past, usageLimit: 1, usedCount: 1 }, now), 'inactive');
    assert.equal(stateOf({ isActive: true, expiresAt: past, usageLimit: 1, usedCount: 1 }, now), 'expired');
    assert.equal(stateOf({ isActive: true, expiresAt: null, usageLimit: 1, usedCount: 1 }, now), 'exhausted');
    assert.equal(stateOf({ isActive: true, expiresAt: null, usageLimit: 2, usedCount: 1 }, now), 'active');
  });
});

const skip = !testUri('couponlisting') && 'set MONGO_TEST_URI to run database tests';

describe('admin coupon listing: paging, status and validation (database)', { skip }, () => {
  let t;
  const TOTAL = 620;
  const EXPIRED = [600, 610, 615]; // beyond the first 500 in newest-first order
  const INACTIVE = [10, 20]; // inside the first page window
  const EXHAUSTED = [530]; // beyond the first 500
  const code = (i) => `LIST${String(i).padStart(4, '0')}`;

  before(async () => {
    t = await setupApi('couponlisting');
    await loadController();
    await t.models.Coupon.deleteMany({}); // drop the two demo coupons from setupApi's seed so the fixture counts are exact
    const now = Date.now();
    const docs = [];
    for (let i = 0; i < TOTAL; i += 1) {
      const expired = EXPIRED.includes(i);
      const exhausted = EXHAUSTED.includes(i);
      docs.push({
        code: code(i), type: 'fixed', value: 5, minSubtotal: 0,
        usageLimit: exhausted ? 2 : i === 540 ? 5 : null,
        usedCount: exhausted ? 2 : i === 540 ? 1 : 0,
        isActive: !INACTIVE.includes(i),
        expiresAt: expired ? new Date(now - 86_400_000) : null,
        everRedeemed: false,
        createdAt: new Date(now - i * 60_000), // index 0 is the newest, so the sort order equals the index
        updatedAt: new Date(now),
      });
    }
    await t.models.Coupon.collection.insertMany(docs); // raw insert: fixtures set exact states and timestamps
  });
  after(async () => { if (t) await t.close(); });

  const list = (qs = '') => t.call('GET', `/admin/coupons${qs ? `?${qs}` : ''}`, { cookie: t.adminCookie });
  const codes = (r) => r.body.data.map((c) => c.code);

  test('more than 500 coupons: the default page is 500 rows, and the metadata reports the real total', async () => {
    const r = await list();
    assert.equal(r.status, 200);
    assert.equal(r.body.data.length, 500);
    assert.deepEqual(r.body.meta, { page: 1, limit: 500, total: TOTAL, totalPages: 2, hasNext: true, hasPrev: false });
  });

  test('pagination across several pages: every coupon appears exactly once, in order, with correct flags', async () => {
    const seen = [];
    const pages = Math.ceil(TOTAL / 100);
    for (let p = 1; p <= pages; p += 1) {
      const r = await list(`page=${p}&limit=100`);
      assert.equal(r.status, 200);
      assert.equal(r.body.meta.totalPages, pages);
      assert.equal(r.body.meta.hasPrev, p > 1);
      assert.equal(r.body.meta.hasNext, p < pages);
      seen.push(...codes(r));
    }
    assert.equal(seen.length, TOTAL);
    assert.equal(new Set(seen).size, TOTAL, 'no coupon repeats across pages');
    assert.deepEqual(seen, Array.from({ length: TOTAL }, (_, i) => code(i)), 'newest first, nothing skipped');
  });

  test('the last partial page and a page beyond the end', async () => {
    const last = await list('page=7&limit=100');
    assert.equal(last.body.data.length, 20); assert.equal(last.body.meta.hasNext, false);
    const beyond = await list('page=99&limit=100');
    assert.equal(beyond.status, 200); assert.deepEqual(beyond.body.data, []);
    assert.equal(beyond.body.meta.total, TOTAL, 'the total is still correct');
  });

  test('status=expired finds expired coupons that sit beyond the first 500 records', async () => {
    const r = await list('status=expired');
    assert.equal(r.status, 200);
    assert.deepEqual(codes(r).sort(), EXPIRED.map(code).sort());
    assert.equal(r.body.meta.total, EXPIRED.length);
  });

  test('status=exhausted finds the exhausted coupon beyond the first 500 records', async () => {
    const r = await list('status=exhausted');
    assert.deepEqual(codes(r), EXHAUSTED.map(code));
  });

  test('status=inactive and status=active partition the whole catalogue', async () => {
    const inactive = await list('status=inactive');
    assert.deepEqual(codes(inactive).sort(), INACTIVE.map(code).sort());
    const active = await list('status=active&limit=500');
    assert.equal(active.body.meta.total, TOTAL - EXPIRED.length - EXHAUSTED.length - INACTIVE.length);
    const all = [...codes(active)];
    assert.ok(all.every((c) => !EXPIRED.map(code).includes(c) && !EXHAUSTED.map(code).includes(c) && !INACTIVE.map(code).includes(c)), 'no other state leaks in');
  });

  test('status filtering across pages keeps the total and the pages consistent', async () => {
    const p1 = await list('status=expired&limit=2&page=1');
    const p2 = await list('status=expired&limit=2&page=2');
    assert.equal(p1.body.meta.totalPages, 2); assert.equal(p1.body.data.length, 2); assert.equal(p2.body.data.length, 1);
    assert.equal(p2.body.meta.hasNext, false); assert.equal(p1.body.meta.hasNext, true);
    assert.equal(new Set([...codes(p1), ...codes(p2)]).size, EXPIRED.length);
  });

  test('combined search, status and paging: the result is exactly the matching rows of that page', async () => {
    // q=LIST06 matches LIST0600..LIST0619 (20 coupons). Of those, 600, 610 and 615 are expired.
    const matching = Array.from({ length: 20 }, (_, i) => 600 + i).filter((i) => !EXPIRED.includes(i));
    const r = await list('q=LIST06&status=active&limit=5&page=2');
    assert.equal(r.status, 200);
    assert.equal(r.body.meta.total, matching.length);
    assert.equal(r.body.meta.totalPages, Math.ceil(matching.length / 5));
    assert.deepEqual(codes(r), matching.slice(5, 10).map(code));
  });

  test('empty results: no match gives an empty list with a total of 0 and one page', async () => {
    const r = await list('q=NOSUCHCODEXYZ&status=expired');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, []);
    assert.deepEqual(r.body.meta, { page: 1, limit: 500, total: 0, totalPages: 1, hasNext: false, hasPrev: false });
  });

  test('invalid page values are refused with 400: zero, negative, non-numeric, fractional, above the maximum', async () => {
    for (const page of ['0', '-1', 'abc', '1.5', '100001']) {
      assert.equal((await list(`page=${page}`)).status, 400, `page=${page}`);
    }
  });

  test('invalid limit values are refused with 400: zero, negative, non-numeric, above the maximum', async () => {
    for (const limit of ['0', '-5', 'abc', '501']) {
      assert.equal((await list(`limit=${limit}`)).status, 400, `limit=${limit}`);
    }
    assert.equal((await list('limit=500')).status, 200, 'the maximum itself is allowed');
    assert.equal((await list('limit=1')).status, 200, 'the minimum itself is allowed');
  });

  test('an unknown status is refused, and the database filter agrees with the serialized state for every stored coupon', async () => {
    assert.equal((await list('status=nonsense')).status, 400);
    const now = new Date();
    for (const state of ['active', 'inactive', 'expired', 'exhausted']) {
      const dbMatches = await t.models.Coupon.countDocuments({ $and: [stateFilter(state, now)] });
      const serialized = await list(`status=${state}&limit=500`);
      assert.equal(dbMatches, serialized.body.meta.total, `${state}: database filter and serialized state agree`);
    }
  });

  test('the serialized state of an expired coupon at its exact expiry instant matches the database filter', async () => {
    const expiry = new Date(Date.now() + 3_600_000);
    const probe = await t.models.Coupon.create({ code: 'PROBEEDGE', type: 'fixed', value: 1, expiresAt: expiry, isActive: true });
    const row = { isActive: true, expiresAt: expiry, usageLimit: null, usedCount: 0 };
    assert.equal(stateOf(row, expiry), 'active', 'at the instant: not expired');
    assert.equal(await t.models.Coupon.countDocuments({ _id: probe._id, ...stateFilter('active', expiry) }), 1);
    assert.equal(await t.models.Coupon.countDocuments({ _id: probe._id, ...stateFilter('expired', expiry) }), 0);
    assert.equal(stateOf(row, new Date(expiry.getTime() + 1)), 'expired', 'one millisecond later: expired');
    assert.equal(await t.models.Coupon.countDocuments({ _id: probe._id, ...stateFilter('expired', new Date(expiry.getTime() + 1)) }), 1);
  });

  test('overlapping states: the database filter and the serialized state use the same precedence (inactive, expired, exhausted, active)', async () => {
    const day = 86_400_000; const now = Date.now();
    const row = (suffix, over) => ({ code: `OVLP${suffix}`, type: 'fixed', value: 1, minSubtotal: 0, usageLimit: null, usedCount: 0, isActive: true, expiresAt: null, everRedeemed: false, createdAt: new Date(now - 10_000_000 * day), updatedAt: new Date(now), ...over });
    const expectedState = {
      OVLPA: 'inactive',  // inactive AND expired AND exhausted
      OVLPB: 'expired',   // active, expired AND exhausted
      OVLPC: 'exhausted', // not expired; used MORE than the limit (3 of 2)
      OVLPD: 'active',    // future expiry, uses left
      OVLPE: 'active',    // no expiry, 4 of 5 used
      OVLPF: 'exhausted', // exactly at the limit (2 of 2), no expiry
    };
    await t.models.Coupon.collection.insertMany([
      row('A', { isActive: false, expiresAt: new Date(now - day), usageLimit: 2, usedCount: 2 }),
      row('B', { expiresAt: new Date(now - day), usageLimit: 2, usedCount: 2 }),
      row('C', { expiresAt: new Date(now + day), usageLimit: 2, usedCount: 3 }),
      row('D', { expiresAt: new Date(now + day), usageLimit: 5, usedCount: 1 }),
      row('E', { usageLimit: 5, usedCount: 4 }),
      row('F', { usageLimit: 2, usedCount: 2 }),
    ]);
    try {
      const all = await list('q=OVLP&limit=500');
      assert.equal(all.body.meta.total, Object.keys(expectedState).length);
      for (const c of all.body.data) assert.equal(c.state, expectedState[c.code], `${c.code} is serialized as ${expectedState[c.code]}`);
      for (const state of ['inactive', 'expired', 'exhausted', 'active']) {
        const found = codes(await list(`q=OVLP&status=${state}`)).sort();
        const want = Object.entries(expectedState).filter(([, s]) => s === state).map(([c]) => c).sort();
        assert.deepEqual(found, want, `status=${state} returns exactly the coupons serialized as ${state}`);
      }
    } finally { await t.models.Coupon.deleteMany({ code: /^OVLP/ }); }
  });

  test('the search is plain text: regex characters are escaped, case and surrounding spaces do not matter', async () => {
    for (const q of ['LIST.', '.*', '(', '[', 'LIST0600|LIST0601', '^LIST']) {
      const r = await list(`q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, `q=${q} must not error`);
      assert.equal(r.body.meta.total, 0, `q=${q} is matched literally, so it finds nothing`);
    }
    for (const q of ['list0600', ' LIST0600 ']) {
      const r = await list(`q=${encodeURIComponent(q)}`);
      assert.deepEqual(codes(r), ['LIST0600'], `q="${q}"`);
    }
    assert.equal((await list(`q=${'X'.repeat(31)}`)).status, 400, 'a search longer than 30 characters is refused');
  });

  test('page without limit uses the default limit and reports consistent metadata', async () => {
    const r = await list('page=2');
    assert.equal(r.status, 200);
    const { total } = r.body.meta;
    assert.deepEqual(r.body.meta, { page: 2, limit: 500, total, totalPages: Math.ceil(total / 500), hasNext: false, hasPrev: true });
    assert.equal(r.body.data.length, total - 500);
  });

  test('a repeated or nested query parameter cannot slip past validation or silently drop the status filter', async () => {
    const bad = [
      'status=expired&status=active', 'status=expired&status=nonsense', 'status[]=expired', 'status[a]=expired',
      'page=1&page=2', 'page[]=1', 'limit=5&limit=9999', 'limit[]=5', 'q=a&q=b', 'q[]=a', 'q[$ne]=x',
    ];
    for (const qs of bad) {
      const r = await list(qs);
      assert.equal(r.status, 400, `${qs} must be refused, got ${r.status} with ${r.body?.data?.length} rows`);
    }
  });
});
