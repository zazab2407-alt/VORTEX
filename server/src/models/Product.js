import mongoose from 'mongoose';
import slugify from 'slugify';

export const GENDERS = ['men', 'women', 'unisex'];
const NEW_ARRIVAL_DAYS = 30;

const colorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    hex: { type: String, required: true, match: [/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, 'Colour must be a hex value like #FF5A1F'] },
  },
  { _id: false }
);

/** Stock lives at variant level: one row per size + colour combination. A product WITHOUT colours stores `color: null` (never a fake name). */
const variantSchema = new mongoose.Schema(
  {
    size: { type: String, required: true, trim: true },
    color: { type: String, trim: true, default: null, set: (v) => (v == null || v === '' ? null : v) },
    stock: { type: Number, required: true, min: [0, 'Stock cannot be negative'], default: 0, validate: { validator: Number.isInteger, message: 'Stock must be a whole number' } },
  },
  { _id: false }
);

/** The one key every layer uses for a size + colour row. A colourless row has the key "size|" (no colour name is ever invented). */
export const variantKey = (size, color) => `${size}|${color ?? ''}`;

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Product name is required'], trim: true, maxlength: 120 },
    slug: { type: String, unique: true, lowercase: true, trim: true },
    description: { type: String, required: [true, 'Description is required'], trim: true, maxlength: 2000 },
    /** Optional plain-text size chart / fit notes. Shown as text only, never as HTML. */
    sizeGuide: { type: String, trim: true, maxlength: 2000, default: '' },
    price: { type: Number, required: [true, 'Price is required'], min: [0.01, 'Price must be greater than 0'] },
    salePrice: {
      type: Number, min: [0.01, 'Sale price must be greater than 0'],
      validate: { validator(v) { return v == null || v < this.price; }, message: 'Sale price must be lower than the regular price' },
    },
    images: {
      type: [String],
      validate: [
        { validator: (v) => v.length >= 1, message: 'At least one product image is required' },
        { validator: (v) => v.length <= 10, message: 'A product can have at most 10 images' },
      ],
    },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: [true, 'Category is required'], index: true },
    gender: { type: String, enum: { values: GENDERS, message: 'Gender must be men, women or unisex' }, required: true, index: true },
    sizes: { type: [String], validate: { validator: (v) => v.length >= 1, message: 'At least one size is required' } },
    /** Empty = the product has no colour options. Its stock rows then carry `color: null`. */
    colors: { type: [colorSchema], default: [] },
    variants: { type: [variantSchema], default: [] },
    /** Kept in sync automatically (salePrice ?? price) so the shop can filter and sort by what customers actually pay. */
    effectivePrice: { type: Number, min: 0, index: true },
    rating: { type: Number, default: 0, min: 0, max: 5 },
    reviewCount: { type: Number, default: 0, min: 0 },
    sold: { type: Number, default: 0, min: 0 },
    isFeatured: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true, index: true },
    /** Set when an admin deletes the product (soft delete). A deleted product is never sold, but it keeps its reviews, its
     *  order history and its uploaded images. Restoring it (isActive: true) clears this. */
    deletedAt: { type: Date, default: null, index: true },
    /** True whenever this product's category is hidden OR missing. Stock reservation requires it to be exactly false, in the same atomic
     *  write that takes the stock (see services/categoryVisibility.js). Defaults to hidden (fail closed); a hook below sets it from the
     *  category for any product saved without an explicit value, and the category writers keep it in step. */
    categoryHidden: { type: Boolean, default: true },
    /**
     * Counts admin edits of the product DETAILS (sales and stock changes do not touch it). An edit that names the revision it
     * started from is refused if someone else saved in between, so two admins can never silently overwrite each other.
     */
    revision: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

productSchema.index({ name: 'text', description: 'text' });

/**
 * Any writer that saves a product WITHOUT choosing `categoryHidden` gets the right value from the product's category (hidden or missing
 * => true). A new product, or one whose category changed through save(), is looked up here. Writers that decide the flag themselves
 * inside a transaction (categoryVisibility.createProduct and the admin edit) pass it explicitly, and this hook then leaves it alone.
 * It runs on save(), not on validate(): validation never needs the database, so model-only validation keeps working without a connection.
 */
productSchema.pre('save', async function setCategoryHidden() {
  const chosen = this.isNew ? !this.$isDefault('categoryHidden') : this.isModified('categoryHidden');
  if (chosen || (!this.isNew && !this.isModified('category'))) return;
  const cat = await this.db.model('Category').findById(this.category).select('isActive').session(this.$session()).lean();
  this.categoryHidden = !cat || !cat.isActive;
});
productSchema.index({ price: 1 });
productSchema.index({ sold: -1 });
productSchema.index({ isFeatured: 1 });
productSchema.index({ isActive: 1, createdAt: -1 });

productSchema.virtual('totalStock').get(function totalStock() { return this.variants.reduce((s, v) => s + v.stock, 0); });
// NB: not called "isNew" - that name is reserved by Mongoose (it means "not saved yet")
productSchema.virtual('isNewArrival').get(function isNewArrival() { return this.createdAt ? Date.now() - this.createdAt.getTime() < NEW_ARRIVAL_DAYS * 864e5 : false; });

