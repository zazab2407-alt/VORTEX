import mongoose from 'mongoose';

/** Daily anonymous COUNTS of recommendation answers. No customer, no address, no measurement. */
const sizeStatSchema = new mongoose.Schema({
  day: { type: String, required: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  status: { type: String, required: true },
  confidence: { type: String, required: true },
  method: { type: String, required: true },
  count: { type: Number, default: 0 },
});

sizeStatSchema.index({ day: 1, product: 1, status: 1, confidence: 1, method: 1 }, { unique: true });

export default mongoose.model('SizeStat', sizeStatSchema);
