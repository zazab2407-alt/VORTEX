import mongoose from 'mongoose';

/**
 * One record per uploaded picture, so that deleting it and attaching it to a product, a category or an order cannot interleave.
 *  - `ready`:    the picture may be used.
 *  - `deleting`: it is being removed. Nothing may attach it any more; the removal finishes even after a crash (see imageService).
 * Every attach and every delete WRITES this same document inside a transaction, so MongoDB serialises them across every
 * Backend instance (a write conflict aborts one side, which is then retried against the committed state).
 */
const schema = new mongoose.Schema(
  {
    url: { type: String, required: true, unique: true, maxlength: 120 },
    state: { type: String, enum: ['ready', 'deleting', 'removed'], default: 'ready', required: true },
    /** Bumped by every attach, so the document is always written (a write is what makes a conflict possible). */
    touchedAt: { type: Date, default: Date.now },
    deletingAt: { type: Date },
  },
  { timestamps: false }
);

schema.index({ state: 1, deletingAt: 1 });

export default mongoose.model('Upload', schema);
