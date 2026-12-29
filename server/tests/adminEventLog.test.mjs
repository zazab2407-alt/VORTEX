// Admin event log over a real replica set (isolated vortex_test_* database). Checks the guarantees the SSE bus relies on.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi } from './helpers.mjs';

let t; let log; let AdminEvent; let AdminEventCounter; let runInTransaction;
const dbDescribe = process.env.MONGO_TEST_URI ? describe : describe.skip;

before(async () => {
  if (!process.env.MONGO_TEST_URI) return;
  t = await setupApi('adminevents');
  log = await import('../src/services/adminEventLog.js');
  ({ default: AdminEvent } = await import('../src/models/AdminEvent.js'));
  ({ default: AdminEventCounter } = await import('../src/models/AdminEventCounter.js'));
  ({ runInTransaction } = await import('../src/utils/transaction.js'));
});
after(async () => { if (t) await t.close(); });

dbDescribe('the event is part of the transaction that writes the order', () => {
  test('a failed transaction leaves neither the event nor a sequence number behind', async () => {
    const before = await log.currentAdminEventSeq();
    await assert.rejects(runInTransaction(async (session) => {
      await log.recordAdminEvent(session, 'order.created', { orderNumber: 'ROLLBACK-1' });
      throw new Error('simulated failure after the event was written');
    }), /simulated failure/);
    assert.equal(await AdminEvent.countDocuments({ 'data.orderNumber': 'ROLLBACK-1' }), 0, 'no event was kept');
    assert.equal(await log.currentAdminEventSeq(), before, 'no sequence number was consumed (no gap)');
  });
  test('a committed transaction keeps the event', async () => {
    const seq = await runInTransaction((session) => log.recordAdminEvent(session, 'order.created', { orderNumber: 'COMMIT-1' }));
    const doc = await AdminEvent.findOne({ seq }).lean();
    assert.equal(doc?.data.orderNumber, 'COMMIT-1');
  });
});

dbDescribe('the sequence is global, unique and gap-free under concurrency', () => {
  test('40 concurrent recordings, each in its own transaction, produce exactly the numbers 1..40 in order', async () => {
    const start = await log.currentAdminEventSeq();
    const seqs = await Promise.all(Array.from({ length: 40 }, (_, i) =>
      runInTransaction((session) => log.recordAdminEvent(session, 'order.created', { orderNumber: `RACE-${i}` }))));
    assert.equal(new Set(seqs).size, 40, 'every event got its own number');
    const sorted = [...seqs].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i += 1) assert.equal(sorted[i], sorted[i - 1] + 1, 'no gaps');
    assert.equal(sorted[sorted.length - 1], start + 40);
    const stored = await AdminEvent.find({ seq: { $gt: start } }).sort({ seq: 1 }).lean();
    assert.deepEqual(stored.map((e) => e.seq), sorted, 'stored order equals sequence order');
  });
});

dbDescribe('reading the log: replay, gaps and resync', () => {
  test('two independent readers (two Backend instances) see the same events in the same order', async () => {
    const seqA = [];
    const seqB = [];
    let cursorA = 0;
    let cursorB = 0;
    const readAll = async (cursor, out) => {
      for (;;) {
        const { events, gap } = await log.eventsAfter(cursor, 7);
        assert.equal(gap, false);
        if (!events.length) return cursor;
        for (const e of events) out.push(e.seq);
        cursor = events[events.length - 1].seq;
      }
    };
    cursorA = await readAll(cursorA, seqA);
    cursorB = await readAll(cursorB, seqB);
    assert.deepEqual(seqA, seqB, 'both readers saw the same events');
    assert.equal(cursorA, cursorB);
    assert.equal(new Set(seqA).size, seqA.length, 'nothing delivered twice');
  });

  test('a reconnect with Last-Event-ID replays exactly the missed events', async () => {
    const all = await AdminEvent.find().sort({ seq: 1 }).select('seq').lean();
    const mid = all[Math.floor(all.length / 2)].seq;
    const { events, gap } = await log.eventsAfter(mid);
    assert.equal(gap, false);
    assert.deepEqual(events.map((e) => e.seq), all.filter((e) => e.seq > mid).map((e) => e.seq));
  });

  test('a cursor ahead of the server asks for resync', async () => {
    const current = await log.currentAdminEventSeq();
    const { gap, events } = await log.eventsAfter(current + 100);
    assert.equal(gap, true);
    assert.deepEqual(events, []);
  });

  test('events removed by retention make the gap visible (resync), never a silent skip', async () => {
    const first = await AdminEvent.findOne().sort({ seq: 1 }).select('seq').lean();
    const [second] = await AdminEvent.find({ seq: { $gt: first.seq } }).sort({ seq: 1 }).limit(1).select('seq').lean();
    await AdminEvent.deleteOne({ seq: first.seq }); // what TTL cleanup does to old events
    const fromBeforeFirst = first.seq - 1;
    assert.equal((await log.eventsAfter(fromBeforeFirst)).gap, true, 'a client that needs the removed event is told to resync');
    assert.equal((await log.eventsAfter(first.seq)).gap, false, 'a client that already has it is not affected');
    assert.equal((await log.eventsAfter(first.seq)).events[0].seq, second.seq);
  });

  test('the retention index is a TTL index on expireAt', async () => {
    const indexes = await AdminEvent.collection.indexes();
    const ttl = indexes.find((i) => i.key && i.key.expireAt === 1);
    assert.ok(ttl, 'TTL index exists');
    assert.equal(ttl.expireAfterSeconds, 0);
  });
});
