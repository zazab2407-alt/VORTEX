// Live order events for the admin dashboard, over Server-Sent Events.
// - Events are published only AFTER an order is saved (see orderController.create). A failed publish is logged and never affects the order.
// - Only a safe summary is sent (no e-mail, phone or address). Admins only: the route is behind requireAdmin.
// - Last-Event-ID replays what a reconnecting dashboard missed (from a bounded buffer). A `ready` event marks the end of the replay,
//   so the client can tell old events from new ones. If the buffer no longer covers the gap, the client is told to reload everything.
// - In-memory: works for ONE server process. Several instances would each need a shared bus (not implemented).

const RING_SIZE = 200;
const HEARTBEAT_MS = 25_000;

let seq = 0;
const ring = [];
const clients = new Set();
/** Per stream: removes the `close` listener this module put on the request, so a finished stream leaves nothing attached. */
const detach = new Map();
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

/** Opens one stream for one admin connection. Each connection is independent (several admin sessions each receive every event). */
export function streamOrderEvents(req, res) {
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
  if (!heartbeat) {
    heartbeat = setInterval(() => { for (const c of clients) { try { c.write(': ping\n\n'); } catch { drop(c); } } }, HEARTBEAT_MS);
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
  reset() { seq = 0; ring.length = 0; for (const c of [...clients]) { endStream(c); drop(c); } clients.clear(); detach.clear(); if (heartbeat) { clearInterval(heartbeat); heartbeat = null; } failForTests = false; closing = false; },
  heartbeatRunning: () => heartbeat !== null,
  listenerCount: () => detach.size,
  isClosing: () => closing,
  failPublish(value) { failForTests = value; },
  currentSeq: () => seq,
};

