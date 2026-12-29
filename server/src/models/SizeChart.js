import mongoose from 'mongoose';
import { BODY_MEASUREMENTS, FIT_PREFERENCES, LENGTH_UNITS, MEASUREMENT_KEYS } from '../services/sizeRecommendationService.js';
import { GENDERS } from './Product.js';

/**
 * An approved size chart, entered by an admin. Nothing here is invented or seeded.
 * The links live ON THE CHART (`products`, `category`), so products themselves are not changed by this feature.
 * Lengths in `sizes[].ranges` are in `unit`; weight ranges are always kilograms.
 */
const measurementSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, enum: MEASUREMENT_KEYS },
    /** A key measurement: without any of them no recommendation is made, and a missing one lowers the confidence. */
    required: { type: Boolean, default: false },
    instructions: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false }
);

const sizeSchema = new mongoose.Schema(
  { label: { type: String, required: true, trim: true, maxlength: 12 }, ranges: { type: mongoose.Schema.Types.Mixed, required: true } },
  { _id: false }
);

const sizeChartSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Chart name is required'], trim: true, maxlength: 80, unique: true },
    target: { type: String, enum: { values: GENDERS, message: 'Target must be men, women or unisex' }, required: true },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },
    products: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    brand: { type: String, trim: true, maxlength: 60, default: '' },
    sizeSystem: { type: String, trim: true, maxlength: 30, default: '' },
    unit: { type: String, enum: { values: LENGTH_UNITS, message: 'Unit must be cm or in' }, required: true },
    measurements: { type: [measurementSchema], required: true },
    /** Ordered from the smallest size to the largest. */
    sizes: { type: [sizeSchema], required: true },
    fitNotes: { type: String, trim: true, maxlength: 600, default: '' },
    /** The fit preferences that make sense for this cut (a compression top may offer only slim and regular). */
    fits: { type: [{ type: String, enum: FIT_PREFERENCES }], default: () => [...FIT_PREFERENCES] },
    isActive: { type: Boolean, default: false },
  },
  { timestamps: true, minimize: false }
);

// A product belongs to at most one chart, and a category + target has at most one ACTIVE chart, so the choice is never ambiguous.
sizeChartSchema.index({ products: 1 }, { unique: true, partialFilterExpression: { 'products.0': { $exists: true } } });
sizeChartSchema.index({ category: 1, target: 1 }, { unique: true, partialFilterExpression: { isActive: true, category: { $type: 'objectId' } } });

sizeChartSchema.pre('validate', async function checkChart() {
  const keys = (this.measurements ?? []).map((m) => m.key);
  if (!keys.length) this.invalidate('measurements', 'Add at least one measurement');
  if (new Set(keys).size !== keys.length) this.invalidate('measurements', 'A measurement is listed twice');
  if (keys.length && !keys.some((k) => BODY_MEASUREMENTS.includes(k))) this.invalidate('measurements', 'Height and weight alone cannot decide a size. Add a body measurement such as chest or waist.');
  if (!(this.fits ?? []).includes('regular')) this.invalidate('fits', 'Regular fit must be available');

  const sizes = this.sizes ?? [];
  if (!sizes.length) this.invalidate('sizes', 'Add at least one size');
  const labels = sizes.map((s) => String(s.label ?? '').trim().toLowerCase());
  if (new Set(labels).size !== labels.length) this.invalidate('sizes', 'A size is listed twice');

  for (const size of sizes) {
    const ranges = size.ranges ?? {};
    const clean = {};
    for (const key of keys) {
      const { min, max } = ranges[key] ?? {};
      if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max > 500) {
        this.invalidate('sizes', `Size ${size.label}: enter a minimum and maximum ${key} (numbers above 0)`);
        continue;
      }
      if (min > max) this.invalidate('sizes', `Size ${size.label}: the minimum ${key} is greater than the maximum`);
      clean[key] = { min, max };
    }
    size.ranges = clean; // only the chart's own measurements are ever stored
  }
  this.markModified('sizes');
});

export default mongoose.model('SizeChart', sizeChartSchema);
