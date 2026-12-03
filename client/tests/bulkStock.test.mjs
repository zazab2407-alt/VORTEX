// Bulk stock update of the admin product form (client/src/pages/admin/ProductForm.tsx uses applyBulkStock from client/src/utils/stock.ts).
// node:test only; Node runs the .ts helper directly. The form itself is covered by the wiring tests at the bottom.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  STOCK_ERROR, BULK_AMOUNT_ZERO_ERROR, BULK_CELLS_ERROR, BULK_TOO_LARGE_ERROR,
  applyBulkStock, bulkAmountError, validateStock, stockFieldKey, parseStock,
} from '../src/utils/stock.ts';

const keyOf = (size, color) => `${size}|${color}`;
const sizes = ['S', 'M', 'L'];
const colors = ['Black', 'Red'];
const cells = sizes.flatMap((s) => colors.map((c) => keyOf(s, c)));
const make = (values) => Object.fromEntries(cells.map((k, i) => [k, String(values[i])]));
const run = (operation, amount, stock) => applyBulkStock(operation, amount, sizes, colors, stock, keyOf);
const numbers = (stock) => cells.map((k) => parseStock(stock[k]));

describe('Increase by', () => {
  test('adds the amount to every stock cell (3 -> 13, 0 -> 10)', () => {
    const r = run('increase', '10', make([3, 0, 10, 25, 1, 100]));
    assert.equal(r.ok, true);
    assert.deepEqual(numbers(r.stock), [13, 10, 20, 35, 11, 110]);
  });
  test('works on a single cell grid and on 1', () => {
    const r = applyBulkStock('increase', '1', ['M'], ['Black'], { 'M|Black': '0' }, keyOf);
    assert.deepEqual(r, { ok: true, stock: { 'M|Black': '1' } });
  });
  test('the result is a valid stock value everywhere (saving would accept it)', () => {
    const r = run('increase', '7', make([0, 0, 0, 0, 0, 0]));
    assert.deepEqual(validateStock(sizes, colors, r.stock, keyOf), {});
  });
});

describe('Decrease by', () => {
  test('subtracts the amount from every stock cell (10 -> 8)', () => {
    const r = run('decrease', '2', make([10, 12, 2, 3, 50, 100]));
    assert.equal(r.ok, true);
    assert.deepEqual(numbers(r.stock), [8, 10, 0, 1, 48, 98]);
  });
  test('never produces negative stock (1 -> 0, 0 stays 0)', () => {
    const r = run('decrease', '2', make([1, 0, 1, 0, 1, 0]));
    assert.equal(r.ok, true);
    assert.deepEqual(numbers(r.stock), [0, 0, 0, 0, 0, 0]);
    for (const k of cells) assert.match(r.stock[k], /^0$/);
  });
  test('a huge amount floors every cell at 0 (no negative, no "-0")', () => {
    const r = run('decrease', '9007199254740991', make([5, 0, 1000, 2, 3, 4]));
    assert.equal(r.ok, true);
    assert.deepEqual(r.stock, make([0, 0, 0, 0, 0, 0]));
  });
  test('subtracting exactly the stock gives 0', () => {
    const r = applyBulkStock('decrease', '5', ['M'], ['Black'], { 'M|Black': '5' }, keyOf);
    assert.deepEqual(r, { ok: true, stock: { 'M|Black': '0' } });
  });
});

describe('Set all to', () => {
  test('replaces every cell with exactly the amount', () => {
    const r = run('set', '20', make([3, 0, 10, 25, 1, 100]));
    assert.equal(r.ok, true);
    assert.deepEqual(r.stock, make([20, 20, 20, 20, 20, 20]));
  });
  test('0 is allowed and sets every cell to zero', () => {
    const r = run('set', '0', make([3, 0, 10, 25, 1, 100]));
    assert.equal(r.ok, true);
    assert.deepEqual(r.stock, make([0, 0, 0, 0, 0, 0]));
    assert.deepEqual(validateStock(sizes, colors, r.stock, keyOf), {});
  });
  test('fills a new product whose cells are still empty or missing', () => {
    const r = run('set', '15', {});
    assert.equal(r.ok, true);
    assert.deepEqual(r.stock, make([15, 15, 15, 15, 15, 15]));
  });
  test('repairs cells that hold invalid text', () => {
    const r = run('set', '4', { 'S|Black': 'abc', 'S|Red': '020', 'M|Black': '-1', 'M|Red': '2.5', 'L|Black': '', 'L|Red': '9' });
    assert.equal(r.ok, true);
    assert.deepEqual(validateStock(sizes, colors, r.stock, keyOf), {});
  });
});

