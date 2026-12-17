// Graceful shutdown with an admin dashboard open. The live-order stream (Server-Sent Events) never ends by itself, and
// http.Server.close() waits for every open connection, so before this was handled the shutdown callback (drain the e-mail
// queue, close the database, exit 0) never ran while an admin was watching: the process was killed by the 10 s timer with exit code 1.
// No database needed: it uses the real event-stream handler on a real HTTP server.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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

describe('the server really uses it', () => {
  const index = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  test('shutdown ends the admin streams BEFORE server.close(), and the existing drain, disconnect and hard-exit lines are unchanged', () => {
    assert.match(index, /import \{[^}]*closeAllEventStreams[^}]*\} from '\.\/services\/adminEvents\.js';/);
    const stop = index.indexOf('stopOutboxWorker();');
    const streams = index.indexOf('closeAllEventStreams();');
    const close = index.indexOf('server.close(');
    assert.ok(stop > -1 && streams > stop && close > streams, 'order must be: stop the worker, end the streams, then server.close()');
    assert.match(index, /server\.close\(async \(\) => \{ await drainNotifications\(\); await disconnectDB\(\); process\.exit\(0\); \}\);/);
    assert.match(index, /setTimeout\(\(\) => process\.exit\(1\), 10_000\)\.unref\(\)/);
  });
});
