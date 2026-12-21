import mongoose from 'mongoose';

/**
 * Rate-limit counters shared by every API instance, kept in the MongoDB the API already uses (no Redis needed).
 *
 * Plugs into express-rate-limit as its `store`. One document per (limiter, key): { _id, totalHits, expiresAt }.
 * The counter is advanced with ONE atomic update (an aggregation-pipeline upsert), so two instances counting the same client at the same moment
 * cannot lose a hit and a restart does not reset anything. A document whose window has ended is restarted by that same update, so the
 * optional TTL index below is only housekeeping: it can be missing (for example when the database user may not create indexes) without
 * any effect on correctness.
 *
 * Failure mode: if the database cannot be reached, counting continues in this process's memory (per instance, like before) and one warning
 * per minute is logged. A database problem therefore never blocks customers and never silently disables the limits.
 */
export const RATE_LIMIT_COLLECTION = 'rate_limits';

export class MongoRateLimitStore {
  /** @param {{ name: string, collection?: () => any, now?: () => number, warn?: (msg: string) => void }} opts name: unique per limiter (keeps the counters of different limiters apart). */
  constructor({ name, collection, now = () => Date.now(), warn = (m) => console.warn(m) }) {
    if (!name) throw new Error('MongoRateLimitStore needs a name');
    this.prefix = `${name}:`;
    this.localKeys = false; // counters live in the database, shared between instances
    this.windowMs = 15 * 60 * 1000;
    this._collection = collection ?? (() => mongoose.connection.collection(RATE_LIMIT_COLLECTION));
    this._now = now;
    this._warn = warn;
    this._memory = new Map(); // fallback: key -> { totalHits, expiresAt }
    this._lastWarn = 0;
    this._indexed = false;
  }

  init(options) { this.windowMs = options.windowMs; }

  async _ensureIndex() {
    if (this._indexed) return;
    this._indexed = true; // try once per store; a failure is not retried on every request
    try { await this._collection().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'expiresAt_ttl' }); } catch { /* housekeeping only, see the class comment */ }
  }

  _fallbackIncrement(key) {
    const now = this._now();
    const cur = this._memory.get(key);
    if (!cur || cur.expiresAt <= now) { const fresh = { totalHits: 1, expiresAt: now + this.windowMs }; this._memory.set(key, fresh); return { totalHits: 1, resetTime: new Date(fresh.expiresAt) }; }
    cur.totalHits += 1;
    return { totalHits: cur.totalHits, resetTime: new Date(cur.expiresAt) };
  }

  _logOnce(err) {
    const now = this._now();
    if (now - this._lastWarn > 60_000) { this._lastWarn = now; this._warn(`[rate-limit] shared counter store unavailable (${err?.name ?? 'Error'}); counting in memory on this instance until it recovers`); }
  }

  async increment(key) {
    const id = this.prefix + key;
    const now = new Date(this._now());
    const next = new Date(now.getTime() + this.windowMs);
    try {
      await this._ensureIndex();
      const doc = await this._collection().findOneAndUpdate(
        { _id: id },
        [{
          $set: {
            totalHits: { $cond: [{ $lte: [{ $ifNull: ['$expiresAt', new Date(0)] }, now] }, 1, { $add: [{ $ifNull: ['$totalHits', 0] }, 1] }] },
            expiresAt: { $cond: [{ $lte: [{ $ifNull: ['$expiresAt', new Date(0)] }, now] }, next, '$expiresAt'] },
          },
        }],
        { upsert: true, returnDocument: 'after' },
      );
      return { totalHits: doc.totalHits, resetTime: doc.expiresAt };
    } catch (err) {
      this._logOnce(err);
      return this._fallbackIncrement(key);
    }
  }

  async decrement(key) {
    const mem = this._memory.get(key);
    if (mem && mem.totalHits > 0) mem.totalHits -= 1;
    try { await this._collection().updateOne({ _id: this.prefix + key, totalHits: { $gt: 0 } }, { $inc: { totalHits: -1 } }); } catch (err) { this._logOnce(err); }
  }

  async resetKey(key) {
    this._memory.delete(key);
    try { await this._collection().deleteOne({ _id: this.prefix + key }); } catch (err) { this._logOnce(err); }
  }
}
