// The arithmetic of a cart's lines (src/utils/cartLines.ts): guest cart operations, quantity and stock rules, quote application.
// Pure functions, so no browser is needed. Account behaviour (who owns the lines) is covered by cartScope.test.mjs and cartProvider.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine, applyQuote, cartCount, cartSubtotal, changeLineVariant, lineKey, removeLine, setLineQuantity } from '../src/utils/cartLines.ts';
import { mergeCartLines } from '../src/utils/cartScope.ts';

const ID1 = '507f1f77bcf86cd799439011';
const ID2 = '507f1f77bcf86cd799439012';
const product = (over = {}) => ({ productId: ID1, slug: 'tee', name: 'Tee', image: '/i.jpg', unitPrice: 20, size: 'M', color: 'Black', quantity: 1, maxStock: 5, ...over });
const lines = (...items) => items.reduce((acc, it) => addLine(acc, it).lines, []);

describe('guest cart operations: add, update, remove', () => {
  test('adding a product creates a line with a stable key and the requested quantity', () => {
    const r = addLine([], product({ quantity: 2 }));
    assert.equal(r.ok, true);
    assert.equal(r.lines.length, 1);
    assert.equal(r.lines[0].key, lineKey(ID1, 'M', 'Black'));
    assert.equal(r.lines[0].quantity, 2);
  });
  test('adding the same variant again raises the quantity instead of adding a second line', () => {
    const r = addLine(lines(product({ quantity: 2 })), product({ quantity: 1 }));
    assert.equal(r.lines.length, 1);
    assert.equal(r.lines[0].quantity, 3);
  });
  test('a different size or colour is a different line', () => {
    const l = lines(product(), product({ size: 'L' }), product({ color: 'Red' }), product({ productId: ID2 }));
    assert.equal(l.length, 4);
    assert.equal(new Set(l.map((i) => i.key)).size, 4);
  });
  test('setLineQuantity changes only the chosen line', () => {
    const l = lines(product(), product({ size: 'L' }));
    const out = setLineQuantity(l, l[1].key, 3);
    assert.deepEqual(out.map((i) => i.quantity), [1, 3]);
  });
  test('removeLine removes only the chosen line; an unknown key changes nothing', () => {
    const l = lines(product(), product({ size: 'L' }));
    assert.deepEqual(removeLine(l, l[0].key).map((i) => i.size), ['L']);
    assert.deepEqual(removeLine(l, 'nope'), l);
  });
  test('count and subtotal reflect the lines (the subtotal is only a local estimate; the server prices the order)', () => {
    const l = lines(product({ quantity: 2, unitPrice: 19.99 }), product({ size: 'L', quantity: 3, unitPrice: 10 }));
    assert.equal(cartCount(l), 5);
    assert.equal(cartSubtotal(l), 69.98);
    assert.equal(cartCount([]), 0);
    assert.equal(cartSubtotal([]), 0);
  });
  test('inputs are never mutated', () => {
    const l = Object.freeze(lines(product()).map((i) => Object.freeze({ ...i })));
    assert.doesNotThrow(() => { addLine(l, product()); setLineQuantity(l, l[0].key, 2); removeLine(l, l[0].key); changeLineVariant(l, l[0].key, 'L', 'Red', 5); });
  });
});

describe('stock and quantity limits', () => {
  test('a variant with no stock cannot be added', () => {
    const r = addLine([], product({ maxStock: 0 }));
    assert.equal(r.ok, false);
    assert.match(r.message, /out of stock/i);
    assert.deepEqual(r.lines, []);
  });
  test('adding more than the line limit is refused and the cart is unchanged', () => {
    const r = addLine([], product({ quantity: 6, maxStock: 5 }));
    assert.equal(r.ok, false);
    assert.equal(r.message, 'You cannot add more of this item', 'the message never reveals a number');
  });
  test('the message does not reveal how many the cart already holds', () => {
    const r = addLine(lines(product({ quantity: 4 })), product({ quantity: 2 }));
    assert.equal(r.ok, false);
    assert.equal(r.message, 'You already have the most of this item allowed in your cart');
    assert.doesNotMatch(r.message, /\d/);
    assert.equal(r.lines[0].quantity, 4, 'unchanged');
  });
  test('exactly the stock is allowed', () => {
    assert.equal(addLine(lines(product({ quantity: 4 })), product({ quantity: 1 })).lines[0].quantity, 5);
  });
  test('setLineQuantity never goes below 1 or above the line\'s stock', () => {
    const l = lines(product({ quantity: 2 }));
    assert.equal(setLineQuantity(l, l[0].key, 0)[0].quantity, 1);
    assert.equal(setLineQuantity(l, l[0].key, -4)[0].quantity, 1);
    assert.equal(setLineQuantity(l, l[0].key, 99)[0].quantity, 5);
  });
  test('a line whose stock fell to 0 can still be set to 1 (never 0) so it can be reviewed and removed', () => {
    const l = [{ ...lines(product())[0], maxStock: 0 }];
    assert.equal(setLineQuantity(l, l[0].key, 3)[0].quantity, 1);
  });
});

