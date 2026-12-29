/**
 * The learned part of Size Finder: an ordinal logistic regression that predicts, for one body and one size, the probability that
 * the garment is SMALL, a GOOD fit or LARGE. It is trained only on reviewed, consented buyer feedback. Pure module: no database,
 * no logging, no network, no cost per request. It does nothing until a version passes the gate below and an admin publishes it.
 */
import { createHash } from 'node:crypto';
import { recommendSize, stepFor } from './sizeRecommendationService.js';

export const VERDICTS = ['small', 'good', 'large'];
export const STRETCH_LEVELS = ['none', 'low', 'medium', 'high'];
export const CUTS = ['compression', 'slim', 'regular', 'relaxed', 'oversized'];
export const FEATURE_VERSION = 1;
export const FEATURE_NAMES = ['chest', 'hasChest', 'waist', 'hasWaist', 'hip', 'hasHip', 'other', 'hasOther', 'height', 'hasHeight', 'weight', 'hasWeight', 'stretch', 'hasStretch', 'cut', 'hasCut', 'ease', 'hasEase'];

/** PROVISIONAL publication criteria (engineering choices, not yet approved by the store owner). */
export const GATE = { minTrain: 300, minTest: 75, minPerClass: 20, minLogLossGain: 0.02 };
/** PROVISIONAL bands for the predicted probability of a good fit. */
export const PROBABILITY_BANDS = { high: 0.75, medium: 0.55, min: 0.4 };

const clip = (v) => Math.max(-5, Math.min(5, v));
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const norm = (s) => String(s).trim().toLowerCase();

/** @param values body measurements in the chart's unit; @param snapshot { sizes, measurements, garment } */
export function features(values, sizeIndex, snapshot) {
  const { sizes, garment } = snapshot;
  const size = sizes[sizeIndex];
  const usable = (k) => values[k] !== undefined && sizes.every((s) => s.ranges[k]);
  const step = (k) => stepFor(sizes, k);
  const dev = (k) => (usable(k) ? clip((values[k] - (size.ranges[k].min + size.ranges[k].max) / 2) / step(k)) : null);
  const pair = (v) => (v === null || v === undefined ? [0, 0] : [v, 1]);
  const own = garment?.sizes?.find((s) => norm(s.label) === norm(size.label))?.measurements ?? {};
  const eases = ['chest', 'bust', 'waist', 'hip'].filter((k) => own[k] !== undefined && usable(k)).map((k) => clip((own[k] - values[k]) / step(k)));
  const stretch = STRETCH_LEVELS.indexOf(garment?.stretch);
  const cut = CUTS.indexOf(garment?.cut);
  return [
    ...pair(dev('chest') ?? dev('bust')), ...pair(dev('waist')), ...pair(dev('hip')),
    ...pair(mean(['shoulder', 'neck', 'inseam'].map(dev).filter((v) => v !== null))), ...pair(dev('height')), ...pair(dev('weight')),
    ...pair(stretch < 0 ? null : stretch / 3), ...pair(cut < 0 ? null : (cut - 2) / 2), ...pair(mean(eases)),
  ];
}

const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

export function predict(model, x) {
  let z = 0;
  for (let i = 0; i < x.length; i++) z += model.weights[i] * x[i];
  const a = sigmoid(model.t1 - z); const b = sigmoid(model.t2 - z);
  return { small: a, good: Math.max(b - a, 0), large: 1 - b };
}

/** Deterministic batch gradient descent on [{ x, verdict }]. Higher score means looser on this body. */
export function train(samples, { iterations = 800, rate = 0.4, l2 = 0.002 } = {}) {
  const n = FEATURE_NAMES.length;
  const weights = new Array(n).fill(0);
  let t1 = -1; let t2 = 1;
  for (let it = 0; it < iterations; it++) {
    const g = new Array(n).fill(0);
    let g1 = 0; let g2 = 0;
    for (const { x, verdict } of samples) {
      let z = 0;
      for (let i = 0; i < n; i++) z += weights[i] * x[i];
      const a = sigmoid(t1 - z); const b = sigmoid(t2 - z);
      let dz;
      if (verdict === 'small') { dz = 1 - a; g1 -= 1 - a; }
      else if (verdict === 'large') { dz = -b; g2 += b; }
      else { const p = Math.max(b - a, 1e-9); dz = 1 - a - b; g1 += (a * (1 - a)) / p; g2 -= (b * (1 - b)) / p; }
      for (let i = 0; i < n; i++) g[i] += dz * x[i];
    }
    for (let i = 0; i < n; i++) weights[i] -= rate * (g[i] / samples.length + l2 * weights[i]);
    t1 -= rate * (g1 / samples.length);
    t2 -= rate * (g2 / samples.length);
    if (t2 < t1 + 0.05) t2 = t1 + 0.05;
  }
  return { weights, t1, t2, featureVersion: FEATURE_VERSION };
}

