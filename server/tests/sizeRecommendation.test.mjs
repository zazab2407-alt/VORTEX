// The rule-based size engine. No database. Every chart below is FICTIONAL test data, not a real product's measurements.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { recommendSize, normaliseMeasurements, convertLength, toKg } from '../src/services/sizeRecommendationService.js';

const r = (min, max) => ({ min, max });
const tee = {
  measurements: [{ key: 'chest', required: true }, { key: 'waist' }, { key: 'height' }],
  sizes: [
    { label: 'S', ranges: { chest: r(88, 94), waist: r(72, 78), height: r(160, 172) } },
    { label: 'M', ranges: { chest: r(95, 101), waist: r(79, 85), height: r(170, 180) } },
    { label: 'L', ranges: { chest: r(102, 108), waist: r(86, 92), height: r(176, 188) } },
    { label: 'XL', ranges: { chest: r(109, 115), waist: r(93, 99), height: r(182, 196) } },
  ],
};
const pants = {
  measurements: [{ key: 'waist', required: true }, { key: 'hip', required: true }, { key: 'inseam', required: true }],
  sizes: [
    { label: '30', ranges: { waist: r(74, 78), hip: r(90, 95), inseam: r(76, 80) } },
    { label: '32', ranges: { waist: r(79, 83), hip: r(96, 100), inseam: r(78, 82) } },
    { label: '34', ranges: { waist: r(84, 88), hip: r(101, 105), inseam: r(80, 84) } },
  ],
};
const run = (values, over = {}) => recommendSize({ chart: tee, values, offeredSizes: ['S', 'M', 'L', 'XL'], ...over });

describe('matching', () => {
  test('measurements inside one size give that size with high confidence', () => {
    const out = run({ chest: 98, waist: 82, height: 175 });
    assert.equal(out.status, 'recommended'); assert.equal(out.size, 'M'); assert.equal(out.confidence, 'high');
    assert.deepEqual(out.matched.map((m) => m.position), ['within', 'within', 'within']);
    assert.match(out.reason, /chest, waist and height, M/);
  });
  test('a different chart gives a different size for the same body', () => {
    const shifted = { ...tee, sizes: tee.sizes.map((s) => ({ label: s.label, ranges: { chest: r(s.ranges.chest.min - 7, s.ranges.chest.max - 7), waist: s.ranges.waist, height: s.ranges.height } })) };
    assert.equal(run({ chest: 98 }, { chart: shifted }).size, 'L');
  });
  test('another product type uses its own measurements (waist, hip, inseam)', () => {
    const out = recommendSize({ chart: pants, values: { waist: 81, hip: 98, inseam: 80 }, offeredSizes: ['30', '32', '34'] });
    assert.equal(out.size, '32'); assert.equal(out.confidence, 'high');
  });
  test('only the sizes the product is sold in are considered, in the product\'s own spelling', () => {
    assert.equal(run({ chest: 98 }, { offeredSizes: ['s', 'l'] }).size.length, 1);
    assert.equal(run({ chest: 98 }, { offeredSizes: ['XXS'] }).status, 'no_chart');
  });
});

describe('not enough or impossible data', () => {
  test('height alone (or weight) never produces a recommendation', () => {
    for (const values of [{ height: 175 }, { weight: 75 }, {}]) {
      const out = run(values);
      assert.equal(out.status, 'insufficient_data'); assert.equal(out.confidence, 'insufficient'); assert.equal(out.size, undefined);
      assert.deepEqual(out.missing, ['chest']);
    }
  });
  test('a missing key measurement lowers the confidence', () => {
    const out = recommendSize({ chart: pants, values: { waist: 81 }, offeredSizes: ['30', '32', '34'] });
    assert.equal(out.size, '32'); assert.equal(out.confidence, 'medium'); assert.deepEqual(out.missing, ['hip', 'inseam']);
  });
  test('a measurement far outside the chart gives no recommendation', () => {
    for (const chest of [60, 160]) assert.equal(run({ chest }).status, 'out_of_range');
  });
  test('measurements that point to very different sizes are never reported with confidence', () => {
    const out = run({ chest: 90, waist: 97 });
    assert.ok(out.status === 'out_of_range' || out.confidence === 'low', JSON.stringify(out));
  });
});