describe('invalid amounts change nothing', () => {
  const bad = {
    'empty': '', 'missing': undefined, 'null': null, 'only a space': ' ',
    'negative': '-1', 'plus sign': '+5', 'decimal': '2.5', 'trailing dot': '2.', 'letters': 'abc', 'digit and letter': '5a',
    'leading zero 010': '010', 'double zero 00': '00', 'leading zero 05': '05', 'exponent': '1e3', 'hex': '0x10', 'thousands separator': '1,000',
    'spaces around': ' 5 ', 'above the safe integer range': '9007199254740992',
  };
  const original = make([3, 0, 10, 25, 1, 100]);
  for (const operation of ['increase', 'decrease', 'set']) {
    for (const [name, value] of Object.entries(bad)) {
      test(`${operation}: rejects ${name}`, () => {
        const input = { ...original };
        const r = run(operation, value, input);
        assert.equal(r.ok, false);
        assert.equal(r.field, 'amount');
        assert.equal(r.error, STOCK_ERROR);
        assert.deepEqual(input, original, 'the stock that was passed in is untouched');
      });
    }
  }
  test('an invalid amount is never converted to 0 (Set all to "" does not zero the stock)', () => {
    const r = run('set', '', make([3, 3, 3, 3, 3, 3]));
    assert.equal(r.ok, false);
    assert.ok(!('stock' in r));
  });
});

describe('empty and leading-zero amounts are rejected, zero rules per operation', () => {
  test('empty and "010" are rejected with the stock error message', () => {
    for (const op of ['increase', 'decrease', 'set']) {
      assert.equal(bulkAmountError('', op), STOCK_ERROR);
      assert.equal(bulkAmountError('010', op), STOCK_ERROR);
      assert.equal(bulkAmountError('00', op), STOCK_ERROR);
    }
  });
  test('"0" is refused for Increase by and Decrease by (amount must be greater than zero)', () => {
    for (const op of ['increase', 'decrease']) {
      assert.equal(bulkAmountError('0', op), BULK_AMOUNT_ZERO_ERROR);
      const input = make([1, 2, 3, 4, 5, 6]);
      const r = run(op, '0', input);
      assert.deepEqual([r.ok, r.field, r.error], [false, 'amount', BULK_AMOUNT_ZERO_ERROR]);
      assert.deepEqual(input, make([1, 2, 3, 4, 5, 6]));
    }
  });
  test('"0" is accepted for Set all to; other valid amounts are accepted everywhere', () => {
    assert.equal(bulkAmountError('0', 'set'), null);
    for (const op of ['increase', 'decrease', 'set']) for (const v of ['1', '9', '10', '100', '9007199254740991']) assert.equal(bulkAmountError(v, op), null);
  });
});

