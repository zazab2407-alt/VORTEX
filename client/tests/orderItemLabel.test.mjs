// Order lines: colourless items show their size only; historical coloured items keep their colour; no "null" or "undefined" text.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const { variantLabel, orderLineKey } = loadTsx('utils/orderItemLabel.ts');

describe('how an ordered item is labelled', () => {
  test('a colourless item shows its size only, with no separator and no placeholder colour', () => {
    assert.equal(variantLabel({ color: null, size: 'M' }), 'M');
    assert.equal(variantLabel({ color: '', size: 'M' }), 'M');
    assert.equal(variantLabel({ size: 'One Size' }), 'One Size');
  });
  test('a coloured item (including an order placed before colourless products existed) keeps "colour / size"', () => {
    assert.equal(variantLabel({ color: 'Black', size: 'M' }), 'Black / M');
  });
  test('the label never contains the text "null" or "undefined"', () => {
    for (const item of [{ color: null, size: 'S' }, { color: undefined, size: 'S' }, { color: 'White', size: 'L' }]) {
      const label = variantLabel(item);
      assert.doesNotMatch(label, /null|undefined/);
    }
  });
});

describe('order line keys', () => {
  test('a colourless line and a coloured line with the same size get different keys', () => {
    const a = orderLineKey({ productId: 'p1', size: 'M', color: null }, 0);
    const b = orderLineKey({ productId: 'p1', size: 'M', color: 'Black' }, 0);
    assert.notEqual(a, b);
    assert.doesNotMatch(a, /null/);
  });
  test('keys are unique per line index even for identical lines', () => {
    assert.notEqual(orderLineKey({ productId: 'p', size: 'S', color: null }, 0), orderLineKey({ productId: 'p', size: 'S', color: null }, 1));
  });
});

describe('the order screens use the shared label (regression guard)', () => {
  test('the customer order view and the admin order detail both use variantLabel, not the raw colour', () => {
    for (const file of ['../src/components/OrderView.tsx', '../src/pages/admin/OrderDetail.tsx']) {
      const src = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.match(src, /variantLabel\(i\)/, `${file} uses variantLabel`);
      assert.doesNotMatch(src, /\{i\.color\} \/ \{i\.size\}/, `${file} no longer prints the raw colour`);
    }
  });
});
