// Colourless products in the admin product form: stock rows with colour null, the Yes/No switch, and the conversion rules.
// Pure functions only (the React form itself is covered by the browser checklist, not by these tests).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadTsx } from './helpers/loadTsx.mjs';

const { validateStock, applyBulkStock, parseStock } = loadTsx('utils/stock.ts');
const { buildStockChanges, colourSwitchProblem, formSnapshot, hasUnsavedChanges, refreshBaseline, classifySaveError } = loadTsx('utils/productSave.ts');

// Same key shape as the app's variantKey: "size|colour", with an empty colour part for a colourless row.
const keyOf = (size, color) => `${size}|${color ?? ''}`;
const parse = (t) => Number(t);

describe('stock validation and bulk updates with colour null', () => {
  test('a colourless column is validated like any other: an empty or invalid cell is an error, a valid 0 is not', () => {
    assert.equal(validateStock(['S'], [null], { 'S|': 'abc' }, keyOf)['stock:S|'] !== undefined, true);
    assert.equal(validateStock(['S'], [null], { 'S|': '' }, keyOf)['stock:S|'] !== undefined, true);
    assert.deepEqual(validateStock(['S'], [null], { 'S|': '0' }, keyOf), {});
  });

  test('bulk increase on a colourless column: an empty cell counts as 0, and the key has no colour name', () => {
    const r = applyBulkStock('increase', '3', ['S', 'M'], [null], { 'S|': '2' }, keyOf);
    assert.equal(r.ok, true);
    assert.deepEqual(r.stock, { 'S|': '5', 'M|': '3' });
    assert.ok(!Object.keys(r.stock).some((k) => /\|[^|]+$/.test(k)), 'no colour name is ever written');
  });

  test('bulk decrease stops at 0 on a colourless column', () => {
    const r = applyBulkStock('decrease', '10', ['S'], [null], { 'S|': '4' }, keyOf);
    assert.equal(r.ok, true);
    assert.equal(r.stock['S|'], '0');
  });

  test('bulk set replaces every colourless cell', () => {
    const r = applyBulkStock('set', '7', ['S', 'M'], [null], { 'S|': '1', 'M|': 'abc' }, keyOf);
    assert.equal(r.ok, true);
    assert.deepEqual(r.stock, { 'S|': '7', 'M|': '7' });
  });

  test('bulk increase is refused while a colourless cell holds an invalid value (nothing changes)', () => {
    const r = applyBulkStock('increase', '3', ['S'], [null], { 'S|': '2.5' }, keyOf);
    assert.equal(r.ok, false);
    assert.equal(r.field, 'cells');
  });
});

describe('building the stock changes that are sent', () => {
  test('only the changed colourless cells are sent, with colour null', () => {
    const rows = buildStockChanges(['S', 'M'], [null], { 'S|': '5', 'M|': '0' }, { 'S|': 2, 'M|': 0 }, keyOf, parse);
    assert.deepEqual(rows, [{ size: 'S', color: null, stock: 5, expectedStock: 2 }]);
  });
});

describe('colour switch: Yes -> No and No -> Yes', () => {
  test('same mode: nothing to check', () => {
    assert.equal(colourSwitchProblem({ wasColoured: true, nowColoured: true, original: { 'S|Black': 9 }, stock: {}, parse }), null);
  });

  test('Yes -> No is ALLOWED when every coloured variant is zero', () => {
    const msg = colourSwitchProblem({ wasColoured: true, nowColoured: false, original: { 'S|Black': 0, 'M|White': 0 }, stock: { 'S|': '0' }, parse });
    assert.equal(msg, null);
  });

  test('Yes -> No is REJECTED while a coloured variant has stock, and the message names the row', () => {
    const msg = colourSwitchProblem({ wasColoured: true, nowColoured: false, original: { 'S|Black': 3 }, stock: { 'S|': '0' }, parse });
    assert.match(msg, /S \/ Black has 3 in stock/);
    assert.match(msg, /Set its stock to 0 and save first/);
  });

  test('Yes -> No is REJECTED when the admin typed stock into a coloured cell that would be lost', () => {
    const msg = colourSwitchProblem({ wasColoured: true, nowColoured: false, original: { 'S|Black': 0 }, stock: { 'S|Black': '2' }, parse });
    assert.match(msg, /S \/ Black has 2 in stock/);
  });

  test('Yes -> No does NOT look at colourless rows (they are not affected by removing colours)', () => {
    assert.equal(colourSwitchProblem({ wasColoured: true, nowColoured: false, original: { 'S|': 5 }, stock: {}, parse }), null);
  });

  test('No -> Yes is REJECTED while the colourless rows hold stock (the stock is never merged into a colour)', () => {
    const msg = colourSwitchProblem({ wasColoured: false, nowColoured: true, original: { 'S|': 4 }, stock: {}, parse });
    assert.match(msg, /S \(no colour\) has 4 in stock/);
  });

  test('No -> Yes is ALLOWED when every colourless row is zero', () => {
    assert.equal(colourSwitchProblem({ wasColoured: false, nowColoured: true, original: { 'S|': 0, 'M|': 0 }, stock: {}, parse }), null);
  });

  test('an invalid typed value (for example 2.5) is not counted as stock; validateStock blocks the save instead', () => {
    assert.equal(colourSwitchProblem({ wasColoured: true, nowColoured: false, original: { 'S|Black': 0 }, stock: { 'S|Black': '2.5' }, parse }), null);
  });
});

describe('dirty detection and the Yes/No setting', () => {
  const base = { name: 'Tee', description: 'desc', sizeGuide: '', price: '10', salePrice: '', category: 'c', gender: 'men', sizes: ['S'], colors: [{ name: 'Black', hex: '#000' }], stock: {}, images: ['u'], isFeatured: false, isActive: true };
  test('changing Yes to No makes the form dirty', () => {
    const saved = formSnapshot({ ...base, multiColour: true });
    assert.equal(hasUnsavedChanges(formSnapshot({ ...base, multiColour: false }), saved), true);
  });
  test('an unchanged form is not dirty; a missing setting counts as Yes (existing products keep their snapshot)', () => {
    assert.equal(hasUnsavedChanges(formSnapshot({ ...base, multiColour: true }), formSnapshot({ ...base, multiColour: true })), false);
    assert.equal(formSnapshot({ ...base }), formSnapshot({ ...base, multiColour: true }));
  });
});

describe('baselines and conflict rows with colour null', () => {
  test('refreshBaseline stores a colourless row under "size|"', () => {
    const next = refreshBaseline({ 'S|': 1 }, [{ size: 'S', color: null, current: 9 }], keyOf);
    assert.deepEqual(next, { 'S|': 9 });
  });
  test('a 409 about removing a colourless row with stock keeps color null (it is not dropped)', () => {
    const f = classifySaveError({ status: 409, message: 'stock', fieldErrors: [{ field: 'variants', size: 'S', color: null, current: 3, message: 'S still has 3' }] });
    assert.equal(f.kind, 'remove-with-stock');
    assert.equal(f.rows.length, 1);
    assert.equal(f.rows[0].color, null);
  });
});

describe('parseStock stays strict', () => {
  test('parseStock returns the number of a validated value', () => {
    assert.equal(parseStock('12'), 12);
  });
});
