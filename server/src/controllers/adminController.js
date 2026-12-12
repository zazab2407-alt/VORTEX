import { Category, Order, Product, User } from '../models/index.js';
import { derivePaymentState, nextStatuses } from '../models/Order.js';
import { escapeRegex } from '../utils/productQuery.js';
import { changeStatus } from '../services/orderService.js';
import { recordCollection, recordRefund } from '../services/paymentService.js';
import { serializeOrder } from '../utils/serializers.js';
import { parsePaging, pageMeta } from '../utils/productQuery.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { serializeCategory, serializeOrderSummary, serializeProduct } from '../utils/serializers.js';
import { listProducts, productPopulate } from '../services/productService.js';
import { deleteUploadIfUnused, saveProductImage } from '../services/imageService.js';
import { UPLOAD_IMAGE } from '../validators/imageUrl.js';

export const LOW_STOCK_THRESHOLD = 5;

const money2 = (n) => Math.round((n ?? 0) * 100) / 100;
const sumOf = (field) => ({ $group: { _id: null, orders: { $sum: 1 }, amount: { $sum: field } } });

/**
 * Money figures for the dashboard, from the payment ledger and never from order status:
 *  - revenue: cash really collected, minus refunds (orders with a recorded collection only);
 *  - pendingCod: cash still owed on live COD orders, INCLUDING delivered ones nobody has recorded a payment for;
 *  - legacyUnverified: orders an old rule marked "paid" automatically on delivery. No collection was ever recorded, so they
 *    are shown on their own line and are NOT counted as revenue.
 */
function paymentTotalsPipeline() {
  const live = { status: { $ne: 'cancelled' } };
  const noCollection = { paymentLedger: { $not: { $elemMatch: { kind: 'collection' } } } };
  return [{ $facet: {
    collected: [{ $match: { amountCollected: { $gt: 0 } } }, { $group: { _id: null, collected: { $sum: '$amountCollected' }, refunded: { $sum: '$amountRefunded' } } }],
    pendingCod: [{ $match: { ...live, ...noCollection, paymentMethod: 'cod', paymentStatus: { $ne: 'paid' } } }, sumOf('$total')],
    legacyUnverified: [{ $match: { ...live, ...noCollection, paymentStatus: 'paid' } }, sumOf('$total')],
  } }];
}

function revenueTotals(r = {}) {
  const c = r.collected?.[0]; const p = r.pendingCod?.[0]; const l = r.legacyUnverified?.[0];
  return {
    revenue: money2((c?.collected ?? 0) - (c?.refunded ?? 0)),
    pendingCod: { orders: p?.orders ?? 0, amount: money2(p?.amount) },
    legacyUnverified: { orders: l?.orders ?? 0, amount: money2(l?.amount) },
  };
}

export const stats = asyncHandler(async (_req, res) => {
  const lowStockRows = (extra) => [{ $match: { isActive: true, deletedAt: null } }, { $unwind: '$variants' }, { $match: { 'variants.stock': { $lte: LOW_STOCK_THRESHOLD } } }, ...extra];
  const [orders, revenue, products, customers, recent, best, pending, lowStock, lowStockCount] = await Promise.all([
    Order.countDocuments(),
    Order.aggregate(paymentTotalsPipeline()),
    Product.countDocuments({ deletedAt: null }), // deleted products are not part of the catalogue any more
    User.countDocuments({ role: 'customer', isActive: true }), // demo reviewers are inactive, so they are not counted
    Order.find().sort({ createdAt: -1 }).limit(5).lean(),
    Product.find({ sold: { $gt: 0 } }).sort({ sold: -1, _id: 1 }).limit(5).select('name slug sold price salePrice images').lean(),
    Order.countDocuments({ status: 'pending' }),
    Product.aggregate(lowStockRows([{ $sort: { 'variants.stock': 1, name: 1 } }, { $limit: 10 }, { $project: { name: 1, slug: 1, size: '$variants.size', color: '$variants.color', stock: '$variants.stock' } }])),
    Product.aggregate(lowStockRows([{ $count: 'n' }])),
  ]);
  res.json({
    success: true,
    data: {
      totals: { orders, ...revenueTotals(revenue[0]), products, customers, pendingOrders: pending },
      lowStock: { threshold: LOW_STOCK_THRESHOLD, total: lowStockCount[0]?.n ?? 0, items: lowStock.map((r) => ({ id: String(r._id), name: r.name, slug: r.slug, size: r.size, color: r.color, stock: r.stock })) },
      recentOrders: recent.map(serializeOrderSummary),
      bestSellers: best.map((p) => ({ id: String(p._id), name: p.name, slug: p.slug, sold: p.sold, price: p.salePrice ?? p.price, image: p.images[0] })),
    },
  });
});

/** Same filters as the shop, but includes hidden (inactive) products. */
export const listAllProducts = asyncHandler(async (req, res) => {
  const { items, meta } = await listProducts(req.query, { includeInactive: true });
  res.json({ success: true, data: items.map((p) => serializeProduct(p, { admin: true })), meta });
});

