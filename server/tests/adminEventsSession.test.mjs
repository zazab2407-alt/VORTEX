// The live order stream is authenticated once, when it opens. These tests pin what keeps it from outliving the session: each stream with a
// session is asked again on every heartbeat and is ended when the session is no longer valid; a logout ends its own streams at once; and an
// outage of the database is never mistaken for a logout. No database is used (the validator is injected). The real route, with real
// logout, demotion, deactivation and password change, is in adminEventsRevocation.test.mjs.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { adminEventsForTests, closeStreamsForToken, publishOrderCreated, streamOrderEvents } from '../src/services/adminEvents.js';

const fakeRes = () => ({
  status: null, chunks: [], ended: false,
  writeHead(status) { this.status = status; },
  write(chunk) { this.chunks.push(String(chunk)); return true; },
  end() { this.ended = true; },
  text() { return this.chunks.join(''); },
});
const fakeReq = () => {
  const listeners = {};
  return { headers: {}, socket: { setTimeout() {}, setNoDelay() {} }, on(ev, fn) { listeners[ev] = fn; }, off(ev) { delete listeners[ev]; }, listenerNames: () => Object.keys(listeners) };
};
const order = (n = 1) => ({ _id: `64b7f0f0f0f0f0f0f0f0f0${String(n).padStart(2, '0')}`, orderNumber: `VX-SESS-${n}`, status: 'pending', total: 10, createdAt: new Date('2026-12-15T10:00:00Z'), user: null, items: [{ quantity: 1 }] });
const open = (session) => { const res = fakeRes(); const req = fakeReq(); streamOrderEvents(req, res, session); return { res, req }; };
const sessionEnded = (res) => res.ended && res.text().includes('event: session-ended');
const events = (res) => res.text().split('\n\n').filter((b) => b.includes('event: order.created')).length;

describe('a stream with a session is checked again', () => {
  beforeEach(() => adminEventsForTests.reset());

  test('a session that is no longer valid ends its stream with a session-ended event and leaves nothing behind', async () => {
    const a = open({ token: 'tok-a', validate: async () => false });
    assert.equal(adminEventsForTests.sessionCount(), 1);
    await adminEventsForTests.recheckSessions();
    assert.ok(sessionEnded(a.res), 'told the dashboard, then closed');
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(adminEventsForTests.sessionCount(), 0);
    assert.equal(adminEventsForTests.listenerCount(), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false, 'the timer stops with the last stream');
    assert.deepEqual(a.req.listenerNames(), [], 'the close listener was removed from the request');
  });

  test('a valid session stays open, and keeps receiving events', async () => {
    const a = open({ token: 'tok-a', validate: async () => true });
    await adminEventsForTests.recheckSessions();
    assert.equal(a.res.ended, false);
    assert.equal(adminEventsForTests.clientCount(), 1);
    publishOrderCreated(order(1));
    assert.equal(events(a.res), 1);
  });

  test('the validator is called with the token the stream was opened with', async () => {
    const seen = [];
    open({ token: 'tok-xyz', validate: async (t) => { seen.push(t); return true; } });
    await adminEventsForTests.recheckSessions();
    assert.deepEqual(seen, ['tok-xyz']);
  });

  test('only the session that is no longer valid ends; another admin keeps receiving events, and an ended stream receives nothing more', async () => {
    const gone = open({ token: 'gone', validate: async (t) => t !== 'gone' });
    const stays = open({ token: 'stays', validate: async (t) => t !== 'gone' });
    await adminEventsForTests.recheckSessions();
    assert.ok(sessionEnded(gone.res));
    assert.equal(stays.res.ended, false);
    publishOrderCreated(order(2));
    assert.equal(events(stays.res), 1);
    assert.equal(events(gone.res), 0, 'nothing after the end');
  });

  test('a check that fails (database or revocation store unreachable) keeps the stream; the next check can still end it', async () => {
    let mode = 'outage';
    const a = open({ token: 'tok', validate: async () => { if (mode === 'outage') throw new Error('database unreachable'); return false; } });
    await adminEventsForTests.recheckSessions();
    assert.equal(a.res.ended, false, 'an outage is not a logout');
    assert.equal(adminEventsForTests.clientCount(), 1);
    mode = 'revoked';
    await adminEventsForTests.recheckSessions();
    assert.ok(sessionEnded(a.res));
  });

  test('a validator that throws never makes the round itself fail, and the other streams are still checked', async () => {
    const a = open({ token: 'a', validate: async () => { throw new Error('boom'); } });
    const b = open({ token: 'b', validate: async () => false });
    await assert.doesNotReject(adminEventsForTests.recheckSessions());
    assert.equal(a.res.ended, false);
    assert.ok(sessionEnded(b.res));
  });

  test('rounds do not pile up: while one is waiting on a slow database another does not start', async () => {
    let calls = 0; let release;
    const gate = new Promise((r) => { release = r; });
    const a = open({ token: 'slow', validate: async () => { calls++; await gate; return false; } });
    const first = adminEventsForTests.recheckSessions();
    await adminEventsForTests.recheckSessions(); // returns at once: a round is already running
    assert.equal(calls, 1);
    release();
    await first;
    assert.ok(sessionEnded(a.res));
  });

  test('the heartbeat runs the check by itself', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    let calls = 0;
    const a = open({ token: 'tok', validate: async () => { calls++; return false; } });
    t.mock.timers.tick(25_000);
    await new Promise((r) => { setImmediate(r); });
    assert.equal(calls, 1);
    assert.ok(sessionEnded(a.res));
  });
});

describe('closeStreamsForToken (a logout ends its own streams at once)', () => {
  beforeEach(() => adminEventsForTests.reset());
  const ok = async () => true;

  test('ends every stream of that login cookie and no other', () => {
    const one = open({ token: 'mine', validate: ok }); const two = open({ token: 'mine', validate: ok }); const other = open({ token: 'theirs', validate: ok });
    closeStreamsForToken('mine');
    assert.ok(sessionEnded(one.res)); assert.ok(sessionEnded(two.res));
    assert.equal(other.res.ended, false);
    assert.equal(adminEventsForTests.clientCount(), 1);
    assert.equal(adminEventsForTests.sessionCount(), 1);
  });

  test('no token, an empty token or an unknown token changes nothing', () => {
    const a = open({ token: 'tok', validate: ok });
    for (const t of [undefined, null, '', 'unknown']) closeStreamsForToken(t);
    assert.equal(a.res.ended, false);
    assert.equal(adminEventsForTests.clientCount(), 1);
  });
});

describe('a stream without a usable session is never checked (the event bus keeps working on its own)', () => {
  beforeEach(() => adminEventsForTests.reset());

  test('no session, Express\'s next() passed by mistake, a missing token or a missing validator are all ignored', async () => {
    for (const session of [undefined, null, () => {}, { token: 'x' }, { validate: async () => false }, { token: '', validate: async () => false }, { token: 'x', validate: 'nope' }]) {
      const a = open(session);
      assert.equal(adminEventsForTests.sessionCount(), 0);
      await adminEventsForTests.recheckSessions();
      assert.equal(a.res.ended, false);
    }
  });
});