describe('empty cells count as 0 for Increase by / Decrease by (this calculation only)', () => {
  const allEmpty = () => Object.fromEntries(cells.map((k) => [k, '']));
  test('Increase by 10: empty cells become 10, a cell with 3 becomes 13', () => {
    const r = run('increase', '10', { ...allEmpty(), 'S|Black': '3' });
    assert.equal(r.ok, true);
    assert.equal(r.stock['S|Black'], '13');
    for (const k of cells.slice(1)) assert.equal(r.stock[k], '10');
  });
  test('Decrease by 10: empty cells become 0 and a cell with 3 becomes 0 (never negative)', () => {
    const r = run('decrease', '10', { ...allEmpty(), 'S|Black': '3' });
    assert.equal(r.ok, true);
    for (const k of cells) assert.equal(r.stock[k], '0');
  });
  test('a new product (no entry at all for any cell) behaves like all-empty cells', () => {
    const inc = run('increase', '10', {});
    assert.deepEqual(inc, { ok: true, stock: make([10, 10, 10, 10, 10, 10]) });
    const dec = run('decrease', '10', {});
    assert.deepEqual(dec, { ok: true, stock: make([0, 0, 0, 0, 0, 0]) });
  });
  test('mixed empty and valid cells: each is handled on its own', () => {
    const stock = { 'S|Black': '', 'S|Red': '3', 'M|Black': '0', 'M|Red': '', 'L|Black': '25' }; // L|Red has no entry
    const inc = run('increase', '10', stock);
    assert.deepEqual(numbers(inc.stock), [10, 13, 10, 10, 35, 10]);
    const dec = run('decrease', '10', stock);
    assert.deepEqual(numbers(dec.stock), [0, 0, 0, 0, 15, 0]);
  });
  test('every processed cell ends up with an explicit, valid number (the empty ones too), so saving accepts them', () => {
    for (const operation of ['increase', 'decrease']) {
      const r = run(operation, '4', { 'S|Black': '', 'M|Red': '9' });
      assert.equal(r.ok, true);
      for (const k of cells) assert.match(r.stock[k], /^(0|[1-9][0-9]*)$/, `${operation}: ${k}`);
      assert.deepEqual(validateStock(sizes, colors, r.stock, keyOf), {});
    }
  });
  test('the stock passed in is not changed (empty cells stay empty there)', () => {
    const input = { 'S|Black': '', 'S|Red': '3' };
    run('increase', '10', input);
    assert.deepEqual(input, { 'S|Black': '', 'S|Red': '3' });
  });
  test('Set all to keeps working on empty cells as before', () => {
    assert.deepEqual(run('set', '6', allEmpty()), { ok: true, stock: make([6, 6, 6, 6, 6, 6]) });
  });
  test('the overflow protection still applies next to empty cells', () => {
    const input = { ...allEmpty(), 'M|Red': '9007199254740991' };
    const r = run('increase', '1', input);
    assert.deepEqual([r.ok, r.field, r.error], [false, 'amount', BULK_TOO_LARGE_ERROR]);
    assert.equal(input['S|Black'], '');
  });
});

describe('invalid NON-empty cells still block the whole Increase / Decrease', () => {
  const invalid = {
    'letters': 'abc', 'digit and letter': '5a', 'decimal': '2.5', 'negative': '-1', 'negative zero': '-0', 'plus sign': '+5',
    'leading zero 020': '020', 'double zero 00': '00', 'only a space': ' ', 'space around a number': ' 5 ', 'exponent': '1e3', 'hex': '0x10', 'thousands separator': '1,000',
    'above the safe integer range': '9007199254740992',
  };
  for (const operation of ['increase', 'decrease']) {
    for (const [name, value] of Object.entries(invalid)) {
      test(`${operation}: ${name} is refused, with no partial update, even next to valid and empty cells`, () => {
        const input = { 'S|Black': '5', 'S|Red': '', 'M|Black': value, 'M|Red': '12' }; // M|Red is valid, L|* have no entry
        const copy = { ...input };
        const r = run(operation, '3', input);
        assert.deepEqual([r.ok, r.field, r.error], [false, 'cells', BULK_CELLS_ERROR]);
        assert.deepEqual(Object.keys(r.cellErrors), [stockFieldKey('M|Black')], 'only the invalid cell is reported');
        assert.equal(r.cellErrors[stockFieldKey('M|Black')], STOCK_ERROR);
        assert.ok(!('stock' in r), 'no new stock is returned');
        assert.deepEqual(input, copy, 'nothing was changed');
      });
    }
  }
  test('every invalid cell is reported, empty and missing cells are not', () => {
    const broken = { 'S|Black': '5', 'S|Red': '', 'M|Black': '020', 'M|Red': 'abc', 'L|Black': '2.5' }; // L|Red is missing
    const r = run('increase', '3', broken);
    assert.equal(r.field, 'cells');
    assert.deepEqual(Object.keys(r.cellErrors).sort(), ['M|Black', 'M|Red', 'L|Black'].map(stockFieldKey).sort());
  });
  test('an invalid cell is never treated as 0 (Decrease would otherwise leave it at 0)', () => {
    const r = run('decrease', '3', { 'S|Black': 'abc' });
    assert.equal(r.ok, false);
  });
  test('the amount is still checked first and keeps its own message', () => {
    const r = run('increase', '010', { 'S|Black': 'abc' });
    assert.deepEqual([r.ok, r.field, r.error], [false, 'amount', STOCK_ERROR]);
  });
  test('Set all to still repairs invalid cells in one go', () => {
    const r = run('set', '4', { 'S|Black': 'abc', 'S|Red': '', 'M|Black': '020' });
    assert.equal(r.ok, true);
    assert.deepEqual(validateStock(sizes, colors, r.stock, keyOf), {});
  });
});

