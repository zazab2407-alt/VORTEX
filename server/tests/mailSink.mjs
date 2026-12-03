// A fake mail transport for tests: messages are kept in memory and nothing ever leaves the machine.
// Install it with setTransportForTests(sink) from src/services/mailer.js.
export function createMailSink({ delayMs = 0 } = {}) {
  const sink = {
    sent: [],
    /** Set to an error code such as 'ECONNECTION' to make every send fail, like an SMTP server that is down. */
    failWith: null,
    delayMs,
    async sendMail(message) {
      if (sink.delayMs) await new Promise((r) => setTimeout(r, sink.delayMs));
      if (sink.failWith) throw Object.assign(new Error('connection refused'), { code: sink.failWith });
      sink.sent.push(message);
      return { accepted: [message.to] };
    },
    to: (address) => sink.sent.filter((m) => m.to === address),
    last: (address, subject = /./) => sink.to(address).filter((m) => subject.test(m.subject)).at(-1),
    /** The verification token inside the newest "Confirm your ... email address" message sent to `address`, or null. */
    tokenFor(address) {
      const m = sink.last(address, /^Confirm your /);
      return (m && /#token=([A-Za-z0-9_-]+)/.exec(m.text)?.[1]) || null;
    },
    clear() { sink.sent.length = 0; },
  };
  return sink;
}

/** Waits (up to ~5 s) until `fn` returns something truthy. For work the server does after it has already answered. */
export async function until(fn, what = 'condition') {
  for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`timed out waiting for ${what}`);
}
