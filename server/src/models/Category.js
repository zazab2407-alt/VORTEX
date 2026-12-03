import mongoose from 'mongoose';
import slugify from 'slugify';

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Category name is required'], unique: true, trim: true, maxlength: 60 },
    slug: { type: String, unique: true, lowercase: true, trim: true },
    description: { type: String, trim: true, maxlength: 500 },
    image: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    /** Bumped by every write that changes which products are visible through this category (hide, unhide, a product created or moved
     *  into it). Two such writes conflict, so they cannot interleave. Checkouts never write this field. */
    visibilityVersion: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

categorySchema.pre('validate', function makeSlug(next) {
  if (this.name && (this.isNew || this.isModified('name'))) this.slug = slugify(this.name, { lower: true, strict: true });
  next();
});

export default mongoose.model('Category', categorySchema);
