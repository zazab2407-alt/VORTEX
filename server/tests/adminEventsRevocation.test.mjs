// The admin live stream ends when the session behind it stops being valid. Real app over HTTP, real logout, real database changes, isolated
// vortex_test_eventssession database. Needs MONGO_TEST_URI (skips without it). The injected-validator unit tests are in adminEventsSession.test.mjs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri, login } from './helpers.mjs';
import { adminEventsForTests, publishOrderCreated } from '../src/services/adminEvents.js';

const skip = !testUri('eventssession') && 'set MONGO_TEST_URI to run database tests';

/** Opens the stream like a browser. `finished` turns true when the server ends it. */
async function openStream(base, cookie) {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/admin/events`, { headers: { cookie: cookie ?? '' }, signal: ctrl.signal });
  const state = { finished: false, text: '' };
  (async () => {
    if (!res.body) { state.finished = true; return; }
    const reader = res.body.getReader(); const dec = new TextDecoder();
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; state.text += dec.decode(value, { stream: true }); } } catch { /* aborted */ }
    state.finished = true;
  })();
  return {
    status: res.status, state, close: () => ctrl.abort(),
    async until(pred, ms = 4000) {
      const end = Date.now() + ms;
      while (Date.now() < end) { if (pred(state)) return true; await new Promise((r) => { setTimeout(r, 25); }); }
      return pred(state);
    },
  };
}
const ready = (s) => s.text.includes('event: ready');
const ended = (s) => s.finished && s.text.includes('event: session-ended');
const gotOrder = (n) => (s) => s.text.includes(`VX-SESS-${n}`);
const fakeOrder = (n) => ({ _id: `64b7f0f0f0f0f0f0f0f0f0${String(n).padStart(2, '0')}`, orderNumber: `VX-SESS-${n}`, status: 'pending', total: 10, createdAt: new Date(), user: null, items: [{ quantity: 1 }] });

describe('admin live stream and the session behind it', { skip }, () => {
  let t; let n = 0;
  before(async () => { t = await setupApi('eventssession'); adminEventsForTests.reset(); });
  after(async () => { adminEventsForTests.reset(); if (t) await t.close(); });

  /** A new admin account with its own login, so one test cannot end another test's session. */
  const newAdmin = async () => {
    n += 1;
    const email = `events-admin-${n}@x.test`;
    const user = await t.models.User.create({ name: `Events Admin ${n}`, email, password: 'password-12345', role: 'admin' });
    return { user, cookie: await login(t.call, email, 'password-12345') };
  };
  const open = async (cookie) => { const s = await openStream(t.base, cookie); assert.equal(s.status, 200); assert.ok(await s.until((x) => ready(x))); return s; };

  test('a logout ends that session\'s open stream at once; another session of the same admin and another admin keep theirs', async () => {
    const a = await newAdmin();
    const secondCookie = await login(t.call, a.user.email, 'password-12345'); // a second browser of the same admin
    const other = await newAdmin();
    const s1 = await open(a.cookie); const s2 = await open(secondCookie); const s3 = await open(other.cookie);
    assert.equal((await t.call('POST', '/auth/logout', { cookie: secondCookie })).status, 200);
    assert.ok(await s2.until((x) => ended(x)), 'the logged-out session\'s stream ended');
    publishOrderCreated(fakeOrder(11));
    assert.ok(await s1.until(gotOrder(11)), 'the same admin\'s other browser still receives events');
    assert.ok(await s3.until(gotOrder(11)), 'another admin still receives events');
    assert.equal(s1.state.finished, false); assert.equal(s3.state.finished, false);
    s1.close(); s3.close();
  });

  test('after a logout the same cookie cannot reopen the stream (so the browser\'s automatic reconnect ends too)', async () => {
    const a = await newAdmin();
    const s = await open(a.cookie);
    await t.call('POST', '/auth/logout', { cookie: a.cookie });
    assert.ok(await s.until((x) => ended(x)));
    assert.equal((await openStream(t.base, a.cookie)).status, 401);
  });

  test('an admin who is demoted loses the open stream at the next check', async () => {
    const a = await newAdmin();
    const s = await open(a.cookie);
    await t.models.User.updateOne({ _id: a.user._id }, { role: 'customer' });
    await adminEventsForTests.recheckSessions();
    assert.ok(await s.until((x) => ended(x)));
    assert.equal((await openStream(t.base, a.cookie)).status, 403, 'and cannot open a new one');
  });

  test('a deactivated admin loses the open stream at the next check', async () => {
    const a = await newAdmin();
    const s = await open(a.cookie);
    await t.models.User.updateOne({ _id: a.user._id }, { isActive: false });
    await adminEventsForTests.recheckSessions();
    assert.ok(await s.until((x) => ended(x)));
    assert.equal((await openStream(t.base, a.cookie)).status, 401);
  });

  test('a password change (the token version moves on) ends the open stream at the next check', async () => {
    const a = await newAdmin();
    const s = await open(a.cookie);
    await t.models.User.updateOne({ _id: a.user._id }, { $inc: { tokenVersion: 1 } });
    await adminEventsForTests.recheckSessions();
    assert.ok(await s.until((x) => ended(x)));
    assert.equal((await openStream(t.base, a.cookie)).status, 401);
  });

  test('a check on a session that is still valid ends nothing, however many times it runs', async () => {
    const a = await newAdmin();
    const s = await open(a.cookie);
    for (let i = 0; i < 3; i++) await adminEventsForTests.recheckSessions();
    publishOrderCreated(fakeOrder(12));
    assert.ok(await s.until(gotOrder(12)));
    assert.equal(s.state.finished, false);
    s.close();
  });

  test('a session ended by a check leaves no stream, session record or listener behind', async () => {
    adminEventsForTests.reset();
    const a = await newAdmin();
    const s = await open(a.cookie);
    assert.equal(adminEventsForTests.sessionCount(), 1);
    await t.models.User.updateOne({ _id: a.user._id }, { role: 'customer' });
    await adminEventsForTests.recheckSessions();
    assert.ok(await s.until((x) => ended(x)));
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(adminEventsForTests.sessionCount(), 0);
    assert.equal(adminEventsForTests.listenerCount(), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false);
  });

  test('the events never carry customer details, also on the stream that survives a session ending', async () => {
    const a = await newAdmin();
    const s = await open(a.cookie);
    publishOrderCreated({ ...fakeOrder(13), customer: { fullName: 'Secret Name', email: 'secret@example.com', phone: '+20 111 222 3333' }, shippingAddress: { address: '99 Hidden Street' } });
    assert.ok(await s.until(gotOrder(13)));
    for (const secret of ['Secret Name', 'secret@example.com', '+20 111 222 3333', '99 Hidden Street']) assert.ok(!s.state.text.includes(secret), secret);
    s.close();
  });
});
