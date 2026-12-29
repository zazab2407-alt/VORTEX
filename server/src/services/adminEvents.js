// Live order events for the admin dashboard, over Server-Sent Events.
// - Events are published only AFTER an order is saved (see orderController.create). A failed publish is logged and never affects the order.
// - Only a safe summary is sent (no e-mail, phone or address). Admins only: the route is behind requireAdmin.
// - Last-Event-ID replays what a reconnecting dashboard missed (from a bounded buffer). A `ready` event marks the end of the replay,
//   so the client can tell old events from new ones. If the buffer no longer covers the gap, the client is told to reload everything.
// - A stream is authenticated once, when it opens. To keep it from outliving the session, the route hands over the login cookie and a
//   validator; on every heartbeat each stream is asked again, and it is ended (with a `session-ended` event) when the admin logged out, was
//   demoted or deactivated, changed the password, or the token expired. An outage of the database is NOT treated as a logout: the stream
//   stays and is checked again next time. A logout also ends that session's streams at once (closeStreamsForToken).
// - In-memory: works for ONE server process. Several instances would each need a shared bus (not implemented).

const RING_SIZE = 200;
const HEARTBEAT_MS = 25_000;

let seq = 0;
const ring = [];
const clients = new Set();
/** Per stream: removes the `close` listener this module put on the request, so a finished stream leaves nothing attached. */
const detach = new Map();
/** Per stream that was opened with a session: { token, validate }. Used to end the stream when that session stops being valid. */
const sessions = new Map();
let checking = false; // one round of checks at a time, so a slow database cannot pile rounds up
let heartbeat = null;
let failForTests = false;
let closing = false; // set at shutdown: no new streams

const frame = (ev) => `id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`;

/** The only fields the dashboard receives about an order. */
export function orderSummary(order) {
  return {
    id: String(order._id),
    orderNumber: order.orderNumber,
    status: order.status,
    total: order.total,
    itemCount: (order.items ?? []).reduce((sum, i) => sum + (i.quantity ?? 0), 0),
    createdAt: order.createdAt,
    isGuest: !order.user,
  };
}

/** Forgets one stream: it stops receiving events, its listener is removed, and the heartbeat timer stops when nobody is left. Safe to repeat. */
function drop(res) {
  clients.delete(res);
  sessions.delete(res);
  const off = detach.get(res);
  if (off) { detach.delete(res); off(); }
  if (clients.size === 0 && heartbeat) { clearInterval(heartbeat); heartbeat = null; }
}

/** Sends a new order to every connected admin. Never throws: the order is already saved and must stay that way. */
export function publishOrderCreated(order) {
  try {
    if (failForTests) throw new Error('event delivery failed (test)');
    const ev = { seq: ++seq, type: 'order.created', data: orderSummary(order) };
    ring.push(ev);
    if (ring.length > RING_SIZE) ring.shift();
    for (const res of clients) {
      try { res.write(frame(ev)); } catch { drop(res); }
    }
  } catch (err) {
    console.error(`[events] could not publish order event (${err.name}); the order itself was saved`);
  }
}

/** Tells the dashboard its session ended, then closes the stream. */
function endSession(res) {
  try { res.write('event: session-ended\ndata: {}\n\n'); } catch { /* already broken */ }
  endStream(res);
  drop(res);
}

/**
 * Asks every stream that has a session whether it is still valid and ends the ones that are not. A check that fails (database or
 * revocation store unreachable) keeps its stream; it is asked again at the next heartbeat. Never throws.
 */
async function recheckSessions() {
  if (checking) return;
  checking = true;
  try {
    for (const [res, s] of [...sessions]) {
      if (!clients.has(res)) continue;
      let valid;
      try { valid = await s.validate(s.token); } catch { continue; }
      if (valid === false && clients.has(res)) endSession(res);
    }
  } catch { /* nothing to do: the next heartbeat asks again */ } finally { checking = false; }
}

/** Ends every stream that belongs to this login cookie, at once (called when that cookie is logged out). Never throws. */
export function closeStreamsForToken(token) {
  if (!token) return;
  for (const [res, s] of [...sessions]) if (s.token === token) endSession(res);
}

/**
 * Opens one stream for one admin connection. Each connection is independent (several admin sessions each receive every event).
 * `session` ({ token, validate }) is optional: without it the stream is never re-checked (the event bus is usable on its own).
 */
export function streamOrderEvents(req, res, session = null) {
  if (closing) {
    // The server is shutting down: do not open a stream that would keep it alive. The dashboard retries later.
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '5' });
    res.end(JSON.stringify({ success: false, message: 'The server is restarting. Live updates will resume shortly.' }));
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  req.socket.setTimeout(0);
  req.socket.setNoDelay(true);
  clients.add(res);
  if (session && typeof session.validate === 'function' && session.token) sessions.set(res, { token: session.token, validate: session.validate });
  if (!heartbeat) {
    heartbeat = setInterval(() => {
      for (const c of clients) { try { c.write(': ping\n\n'); } catch { drop(c); } }
      void recheckSessions();
    }, HEARTBEAT_MS);
    heartbeat.unref();
  }

  const last = Number.parseInt(req.headers['last-event-id'], 10);
  if (Number.isInteger(last) && last >= 0) {
    const oldest = ring.length ? ring[0].seq : seq + 1;
    if (last > seq || last + 1 < oldest) {
      res.write('event: resync\ndata: {}\n\n'); // gap too large, or the server restarted: reload everything
    } else {
      for (const ev of ring) if (ev.seq > last) res.write(frame(ev));
    }
  }
  res.write(`event: ready\ndata: ${JSON.stringify({ seq })}\n\n`);
  const onClose = () => drop(res);
  req.on('close', onClose);
  detach.set(res, () => { try { req.off?.('close', onClose); } catch { /* the request is already gone */ } });
}

/** Ends every open stream cleanly (the browser sees a normal end of stream) and refuses new ones. Called once, at shutdown. */
export function closeAllEventStreams() {
  closing = true;
  for (const res of [...clients]) { endStream(res); drop(res); } // drop() also removes the listener and, with the last stream, the heartbeat timer
  clients.clear();
  if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
}

/** Ends the response AND its socket, so the HTTP server counts the connection as finished (keep-alive sockets would hold it open). */
function endStream(res) {
  try { res.end(); } catch { /* already broken */ }
  try { res.socket?.end(); } catch { /* already closed */ }
}

/** Test support only. */
export const adminEventsForTests = {
  clientCount: () => clients.size,
  reset() { seq = 0; ring.length = 0; for (const c of [...clients]) { endStream(c); drop(c); } clients.clear(); detach.clear(); sessions.clear(); checking = false; if (heartbeat) { clearInterval(heartbeat); heartbeat = null; } failForTests = false; closing = false; },
  /** One round of the periodic session check (what each heartbeat runs), awaitable. */
  recheckSessions,
  sessionCount: () => sessions.size,
  heartbeatRunning: () => heartbeat !== null,
  listenerCount: () => detach.size,
  isClosing: () => closing,
  failPublish(value) { failForTests = value; },
  currentSeq: () => seq,
};

