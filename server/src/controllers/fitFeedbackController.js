import { createHmac } from 'node:crypto';
import { FitFeedback, FitMeasurement, GarmentProfile, Order, Product } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { config } from '../config/env.js';
import { normaliseMeasurements } from '../services/sizeRecommendationService.js';
import { chartForProduct, garmentSnapshot } from './sizeChartController.js';

/** Days that shared measurements are kept. Unset or invalid = measurements are NOT collected at all (the owner has to decide). */
export const retentionDays = () => {
  const n = Number(process.env.SIZE_FEEDBACK_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 30 && n <= 1825 ? n : null;
};

/** The buyer's own order: their account, or a guest order with the email used at checkout. Every other case is the same 404. */
async function ownOrder(req) {
  const { orderNumber, email } = req.body;
  const owners = [];
  if (req.user) owners.push({ user: req.user._id });
  if (email) owners.push({ user: null, 'customer.email': email.trim().toLowerCase() });
  const order = owners.length ? await Order.findOne({ orderNumber, $or: owners }).lean() : null;
  if (!order) throw ApiError.notFound('We could not find that order');
  if (order.status !== 'delivered') throw ApiError.conflict('Fit feedback opens once the order has been delivered');
  return order;
}

/** A product that comes in one size has no fit question to answer. */
async function sizedProducts(order) {
  const rows = await Product.find({ _id: { $in: order.items.map((i) => i.product) } }).select('sizes category gender').lean();
  return new Map(rows.filter((p) => p.sizes.length > 1).map((p) => [String(p._id), p]));
}

export const items = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const order = await ownOrder(req);
  const products = await sizedProducts(order);
  const answers = new Map((await FitFeedback.find({ order: order._id }).lean()).map((f) => [f.itemIndex, f]));
  const days = retentionDays();
  const out = [];
  for (const [index, line] of order.items.entries()) {
    const product = products.get(String(line.product));
    if (!product) continue;
    const chart = days ? await chartForProduct(product) : null;
    out.push({
      item: index, name: line.name, size: line.size, color: line.color ?? null,
      verdict: answers.get(index)?.verdict ?? null,
      // Only asked when they could be used: a retention period is set and the product has a chart.
      measurements: chart ? chart.measurements.map((m) => ({ key: m.key, instructions: m.instructions ?? '' })) : [],
    });
  }
  res.json({ success: true, data: { retentionDays: days, items: out } });
});

export const submit = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const order = await ownOrder(req);
  const { item, verdict, measurements, consent, lengthUnit = 'cm', weightUnit = 'kg' } = req.body;
  const line = order.items[item];
  const product = line && (await sizedProducts(order)).get(String(line.product));
  if (!product) throw ApiError.badRequest('That item cannot be rated', [{ field: 'item', message: 'Not a rateable item' }]);

  let shared = null;
  if (measurements && Object.keys(measurements).length) {
    const days = retentionDays();
    if (!days) throw ApiError.badRequest('Measurements are not being collected', [{ field: 'measurements', message: 'Not collected' }]);
    if (consent !== true) throw ApiError.badRequest('Tick the consent box to share your measurements, or leave them empty', [{ field: 'consent', message: 'Consent is required' }]);
    const chart = await chartForProduct(product);
    if (!chart) throw ApiError.badRequest('Measurements cannot be used for this item', [{ field: 'measurements', message: 'No size chart' }]);
    const wanted = new Set(chart.measurements.map((m) => m.key));
    const { values, errors } = normaliseMeasurements(Object.fromEntries(Object.entries(measurements).filter(([k]) => wanted.has(k))), { lengthUnit, weightUnit, chartUnit: chart.unit });
    if (errors) throw ApiError.badRequest(errors[0].message, errors);
    if (Object.keys(values).length) {
      const profile = await GarmentProfile.findOne({ product: product._id }).lean();
      shared = {
        values,
        snapshot: {
          unit: chart.unit,
          measurements: chart.measurements.map((m) => ({ key: m.key, required: Boolean(m.required) })),
          sizes: chart.sizes.filter((s) => product.sizes.some((p) => p.toLowerCase() === s.label.toLowerCase())).map((s) => ({ label: s.label, ranges: s.ranges })),
          garment: garmentSnapshot(profile, chart.unit),
        },
        consentAt: new Date(),
        expiresAt: new Date(Date.now() + days * 864e5),
      };
    }
  }

  let feedback;
  try {
    feedback = await FitFeedback.create({
      order: order._id, itemIndex: item, product: line.product, size: line.size, color: line.color ?? null, verdict,
      subjectHash: createHmac('sha256', config.jwtSecret).update(`fit:${order.customer.email}`).digest('hex'),
    });
  } catch (e) {
    if (e?.code === 11000) throw ApiError.conflict('You have already rated this item');
    throw e;
  }
  if (shared) {
    try { await FitMeasurement.create({ feedback: feedback._id, ...shared }); }
    catch (e) { await feedback.deleteOne(); throw e; } // all or nothing, so the buyer can simply try again
  }
  res.status(201).json({ success: true, data: { item, verdict, measurementsShared: Boolean(shared) } });
});

/** The buyer takes the answer back: it and any shared measurements are deleted. */
export const withdraw = asyncHandler(async (req, res) => {
  const order = await ownOrder(req);
  const feedback = await FitFeedback.findOne({ order: order._id, itemIndex: req.body.item });
  if (!feedback) throw ApiError.notFound('There is nothing to delete');
  await FitMeasurement.deleteOne({ feedback: feedback._id });
  await feedback.deleteOne();
  res.json({ success: true, data: { item: req.body.item } });
});