describe('normal stock validation is unchanged: empty cells that were not processed still block saving', () => {
  test('empty and missing cells are still invalid for validateStock (the save check)', () => {
    const stock = { 'S|Black': '', 'S|Red': '3' };
    const errors = validateStock(sizes, colors, stock, keyOf);
    assert.equal(Object.keys(errors).length, 5, 'the 1 empty and the 4 missing cells');
    assert.ok(stockFieldKey('S|Black') in errors && !(stockFieldKey('S|Red') in errors));
  });
  test('a refused bulk operation does not fill empty cells, so they still block the save', () => {
    const stock = { 'S|Black': '', 'M|Red': 'abc' };
    assert.equal(run('increase', '5', stock).ok, false);
    assert.ok(stockFieldKey('S|Black') in validateStock(sizes, colors, stock, keyOf));
  });
  test('an empty cell the bulk update never touched (e.g. a size added afterwards) still blocks the save', () => {
    const done = run('increase', '5', {}).stock;
    assert.deepEqual(validateStock(sizes, colors, done, keyOf), {});
    const withNewSize = validateStock([...sizes, 'XL'], colors, done, keyOf);
    assert.deepEqual(Object.keys(withNewSize).sort(), ['XL|Black', 'XL|Red'].map(stockFieldKey).sort());
  });
  test('manually clearing a cell after a bulk operation is reported again by the save check', () => {
    const done = run('set', '8', {}).stock;
    assert.ok(stockFieldKey('L|Red') in validateStock(sizes, colors, { ...done, 'L|Red': '' }, keyOf));
  });
});

describe('limits and other cells', () => {
  test('an increase that would leave the safe-integer range is refused as a whole', () => {
    const input = { ...make([1, 2, 3, 4, 5, 6]), 'M|Red': '9007199254740991' };
    const r = run('increase', '1', input);
    assert.deepEqual([r.ok, r.field, r.error], [false, 'amount', BULK_TOO_LARGE_ERROR]);
    assert.equal(input['M|Red'], '9007199254740991');
    assert.equal(input['S|Black'], '1', 'no cell was changed');
  });
  test('cells of sizes/colours that are no longer on the form are left exactly as they are', () => {
    const stock = { ...make([1, 2, 3, 4, 5, 6]), 'XL|Black': 'junk', 'M|Green': '-1' };
    const r = run('increase', '1', stock);
    assert.equal(r.ok, true);
    assert.equal(r.stock['XL|Black'], 'junk');
    assert.equal(r.stock['M|Green'], '-1');
    assert.deepEqual(numbers(r.stock), [2, 3, 4, 5, 6, 7]);
  });
  test('the input map is never mutated and a new object is returned', () => {
    const input = make([3, 0, 10, 25, 1, 100]);
    const copy = { ...input };
    const r = run('increase', '10', input);
    assert.notEqual(r.stock, input);
    assert.deepEqual(input, copy);
  });
  test('no sizes or no colours: nothing to change', () => {
    assert.deepEqual(applyBulkStock('increase', '5', [], ['Black'], { a: '1' }, keyOf), { ok: true, stock: { a: '1' } });
    assert.deepEqual(applyBulkStock('set', '5', ['M'], [], { a: '1' }, keyOf), { ok: true, stock: { a: '1' } });
  });
});

