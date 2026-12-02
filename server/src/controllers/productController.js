import { Product, Category, Review } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isObjectId } from '../utils/objectId.js';
import { serializeProduct } from '../utils/serializers.js';
import { listProducts, productPopulate } from '../services/productService.js';
import { publicProductFilter } from '../services/visibility.js';
import { deleteUploadIfUnused } from '../services/imageService.js';

const EDITABLE = ['name', 'description', 'sizeGuide', 'price', 'salePrice', 'images', 'category', 'gender', 'sizes', 'colors', 'variants', 'isFeatured', 'isActive'];
const pick = (src) => Object.fromEntries(EDITABLE.filter((k) => src[k] !== undefined).map((k) => [k, src[k]])); // never trust sold/rating/slug etc. from the client

const byKey = (key) => (isObjectId(key) ? { $or: [{ _id: key }, { slug: key.toLowerCase() }] } : { slug: String(key).toLowerCase() });
const findPublic = (key, visible) => Product.findOne({ $and: [byKey(key), visible] }).populate(productPopulate).lean();
const withCategory = (id) => Product.findById(id).populate(productPopulate);

async function assertCategory(id) {
  if (!(await Category.exists({ _id: id }))) throw ApiError.badRequest('That category does not exist', [{ field: 'category', message: 'That category does not exist' }]);
}

/** One zero-stock row per size/colour, so inventory can be edited straight away. */
const blankVariants = (sizes, colors) => sizes.flatMap((size) => colors.map((c) => ({ size, color: c.name, stock: 0 })));

export const list = asyncHandler(async (req, res) => {
  const { items, meta } = await listProducts(req.query);
  res.json({ success: true, data: items.map((p) => serializeProduct(p)), meta });
});

/** Lowest and highest price a shopper can currently pay, for the price filter. Both null when there is nothing to buy. */
export const priceRange = asyncHandler(async (_req, res) => {
  const [row] = await Product.aggregate([{ $match: await publicProductFilter() }, { $group: { _id: null, min: { $min: '$effectivePrice' }, max: { $max: '$effectivePrice' } } }]);
  res.json({ success: true, data: { min: row?.min ?? null, max: row?.max ?? null } });
});

export const getOne = asyncHandler(async (req, res) => {
  const product = await findPublic(req.params.idOrSlug, await publicProductFilter());
  if (!product) throw ApiError.notFound('Product not found');
  const reviews = await Review.find({ product: product._id }).sort({ createdAt: -1, _id: -1 }).limit(6).lean();
  res.json({ success: true, data: serializeProduct(product, { reviews }) });
});

export const related = asyncHandler(async (req, res) => {
  const visible = await publicProductFilter();
  const base = await findPublic(req.params.idOrSlug, visible);
  if (!base) throw ApiError.notFound('Product not found');
  const limit = req.query.limit ?? 4;
  const baseCat = base.category?._id;
  const sameCategory = await Product.find({ _id: { $ne: base._id }, isActive: true, category: baseCat }) // base is visible, so its category is too
    .populate(productPopulate).sort({ sold: -1, _id: 1 }).limit(limit).lean();
  let items = sameCategory;
  if (items.length < limit) {
    const others = await Product.find({ ...visible, _id: { $nin: [base._id, ...items.map((i) => i._id)] } }).populate(productPopulate).sort({ sold: -1, _id: 1 }).limit(limit - items.length).lean();
    items = [...items, ...others];
  }
  res.json({ success: true, data: items.map((p) => serializeProduct(p)) });
});

export const create = asyncHandler(async (req, res) => {
  const data = pick(req.body);
  await assertCategory(data.category);
  data.slug = await Product.generateUniqueSlug(data.name);
  if (!data.variants) data.variants = blankVariants(data.sizes, data.colors);
  const created = await Product.create(data);
  res.status(201).json({ success: true, data: serializeProduct(await withCategory(created._id), { admin: true }) });
});

/**
 * Product details only. Stock values are never written here: a form that was opened before a sale must not put the old
 * numbers back. Changing the sizes or colours adds empty rows and removes rows that no longer exist, one at a time.
 */
export const update = asyncHandler(async (req, res) => {
  const doc = await Product.findById(req.params.id);
  if (!doc) throw ApiError.notFound('Product not found');
  const data = pick(req.body);
  if (data.variants) throw ApiError.badRequest('Stock cannot be changed here. Use the stock update instead.', [{ field: 'variants', message: 'Use PATCH /products/:id/stock to change stock' }]);
  if (data.category) await assertCategory(data.category);
  const oldImages = [...doc.images];
  const oldRows = doc.variants.map((v) => ({ size: v.size, color: v.color, stock: v.stock }));
  doc.set(data);

  let grid = null;
  const removed = [];
  if (data.sizes || data.colors) {
    grid = blankVariants(doc.sizes, doc.colors);
    const wanted = new Set(grid.map((v) => `${v.size}|${v.color}`));
    removed.push(...oldRows.filter((v) => !wanted.has(`${v.size}|${v.color}`)));
    // So that validation sees rows that match the new sizes and colours. unmarkModified: save() must not write them.
    doc.variants = oldRows.filter((v) => wanted.has(`${v.size}|${v.color}`));
    doc.unmarkModified('variants');
  }
  await doc.save(); // save() (not update queries) so schema validation and effectivePrice sync always run
  if (grid) {
    for (const { size, color } of removed) await Product.updateOne({ _id: doc._id }, { $pull: { variants: { size, color } } });
    for (const row of grid) await Product.addVariantIfMissing(doc._id, row);
  }
  if (data.images) for (const url of oldImages.filter((u) => !doc.images.includes(u))) await deleteUploadIfUnused(url);
  res.json({ success: true, data: serializeProduct(await withCategory(doc._id), { admin: true }) });
});

const STOCK_CONFLICT = 'Stock changed while you were editing (for example, an order was placed). Nothing was changed. Reload the product and try again.';

/** Sets stock for one or more size/colour rows, only if they still hold the values the admin was looking at. */
export const setStock = asyncHandler(async (req, res) => {
  const { changes } = req.body;
  const doc = await Product.findById(req.params.id);
  if (!doc) throw ApiError.notFound('Product not found');
  const seen = new Set();
  for (const { size, color } of changes) {
    if (!doc.sizes.includes(size) || !doc.colors.some((c) => c.name === color)) throw ApiError.badRequest(`${size} / ${color} is not a size and colour of this product`);
    if (seen.has(`${size}|${color}`)) throw ApiError.badRequest(`${size} / ${color} is listed more than once`);
    seen.add(`${size}|${color}`);
  }
  for (const row of changes) await Product.addVariantIfMissing(doc._id, row);
  if (!(await Product.setStockIfUnchanged(doc._id, changes))) {
    const now = await Product.findById(doc._id);
    const stale = changes.filter((c) => now?.getStock(c.size, c.color) !== c.expectedStock);
    throw ApiError.conflict(STOCK_CONFLICT, stale.map((c) => ({ field: 'stock', message: `${c.size} / ${c.color} now has ${now?.getStock(c.size, c.color) ?? 0}`, size: c.size, color: c.color, current: now?.getStock(c.size, c.color) ?? 0 })));
  }
  res.json({ success: true, data: serializeProduct(await withCategory(doc._id), { admin: true }) });
});

export const remove = asyncHandler(async (req, res) => {
  const doc = await Product.findById(req.params.id);
  if (!doc) throw ApiError.notFound('Product not found');
  await Review.deleteMany({ product: doc._id });
  await doc.deleteOne();
  for (const url of doc.images) await deleteUploadIfUnused(url);
  res.json({ success: true, message: 'Product deleted' });
});