describe('boundaries and confidence', () => {
  test('a value in the gap between two sizes is medium and names the other size', () => {
    const out = run({ chest: 101.5 });
    assert.equal(out.confidence, 'medium'); assert.equal(out.size, 'L'); assert.equal(out.alternative.size, 'M');
  });
  test('overlapping ranges: the closer midpoint wins and the confidence is not high', () => {
    const chart = { measurements: [{ key: 'chest', required: true }], sizes: [{ label: 'M', ranges: { chest: r(94, 102) } }, { label: 'L', ranges: { chest: r(100, 108) } }] };
    const out = recommendSize({ chart, values: { chest: 101 }, offeredSizes: ['M', 'L'] });
    assert.equal(out.confidence, 'medium'); assert.ok(out.alternative);
  });
});

describe('fit preference', () => {
  test('changes the result, in steps taken from the chart', () => {
    const sizes = Object.fromEntries(['slim', 'regular', 'relaxed', 'oversized'].map((fit) => [fit, run({ chest: 96 }, { fit }).size]));
    assert.deepEqual(sizes, { slim: 'S', regular: 'M', relaxed: 'M', oversized: 'L' });
    assert.equal(run({ chest: 100 }, { fit: 'relaxed' }).size, 'L');
  });
  test('says what a regular fit would have been', () => {
    const out = run({ chest: 98 }, { fit: 'oversized' });
    assert.equal(out.size, 'L'); assert.equal(out.regularSize, 'M'); assert.match(out.fitNote, /regular fit we would suggest M/);
  });
  test('does not move height or inseam', () => {
    const chart = { measurements: [{ key: 'inseam', required: true }], sizes: pants.sizes.map((s) => ({ label: s.label, ranges: { inseam: s.ranges.inseam } })) };
    const pick = (fit) => recommendSize({ chart, values: { inseam: 80 }, fit, offeredSizes: ['30', '32', '34'] }).size;
    assert.equal(pick('regular'), '32'); assert.equal(pick('oversized'), '32');
  });
});

describe('availability', () => {
  test('an out-of-stock best size is said to be unavailable, with a suitable alternative only', () => {
    const near = run({ chest: 101 }, { isAvailable: (s) => s !== 'M' });
    assert.equal(near.size, 'M'); assert.equal(near.available, false); assert.equal(near.alternative.size, 'L'); assert.match(near.alternative.reason, /out of stock/);
  });
  test('an unsuitable size is never offered just because it is in stock', () => {
    const out = run({ chest: 98 }, { isAvailable: (s) => s === 'XL' });
    assert.equal(out.available, false); assert.equal(out.alternative, null);
  });
});

describe('units and validation', () => {
  test('inches and pounds convert correctly', () => {
    assert.equal(convertLength(10, 'in', 'cm'), 25.4);
    assert.ok(Math.abs(convertLength(98, 'cm', 'in') - 38.5826) < 0.001);
    assert.equal(convertLength(5, 'cm', 'cm'), 5);
    assert.ok(Math.abs(toKg(165, 'lb') - 74.8427) < 0.001); assert.equal(toKg(70, 'kg'), 70);
  });
  test('the same body in inches or centimetres gives the same size, for a chart in either unit', () => {
    const cm = normaliseMeasurements({ chest: 98, weight: 75 }, { lengthUnit: 'cm', weightUnit: 'kg', chartUnit: 'cm' });
    const inch = normaliseMeasurements({ chest: 98 / 2.54, weight: 75 / 0.45359237 }, { lengthUnit: 'in', weightUnit: 'lb', chartUnit: 'cm' });
    assert.ok(Math.abs(cm.values.chest - inch.values.chest) < 1e-9); assert.ok(Math.abs(cm.values.weight - inch.values.weight) < 1e-9);
    const inChart = normaliseMeasurements({ chest: 98 }, { lengthUnit: 'cm', weightUnit: 'kg', chartUnit: 'in' });
    assert.ok(Math.abs(inChart.values.chest - 38.5826) < 0.001);
  });
  test('wrong types, unknown keys and impossible values are refused without repeating them', () => {
    const { errors } = normaliseMeasurements({ chest: 9999, waist: '80', foot: 12, hip: NaN }, { lengthUnit: 'cm', weightUnit: 'kg', chartUnit: 'cm' });
    assert.equal(errors.length, 4);
    assert.doesNotMatch(JSON.stringify(errors), /9999|80|foot/);
  });
});