/** One person is always on the same side of the split, so the test set never contains a customer seen in training. */
export const isTestSubject = (subject) => parseInt(createHash('sha256').update(String(subject)).digest('hex').slice(0, 8), 16) % 5 === 0;

/** The size with the highest probability of a good fit. */
export function bestSize(model, values, snapshot) {
  let best = null;
  snapshot.sizes.forEach((s, index) => {
    const p = predict(model, features(values, index, snapshot)).good;
    if (!best || p > best.probability) best = { index, label: s.label, probability: p };
  });
  return best;
}

const rulesSize = (s) => recommendSize({ chart: { measurements: s.snapshot.measurements, sizes: s.snapshot.sizes }, values: s.values, offeredSizes: s.snapshot.sizes.map((x) => x.label) }).size;
const toRow = (s) => ({ x: features(s.values, s.snapshot.sizes.findIndex((z) => norm(z.label) === norm(s.size)), s.snapshot), verdict: s.verdict });

/**
 * Trains on one group of people and measures on another.
 * @param samples [{ subject, verdict, size, values, snapshot }]
 */
export function trainAndEvaluate(samples) {
  const usable = samples.filter((s) => VERDICTS.includes(s.verdict) && s.snapshot?.sizes?.some((z) => norm(z.label) === norm(s.size)));
  const trainSet = usable.filter((s) => !isTestSubject(s.subject));
  const testSet = usable.filter((s) => isTestSubject(s.subject));
  const perClass = Object.fromEntries(VERDICTS.map((v) => [v, trainSet.filter((s) => s.verdict === v).length]));
  const counts = { total: usable.length, train: trainSet.length, test: testSet.length, trainPerClass: perClass };
  const reasons = [];
  if (trainSet.length < GATE.minTrain) reasons.push(`Training samples: ${trainSet.length} of ${GATE.minTrain} needed`);
  if (testSet.length < GATE.minTest) reasons.push(`Test samples: ${testSet.length} of ${GATE.minTest} needed`);
  for (const v of VERDICTS) if (perClass[v] < GATE.minPerClass) reasons.push(`Training samples rated "${v}": ${perClass[v]} of ${GATE.minPerClass} needed`);
  if (!trainSet.length || !testSet.length) return { model: null, counts, metrics: null, gate: { passed: false, reasons } };

  const model = train(trainSet.map(toRow));
  const prior = Object.fromEntries(VERDICTS.map((v) => [v, (perClass[v] + 1) / (trainSet.length + 3)]));
  const majority = [...VERDICTS].sort((a, b) => perClass[b] - perClass[a])[0];
  let loss = 0; let baseLoss = 0; let right = 0; let baseRight = 0;
  for (const s of testSet) {
    const row = toRow(s);
    const p = predict(model, row.x);
    loss -= Math.log(Math.max(p[row.verdict], 1e-9));
    baseLoss -= Math.log(prior[row.verdict]);
    right += [...VERDICTS].sort((a, b) => p[b] - p[a])[0] === row.verdict ? 1 : 0;
    baseRight += majority === row.verdict ? 1 : 0;
  }
  const good = testSet.filter((s) => s.verdict === 'good');
  const share = (hit) => (good.length ? good.filter(hit).length / good.length : null);
  const metrics = {
    logLoss: loss / testSet.length, baselineLogLoss: baseLoss / testSet.length,
    accuracy: right / testSet.length, baselineAccuracy: baseRight / testSet.length,
    /** Of the test buyers who said "fits perfectly": how often each method picks the size they bought. */
    goodFitSamples: good.length,
    modelSizeAgreement: share((s) => norm(bestSize(model, s.values, s.snapshot).label) === norm(s.size)),
    rulesSizeAgreement: share((s) => norm(rulesSize(s) ?? '') === norm(s.size)),
  };
  if (!(metrics.logLoss <= metrics.baselineLogLoss * (1 - GATE.minLogLossGain))) reasons.push('The model does not predict fit clearly better than guessing from the overall shares');
  if (metrics.modelSizeAgreement === null || metrics.modelSizeAgreement < metrics.rulesSizeAgreement) reasons.push('On buyers with a perfect fit the model agrees with their size less often than the chart rules do');
  return { model, counts, metrics, gate: { passed: reasons.length === 0, reasons } };
}
