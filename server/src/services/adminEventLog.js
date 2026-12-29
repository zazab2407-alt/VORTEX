// The shared admin-event log (see models/AdminEvent.js). Pure database functions: no Node-process state, so any Backend instance can use them.
import AdminEvent from '../models/AdminEvent.js';
import AdminEventCounter from '../models/AdminEventCounter.js';

export const ADMIN_EVENT_RETENTION_MS = 24 * 60 * 60 * 1000;
const COUNTER_ID = 'admin-event';
const RETRIES = 8;

/**
 * Takes the next global sequence number. Must run inside the transaction that will commit the event (pass its session).
 * The first ever use may race on the counter's unique id (E11000): retried here.
 */
export async function nextAdminEventSeq(session) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const c = await AdminEventCounter.findOneAndUpdate(
        { _id: COUNTER_ID },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session: session ?? undefined, lean: true }
      );
      return c.seq;
    } catch (err) {
      if (err?.code !== 11000 || attempt >= RETRIES) throw err;
    }
  }
}

/**
 * Records one event. With a session it becomes part of that transaction: it is saved if and only if the rest of the transaction is.
 * Without one (standalone development server) it is written on its own and is NOT atomic with the caller's writes.
 */
export async function recordAdminEvent(session, type, data) {
  const seq = await nextAdminEventSeq(session);
  await AdminEvent.create(
    [{ seq, type, data, expireAt: new Date(Date.now() + ADMIN_EVENT_RETENTION_MS) }],
    session ? { session } : {}
  );
  return seq;
}

/** The highest sequence number handed out so far (0 when nothing was ever recorded). */
export async function currentAdminEventSeq() {
  const c = await AdminEventCounter.findById(COUNTER_ID).lean();
  return c?.seq ?? 0;
}

/**
 * Events after `last` (exclusive), oldest first, at most `limit`.
 * `gap` is true when the client cannot be brought up to date from the log: it is ahead of the server (the log was reset), or the events
 * it still needs were removed by the retention cleanup. The caller must then send `resync` and the client reloads everything.
 */
export async function eventsAfter(last, limit = 500) {
  const current = await currentAdminEventSeq();
  if (last > current) return { events: [], gap: true, current };
  const oldest = await AdminEvent.findOne().sort({ seq: 1 }).select('seq').lean();
  const gap = last < current && (!oldest || oldest.seq > last + 1);
  if (gap) return { events: [], gap: true, current };
  const events = await AdminEvent.find({ seq: { $gt: last } }).sort({ seq: 1 }).limit(limit).lean();
  return { events, gap: false, current };
}
