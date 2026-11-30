import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FALLBACK_PRICE_MAX, priceScale } from '../src/utils/priceScale.ts';
import { trapTarget } from '../src/utils/focusTrap.ts';

test('the price slider follows the highest price, including far above 150', () => {
  assert.deepEqual(priceScale(119), { min: 0, max: 120, step: 5 });
  assert.deepEqual(priceScale(780), { min: 0, max: 800, step: 25 });
  assert.deepEqual(priceScale(4999), { min: 0, max: 5000, step: 100 });
  assert.deepEqual(priceScale(3), { min: 0, max: 5, step: 5 });
  for (const highest of [151, 499, 501, 2001, 12345, 99999]) assert.ok(priceScale(highest).max >= highest, String(highest));
});

test('empty or unknown data uses a fallback range', () => {
  for (const highest of [null, undefined, 0, -1, NaN, Infinity]) assert.equal(priceScale(highest).max, FALLBACK_PRICE_MAX, String(highest));
});

test('a price already chosen stays inside the range', () => {
  assert.equal(priceScale(100, [undefined, 300]).max, 300);
  assert.equal(priceScale(100, [NaN, undefined]).max, 100);
});

test('Tab wraps inside a dialog and brings lost focus back', () => {
  assert.equal(trapTarget(4, 3, false), 0);
  assert.equal(trapTarget(4, 0, true), 3);
  assert.equal(trapTarget(4, 1, false), null);
  assert.equal(trapTarget(4, 2, true), null);
  assert.equal(trapTarget(4, -1, false), 0);
  assert.equal(trapTarget(4, -1, true), 3);
  assert.equal(trapTarget(0, -1, false), null);
});