describe('manual editing after a bulk operation', () => {
  test('a cell can be edited by hand afterwards and a following bulk operation uses the edited value', () => {
    let stock = run('increase', '10', make([3, 0, 10, 25, 1, 100])).stock;
    assert.equal(stock['S|Black'], '13');
    stock = { ...stock, 'S|Black': '7' }; // the user types 7 into one cell (the form replaces just that value)
    assert.deepEqual(validateStock(sizes, colors, stock, keyOf), {});
    stock = run('decrease', '2', stock).stock;
    assert.equal(stock['S|Black'], '5');
    assert.equal(stock['S|Red'], '8', 'the other cells keep following the bulk operation');
  });
  test('typing something invalid into a cell afterwards is reported by the existing validation (the save stays blocked)', () => {
    const stock = { ...run('set', '20', {}).stock };
    for (const bad of ['', '-5', 'abc', '020', '2.5']) {
      const errors = validateStock(sizes, colors, { ...stock, 'M|Red': bad }, keyOf);
      assert.deepEqual(Object.keys(errors), [stockFieldKey('M|Red')], `blocked for ${JSON.stringify(bad)}`);
    }
  });
});

describe('saving keeps using the existing validation', () => {
  test('a bulk result passes the same check as typed values, and the numbers are exactly the shown values', () => {
    const r = run('decrease', '2', make([10, 1, 0, 2, 3, 100]));
    assert.deepEqual(validateStock(sizes, colors, r.stock, keyOf), {});
    assert.deepEqual(numbers(r.stock), [8, 0, 0, 0, 1, 98]);
  });
  test('a refused bulk operation leaves invalid cells invalid, so the save is still blocked', () => {
    const stock = { ...make([1, 2, 3, 4, 5, 6]), 'M|Red': '020' };
    assert.equal(run('increase', '1', stock).ok, false);
    assert.ok(stockFieldKey('M|Red') in validateStock(sizes, colors, stock, keyOf));
  });
});

describe('ProductForm.tsx is wired to the bulk helper and never saves by itself', () => {
  const src = fs.readFileSync(new URL('../src/pages/admin/ProductForm.tsx', import.meta.url), 'utf8');
  const bulkFn = src.match(/const applyBulk = \(\) => \{[\s\S]*?\n  \};\n/)?.[0] ?? '';
  test('applyBulk exists and uses the shared helper', () => {
    assert.ok(bulkFn.length > 0, 'applyBulk was found');
    assert.match(src, /import \{[^}]*applyBulkStock[^}]*\} from '\.\.\/\.\.\/utils\/stock'/);
    assert.match(bulkFn, /applyBulkStock\(bulk\.operation, bulk\.amount, form\.sizes, colorNames, form\.stock, variantKey\)/);
  });
  test('applying only changes the form state: no API call, no save(), no navigation, no toast', () => {
    assert.ok(!/adminService|save\(|navigate\(|toast\(|fetch\(/.test(bulkFn));
    assert.match(bulkFn, /setForm\(/);
  });
  test('the Apply button is type="button" and Enter in the amount input applies instead of submitting the form', () => {
    assert.match(src, /<button type="button"[^>]*onClick=\{applyBulk\}>Apply<\/button>/);
    assert.match(src, /onKeyDown=\{\(e\) => \{ if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); applyBulk\(\); \} \}\}/);
  });
  test('the controls are the required ones, placed above the stock table', () => {
    for (const text of ['Bulk stock update', 'Increase by', 'Decrease by', 'Set all to']) assert.ok(src.includes(text), text);
    assert.match(src, /aria-label="Bulk stock operation"/);
    assert.match(src, /aria-label="Bulk stock amount"/);
    assert.ok(src.indexOf('>Bulk stock update</h3>') > 0 && src.indexOf('>Bulk stock update</h3>') < src.indexOf('<table'), 'bulk controls come before the table');
  });
  test('the amount is a text input, so what was typed (e.g. "010") is validated, not a number input', () => {
    assert.match(src, /type="text"[^>]*aria-label="Bulk stock amount"/);
  });
  test('the existing save validation is still in place and the message is still defined only once', () => {
    assert.match(src, /Object\.assign\(e, validateStock\(/);
    assert.match(src, /const errs = validate\(\);[\s\S]{0,80}if \(Object\.keys\(errs\)\.length\) \{[^}]*return;/);
    assert.ok(!src.includes('Please enter a valid number'));
  });
});
