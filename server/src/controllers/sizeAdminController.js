/** Admin side of Size Finder learning: garment data, feedback review, real statistics and model versions. */
import { FitFeedback, FitMeasurement, GarmentProfile, Product, SizeModelVersion, SizeStat } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { GATE, trainAndEvaluate } from '../services/fitModel.js';
import { retentionDays } from './fitFeedbackController.js';

const MAX_SAMPLES = 20000;
/** PROVISIONAL thresholds for flagging a product, not approved by the store owner. */
export const WEAK = { minRequests: 20, weakShare: 0.3, minFeedback: 10, goodShare: 0.6 };
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

// ---------------------------------------------------------------- garment data

const serializeProfile = (p) => ({ productId: String(p.product), cut: p.cut ?? null, stretch: p.stretch ?? null, fabric: p.fabric ?? '', unit: p.unit, sizes: p.sizes.map((s) => ({ label: s.label, measurements: s.measurements })), source: p.source });

async function findProduct(id) {
  const product = await Product.findOne({ _id: id, deletedAt: null }).select('name sizes').lean();
  if (!product) throw ApiError.notFound('Product not found');
  return product;
}

export const getProfile = asyncHandler(async (req, res) => {
  await findProduct(req.params.id);
  const profile = await GarmentProfile.findOne({ product: req.params.id }).lean();
  ok(res, profile ? serializeProfile(profile) : null);
});

export const saveProfile = asyncHandler(async (req, res) => {
  const product = await findProduct(req.params.id);
  const { cut = null, stretch = null, fabric = '', unit, sizes = [], source } = req.body;
  const offered = new Set(product.sizes.map((s) => s.toLowerCase()));
  const unknown = sizes.find((s) => !offered.has(String(s.label).trim().toLowerCase()));
  if (unknown) throw ApiError.badRequest(`"${product.name}" is not sold in size ${unknown.label}`, [{ field: 'sizes', message: 'Unknown size' }]);
  const profile = (await GarmentProfile.findOne({ product: product._id })) ?? new GarmentProfile({ product: product._id });
  profile.set({ cut: cut || null, stretch: stretch || null, fabric, unit, sizes, source, updatedBy: req.user._id });
  profile.markModified('sizes');
  await profile.save();
  ok(res, serializeProfile(profile));
});

export const deleteProfile = asyncHandler(async (req, res) => {
  await GarmentProfile.deleteOne({ product: req.params.id });
  ok(res, { productId: req.params.id });
});

// ---------------------------------------------------------------- feedback review

const PER_PAGE = 20;
export const listFeedback = asyncHandler(async (req, res) => {
  const filter = req.query.status ? { reviewStatus: req.query.status } : {};
  const page = Number(req.query.page) || 1;
  const [rows, total] = await Promise.all([
    FitFeedback.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PER_PAGE).limit(PER_PAGE).populate('product', 'name').lean(),
    FitFeedback.countDocuments(filter),
  ]);
  const shared = new Set((await FitMeasurement.find({ feedback: { $in: rows.map((r) => r._id) } }).select('feedback').lean()).map((m) => String(m.feedback)));
  // The reviewer sees that measurements exist, not their values.
  ok(res, { total, page, perPage: PER_PAGE, rows: rows.map((r) => ({ id: String(r._id), product: r.product?.name ?? 'Deleted product', size: r.size, color: r.color, verdict: r.verdict, reviewStatus: r.reviewStatus, hasMeasurements: shared.has(String(r._id)), createdAt: r.createdAt })) });
});

export const reviewFeedback = asyncHandler(async (req, res) => {
  const row = await FitFeedback.findByIdAndUpdate(req.params.id, { reviewStatus: req.body.reviewStatus, reviewedBy: req.user._id, reviewedAt: new Date() }, { new: true });
  if (!row) throw ApiError.notFound('Feedback not found');
  ok(res, { id: String(row._id), reviewStatus: row.reviewStatus });
});

// ---------------------------------------------------------------- dataset

/** Approved answers that still have consented, unexpired measurements. */
export async function loadSamples() {
  const approved = await FitFeedback.find({ reviewStatus: 'approved' }).sort({ createdAt: -1 }).limit(MAX_SAMPLES).select('verdict size subjectHash product').lean();
  const measured = await FitMeasurement.find({ feedback: { $in: approved.map((f) => f._id) }, expiresAt: { $gt: new Date() } }).lean();
  const byFeedback = new Map(measured.map((m) => [String(m.feedback), m]));
  return approved.flatMap((f) => {
    const m = byFeedback.get(String(f._id));
    return m ? [{ subject: f.subjectHash, verdict: f.verdict, size: f.size, product: String(f.product), values: m.values, snapshot: m.snapshot }] : [];
  });
}

