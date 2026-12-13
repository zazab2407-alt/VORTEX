// Regression: the price slider starts at the cheapest price the shop really sells (from /products/price-range), not a hardcoded $0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceScale, PRICE_MIN, FALLBACK_PRICE_MAX } from '../src/utils/priceScale.ts';

test('slider starts at the API lowest price (cheapest real product), not $0', () => {
  assert.equal(priceScale(300, [], 14).min, 14);
});

test('a lowest price of 0 or an unknown lowest price keeps the $0 start', () => {
  assert.equal(priceScale(300, [], 0).min, PRICE_MIN);
  assert.equal(priceScale(300, [], null).min, PRICE_MIN);
  assert.equal(priceScale(300).min, PRICE_MIN);
});

test('a lowest price that is not below the top (invalid or one-product shop) falls back to $0 rather than an empty slider', () => {
  assert.equal(priceScale(300, [], 300).min, PRICE_MIN);
  assert.equal(priceScale(300, [], 999).min, PRICE_MIN);
  assert.equal(priceScale(300, [], Number.NaN).min, PRICE_MIN);
});

test('a fractional lowest price is rounded down so the cheapest product stays selectable', () => {
  assert.equal(priceScale(300, [], 13.5).min, 13);
});

test('max and step are unchanged by the lowest price', () => {
  const a = priceScale(300, [], 14);
  const b = priceScale(300);
  assert.equal(a.max, b.max);
  assert.equal(a.step, b.step);
  assert.equal(priceScale(null, [], 14).max, FALLBACK_PRICE_MAX);
});

test('a bookmarked price below the real lowest is kept inside the slider', () => {
  const s = priceScale(300, [5], 14);
  assert.equal(s.min, 14);
  assert.equal(s.max, 300);
});
