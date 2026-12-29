import mongoose from 'mongoose';
import { VERDICTS } from '../services/fitModel.js';

/** A buyer's answer about one delivered order line. Holds no body measurement: those live in FitMeasurement, only with consent. */
const fitFeedbackSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    itemIndex: { type: Number, required: true, min: 0 },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    size: { type: String, required: true },
    color: { type: String, default: null },
    verdict: { type: String, enum: VERDICTS, required: true },
    /** Keyed hash of the order's email: keeps one person on one side of the train/test split without storing who they are. */
    subjectHash: { type: String, required: true },
    reviewStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
  },
  { timestamps: true }
);

fitFeedbackSchema.index({ order: 1, itemIndex: 1 }, { unique: true }); // one answer per bought line
fitFeedbackSchema.index({ reviewStatus: 1, createdAt: -1 });
fitFeedbackSchema.index({ product: 1, reviewStatus: 1 });

export default mongoose.model('FitFeedback', fitFeedbackSchema);
