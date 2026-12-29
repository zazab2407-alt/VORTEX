import { Product, Category, Review } from '../models/index.js';
import { variantKey } from '../models/Product.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isObjectId } from '../utils/objectId.js';
import { serializeProduct } from '../utils/serializers.js';
import { listProducts, productPopulate } from '../services/productService.js';
import { publicProductFilter } from '../services/visibility.js';
import { claimUploads, deleteUploadIfUnused } from '../services/imageService.js';
import { createProduct, writeWithCategory } from '../services/categoryVisibility.js';

const EDITABLE = ['name', 'description', 'sizeGuide', 'price', 'salePrice', 'images', 'category', 'gender', 'sizes', 'colors', 'variants', 'isFeatured', 'isActive'];
const pick = (src) => Object.fromEntries(EDITABLE.filter((k) => src[k] !== undefined).map((k) => [k, src[k]])); // never trust sold/rating/slug etc. from the client

const byKey = (key) => (isObjectId(key) ? { $or: [{ _id: key }, { slug: key.toLowerCase() }] } : { slug: String(key).toLowerCase() });
const findPublic = (key, visible) => Product.findOne({ $and: [byKey(key), visible] }).populate(productPopulate).lean();
const withCategory = (id) => Product.findById(id).populate(productPopulate);

async function assertCategory(id) {
  if (!(await Category.exists({ _id: id }))) throw ApiError.badRequest('That category does not exist', [{ field: 'category', message: 'That category does not exist' }]);
}

/** One zero-stock row per size (and per colour when the product has colours), so inventory can be edited straight away.
 *  A product without colours gets rows with `color: null`: no colour name is ever invented. */
const blankVariants = (sizes, colors) => (colors.length
  ? sizes.flatMap((size) => colors.map((c) => ({ size, color: c.name, stock: 0 })))
  : sizes.map((size) => ({ size, color: null, stock: 0 })));
/** The colour names a grid uses. A colourless product uses [null]: the stock rows' `color` is null, matched exactly. */
const colourNames = (colors) => (colors.length ? colors.map((c) => c.name) : [null]);
/** Used by every colour check: a colour is valid for a product only if the product has it (null = the product has no colours). */
const hasColour = (product, color) => (color == null ? product.colors.length === 0 : product.colors.some((c) => c.name === color));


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
  // Suggestions follow the same gender rule as every listing: a Men product is suggested only Men products, Women only Women, Unisex only
  // Unisex. Nothing of another gender is ever suggested, not even to fill a short list.
  const sameGender = { gender: base.gender };
  const sameCategory = await Product.find({ ...visible, ...sameGender, _id: { $ne: base._id }, category: baseCat }) // same public rules as every shopper list: active, not deleted, category not hidden
    .populate(productPopulate).sort({ sold: -1, _id: 1 }).limit(limit).lean();
  let items = sameCategory;
  if (items.length < limit) {
    const others = await Product.find({ ...visible, ...sameGender, _id: { $nin: [base._id, ...items.map((i) => i._id)] } }).populate(productPopulate).sort({ sold: -1, _id: 1 }).limit(limit - items.length).lean();
    items = [...items, ...others];
  }
  res.json({ success: true, data: items.map((p) => serializeProduct(p)) });
});

export const create = asyncHandler(async (req, res) => {
  const data = pick(req.body);
  await assertCategory(data.category);
  data.slug = await Product.generateUniqueSlug(data.name);
  data.colors = data.colors ?? []; // omitted = no colour options
  if (!data.variants) data.variants = blankVariants(data.sizes, data.colors);
  let created;
  try {
    created = await createProduct(data); // sets categoryHidden from the category, with the category touched in the same transaction
  } catch (err) {
    await discardNewUploads(data.images ?? []); // the images were uploaded for this product; nothing else references them
    throw err;
  }
  res.status(201).json({ success: true, data: serializeProduct(await withCategory(created._id), { admin: true }) });
});

/** Removes freshly uploaded images that no product uses. Images in `keep` are never touched. A cleanup failure is logged,
 *  not thrown: the caller is already reporting the real error. */
async function discardNewUploads(urls, keep = []) {
  for (const url of urls) {
    if (keep.includes(url)) continue;
    try {
      await deleteUploadIfUnused(url);
    } catch (err) {
      console.error(`[uploads] could not remove unused product image ${url}: ${err.message}`);
    }
  }
}

