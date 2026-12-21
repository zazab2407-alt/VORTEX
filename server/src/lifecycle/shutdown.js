/**
 * Graceful shutdown, in one place so it can be tested without starting the real server. The order matters:
 *  1. stop taking new e-mail work  (the outbox poll stops and nothing new is claimed; jobs already in hand keep running);
 *  2. end the live admin streams   (they never finish by themselves and http.Server.close() waits for every open connection);
 *  3. stop accepting connections and wait for the open ones to finish;
 *  4. wait, for at most `drainMs`, for e-mails already being sent to be recorded (a mail server that hangs cannot hold the process:
 *     such a job stays "processing" and is picked up again when its lease expires, which is the documented at-least-once behaviour);
 *  5. close the database and exit 0.
 * Whatever happens, the process is gone after `hardLimitMs` (exit code 1). Calling shutdown again (a second Ctrl+C, SIGINT then SIGTERM)
 * returns the first run's promise and does nothing more.
 */
export const SHUTDOWN_DRAIN_MS = 8_000;
export const SHUTDOWN_HARD_LIMIT_MS = 10_000;

export function createShutdown({
  server, stopWorker, closeStreams, drain, disconnect, exit = (code) => process.exit(code), log = (m) => console.log(m),
  drainMs = SHUTDOWN_DRAIN_MS, hardLimitMs = SHUTDOWN_HARD_LIMIT_MS,
}) {
  let running = null;

  const step = async (label, fn) => {
    try { return await fn(); } catch (err) { log(`[api] shutdown: ${label} failed (${err?.name ?? 'Error'}); continuing`); return undefined; }
  };

  const run = async (signal) => {
    log(`\n[api] ${signal} received, shutting down...`);
    const hard = setTimeout(() => exit(1), hardLimitMs);
    hard.unref?.();
    await step('stopping the e-mail worker', () => stopWorker());
    await step('closing the live admin streams', () => closeStreams());
    await step('closing the HTTP server', () => new Promise((resolve) => {
      let finished = false;
      const done = () => { if (!finished) { finished = true; resolve(); } };
      try { server.close(done); } catch { done(); } // already closed: nothing to wait for
      server.closeIdleConnections?.(); // keep-alive connections with no request in progress
    }));
    const drained = await step('draining e-mails', () => drain(drainMs));
    if (drained === false) log('[api] shutdown: some e-mails were still being sent; they stay in the outbox and are retried after the lease expires');
    await step('closing the database', () => disconnect());
    clearTimeout(hard);
    exit(0);
  };

  return function shutdown(signal = 'SIGTERM') {
    if (!running) running = run(signal);
    return running;
  };
}
