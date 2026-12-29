import mongoose from 'mongoose';

/**
 * Body measurements a buyer CHOSE to share for improving recommendations. Stored only with explicit consent and only when a
 * retention period is configured; MongoDB deletes each document when it expires, and the buyer can delete it earlier.
 */
const fitMeasurementSchema = new mongoose.Schema(
  {
    feedback: { type: mongoose.Schema.Types.ObjectId, ref: 'FitFeedback', required: true, unique: true },
    values: { type: mongoose.Schema.Types.Mixed, required: true },
    /** The chart and garment data as they were when the buyer answered, so later edits do not rewrite the sample. */
    snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    consentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { minimize: false }
);

fitMeasurementSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('FitMeasurement', fitMeasurementSchema);
