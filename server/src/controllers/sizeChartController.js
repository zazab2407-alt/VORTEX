import { Category, Product, SizeChart } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isObjectId } from '../utils/objectId.js';
import { publicProductFilter } from '../services/visibility.js';
import { normaliseMeasurements, recommendSize } from '../services/sizeRecommendationService.js';

const norm = (s) => String(s).trim().toLowerCase();
const EDITABLE = ['name', 'target', 'category', 'products', 'brand', 'sizeSystem', 'unit', 'measurements', 'sizes', 'fitNotes', 'fits', 'isActive'];

export function serializeSizeChart(doc) {
  const c = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(c._id), name: c.name, target: c.target, category: c.category ? String(c.category) : null,
    products: (c.products ?? []).map(String), brand: c.brand ?? '', sizeSystem: c.sizeSystem ?? '', unit: c.unit,
    measurements: c.measurements.map((m) => ({ key: m.key, required: Boolean(m.required), instructions: m.instructions ?? '' })),
    sizes: c.sizes.map((s) => ({ label: s.label, ranges: s.ranges })), fitNotes: c.fitNotes ?? '', fits: c.fits, isActive: Boolean(c.isActive),
    createdAt: new Date(c.createdAt).toISOString(), updatedAt: new Date(c.updatedAt).toISOString(),
  };
}

// ---------------------------------------------------------------- public

/** A product a shopper can see, by id or slug. Hidden, inactive and deleted products answer 404. */
async function visibleProduct(key) {
  const byKey = isObjectId(key) ? { $or: [{ _id: key }, { slug: String(key).toLowerCase() }] } : { slug: String(key).toLowerCase() };
  const product = await Product.findOne({ $and: [byKey, await publicProductFilter()] }).select('sizes colors variants category gender').lean();
  if (!product) throw ApiError.notFound('Product not found');
  return product;
}

const covers = (chart, product) => {
  const offered = new Set(product.sizes.map(norm));
  return chart.sizes.some((s) => offered.has(norm(s.label)));
};

/** The product's own chart, else its category's chart for the same target, else the category's unisex chart. */
export async function chartForProduct(product) {
  const own = await SizeChart.findOne({ isActive: true, products: product._id }).lean();
  if (own) return covers(own, product) ? own : null;
  const rows = await SizeChart.find({ isActive: true, category: product.category, target: { $in: [product.gender, 'unisex'] } }).lean();
  const match = rows.find((c) => c.target === product.gender) ?? rows[0];
  return match && covers(match, product) ? match : null;
}

export const forProduct = asyncHandler(async (req, res) => {
  const product = await visibleProduct(req.params.idOrSlug);
  if (product.sizes.length < 2) return res.json({ success: true, data: { available: false, reason: 'one_size' } });
  const chart = await chartForProduct(product);
  if (!chart) return res.json({ success: true, data: { available: false, reason: 'no_chart' } });
  const offered = new Set(product.sizes.map(norm));
  const { name, brand, sizeSystem, unit, measurements, sizes, fitNotes, fits } = serializeSizeChart(chart);
  // Only what a shopper needs: no ids, links to other products or status.
  res.json({ success: true, data: { available: true, chart: { name, brand, sizeSystem, unit, measurements, sizes: sizes.filter((s) => offered.has(norm(s.label))), fitNotes, fits } } });
});

/** Nothing about the request is stored or logged. Availability is read from the database, and only as yes/no. */
export const recommend = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { productId, color = null, fit = 'regular', lengthUnit, weightUnit = 'kg', measurements } = req.body;
  const product = await visibleProduct(productId);
  const chart = product.sizes.length > 1 ? await chartForProduct(product) : null;
  if (!chart) throw ApiError.notFound('A size recommendation is not available for this product');
  if (color !== null && !product.colors.some((c) => c.name === color)) throw ApiError.badRequest('That colour is not sold for this product', [{ field: 'color', message: 'Unknown colour' }]);
  if (!chart.fits.includes(fit)) throw ApiError.badRequest('That fit is not offered for this product', [{ field: 'fit', message: 'Fit not offered' }]);
  const { values, errors } = normaliseMeasurements(measurements, { lengthUnit, weightUnit, chartUnit: chart.unit });
  if (errors) throw ApiError.badRequest(errors[0].message, errors);
  const isAvailable = (size) => product.variants.some((v) => v.size === size && v.stock > 0 && (color === null || v.color === color));
  const result = recommendSize({ chart, values, fit, offeredSizes: product.sizes, isAvailable });
  res.json({ success: true, data: { ...result, fitNotes: chart.fitNotes ?? '' } });
});

// ---------------------------------------------------------------- admin

const fieldError = (field, message) => ApiError.badRequest(message, [{ field, message }]);
const find = async (id) => { const c = await SizeChart.findById(id); if (!c) throw ApiError.notFound('Size chart not found'); return c; };

/** Refuses links that would be broken or ambiguous, with a message the admin can act on. */
async function assertLinks(chart) {
  if (chart.category && !(await Category.exists({ _id: chart.category }))) throw fieldError('category', 'That category does not exist');
  if (chart.products.length) {
    const found = await Product.find({ _id: { $in: chart.products }, deletedAt: null }).select('name sizes').lean();
    if (found.length !== chart.products.length) throw fieldError('products', 'One of the linked products does not exist');
    const bad = found.find((p) => !covers(chart, p));
    if (bad) throw fieldError('products', `"${bad.name}" is not sold in any size of this chart`);
    const taken = await SizeChart.findOne({ _id: { $ne: chart._id }, products: { $in: chart.products } }).select('name').lean();
    if (taken) throw fieldError('products', `One of these products already uses the chart "${taken.name}". Remove it there first.`);
  }
  if (chart.isActive && chart.category) {
    const clash = await SizeChart.findOne({ _id: { $ne: chart._id }, category: chart.category, target: chart.target, isActive: true }).select('name').lean();
    if (clash) throw fieldError('category', `"${clash.name}" is already the active ${chart.target} chart of this category`);
  }
}

const pick = (src) => Object.fromEntries(EDITABLE.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]));
const unique = (ids) => [...new Set(ids.map(String))];

export const adminList = asyncHandler(async (_req, res) => {
  const rows = await SizeChart.find().sort({ name: 1 }).limit(500).lean();
  res.json({ success: true, data: rows.map(serializeSizeChart) });
});

export const adminGet = asyncHandler(async (req, res) => res.json({ success: true, data: serializeSizeChart(await find(req.params.id)) }));

async function save(chart, res, status) {
  await chart.validate();
  await assertLinks(chart);
  await chart.save();
  res.status(status).json({ success: true, data: serializeSizeChart(chart) });
}

export const adminCreate = asyncHandler(async (req, res) => {
  const data = pick(req.body);
  if (data.products) data.products = unique(data.products);
  await save(new SizeChart(data), res, 201);
});

export const adminUpdate = asyncHandler(async (req, res) => {
  const chart = await find(req.params.id);
  const data = pick(req.body);
  if (data.products) data.products = unique(data.products);
  chart.set(data);
  await save(chart, res, 200);
});

export const adminDelete = asyncHandler(async (req, res) => {
  const chart = await find(req.params.id);
  if (chart.products.length || chart.category) throw ApiError.conflict('This chart is linked to products or a category. Remove the links first, or switch the chart off instead.');
  await chart.deleteOne();
  res.json({ success: true, data: { id: String(chart._id) } });
});
