import mongoose from 'mongoose';

/**
 * Admin live-event log, shared by every Backend instance. One record per event. `seq` is GLOBAL and gap-free: it comes from a counter that
 * is incremented inside the SAME transaction that writes the event (and, for orders, the order itself). Every transaction that increments
 * the counter conflicts with the others, so commits happen in `seq` order and a reader never misses an event that is still being written.
 * `expireAt` drives a TTL index that removes old records; the TTL is only a cleanup, never the rule that keeps the ordering.
 */
const schema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, unique: true, min: 1 },
    type: { type: String, required: true, enum: ['order.created'] },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    expireAt: { type: Date, required: true },
  },
  { timestamps: false }
);
schema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('AdminEvent', schema);