export const getAnyProduct = asyncHandler(async (req, res) => {
  const p = await Product.findById(req.params.id).populate(productPopulate).lean();
  if (!p) throw ApiError.notFound('Product not found');
  res.json({ success: true, data: serializeProduct(p, { admin: true }) });
});

export const listAllCategories = asyncHandler(async (_req, res) => {
  const [cats, rows] = await Promise.all([Category.find().sort({ name: 1 }).lean(), Product.aggregate([{ $group: { _id: '$category', n: { $sum: 1 } } }])]);
  const counts = new Map(rows.map((r) => [String(r._id), r.n]));
  res.json({ success: true, data: cats.map((c) => serializeCategory(c, counts.get(String(c._id)) ?? 0)) });
});

export const uploadImage = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Choose an image to upload (form field "image")');
  res.status(201).json({ success: true, data: await saveProductImage(req.file.buffer) });
});

/**
 * Removes an uploaded image that nothing uses (for example one uploaded in a product form that was then cancelled).
 * Only files this server made (/uploads/products/<32 hex>.webp) are accepted, and a file that ANY product or category still
 * references is never deleted: `deleted: false, inUse: true` tells the caller to leave it alone.
 */
export const discardUpload = asyncHandler(async (req, res) => {
  const url = req.body?.url;
  if (typeof url !== 'string' || !UPLOAD_IMAGE.test(url)) throw ApiError.badRequest('That is not an uploaded image', [{ field: 'url', message: 'Must be an /uploads/ image' }]);
  const inUse = Boolean(await Product.exists({ images: url }) || await Category.exists({ image: url }));
  if (!inUse) await deleteUploadIfUnused(url);
  res.json({ success: true, data: { deleted: !inUse, inUse } });
});

/** Orders list: search by order number / customer name, email or phone, filter by status and date range (UTC days). */
export const listOrders = asyncHandler(async (req, res) => {
  const { q, status, from, to, sort } = req.query;
  const paging = parsePaging(req.query);
  const filter = {};
  if (status) filter.status = status;
  if (from || to) filter.createdAt = { ...(from && { $gte: new Date(`${from}T00:00:00.000Z`) }), ...(to && { $lte: new Date(`${to}T23:59:59.999Z`) }) };
  const term = typeof q === 'string' ? q.trim() : '';
  if (term) {
    const rx = new RegExp(escapeRegex(term), 'i');
    filter.$or = [{ orderNumber: rx }, { 'customer.fullName': rx }, { 'customer.email': rx }, { 'customer.phone': rx }];
  }
  const [rows, total] = await Promise.all([
    Order.find(filter).sort(sort === 'oldest' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit).lean(),
    Order.countDocuments(filter),
  ]);
  res.json({ success: true, data: rows.map(serializeOrderRow), meta: pageMeta(paging, total) });
});

const serializeOrderRow = (o) => ({
  id: String(o._id), orderNumber: o.orderNumber, status: o.status, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus, paymentState: derivePaymentState(o), total: o.total,
  itemCount: o.items.reduce((s, i) => s + i.quantity, 0), createdAt: new Date(o.createdAt).toISOString(),
  customer: { fullName: o.customer.fullName, email: o.customer.email, phone: o.customer.phone }, city: o.shippingAddress.city, isGuest: !o.user,
});

/** Admin view of one order: full detail, the payment ledger with who recorded each entry, and the next allowed steps. */
async function adminOrderView(id) {
  const order = await Order.findById(id).populate('statusHistory.by', 'name').populate('paymentLedger.by', 'name').lean();
  if (!order) throw ApiError.notFound('Order not found');
  return { ...serializeOrder(order, { admin: true }), nextStatuses: nextStatuses(order.status) };
}

export const getOrder = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminOrderView(req.params.id) });
});

export const updateOrderStatus = asyncHandler(async (req, res) => {
  await changeStatus(req.params.id, req.body.status, { by: req.user._id, note: req.body.note });
  res.json({ success: true, data: await adminOrderView(req.params.id) });
});

/** Records the cash collected for a delivered COD order. Admin-only (route guard); the full payable total only. */
export const collectPayment = asyncHandler(async (req, res) => {
  const { duplicate } = await recordCollection(req.params.id, { amount: req.body.amount, idempotencyKey: req.body.idempotencyKey, by: req.user._id });
  res.status(duplicate ? 200 : 201).json({ success: true, duplicate, data: await adminOrderView(req.params.id) });
});

/** Refunds part or all of the collected cash, with a required reason. Admin-only (route guard). */
export const refundPayment = asyncHandler(async (req, res) => {
  const { duplicate } = await recordRefund(req.params.id, { amount: req.body.amount, reason: req.body.reason, idempotencyKey: req.body.idempotencyKey, by: req.user._id });
  res.status(duplicate ? 200 : 201).json({ success: true, duplicate, data: await adminOrderView(req.params.id) });
});