/** For offline analysis: no order, customer or subject identifiers. */
export const exportDataset = asyncHandler(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const samples = await loadSamples();
  ok(res, { exportedAt: new Date().toISOString(), samples: samples.map(({ subject: _private, ...rest }) => rest) });
});

// ---------------------------------------------------------------- statistics (real records only)

export const insights = asyncHandler(async (_req, res) => {
  const [stats, feedback, samples, published] = await Promise.all([
    SizeStat.aggregate([{ $group: { _id: { product: '$product', status: '$status', confidence: '$confidence', method: '$method' }, count: { $sum: '$count' } } }]),
    FitFeedback.aggregate([{ $match: { reviewStatus: { $ne: 'rejected' } } }, { $group: { _id: { product: '$product', verdict: '$verdict', status: '$reviewStatus' }, count: { $sum: 1 } } }]),
    loadSamples(),
    SizeModelVersion.findOne({ status: 'published' }).select('version').lean(),
  ]);
  const products = new Map();
  const of = (id) => {
    const key = String(id);
    if (!products.has(key)) products.set(key, { productId: key, requests: 0, weakAnswers: 0, small: 0, good: 0, large: 0 });
    return products.get(key);
  };
  const byMethod = {};
  let pending = 0;
  for (const s of stats) {
    const p = of(s._id.product);
    p.requests += s.count;
    if (s._id.status !== 'recommended' || s._id.confidence === 'low') p.weakAnswers += s.count;
    byMethod[s._id.method] = (byMethod[s._id.method] ?? 0) + s.count;
  }
  for (const f of feedback) {
    of(f._id.product)[f._id.verdict] += f.count;
    if (f._id.status === 'pending') pending += f.count;
  }
  const names = new Map((await Product.find({ _id: { $in: [...products.keys()] } }).select('name').lean()).map((p) => [String(p._id), p.name]));
  const rows = [...products.values()].map((p) => {
    const answers = p.small + p.good + p.large;
    return {
      ...p, name: names.get(p.productId) ?? 'Deleted product',
      weak: (p.requests >= WEAK.minRequests && p.weakAnswers / p.requests > WEAK.weakShare) || (answers >= WEAK.minFeedback && p.good / answers < WEAK.goodShare),
    };
  }).sort((a, b) => Number(b.weak) - Number(a.weak) || b.requests - a.requests);
  const perfect = samples.filter((s) => s.verdict === 'good').length;
  ok(res, {
    products: rows, requestsByMethod: byMethod, pendingFeedback: pending, usableSamples: samples.length, perfectFitSamples: perfect,
    publishedVersion: published?.version ?? null, retentionDays: retentionDays(), thresholds: { weak: WEAK, gate: GATE },
  });
});

// ---------------------------------------------------------------- model versions

const serializeVersion = (v) => ({ id: String(v._id), version: v.version, status: v.status, counts: v.counts, metrics: v.metrics, gate: { passed: v.gate.passed, reasons: v.gate.reasons }, createdAt: v.createdAt, publishedAt: v.publishedAt ?? null });

export const listVersions = asyncHandler(async (_req, res) => ok(res, (await SizeModelVersion.find().sort({ version: -1 }).limit(50).lean()).map(serializeVersion)));

export const trainVersion = asyncHandler(async (req, res) => {
  const { model, counts, metrics, gate } = trainAndEvaluate(await loadSamples());
  const last = await SizeModelVersion.findOne().sort({ version: -1 }).select('version').lean();
  const row = await SizeModelVersion.create({ version: (last?.version ?? 0) + 1, model, counts, metrics, gate, createdBy: req.user._id });
  ok(res, serializeVersion(row), 201);
});

/** Publishing an older passing version is the rollback. Nothing is ever published automatically. */
export const publishVersion = asyncHandler(async (req, res) => {
  const row = await SizeModelVersion.findById(req.params.id);
  if (!row) throw ApiError.notFound('Model version not found');
  if (!row.gate.passed || !row.model) throw ApiError.conflict('This version did not pass the quality checks, so it cannot be published');
  await SizeModelVersion.updateMany({ status: 'published', _id: { $ne: row._id } }, { status: 'retired' });
  row.set({ status: 'published', publishedBy: req.user._id, publishedAt: new Date() });
  await row.save();
  ok(res, serializeVersion(row));
});

/** Back to the chart rules only. */
export const unpublish = asyncHandler(async (_req, res) => {
  await SizeModelVersion.updateMany({ status: 'published' }, { status: 'retired' });
  ok(res, { publishedVersion: null });
});
