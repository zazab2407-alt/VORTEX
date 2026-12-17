// Live new-order events for the admin dashboard. Part A needs no database. Part B boots the real app on an isolated
// vortex_test_orderevents database (skipped without MONGO_TEST_URI) and reads the Server-Sent Events stream over HTTP.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { adminEventsForTests, publishOrderCreated, streamOrderEvents } from '../src/services/adminEvents.js';

// ---------- Part A: the event bus (no database) ----------

const fakeRes = () => ({
  status: null, headers: null, chunks: [], broken: false,
  writeHead(status, headers) { this.status = status; this.headers = headers; },
  write(chunk) { if (this.broken) throw new Error('socket closed'); this.chunks.push(String(chunk)); return true; },
  end() { this.ended = true; },
  text() { return this.chunks.join(''); },
});
const fakeReq = (headers = {}) => {
  const listeners = {};
  return { headers, socket: { setTimeout() {}, setNoDelay() {} }, on(ev, fn) { listeners[ev] = fn; }, close() { listeners.close?.(); } };
};
const fakeOrder = (n = 1, over = {}) => ({
  _id: `64b7f0f0f0f0f0f0f0f0f0${String(n).padStart(2, '0')}`, orderNumber: `VX-TEST-${n}`, status: 'pending', total: 100 + n,
  createdAt: new Date('2026-12-15T10:00:00Z'), user: null,
  customer: { fullName: 'Secret Name', email: `secret${n}@example.com`, phone: '+20 111 222 3333' },
  shippingAddress: { address: '99 Hidden Street', city: 'Cairo' },
  items: [{ quantity: 2 }, { quantity: 1 }], ...over,
});
const eventsIn = (text) => text.split('\n\n').filter((b) => b.includes('event: order.created')).length;

describe('event bus', () => {
  beforeEach(() => adminEventsForTests.reset());

  test('a new order reaches every connected admin stream, after the ready marker', () => {
    const a = fakeRes(); const b = fakeRes();
    streamOrderEvents(fakeReq(), a); streamOrderEvents(fakeReq(), b);
    publishOrderCreated(fakeOrder(1));
    assert.equal(eventsIn(a.text()), 1); assert.equal(eventsIn(b.text()), 1);
    assert.ok(a.text().indexOf('event: ready') < a.text().indexOf('event: order.created'), 'live events come after ready');
  });

  test('the event carries only a safe summary: no e-mail, phone or address', () => {
    const a = fakeRes(); streamOrderEvents(fakeReq(), a);
    publishOrderCreated(fakeOrder(2));
    const text = a.text();
    assert.match(text, /"orderNumber":"VX-TEST-2"/); assert.match(text, /"itemCount":3/); assert.match(text, /"isGuest":true/);
    for (const secret of ['secret2@example.com', '+20 111 222 3333', '99 Hidden Street', 'Secret Name']) assert.ok(!text.includes(secret), secret);
  });

  test('a connection that was closed gets nothing more and is forgotten', () => {
    const a = fakeRes(); const req = fakeReq(); streamOrderEvents(req, a);
    assert.equal(adminEventsForTests.clientCount(), 1);
    req.close();
    assert.equal(adminEventsForTests.clientCount(), 0);
    publishOrderCreated(fakeOrder(3));
    assert.equal(eventsIn(a.text()), 0);
  });

  test('a stream that fails to write is dropped without affecting the others', () => {
    const broken = fakeRes(); const good = fakeRes();
    streamOrderEvents(fakeReq(), broken); streamOrderEvents(fakeReq(), good);
    broken.broken = true;
    publishOrderCreated(fakeOrder(4));
    assert.equal(eventsIn(good.text()), 1);
    assert.equal(adminEventsForTests.clientCount(), 1, 'the broken stream was removed');
  });

  test('a failed publish never throws to the caller (the order is already saved)', () => {
    adminEventsForTests.failPublish(true);
    assert.doesNotThrow(() => publishOrderCreated(fakeOrder(5)));
    adminEventsForTests.failPublish(false);
  });

  test('reconnecting with Last-Event-ID replays exactly what was missed, then ready', () => {
    publishOrderCreated(fakeOrder(6)); // seq 1, before the dashboard reconnects
    const seen = adminEventsForTests.currentSeq();
    publishOrderCreated(fakeOrder(7)); // missed while disconnected
    const a = fakeRes();
    streamOrderEvents(fakeReq({ 'last-event-id': String(seen) }), a);
    const text = a.text();
    assert.equal(eventsIn(text), 1, 'only the missed order is replayed');
    assert.match(text, /VX-TEST-7/); assert.ok(!text.includes('VX-TEST-6'), 'an order already seen is not replayed');
    assert.ok(text.indexOf('VX-TEST-7') < text.indexOf('event: ready'), 'replayed events come before ready, so the client can tell them apart');
  });

  test('a gap larger than the replay buffer asks the client to reload everything', () => {
    for (let n = 0; n < 205; n++) publishOrderCreated(fakeOrder(10 + (n % 80)));
    const a = fakeRes();
    streamOrderEvents(fakeReq({ 'last-event-id': '1' }), a);
    assert.match(a.text(), /event: resync/);
    assert.equal(eventsIn(a.text()), 0, 'no partial replay when the gap is too large');
  });

  test('an id from the future (server restarted) also asks for a reload', () => {
    publishOrderCreated(fakeOrder(20));
    const a = fakeRes();
    streamOrderEvents(fakeReq({ 'last-event-id': '99999' }), a);
    assert.match(a.text(), /event: resync/);
  });

  test('two independent admin streams each receive the event exactly once', () => {
    const s1 = fakeRes(); const s2 = fakeRes(); streamOrderEvents(fakeReq(), s1); streamOrderEvents(fakeReq(), s2);
    publishOrderCreated(fakeOrder(30));
    assert.equal(eventsIn(s1.text()), 1); assert.equal(eventsIn(s2.text()), 1);
  });
});

