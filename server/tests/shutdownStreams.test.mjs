// Graceful shutdown with an admin dashboard open. The live-order stream (Server-Sent Events) never ends by itself, and
// http.Server.close() waits for every open connection, so before this was handled the shutdown callback (drain the e-mail
// queue, close the database, exit 0) never ran while an admin was watching: the process was killed by the 10 s timer with exit code 1.
// No database needed: it uses the real event-stream handler on a real HTTP server.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import * as events from '../src/services/adminEvents.js';

const { adminEventsForTests, streamOrderEvents } = events;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function startServer() {
  const server = http.createServer((req, res) => streamOrderEvents(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

/** Opens the stream like a browser and resolves once the server has sent its `ready` marker. */
async function openStream(url) {
  const ctrl = new AbortController();
  const res = await fetch(url, { signal: ctrl.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) return 'ended'; text += dec.decode(value, { stream: true }); } } catch { return 'aborted'; } })();
  for (let i = 0; i < 100 && !text.includes('event: ready'); i++) await sleep(20);
  return { status: res.status, text: () => text, ended: pump, abort: () => ctrl.abort() };
}

/** Resolves true if `p` settles within `ms`, otherwise false. */
const settlesWithin = (p, ms) => Promise.race([p.then(() => true), sleep(ms).then(() => false)]);

describe('shutdown with an admin dashboard open', () => {
  let started; let streams;
  beforeEach(() => { adminEventsForTests.reset(); streams = []; });
  afterEach(async () => {
    adminEventsForTests.reset();
    for (const s of streams) s.abort();
    if (started) { started.server.closeAllConnections?.(); await new Promise((r) => { started.server.close(() => r()); }); started = null; }
  });

  test('DEFECT (documented): a plain server.close() never finishes while an event stream is open', async () => {
    started = await startServer();
    streams.push(await openStream(started.url));
    let closed = false;
    started.server.close(() => { closed = true; });
    await sleep(700);
    assert.equal(closed, false, 'server.close() returned although an admin stream was still open');
  });

  test('closeAllEventStreams() ends every open stream, so server.close() completes promptly', async () => {
    assert.equal(typeof events.closeAllEventStreams, 'function', 'adminEvents must export closeAllEventStreams()');
    started = await startServer();
    streams.push(await openStream(started.url), await openStream(started.url));
    assert.equal(adminEventsForTests.clientCount(), 2);
    const closing = new Promise((r) => { started.server.close(() => r()); });
    events.closeAllEventStreams();
    assert.equal(await settlesWithin(closing, 2000), true, 'server.close() is still waiting for an event stream');
    assert.equal(adminEventsForTests.clientCount(), 0, 'every stream was released');
    for (const s of streams) assert.equal(await s.ended, 'ended', 'the client sees a clean end of stream, not a broken connection');
    started = null;
  });

  test('a dashboard that reconnects while the server is shutting down is refused (503) instead of reopening a stream', async () => {
    events.closeAllEventStreams();
    started = await startServer();
    const res = await fetch(started.url);
    assert.equal(res.status, 503);
    assert.equal(adminEventsForTests.clientCount(), 0);
    await res.arrayBuffer();
  });

  test('with no stream open it is a harmless no-op, and calling it twice is fine', () => {
    assert.doesNotThrow(() => { events.closeAllEventStreams(); events.closeAllEventStreams(); });
    assert.equal(adminEventsForTests.clientCount(), 0);
  });

  test('a stream whose connection is already broken does not stop the others from being closed', async () => {
    started = await startServer();
    const good = await openStream(started.url);
    streams.push(good);
    const broken = { writeHead() {}, write() { return true; }, end() { throw new Error('socket already closed'); } };
    streamOrderEvents({ headers: {}, socket: { setTimeout() {}, setNoDelay() {} }, on() {} }, broken);
    assert.equal(adminEventsForTests.clientCount(), 2);
    assert.doesNotThrow(() => events.closeAllEventStreams());
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(await settlesWithin(good.ended, 2000), true, 'the healthy stream was still ended');
  });

  test('reset() (test support) allows streams again, so the shutdown flag cannot leak between tests', async () => {
    events.closeAllEventStreams();
    adminEventsForTests.reset();
    started = await startServer();
    const s = await openStream(started.url); streams.push(s);
    assert.equal(s.status, 200);
  });
});