describe('duplicate variants and variant changes', () => {
  test('changing a line to a variant that is already in the cart merges them, capped at the new stock', () => {
    const l = lines(product({ quantity: 3 }), product({ size: 'L', quantity: 4 }));
    const out = changeLineVariant(l, l[0].key, 'L', 'Black', 5);
    assert.equal(out.length, 1);
    assert.equal(out[0].size, 'L');
    assert.equal(out[0].quantity, 5, '3 + 4 capped at 5');
  });
  test('changing to a new variant renames the line and keeps the quantity within the new stock', () => {
    const l = lines(product({ quantity: 4 }));
    const out = changeLineVariant(l, l[0].key, 'XL', 'Black', 2);
    assert.equal(out[0].key, lineKey(ID1, 'XL', 'Black'));
    assert.equal(out[0].quantity, 2);
    assert.equal(out[0].maxStock, 2);
  });
  test('an unknown key or an unchanged variant changes nothing', () => {
    const l = lines(product());
    assert.equal(changeLineVariant(l, 'nope', 'L', 'Red', 3), l);
    assert.equal(changeLineVariant(l, l[0].key, 'M', 'Black', 9), l);
  });
});

describe('guest to account merge quantity rules', () => {
  const account = () => lines(product({ quantity: 2 }), product({ productId: ID2, quantity: 1 }));
  const guest = () => lines(product({ quantity: 1 }), product({ size: 'L', quantity: 2 }));
  test('duplicate variants add up once, other lines are appended after the account\'s own lines', () => {
    const merged = mergeCartLines(account(), guest());
    assert.deepEqual(merged.map((i) => [i.productId === ID1 ? 'p1' : 'p2', i.size, i.quantity]), [['p1', 'M', 3], ['p2', 'M', 1], ['p1', 'L', 2]]);
  });
  test('quantities never exceed the stock limit', () => {
    const merged = mergeCartLines(lines(product({ quantity: 4, maxStock: 5 })), lines(product({ quantity: 4, maxStock: 5 })));
    assert.equal(merged[0].quantity, 5);
  });
  test('a guest line larger than its own stock limit is brought back within it', () => {
    const stale = [{ ...lines(product({ size: 'S' }))[0], quantity: 9, maxStock: 3 }];
    assert.equal(mergeCartLines([], stale)[0].quantity, 3);
  });
  test('merging twice the SAME guest cart would double it, which is why the guest cart is removed right after a successful merge', () => {
    const once = mergeCartLines(account(), guest());
    const twice = mergeCartLines(once, guest());
    assert.notDeepEqual(once, twice, 'documents the hazard that the idempotent absorb step (cartScope.test.mjs) prevents');
  });
  test('an empty guest cart changes nothing', () => {
    assert.deepEqual(mergeCartLines(account(), []), account());
  });
});

describe('applying the server quote (price and quantity limit are the server\'s decision; the real stock is never sent)', () => {
  const q = (over = {}) => ({ productId: ID1, size: 'M', color: 'Black', quantity: 3, name: 'Tee', inStock: true, maxQuantity: 5, status: 'ok', unitPrice: 20, image: '/i.jpg', ...over });
  test('quantities above the server quantity limit are trimmed and the product name is reported', () => {
    const l = lines(product({ quantity: 5, maxStock: 9 }));
    const r = applyQuote(l, [q({ maxQuantity: 2 })]);
    assert.equal(r.lines[0].quantity, 2);
    assert.deepEqual(r.trimmed, ['Tee']);
    assert.equal(r.changed, true);
  });
  test('the server price and quantity limit replace what was saved', () => {
    const r = applyQuote(lines(product({ unitPrice: 20, maxStock: 5 })), [q({ unitPrice: 25, maxQuantity: 8 })]);
    assert.equal(r.lines[0].unitPrice, 25);
    assert.equal(r.lines[0].maxStock, 8);
    assert.deepEqual(r.trimmed, []);
  });
  test('unavailable lines are left exactly as they are (the page shows them as unavailable)', () => {
    const l = lines(product());
    const r = applyQuote(l, [q({ status: 'unavailable', inStock: false, maxQuantity: 0 })]);
    assert.equal(r.changed, false);
    assert.equal(r.lines, l);
  });
  test('a quote that changes nothing returns the very same array (no pointless re-render)', () => {
    const l = lines(product({ quantity: 2, maxStock: 5, unitPrice: 20 }));
    const r = applyQuote(l, [q({ maxQuantity: 5, unitPrice: 20 })]);
    assert.equal(r.changed, false);
    assert.equal(r.lines, l);
  });
  test('quote lines for products that are not in the cart are ignored', () => {
    const l = lines(product());
    assert.equal(applyQuote(l, [q({ productId: ID2 })]).changed, false);
  });
});
