// Stock validation of the admin product form (client/src/pages/admin/ProductForm.tsx uses client/src/utils/stock.ts).
// node:test only; Node runs the .ts helper directly. The form itself is covered by the wiring test at the bottom.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STOCK_ERROR, stockError, stockFieldKey, validateStock, parseStock } from '../src/utils/stock.ts';

const MESSAGE = 'Please enter a valid number (0 or greater).';
const keyOf = (size, color) => `${size}|${color}`;

describe('the error message', () => {
  test('is exactly the required text', () => assert.equal(STOCK_ERROR, MESSAGE));
});

describe('valid stock values', () => {
  for (const v of ['0', '1', '9', '10', '25', '100', '1000000', '9007199254740991']) {
    test(`accepts ${JSON.stringify(v)}`, () => assert.equal(stockError(v), null));
  }
  test('0 is a value, not "empty"', () => {
    assert.equal(stockError('0'), null);
    assert.deepEqual(validateStock(['M'], ['Black'], { 'M|Black': '0' }, keyOf), {});
    assert.equal(parseStock('0'), 0);
  });
});

describe('invalid stock values (each gets the error message)', () => {
  const bad = {
    'empty string': '', 'missing (undefined)': undefined, 'null': null,
    'negative': '-5', 'negative zero': '-0', 'plus sign': '+5',
    'letters': 'abc', 'letter after digit': '1a', 'letter before digit': 'a1',
    'leading zero 020': '020', 'leading zero 030': '030', 'double zero 00': '00', 'triple zero': '000', 'leading zero 05': '05',
    'decimal 2.5': '2.5', 'trailing dot': '2.', 'leading dot': '.5', 'decimal zero 0.0': '0.0',
    'exponent': '1e3', 'hex': '0x10', 'thousands separator': '1,000', 'NaN': 'NaN', 'Infinity': 'Infinity',
    'leading space': ' 5', 'trailing space': '5 ', 'only a space': ' ', 'trailing newline': '5\n',
    'arabic-indic digits': '١٢', 'fullwidth digits': '１２',
    'above the safe integer range': '9007199254740992', 'far above the safe integer range': '99999999999999999999',
  };
  for (const [name, v] of Object.entries(bad)) test(`rejects ${name}`, () => assert.equal(stockError(v), MESSAGE));
});

describe('validating every size/colour field', () => {
  const sizes = ['S', 'M', 'L'];
  const colors = ['Black', 'Red'];

  test('all valid -> no errors, so the save may proceed', () => {
    const stock = { 'S|Black': '0', 'S|Red': '5', 'M|Black': '12', 'M|Red': '0', 'L|Black': '100', 'L|Red': '1' };
    assert.deepEqual(validateStock(sizes, colors, stock, keyOf), {});
  });

  test('several invalid fields are all reported, each under its own key; valid ones are not', () => {
    const stock = { 'S|Black': '020', 'S|Red': '5', 'M|Black': '-5', 'M|Red': 'abc', 'L|Black': '2.5', 'L|Red': '' };
    const errors = validateStock(sizes, colors, stock, keyOf);
    assert.deepEqual(Object.keys(errors).sort(), ['S|Black', 'M|Black', 'M|Red', 'L|Black', 'L|Red'].map(stockFieldKey).sort());
    for (const message of Object.values(errors)) assert.equal(message, MESSAGE);
    assert.ok(!(stockFieldKey('S|Red') in errors), 'a valid value has no error');
  });

  test('combinations that have no value at all are invalid (nothing is silently treated as 0)', () => {
    const errors = validateStock(sizes, colors, { 'S|Black': '3' }, keyOf);
    assert.equal(Object.keys(errors).length, 5);
    assert.ok(!(stockFieldKey('S|Black') in errors));
  });

  test('the error disappears once the value becomes valid', () => {
    const stock = { 'M|Black': '020' };
    assert.ok(stockFieldKey('M|Black') in validateStock(['M'], ['Black'], stock, keyOf));
    stock['M|Black'] = '20';
    assert.deepEqual(validateStock(['M'], ['Black'], stock, keyOf), {});
  });

  test('stale values of sizes/colours that were removed from the form are ignored', () => {
    const stock = { 'M|Black': '4', 'XL|Black': 'junk', 'M|Green': '-1' };
    assert.deepEqual(validateStock(['M'], ['Black'], stock, keyOf), {});
  });

  test('no sizes or no colours -> nothing to validate', () => {
    assert.deepEqual(validateStock([], ['Black'], {}, keyOf), {});
    assert.deepEqual(validateStock(['M'], [], {}, keyOf), {});
  });
});

describe('saving', () => {
  const stock = { 'M|Black': '0', 'M|Red': '25', 'L|Black': '100', 'L|Red': '7' };
  test('is blocked while any stock input is invalid (the form refuses to submit when the error map is not empty)', () => {
    for (const badValue of ['', '-5', 'abc', '020', '030', '00', '2.5']) {
      const errors = validateStock(['M', 'L'], ['Black', 'Red'], { ...stock, 'L|Red': badValue }, keyOf);
      assert.ok(Object.keys(errors).length > 0, `blocked for ${JSON.stringify(badValue)}`);
    }
  });
  test('succeeds when all values are valid, and the numbers sent are exactly the typed values (0 stays 0, nothing is coerced)', () => {
    assert.deepEqual(validateStock(['M', 'L'], ['Black', 'Red'], stock, keyOf), {});
    assert.deepEqual(Object.values(stock).map(parseStock), [0, 25, 100, 7]);
  });
  test('existing valid stock values are preserved unchanged', () => {
    const loaded = Object.fromEntries([3, 0, 48].map((n, i) => [`S${i}|Black`, String(n)])); // ProductForm loads stock as String(n)
    assert.deepEqual(validateStock(['S0', 'S1', 'S2'], ['Black'], loaded, keyOf), {});
    assert.deepEqual(Object.values(loaded).map(parseStock), [3, 0, 48]);
  });
});

describe('ProductForm.tsx is wired to the validation', () => {
  const src = fs.readFileSync(new URL('../src/pages/admin/ProductForm.tsx', import.meta.url), 'utf8');
  test('validate() includes the stock check, so an invalid stock input blocks the save', () => {
    assert.match(src, /import \{[^}]*validateStock[^}]*\} from '\.\.\/\.\.\/utils\/stock'/);
    assert.match(src, /Object\.assign\(e, validateStock\(/);
    assert.match(src, /const errs = validate\(\);[\s\S]{0,80}if \(Object\.keys\(errs\)\.length\) \{[^}]*return;/);
  });
  test('the old silent coercion of stock to 0 is gone', () => {
    assert.ok(!/Math\.floor\(Number\(form\.stock/.test(src));
    assert.ok(!/form\.stock\[[^\]]*\]\s*\?\?\s*0/.test(src));
  });
  test('stock inputs are text inputs (so "020", "2.5", "abc" are seen as typed) with an inline, accessible error', () => {
    assert.match(src, /type="text"[^>]*aria-label=\{[^}]*Stock for /); // the label is "Stock for <size> <colour>", or "Stock for <size>" for a colourless product
    assert.match(src, /aria-invalid=\{!!err\}/);
    assert.match(src, /role="alert"[^>]*>\{err\}<\/p>/);
  });
  test('the message is not redefined in the form (single source of truth)', () => assert.ok(!src.includes('Please enter a valid number')));
});