productSchema.pre('validate', async function checkProduct() {
  if (!this.slug && this.name) this.slug = slugify(this.name, { lower: true, strict: true });
  // The price PAIR is checked on every save, not only when salePrice is in the request: lowering the base price alone must not
  // leave a sale price at or above it.
  if (this.price == null || !(this.price > 0)) this.invalidate('price', 'Price must be greater than 0');
  if (this.salePrice != null && this.price != null && !(this.salePrice < this.price)) this.invalidate('salePrice', 'Sale price must be lower than the regular price');
  this.effectivePrice = this.salePrice ?? this.price;

  const sizes = new Set(this.sizes);
  const colors = new Set(this.colors.map((c) => c.name));
  const hasColours = colors.size > 0;
  const seen = new Set();
  for (const v of this.variants) {
    const key = variantKey(v.size, v.color);
    if (!sizes.has(v.size)) this.invalidate('variants', `Variant size "${v.size}" is not one of the product sizes`);
    else if (hasColours && v.color == null) this.invalidate('variants', `Variant ${v.size} has no colour, but this product has colours`);
    else if (!hasColours && v.color != null) this.invalidate('variants', `Variant colour "${v.color}" given, but this product has no colours`);
    else if (hasColours && !colors.has(v.color)) this.invalidate('variants', `Variant colour "${v.color}" is not one of the product colours`);
    else if (seen.has(key)) this.invalidate('variants', `Duplicate variant ${v.size}${v.color ? ` / ${v.color}` : ''}`);
    seen.add(key);
  }
});

productSchema.methods.getStock = function getStock(size, color) {
  return this.variants.find((v) => v.size === size && (v.color ?? null) === (color ?? null))?.stock ?? 0;
};

/** Finds a slug not used by another product: "name", "name-2", "name-3"... */
productSchema.statics.generateUniqueSlug = async function generateUniqueSlug(name, ignoreId) {
  const base = slugify(name, { lower: true, strict: true }) || 'product';
  let slug = base;
  for (let i = 2; await this.exists({ slug, ...(ignoreId && { _id: { $ne: ignoreId } }) }); i += 1) slug = `${base}-${i}`;
  return slug;
};

/**
 * Atomically takes `qty` units of one variant. Returns false (and changes nothing) if the variant
 * does not have enough stock, so two shoppers can never buy the last unit at the same time.
 */
productSchema.statics.reserveStock = async function reserveStock(productId, size, color, qty, options = {}) {
  // `categoryHidden: false` is part of the SAME atomic write that takes the units: a product whose category is hidden (or missing, or
  // whose flag has not been filled in yet) matches nothing, so no checkout can take stock in the gap after a category is hidden.
  // The hide itself is written by categoryVisibility.updateCategory, so the flag and the category change together.
  const res = await this.updateOne(
    { _id: productId, isActive: true, deletedAt: null, categoryHidden: false, variants: { $elemMatch: { size, color, stock: { $gte: qty } } } },
    { $inc: { 'variants.$.stock': -qty, sold: qty } },
    options
  );
  return res.modifiedCount === 1;
};

/**
 * Admin stock edit that can never overwrite a sale: every row must still hold the value the admin saw (`expectedStock`),
 * checked and written in one atomic update. All rows change, or none. Returns false when something changed meanwhile.
 */
productSchema.statics.setStockIfUnchanged = async function setStockIfUnchanged(productId, changes) {
  const set = Object.fromEntries(changes.map((c, i) => [`variants.$[v${i}].stock`, c.stock]));
  const arrayFilters = changes.map((c, i) => ({ [`v${i}.size`]: c.size, [`v${i}.color`]: c.color }));
  const unchanged = changes.map((c) => ({ variants: { $elemMatch: { size: c.size, color: c.color, stock: c.expectedStock } } }));
  const res = await this.updateOne({ _id: productId, $and: unchanged }, { $set: set }, { arrayFilters });
  return res.matchedCount === 1;
};

/** Adds a row only where that size and colour has none, so existing stock is never touched. */
productSchema.statics.addVariantIfMissing = async function addVariantIfMissing(productId, { size, color }) {
  await this.updateOne({ _id: productId, variants: { $not: { $elemMatch: { size, color } } } }, { $push: { variants: { size, color, stock: 0 } } });
};

/**
 * Puts units back (order cancelled, or a later item in the same order failed). Returns true only if the units really went back.
 * A soft-deleted product gets its units back (approved decision): deleting it only hides it from the shop, and reserveStock still refuses
 * deleted or inactive products, so the restored units cannot be bought until the product is restored. The variant must exist, so units
 * are never written to a size or colour that is not part of the product. Atomic: one conditional update per line.
 */
productSchema.statics.releaseStock = async function releaseStock(productId, size, color, qty, options = {}) {
  const res = await this.updateOne(
    { _id: productId, variants: { $elemMatch: { size, color } } },
    { $inc: { 'variants.$.stock': qty, sold: -qty } },
    options
  );
  return res.matchedCount === 1;
};

export default mongoose.model('Product', productSchema);
