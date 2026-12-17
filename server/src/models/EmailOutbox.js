import mongoose from 'mongoose';

/**
 * A durable record that an email must be sent. Written in the database, so a crash or restart cannot lose it.
 * `dedupeKey` is unique: enqueueing the same email twice creates one row. Only the order id is stored, never the
 * customer's details: the worker reads the order when it sends. `lastError` holds a short code, never a message body.
 */
const schema = new mongoose.Schema(
  {
    dedupeKey: { type: String, required: true, unique: true },
    kind: { type: String, enum: ['order-confirmation'], required: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ['pending', 'processing', 'sent', 'failed', 'not_configured'], default: 'pending', required: true },
    attempts: { type: Number, default: 0, min: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    /** Who holds the job right now and until when. After `lockedUntil` passes, any worker may take the job over (crash recovery). */
    lockedBy: { type: String },
    lockedUntil: { type: Date },
    lastError: { type: String, maxlength: 60 },
    sentAt: { type: Date },
  },
  { timestamps: true }
);

schema.index({ status: 1, nextAttemptAt: 1 });
schema.index({ status: 1, lockedUntil: 1 });

export default mongoose.model('EmailOutbox', schema);
