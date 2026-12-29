import mongoose from 'mongoose';

/** Every training run is kept, so any passing version can be published again (rollback). At most one is published. */
const sizeModelVersionSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true, unique: true },
    status: { type: String, enum: ['candidate', 'published', 'retired'], default: 'candidate' },
    model: { type: mongoose.Schema.Types.Mixed, default: null },
    counts: { type: mongoose.Schema.Types.Mixed, required: true },
    metrics: { type: mongoose.Schema.Types.Mixed, default: null },
    gate: { passed: { type: Boolean, required: true }, reasons: { type: [String], default: [] } },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    publishedAt: { type: Date },
  },
  { timestamps: true, minimize: false }
);

sizeModelVersionSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'published' } });

export default mongoose.model('SizeModelVersion', sizeModelVersionSchema);