/** A request/response pair that records what the stream handler does to it, so listener and timer cleanup can be checked exactly. */
function fakeConn({ headers = {}, failWrites = false } = {}) {
  const req = new EventEmitter();
  req.headers = headers;
  req.socket = { setTimeout() {}, setNoDelay() {}, end() { res.socketEnded = true; } };
  const res = {
    status: null, chunks: [], ended: 0, socketEnded: false, socket: req.socket,
    writeHead(code) { res.status = code; },
    write(c) { if (failWrites) throw new Error('EPIPE'); res.chunks.push(c); return true; },
    end(c) { res.ended += 1; if (c) res.chunks.push(c); },
  };
  return { req, res };
}

describe('stream lifecycle: cleanup and races (no leaked listeners, timers or clients)', () => {
  beforeEach(() => adminEventsForTests.reset());
  afterEach(() => adminEventsForTests.reset());

  test('every open stream is tracked, and its close listener is attached exactly once', () => {
    const a = fakeConn(); const b = fakeConn();
    streamOrderEvents(a.req, a.res); streamOrderEvents(b.req, b.res);
    assert.equal(adminEventsForTests.clientCount(), 2);
    assert.equal(adminEventsForTests.listenerCount(), 2);
    assert.equal(a.req.listenerCount('close'), 1);
    assert.equal(adminEventsForTests.heartbeatRunning(), true);
  });

  test('a browser that disconnects is released: client gone, listener removed; the heartbeat stops only with the LAST stream', () => {
    const a = fakeConn(); const b = fakeConn();
    streamOrderEvents(a.req, a.res); streamOrderEvents(b.req, b.res);
    a.req.emit('close');
    assert.equal(adminEventsForTests.clientCount(), 1);
    assert.equal(a.req.listenerCount('close'), 0, 'the listener this module added is gone');
    assert.equal(adminEventsForTests.heartbeatRunning(), true, 'one admin is still connected');
    b.req.emit('close');
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(adminEventsForTests.listenerCount(), 0);
    assert.equal(b.req.listenerCount('close'), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false, 'no idle timer is left running with nobody connected');
  });

  test('closeAllEventStreams() ends every response and its socket, removes every listener and stops the heartbeat', () => {
    const a = fakeConn(); const b = fakeConn();
    streamOrderEvents(a.req, a.res); streamOrderEvents(b.req, b.res);
    events.closeAllEventStreams();
    for (const c of [a, b]) {
      assert.equal(c.res.ended, 1, 'response ended once');
      assert.equal(c.res.socketEnded, true, 'socket ended, so http.Server.close() can finish');
      assert.equal(c.req.listenerCount('close'), 0);
    }
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(adminEventsForTests.listenerCount(), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false);
  });

  test('repeated shutdown is safe: the second call ends nothing twice and changes nothing', () => {
    const a = fakeConn();
    streamOrderEvents(a.req, a.res);
    events.closeAllEventStreams();
    assert.doesNotThrow(() => { events.closeAllEventStreams(); events.closeAllEventStreams(); });
    assert.equal(a.res.ended, 1);
    assert.equal(adminEventsForTests.isClosing(), true);
  });

  test('race: the browser closes first, then shutdown runs (and the reverse): no double release, no throw', () => {
    const a = fakeConn(); const b = fakeConn();
    streamOrderEvents(a.req, a.res); streamOrderEvents(b.req, b.res);
    a.req.emit('close');
    assert.doesNotThrow(() => events.closeAllEventStreams());
    assert.equal(a.res.ended, 0, 'a stream the browser already left is not ended again');
    assert.equal(b.res.ended, 1);
    assert.doesNotThrow(() => b.req.emit('close')); // late close event after shutdown
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false);
  });

  test('race: a stream that connects after shutdown began gets 503, is never tracked and starts no timer', () => {
    events.closeAllEventStreams();
    const late = fakeConn();
    streamOrderEvents(late.req, late.res);
    assert.equal(late.res.status, 503);
    assert.equal(late.res.ended, 1);
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(late.req.listenerCount('close'), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false);
  });

  test('publishing after shutdown never throws and writes to nobody', () => {
    const a = fakeConn();
    streamOrderEvents(a.req, a.res);
    events.closeAllEventStreams();
    const before = a.res.chunks.length;
    assert.doesNotThrow(() => events.publishOrderCreated({ _id: 'x', orderNumber: 'VX-1', status: 'pending', total: 1, items: [] }));
    assert.equal(a.res.chunks.length, before);
  });

  test('a write that fails (dead socket) releases that stream, including its listener, without hurting the others', () => {
    const dead = fakeConn({ failWrites: false }); const live = fakeConn();
    streamOrderEvents(dead.req, dead.res); streamOrderEvents(live.req, live.res);
    dead.res.write = () => { throw new Error('EPIPE'); };
    assert.doesNotThrow(() => events.publishOrderCreated({ _id: 'y', orderNumber: 'VX-2', status: 'pending', total: 2, items: [] }));
    assert.equal(adminEventsForTests.clientCount(), 1);
    assert.equal(dead.req.listenerCount('close'), 0);
    assert.ok(live.res.chunks.some((c) => c.includes('event: order.created')), 'the healthy admin still gets the event');
  });

  test('unchanged: normal delivery and Last-Event-ID replay still work before shutdown', () => {
    events.publishOrderCreated({ _id: 'z', orderNumber: 'VX-3', status: 'pending', total: 3, items: [{ quantity: 2 }] });
    const a = fakeConn({ headers: { 'last-event-id': '0' } });
    streamOrderEvents(a.req, a.res);
    const all = a.res.chunks.join('');
    assert.match(all, /event: order\.created/);
    assert.match(all, /event: ready/);
    assert.equal(a.res.status, 200);
    events.publishOrderCreated({ _id: 'w', orderNumber: 'VX-4', status: 'pending', total: 4, items: [] });
    assert.ok(a.res.chunks.join('').includes('VX-4'));
  });

  test('stress: many connect/disconnect cycles leave nothing behind', () => {
    for (let i = 0; i < 200; i++) {
      const c = fakeConn();
      streamOrderEvents(c.req, c.res);
      if (i % 2) c.req.emit('close');
    }
    assert.equal(adminEventsForTests.clientCount(), 100);
    events.closeAllEventStreams();
    assert.equal(adminEventsForTests.clientCount(), 0);
    assert.equal(adminEventsForTests.listenerCount(), 0);
    assert.equal(adminEventsForTests.heartbeatRunning(), false);
  });
});

describe('the server really uses it', () => {
  const index = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  test('shutdown is wired to end the admin streams; the order (worker, streams, server.close, drain, disconnect) is run by gracefulShutdown.test.mjs', () => {
    assert.match(index, /import \{[^}]*closeAllEventStreams[^}]*\} from '\.\/services\/adminEvents\.js';/);
    assert.match(index, /closeStreams: closeAllEventStreams/);
    const life = fs.readFileSync(new URL('../src/lifecycle/shutdown.js', import.meta.url), 'utf8');
    const stop = life.indexOf("stopWorker()"); const streams = life.indexOf('closeStreams()'); const close = life.indexOf('server.close(');
    assert.ok(stop > -1 && streams > stop && close > streams, 'order must be: stop the worker, end the streams, then server.close()');
  });
});