const DETAIL_FIELDS = ['name', 'description', 'sizeGuide', 'price', 'salePrice', 'images', 'category', 'gender', 'sizes', 'colors', 'isFeatured', 'isActive'];
const PRODUCT_CONFLICT = 'This product was changed by someone else while you were editing. Nothing was saved. Reload the product and apply your changes again.';
const REMOVE_WITH_STOCK = 'A size or colour that still has stock cannot be removed. Set its stock to 0 first (so nothing is lost silently), then remove it.';
const STOCK_CONFLICT = 'Stock changed while you were editing (for example, an order was placed). Nothing was changed. Reload the product and try again.';
const rowKey = (r) => variantKey(r.size, r.color);

// ---- MongoDB update-pipeline helpers. EVERY value that came from a user is wrapped in $literal, so text such as "$name" or
// "$$ROOT" is stored as text and never evaluated as an expression.
const lit = (v) => ({ $literal: v });
const sameRow = (rowVar, size, color) => ({ $and: [{ $eq: [`$$${rowVar}.size`, lit(size)] }, { $eq: [`$$${rowVar}.color`, lit(color)] }] });

/**
 * The single write behind a product edit. It is ONE update-pipeline operation, so MongoDB applies all of it or none of it, against
 * the document as it is at that very moment:
 *   - the detail fields are set and `revision` goes up by one;
 *   - when sizes/colours changed, the stock rows that still exist are KEPT with their current stock (a sale that landed a
 *     millisecond ago is not lost) and only the missing combinations are added at 0;
 *   - any `stockChanges` are applied to the rows in the same write.
 */
function editPipeline({ set, grid, stockChanges }) {
  const first = Object.fromEntries(Object.entries(set).map(([k, v]) => [k, lit(v)]));
  first.revision = { $add: [{ $ifNull: ['$revision', 0] }, 1] };
  first.updatedAt = '$$NOW';
  if (grid) {
    const current = { $ifNull: ['$variants', []] };
    const kept = { $filter: { input: current, as: 'v', cond: { $and: [{ $in: ['$$v.size', lit(grid.sizes)] }, { $in: ['$$v.color', lit(grid.colors)] }] } } };
    const missing = { $filter: { input: lit(grid.rows), as: 'g', cond: { $not: [{ $anyElementTrue: { $map: { input: current, as: 'v', in: { $and: [{ $eq: ['$$v.size', '$$g.size'] }, { $eq: ['$$v.color', '$$g.color'] }] } } } }] } } };
    first.variants = { $concatArrays: [kept, missing] };
  }
  const stages = [{ $set: first }];
  if (stockChanges.length) {
    const apply = stockChanges.reduceRight((otherwise, c) => ({ $cond: [sameRow('v', c.size, c.color), { $mergeObjects: ['$$v', { stock: lit(c.stock) }] }, otherwise] }), '$$v');
    stages.push({ $set: { variants: { $map: { input: '$variants', as: 'v', in: apply } } } });
  }
  return stages;
}

/** The conditions that must STILL be true at write time, checked in the same atomic operation as the write itself. */
function editFilter({ id, expectedRevision, removedRows, stockChanges }) {
  const filter = { _id: id };
  if (expectedRevision !== undefined) filter.revision = expectedRevision === 0 ? { $in: [0, null] } : expectedRevision; // 0 also matches products created before revisions existed
  const and = [];
  if (removedRows.length) and.push({ variants: { $not: { $elemMatch: { $or: removedRows.map((r) => ({ size: r.size, color: r.color, stock: { $gt: 0 } })) } } } });
  for (const c of stockChanges) {
    const same = { variants: { $elemMatch: { size: c.size, color: c.color, stock: c.expectedStock } } };
    const absentAndExpectedZero = c.expectedStock === 0 ? [{ variants: { $not: { $elemMatch: { size: c.size, color: c.color } } } }] : [];
    and.push({ $or: [same, ...absentAndExpectedZero] });
  }
  if (and.length) filter.$and = and;
  return filter;
}

/**
 * Edits product details and, optionally, stock, as ONE atomic operation.
 *   expectedRevision  the `revision` the form was loaded with. If someone else saved details since, nothing is written (409).
 *   stockChanges      [{ size, color, stock, expectedStock }]: each row must still hold `expectedStock`, or nothing is written (409).
 * Stock is never written from the form's copy of the grid: only through stockChanges, which are guarded row by row.
 * A size or colour that still holds stock cannot be removed (409): set its stock to 0 first, so nothing disappears silently.
 */
