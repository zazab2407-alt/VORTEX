import mongoose from 'mongoose';
import { MEASUREMENT_KEYS, LENGTH_UNITS } from '../services/sizeRecommendationService.js';
import { CUTS, STRETCH_LEVELS } from '../services/fitModel.js';

/** What is KNOWN about one product's garment, entered by an admin with its source. Nothing is guessed: unknown stays empty. */
const garmentProfileSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, unique: true },
    cut: { type: String, enum: [null, ...CUTS], default: null },
    stretch: { type: String, enum: [null, ...STRETCH_LEVELS], default: null },
    fabric: { type: String, trim: true, maxlength: 200, default: '' },
    unit: { type: String, enum: LENGTH_UNITS, required: true },
    /** The finished garment's own measurements (full circumference for chest, waist and hip), per size. */
    sizes: { type: [new mongoose.Schema({ label: { type: String, required: true, trim: true, maxlength: 12 }, measurements: { type: mongoose.Schema.Types.Mixed, required: true } }, { _id: false })], default: [] },
    source: { type: String, trim: true, required: [true, 'Say where this information comes from'], maxlength: 200 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, minimize: false }
);

garmentProfileSchema.pre('validate', function checkProfile() {
  const labels = this.sizes.map((s) => String(s.label).toLowerCase());
  if (new Set(labels).size !== labels.length) this.invalidate('sizes', 'A size is listed twice');
  for (const s of this.sizes) {
    const entries = Object.entries(s.measurements ?? {});
    if (!entries.length) this.invalidate('sizes', `Size ${s.label}: enter at least one garment measurement`);
    for (const [k, v] of entries) {
      if (!MEASUREMENT_KEYS.includes(k) || k === 'weight' || k === 'height' || typeof v !== 'number' || !(v > 0) || v > 500) this.invalidate('sizes', `Size ${s.label}: invalid ${k}`);
    }
  }
});

export default mongoose.model('GarmentProfile', garmentProfileSchema);
