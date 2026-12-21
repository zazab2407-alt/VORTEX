// The shutdown sequence (src/lifecycle/shutdown.js) driven with fakes, so order, idempotence and the time limits are checked
// without starting a real server or touching a database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createShutdown, SHUTDOWN_DRAIN_MS, SHUTDOWN_HARD_LIMIT_MS } from '../src/lifecycle/shutdown.js';

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function harness(over = {}) {
  const calls = [];
  const exits = [];
  const server = over.server ?? { close(cb) { calls.push('server.close'); setImmediate(cb); }, closeIdleConnections() { calls.push('idle'); } };
  const shutdown = createShutdown({
    server,
    stopWorker: over.stopWorker ?? (() => { calls.push('stopWorker'); }),
    closeStreams: over.closeStreams ?? (() => { calls.push('closeStreams'); }),
    drain: over.drain ?? (async (ms) => { calls.push(`drain:${ms}`); return true; }),
    disconnect: over.disconnect ?? (async () => { calls.push('disconnect'); }),
    exit: (code) => { calls.push(`exit:${code}`); exits.push(code); },
    log: () => {},
    ...(over.opts ?? {}),
  });
  return { shutdown, calls, exits };
}

describe('graceful shutdown sequence', () => {
  test('constants: 8 s to drain e-mail, 10 s hard limit (drain must fit inside the limit)', () => {
    assert.equal(SHUTDOWN_DRAIN_MS, 8000);
    assert.equal(SHUTDOWN_HARD_LIMIT_MS, 10000);
    assert.ok(SHUTDOWN_DRAIN_MS < SHUTDOWN_HARD_LIMIT_MS);
  });

  test('order: stop worker, end streams, close server, drain, disconnect, exit 0', async () => {
    const h = harness();
    await h.shutdown('SIGTERM');
    assert.deepEqual(h.calls, ['stopWorker', 'closeStreams', 'server.close', 'idle', `drain:${SHUTDOWN_DRAIN_MS}`, 'disconnect', 'exit:0']);
  });

  test('repeated and concurrent calls run every step once and share one result', async () => {
    const h = harness();
    const p1 = h.shutdown('SIGINT'); const p2 = h.shutdown('SIGTERM');
    assert.equal(p1, p2);
    await Promise.all([p1, p2]);
    await h.shutdown('SIGINT');
    assert.equal(h.calls.filter((c) => c === 'stopWorker').length, 1);
    assert.equal(h.calls.filter((c) => c === 'disconnect').length, 1);
    assert.deepEqual(h.exits, [0]);
  });

  test('a server.close() that waits for a stream is released because streams are ended BEFORE it (the original hang)', async () => {
    let streamOpen = true;
    const server = { close(cb) { const t = setInterval(() => { if (!streamOpen) { clearInterval(t); cb(); } }, 5); } };
    const h = harness({ server, closeStreams: () => { streamOpen = false; } });
    await h.shutdown();
    assert.deepEqual(h.exits, [0], 'exited cleanly, not through the hard limit');
  });

  test('with the streams never ended, the hard limit still ends the process with exit 1 (it can never hang)', async () => {
    const server = { close() { /* never calls back: an open connection */ } };
    const h = harness({ server, closeStreams: () => {}, opts: { hardLimitMs: 60, drainMs: 20 } });
    h.shutdown();
    await sleep(200);
    assert.deepEqual(h.exits, [1]);
  });

  test('a drain that overruns its bound is reported, but the database is still closed and the exit is clean', async () => {
    const h = harness({ drain: async (ms) => { h.calls.push(`drain:${ms}`); return false; }, opts: { drainMs: 123 } });
    await h.shutdown();
    assert.ok(h.calls.includes('drain:123'), 'the configured drain bound is passed through');
    assert.deepEqual(h.calls.slice(-2), ['disconnect', 'exit:0']);
  });

  test('a failing step does not stop the later ones', async () => {
    const h = harness({
      stopWorker: () => { throw new Error('boom'); },
      closeStreams: async () => { throw new Error('boom'); },
      drain: async () => { throw new Error('boom'); },
    });
    await h.shutdown();
    assert.ok(h.calls.includes('server.close'));
    assert.ok(h.calls.includes('disconnect'));
    assert.deepEqual(h.exits, [0]);
  });

  test('a server that is already closed (close throws) does not block shutdown', async () => {
    const h = harness({ server: { close() { throw new Error('ERR_SERVER_NOT_RUNNING'); } } });
    await h.shutdown();
    assert.deepEqual(h.exits, [0]);
  });

  test('the hard timer is cleared after a clean exit (nothing left to fire a second exit)', async () => {
    const h = harness({ opts: { hardLimitMs: 40 } });
    await h.shutdown();
    await sleep(120);
    assert.deepEqual(h.exits, [0]);
  });

  test('integration with a real HTTP server and a real never-ending response', async () => {
    const open = new Set();
    const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('hi\n\n'); open.add(res); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const ctrl = new AbortController();
    const resp = await fetch(`http://127.0.0.1:${server.address().port}/`, { signal: ctrl.signal });
    const reader = resp.body.getReader(); await reader.read();
    const h = harness({
      server,
      closeStreams: () => { for (const r of open) { r.end(); r.socket?.end(); } open.clear(); },
    });
    const done = h.shutdown();
    assert.equal(await Promise.race([done.then(() => 'done'), sleep(2000).then(() => 'hung')]), 'done');
    assert.deepEqual(h.exits, [0]);
    ctrl.abort();
  });
});