// ---------- Part B: the real route over HTTP (needs MONGO_TEST_URI) ----------
const { testUri, setupApi } = await import('./helpers.mjs');
const skip = !testUri('orderevents') && 'set MONGO_TEST_URI to run database tests';

/** Opens the SSE stream like a browser: reads chunks, collects parsed events, can be closed. */
async function openStream(base, cookie, headers = {}) {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/admin/events`, { headers: { cookie: cookie ?? '', ...headers }, signal: ctrl.signal });
  const events = [];
  let buffer = '';
  const parse = (block) => {
    const ev = { id: null, event: 'message', data: '' };
    for (const line of block.split('\n')) {
      if (line.startsWith('id: ')) ev.id = line.slice(4);
      else if (line.startsWith('event: ')) ev.event = line.slice(7);
      else if (line.startsWith('data: ')) ev.data += line.slice(6);
    }
    return ev.event === 'message' && !ev.data ? null : ev;
  };
  (async () => {
    if (!res.body) return;
    const reader = res.body.getReader(); const dec = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += dec.decode(value, { stream: true });
        let i;
        while ((i = buffer.indexOf('\n\n')) !== -1) {
          const ev = parse(buffer.slice(0, i)); buffer = buffer.slice(i + 2);
          if (ev) events.push(ev);
        }
      }
    } catch { /* aborted */ }
  })();
  return {
    status: res.status, contentType: res.headers.get('content-type'), events,
    close: () => ctrl.abort(),
    async until(pred, ms = 4000) {
      const end = Date.now() + ms;
      while (Date.now() < end) { if (pred(events)) return true; await new Promise((r) => { setTimeout(r, 25); }); }
      return pred(events);
    },
  };
}

describe('admin order events over HTTP', { skip }, () => {
  let api; let pickedLine = null;
  before(async () => {
    api = await setupApi('orderevents');
    adminEventsForTests.reset();
    const p = await api.models.Product.find({ isActive: true, deletedAt: null, categoryHidden: false }).limit(60);
    const v = p.flatMap((prod) => prod.variants.filter((x) => x.stock >= 8).map((x) => ({ prod, x })))[0]; // this file places fewer than 8 orders
    if (v) pickedLine = { productId: String(v.prod._id), size: v.x.size, color: v.x.color, quantity: 1 };
    assert.ok(pickedLine, 'a stocked variant exists in the demo catalogue');
  });
  after(async () => { adminEventsForTests.reset(); if (api) await api.close(); });

  const placeOrder = (cookie, key = randomUUID(), extra = {}) =>
    api.call('POST', '/orders', { cookie, body: api.orderBody([pickedLine], { idempotencyKey: key, ...extra }) });

  test('the stream is protected: a guest gets 401, a customer gets 403, an admin gets an event stream', async () => {
    assert.equal((await openStream(api.base, null)).status, 401);
    assert.equal((await openStream(api.base, api.aliceCookie)).status, 403);
    const ok = await openStream(api.base, api.adminCookie);
    assert.equal(ok.status, 200); assert.match(ok.contentType, /text\/event-stream/);
    ok.close();
  });

  test('a customer checkout reaches an open admin dashboard, once, with no customer details', async () => {
    const admin = await openStream(api.base, api.adminCookie);
    assert.ok(await admin.until((e) => e.some((x) => x.event === 'ready')), 'stream is ready');
    const r = await placeOrder(api.aliceCookie);
    assert.equal(r.status, 201);
    const orderNumber = r.body.data.order.orderNumber;
    assert.ok(await admin.until((e) => e.some((x) => x.event === 'order.created' && x.data.includes(orderNumber))), 'the event arrived');
    const hits = admin.events.filter((x) => x.event === 'order.created' && x.data.includes(orderNumber));
    assert.equal(hits.length, 1, 'exactly one event');
    assert.ok(!hits[0].data.includes('@'), 'no e-mail address in the event');
    assert.ok(!hits[0].data.includes('+20'), 'no phone number in the event');
    assert.ok(!hits[0].data.includes('Nile'), 'no street address in the event');
    admin.close();
  });

  test('the same checkout repeated (same key) does not produce a second event', async () => {
    const admin = await openStream(api.base, api.adminCookie);
    await admin.until((e) => e.some((x) => x.event === 'ready'));
    const key = randomUUID();
    const first = await placeOrder(api.bobCookie, key);
    const again = await placeOrder(api.bobCookie, key);
    assert.equal(first.status, 201); assert.equal(again.status, 200);
    await new Promise((r) => { setTimeout(r, 150); });
    const count = admin.events.filter((x) => x.event === 'order.created' && x.data.includes(first.body.data.order.orderNumber)).length;
    assert.equal(count, 1, 'one event for one order');
    admin.close();
  });

  test('an event delivery failure does NOT undo or fail the order', async () => {
    adminEventsForTests.failPublish(true);
    try {
      const r = await placeOrder(api.aliceCookie);
      assert.equal(r.status, 201);
      const saved = await api.models.Order.findOne({ orderNumber: r.body.data.order.orderNumber }).lean();
      assert.ok(saved, 'the order is saved');
    } finally { adminEventsForTests.failPublish(false); }
  });

  test('several admin sessions each receive the new order independently', async () => {
    const s1 = await openStream(api.base, api.adminCookie);
    const s2 = await openStream(api.base, api.adminCookie);
    await Promise.all([s1.until((e) => e.some((x) => x.event === 'ready')), s2.until((e) => e.some((x) => x.event === 'ready'))]);
    const r = await placeOrder(api.aliceCookie);
    const num = r.body.data.order.orderNumber;
    const got = (s) => s.until((e) => e.some((x) => x.event === 'order.created' && x.data.includes(num)));
    assert.ok(await got(s1)); assert.ok(await got(s2));
    s1.close(); s2.close();
  });

  test('a dropped connection that reconnects with Last-Event-ID gets the missed order, not old ones', async () => {
    const first = await openStream(api.base, api.adminCookie);
    await first.until((e) => e.some((x) => x.event === 'ready'));
    const before = await placeOrder(api.aliceCookie);
    await first.until((e) => e.some((x) => x.event === 'order.created' && x.data.includes(before.body.data.order.orderNumber)));
    const lastId = first.events.filter((x) => x.event === 'order.created').at(-1).id;
    first.close(); // the dashboard loses its connection...
    const missed = await placeOrder(api.bobCookie); // ...and an order arrives meanwhile
    const again = await openStream(api.base, api.adminCookie, { 'last-event-id': lastId });
    assert.ok(await again.until((e) => e.some((x) => x.event === 'ready')));
    const replayed = again.events.filter((x) => x.event === 'order.created').map((x) => x.data);
    assert.equal(replayed.length, 1, 'only the missed order');
    assert.ok(replayed[0].includes(missed.body.data.order.orderNumber));
    again.close();
  });

  test('a closed admin dashboard is released on the server (no leaked connections)', async () => {
    const s = await openStream(api.base, api.adminCookie);
    await s.until((e) => e.some((x) => x.event === 'ready'));
    const before = adminEventsForTests.clientCount();
    s.close();
    const end = Date.now() + 3000;
    while (Date.now() < end && adminEventsForTests.clientCount() >= before) await new Promise((r) => { setTimeout(r, 50); });
    assert.ok(adminEventsForTests.clientCount() < before, 'the closed stream was removed');
  });
});