const editProduct = async (req, res) => {
  const doc = await Product.findById(req.params.id);
  if (!doc) throw ApiError.notFound('Product not found');
  const data = pick(req.body);
  if (data.variants) throw ApiError.badRequest('Stock cannot be changed here. Use the stock update instead.', [{ field: 'variants', message: 'Use PATCH /products/:id/stock to change stock' }]);
  if (data.category) await assertCategory(data.category);
  const { expectedRevision } = req.body;
  const stockChanges = req.body.stockChanges ?? [];
  for (const c of stockChanges) {
    // A colourless product's rows have colour null. An absent colour means exactly that: it is normalised here, never left undefined
    // (an undefined value would silently drop out of a database filter and match a different row).
    c.color = c.color ?? null;
    if ([c.size, c.stock, c.expectedStock].some((v) => v === undefined || v === null || v === '')) throw ApiError.badRequest('Each stock change needs size, stock and expectedStock');
  }

  const oldImages = [...doc.images];
  const oldCategory = String(doc.category);
  const oldRows = doc.variants.map((v) => ({ size: v.size, color: v.color ?? null, stock: v.stock }));
  doc.set(data);
  const reshapes = Boolean(data.sizes || data.colors);
  let grid = null; let removedRows = [];
  if (reshapes) {
    const rows = blankVariants(doc.sizes, doc.colors);
    const wanted = new Set(rows.map(rowKey));
    removedRows = oldRows.filter((v) => !wanted.has(rowKey(v)));
    grid = { rows, sizes: [...doc.sizes], colors: colourNames(doc.colors) };
    // Stock on a removed row (including turning colours on or off) is refused here, and again atomically in editFilter.
    const stocked = removedRows.filter((v) => v.stock > 0);
    if (stocked.length) throw ApiError.conflict(REMOVE_WITH_STOCK, stocked.map((v) => ({ field: 'variants', message: `${v.size}${v.color ? ` / ${v.color}` : ''} still has ${v.stock} in stock`, size: v.size, color: v.color, current: v.stock })));
    doc.variants = oldRows.filter((v) => wanted.has(rowKey(v))); // so the model's own validation sees rows that match the new sizes and colours
  }
  const rowsAfter = new Set((reshapes ? grid.rows : oldRows).map(rowKey));
  for (const c of stockChanges) {
    if (!rowsAfter.has(rowKey(c)) && !(doc.sizes.includes(c.size) && hasColour(doc, c.color))) throw ApiError.badRequest(`${c.size}${c.color ? ` / ${c.color}` : ''} is not a size${c.color ? ' and colour' : ''} of this product`);
  }
  if (new Set(stockChanges.map(rowKey)).size !== stockChanges.length) throw ApiError.badRequest('A size and colour is listed more than once in stockChanges');

  await doc.validate(); // the model's own rules (price pair, sizes, colours, images...), without writing anything
  const obj = doc.toObject();
  const set = Object.fromEntries(DETAIL_FIELDS.filter((k) => data[k] !== undefined).map((k) => [k, obj[k]]));
  if (data.price !== undefined || data.salePrice !== undefined) set.effectivePrice = obj.effectivePrice;
  if (data.isActive === true) set.deletedAt = null; // reactivating a soft-deleted product brings it back completely, in the same atomic write

  if (!Object.keys(set).length && !stockChanges.length) { // nothing to change
    return res.json({ success: true, data: serializeProduct(await withCategory(doc._id), { admin: true }) });
  }
  // Moving a product to ANOTHER category also decides its categoryHidden flag from the destination, with that category touched in the same
  // transaction, so a hide of the destination and this move cannot interleave. Any other edit leaves the flag alone (the category did not change).
  // A picture that is being removed cannot be attached: refusing here rolls back this whole edit (same transaction, or none on standalone).
  const writeEdit = async (extra, session) => {
    if (set.images !== undefined) await claimUploads(session, set.images);
    return Product.findOneAndUpdate(
      editFilter({ id: doc._id, expectedRevision, removedRows, stockChanges }),
      editPipeline({ set: { ...set, ...extra }, grid, stockChanges }),
      // updatePipeline: Mongoose 9 refuses pipeline updates unless asked. This is the ONE intentional pipeline write (see editPipeline); every
      // user value in it is wrapped in $literal, so the opt-in here cannot turn request text into an expression.
      { returnDocument: 'after', updatePipeline: true, ...(session && { session }) }
    );
  };
  const updated = set.category !== undefined && String(set.category) !== oldCategory
    ? await writeWithCategory(set.category, (hidden, session) => writeEdit({ categoryHidden: hidden }, session))
    : await writeEdit({});
  if (!updated) { // the guards failed: say exactly which one, from the current state
    const now = await Product.findById(doc._id);
    if (!now) throw ApiError.notFound('Product not found');
    if (expectedRevision !== undefined && (now.revision ?? 0) !== expectedRevision) throw ApiError.conflict(PRODUCT_CONFLICT, [{ field: 'revision', message: 'Changed by someone else', current: now.revision ?? 0 }]);
    const stocked = removedRows.filter((r) => now.getStock(r.size, r.color) > 0);
    if (stocked.length) throw ApiError.conflict(REMOVE_WITH_STOCK, stocked.map((r) => ({ field: 'variants', message: `${r.size} / ${r.color} now has ${now.getStock(r.size, r.color)} in stock`, size: r.size, color: r.color, current: now.getStock(r.size, r.color) })));
    const stale = stockChanges.filter((c) => now.getStock(c.size, c.color) !== c.expectedStock);
    throw ApiError.conflict(STOCK_CONFLICT, stale.map((c) => ({ field: 'stock', message: `${c.size} / ${c.color} now has ${now.getStock(c.size, c.color)}`, size: c.size, color: c.color, current: now.getStock(c.size, c.color) })));
  }
  if (data.images) for (const url of oldImages.filter((u) => !data.images.includes(u))) await deleteUploadIfUnused(url);
  res.json({ success: true, data: serializeProduct(await withCategory(updated._id), { admin: true }) });
};

/**
 * PATCH /products/:id. If the edit fails for a SERVER reason, images that were uploaded for it and that no product uses are
 * removed, so a failed save leaves no orphan files. A 409 is not cleaned up: the admin still has those images in the open form
 * and is about to retry. An image that another product (or the saved state of this one) still references is never deleted.
 */
export const update = asyncHandler(async (req, res) => {
  try {
    await editProduct(req, res);
  } catch (err) {
    if (err?.status !== 409) {
      const incoming = Array.isArray(req.body?.images) ? req.body.images.filter((u) => typeof u === 'string') : [];
      const current = await Product.findById(req.params.id).select('images').lean().catch(() => null);
      const saved = new Set(current?.images ?? []);
      for (const url of incoming.filter((u) => !saved.has(u))) await deleteUploadIfUnused(url);
    }
    throw err;
  }
});


/** Sets stock for one or more size/colour rows, only if they still hold the values the admin was looking at. */
export const setStock = asyncHandler(async (req, res) => {
  const { changes } = req.body;
  const doc = await Product.findById(req.params.id);
  if (!doc) throw ApiError.notFound('Product not found');
  const seen = new Set();
  for (const c of changes) {
    c.color = c.color ?? null; // colourless product: the row's colour is null, matched exactly (see editProduct)
    const { size, color } = c;
    if (!doc.sizes.includes(size) || !hasColour(doc, color)) throw ApiError.badRequest(`${size}${color ? ` / ${color}` : ''} is not a size${color ? ' and colour' : ''} of this product`);
    if (seen.has(variantKey(size, color))) throw ApiError.badRequest(`${size}${color ? ` / ${color}` : ''} is listed more than once`);
    seen.add(variantKey(size, color));
  }
  for (const row of changes) await Product.addVariantIfMissing(doc._id, row);
  if (!(await Product.setStockIfUnchanged(doc._id, changes))) {
    const now = await Product.findById(doc._id);
    const stale = changes.filter((c) => now?.getStock(c.size, c.color) !== c.expectedStock);
    throw ApiError.conflict(STOCK_CONFLICT, stale.map((c) => ({ field: 'stock', message: `${c.size}${c.color ? ` / ${c.color}` : ''} now has ${now?.getStock(c.size, c.color) ?? 0}`, size: c.size, color: c.color, current: now?.getStock(c.size, c.color) ?? 0 })));
  }
  res.json({ success: true, data: serializeProduct(await withCategory(doc._id), { admin: true }) });
});


export const remove = asyncHandler(async (req, res) => {
  // Soft delete. The product, its reviews, its uploaded images and every order that references it are all KEPT, so order
  // history stays intact. The product simply stops being sold and disappears from every public list.
  const doc = await Product.findById(req.params.id).select('_id deletedAt');
  if (!doc || doc.deletedAt) throw ApiError.notFound('Product not found');
  const result = await Product.updateOne({ _id: doc._id, deletedAt: null }, { $set: { isActive: false, deletedAt: new Date() } });
  if (result.matchedCount !== 1) throw ApiError.notFound('Product not found'); // another request deleted it first
  res.json({ success: true, message: 'Product deleted' });
});
