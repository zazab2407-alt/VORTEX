// Tests for the saved-data checks in src/utils/storageShape.ts and for how the hook and contexts use them.
// Plain node:test, like the other client tests. The hook and contexts need React and a DOM, so their wiring is checked from source;
// the behaviour is covered by testing the pure helpers they call. Browser behaviour is checked separately.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readStored, sanitizeCartItems, sanitizeCoupon, isCartItem } from '../src/utils/storageShape.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const ID_A = '507f1f77bcf86cd799439011';
const ID_B = '507f1f77bcf86cd799439012';

const line = (over = {}) => ({
  key: `${ID_A}|M|Black`, productId: ID_A, slug: 'tee', name: 'Tee', image: 'https://img.test/a.jpg',
  unitPrice: 25.5, size: 'M', color: 'Black', quantity: 2, maxStock: 7, ...over,
});
const without = (obj, field) => { const { [field]: _omitted, ...rest } = obj; return rest; };
const fakeStorage = (data) => ({ getItem: (k) => (k in data ? data[k] : null) });
const WRONG_TOP_LEVEL = [{}, 'x', 123, true, false, null, undefined];
// A sample sanitizer for the readStored tests (the real ones are the cart and coupon sanitizers below).
const onlyStrings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

describe('dead code stays removed', () => {
  test('storageShape no longer exports sanitizeIds (the wishlist lives on the server now)', async () => {
    const mod = await import('../src/utils/storageShape.ts'); assert.equal('sanitizeIds' in mod, false);
    assert.doesNotMatch(readFileSync(new URL('../src/utils/storageShape.ts', import.meta.url), 'utf8'), /sanitizeIds/);
  });
  test('routing no longer exports isCustomerOnlyPath / CUSTOMER_ONLY_ROOTS (nothing in the app used them)', async () => {
    const mod = await import('../src/utils/routing.ts'); assert.equal('isCustomerOnlyPath' in mod, false);
    assert.doesNotMatch(readFileSync(new URL('../src/utils/routing.ts', import.meta.url), 'utf8'), /isCustomerOnlyPath|CUSTOMER_ONLY_ROOTS/);
  });
});

describe('readStored (missing, invalid and throwing storage)', () => {
  test('missing key returns the initial value', () => {
    assert.deepEqual(readStored(fakeStorage({}), 'k', ['init']), ['init']);
  });
  test('empty string returns the initial value', () => {
    assert.deepEqual(readStored(fakeStorage({ k: '' }), 'k', ['init']), ['init']);
  });
  test('invalid JSON returns the initial value', () => {
    for (const raw of ['{bad', '[1,', 'undefined', "{'a':1}", '[', 'NaN']) {
      assert.deepEqual(readStored(fakeStorage({ k: raw }), 'k', ['init'], onlyStrings), ['init'], raw);
    }
  });
  test('getItem throwing returns the initial value', () => {
    const boom = { getItem() { throw new Error('SecurityError'); } };
    assert.deepEqual(readStored(boom, 'k', ['init'], onlyStrings), ['init']);
    assert.equal(readStored(boom, 'k', null), null);
  });
  test('a throwing sanitizer returns the initial value instead of crashing', () => {
    const bad = () => { throw new Error('boom'); };
    assert.deepEqual(readStored(fakeStorage({ k: '[1]' }), 'k', ['init'], bad), ['init']);
  });
  test('valid JSON is sanitized, not trusted', () => {
    assert.deepEqual(readStored(fakeStorage({ k: '{"a":1}' }), 'k', ['init'], onlyStrings), []);
    assert.deepEqual(readStored(fakeStorage({ k: '["a",1,"b"]' }), 'k', ['init'], onlyStrings), ['a', 'b']);
  });
  test('without a sanitizer the parsed value is returned as before', () => {
    assert.deepEqual(readStored(fakeStorage({ k: '{"a":1}' }), 'k', null), { a: 1 });
  });
  test('reads the requested key only', () => {
    assert.deepEqual(readStored(fakeStorage({ other: '["x"]', k: '["y"]' }), 'k', [], onlyStrings), ['y']);
  });
});

describe('sanitizeCartItems and isCartItem (cart lines)', () => {
  test('wrong top-level types become an empty cart', () => {
    for (const v of WRONG_TOP_LEVEL) assert.deepEqual(sanitizeCartItems(v), [], String(v));
    assert.deepEqual(sanitizeCartItems(line()), [], 'a single line object that is not wrapped in an array');
  });
  test('non-object entries are dropped (null, arrays, primitives)', () => {
    assert.deepEqual(sanitizeCartItems([null, undefined, 5, 'x', true, [], [line()], () => 1]), []);
  });
  test('a valid line is kept unchanged, as the same object', () => {
    const l = line();
    const out = sanitizeCartItems([l]);
    assert.equal(out.length, 1);
    assert.equal(out[0], l);
    assert.deepEqual(out[0], line());
  });
  test('the cart key is never generated, rewritten or compared with productId/size/color', () => {
    const odd = line({ key: 'custom-key-that-does-not-match' });
    assert.equal(sanitizeCartItems([odd])[0].key, 'custom-key-that-does-not-match');
    assert.equal(isCartItem(without(line(), 'key')), false);
  });
  test('every required field is needed', () => {
    for (const f of ['key', 'productId', 'slug', 'name', 'size', 'color', 'unitPrice', 'quantity', 'maxStock']) {
      assert.equal(isCartItem(without(line(), f)), false, `missing ${f}`);
    }
  });
  test('string fields must be strings (no coercion)', () => {
    for (const f of ['key', 'productId', 'slug', 'name', 'size']) {
      for (const bad of [5, null, true, {}, [], undefined]) assert.equal(isCartItem(line({ [f]: bad })), false, `${f}=${String(bad)}`);
    }
    // colour: a name, or null for a product without colour options. Anything else is refused.
    for (const bad of [5, true, {}, [], undefined]) assert.equal(isCartItem(line({ color: bad })), false, `color=${String(bad)}`);
    assert.equal(isCartItem(line({ color: null })), true, 'null colour = a product without colour options');
    assert.equal(isCartItem(line({ size: '', color: '' })), true, 'empty strings are still strings');
  });
  test('numeric fields must be finite numbers (no coercion)', () => {
    for (const f of ['unitPrice', 'maxStock']) {
      for (const bad of ['5', NaN, Infinity, -Infinity, null, true, {}, [], undefined]) assert.equal(isCartItem(line({ [f]: bad })), false, `${f}=${String(bad)}`);
    }
    for (const ok of [0, 25.5, 1e6]) assert.equal(isCartItem(line({ unitPrice: ok, maxStock: ok })), true, String(ok));
  });
  test('quantity must be an integer of at least 1', () => {
    for (const bad of [0, -1, 1.5, 0.5, NaN, Infinity, '2', null, true, [], {}, undefined]) assert.equal(isCartItem(line({ quantity: bad })), false, `quantity=${String(bad)}`);
    for (const ok of [1, 2, 99, 1000]) assert.equal(isCartItem(line({ quantity: ok })), true, String(ok));
  });
  test('image may be absent (a product without images is saved without it) but never a non-string', () => {
    const noImage = without(line(), 'image');
    assert.equal(isCartItem(noImage), true);
    assert.deepEqual(sanitizeCartItems([noImage]), [noImage], 'kept as saved, with no default invented');
    assert.equal('image' in sanitizeCartItems([noImage])[0], false);
    assert.equal(isCartItem(line({ image: '' })), true);
    for (const bad of [null, 5, true, {}, []]) assert.equal(isCartItem(line({ image: bad })), false, `image=${String(bad)}`);
  });
  test('extra unknown fields do not make a line invalid and are preserved', () => {
    const l = line({ extra: 'kept' });
    assert.equal(sanitizeCartItems([l])[0].extra, 'kept');
  });
  test('mixed valid and invalid lines: valid ones are kept in their original order', () => {
    const a = line({ key: 'a', quantity: 1 });
    const b = line({ key: 'b', quantity: 3 });
    const c = line({ key: 'c', quantity: 5 });
    const out = sanitizeCartItems([c, null, line({ quantity: 0 }), a, {}, 'x', line({ unitPrice: '1' }), b]);
    assert.deepEqual(out.map((i) => i.key), ['c', 'a', 'b']);
    assert.equal(out[0], c);
  });
  test('does not mutate its input array or the line objects', () => {
    const l = Object.freeze(line());
    const input = Object.freeze([l, null, Object.freeze(line({ quantity: 0 }))]);
    assert.deepEqual(sanitizeCartItems(input), [l]);
    assert.equal(input.length, 3);
    assert.deepEqual(l, line());
  });
  test('survives a JSON round trip, which is how saved carts come back', () => {
    const saved = JSON.stringify([line({ image: undefined }), line({ key: 'b' })]);
    const out = readStored(fakeStorage({ vortex_cart: saved }), 'vortex_cart', [], sanitizeCartItems);
    assert.equal(out.length, 2);
    assert.equal('image' in out[0], false);
  });
});

describe('sanitizeCoupon', () => {
  test('keeps non-empty strings exactly as saved', () => {
    assert.equal(sanitizeCoupon('SAVE10'), 'SAVE10');
    assert.equal(sanitizeCoupon('  spaced code '), '  spaced code ');
    assert.equal(sanitizeCoupon('a'), 'a');
  });
  test('everything else becomes null', () => {
    for (const bad of ['', '   ', '\n', 5, 0, true, false, null, undefined, {}, { code: 'X' }, [], ['SAVE10']]) assert.equal(sanitizeCoupon(bad), null, String(bad));
  });
  test('works through readStored for a saved coupon', () => {
    assert.equal(readStored(fakeStorage({ c: '"SAVE10"' }), 'c', null, sanitizeCoupon), 'SAVE10');
    assert.equal(readStored(fakeStorage({ c: '{"a":1}' }), 'c', null, sanitizeCoupon), null);
    assert.equal(readStored(fakeStorage({ c: 'null' }), 'c', null, sanitizeCoupon), null);
    assert.equal(readStored(fakeStorage({}), 'c', null, sanitizeCoupon), null);
  });
});

describe('source wiring (hook and contexts)', () => {
  const shape = read('../src/utils/storageShape.ts');
  const hook = read('../src/hooks/useLocalStorage.ts');
  const cart = read('../src/context/CartContext.tsx');
  const wishlist = read('../src/context/WishlistContext.tsx');

  test('storageShape.ts is pure: no React, DOM, storage globals or import.meta in its code', () => {
    const code = shape.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/from 'react'|import\.meta|localStorage|sessionStorage|window\.|document\./.test(code));
    const runtimeImports = [...code.matchAll(/^import (?!type)/gm)];
    assert.equal(runtimeImports.length, 0, 'only type imports are allowed');
  });
  test('the hook reads through readStored and accepts an optional sanitizer', () => {
    assert.match(hook, /import \{ readStored \} from '\.\.\/utils\/storageShape'/);
    assert.match(hook, /sanitize\?: \(value: unknown\) => T/);
    assert.match(hook, /readStored\(localStorage, key, initial, sanitize\)/);
  });
  test('the hook still survives localStorage itself being unavailable', () => {
    assert.match(hook, /try \{\s*return readStored\([^)]*\);\s*\} catch \{\s*return initial;/);
  });
  test('the hook keeps its existing save-effect unchanged', () => {
    assert.match(hook, /useEffect\(\(\) => \{\s*try \{ localStorage\.setItem\(key, JSON\.stringify\(value\)\); \} catch \{ \/\* storage unavailable \*\/ \}\s*\}, \[key, value\]\);/);
    assert.match(hook, /return \[value, setValue\] as const;/);
  });
  test('CartContext sanitizes the account-scoped cart and coupon', () => {
    assert.match(cart, /import \{ sanitizeCartItems, sanitizeCoupon \} from '\.\.\/utils\/storageShape'/);
    assert.match(cart, /const cartKey = cartKeyFor\(scope\);/);
    assert.match(cart, /useLocalStorage<CartItem\[\]>\(cartKey, \[\], sanitizeCartItems\)/);
    assert.match(cart, /useLocalStorage<string \| null>\(couponKey, null, sanitizeCoupon\)/);
  });
  test('WishlistContext no longer keeps the wishlist in localStorage (accounts: server only; guests: none)', () => {
    assert.doesNotMatch(wishlist, /useLocalStorage|vortex_wishlist|sanitizeIds/);
    assert.match(wishlist, /new WishlistStore\(wishlistService\)/);
  });
  test('the existing product-id filtering is still in place', async () => {
    assert.match(cart, /items\.some\(\(i\) => !isValidId\(i\.productId\)\)\) setItems\(\(l\) => l\.filter\(\(i\) => isValidId\(i\.productId\)\)\)/);
    // Wishlist ids now come from the server and are validated by the store itself before they reach the screen
    // (checked by behaviour, not by source text: both reply shapes the server may send are fed junk, and only valid unique ids come out)
    const { WishlistStore } = await import('../src/utils/wishlistStore.ts');
    const good = ['a'.repeat(24), 'b'.repeat(24)];
    const junk = ['not-an-id', good[0], good[0], 5, null, '{"$ne":1}', good[1]];
    const replies = [{ shape: 'array', reply: junk, unavailable: 0 }, { shape: 'object', reply: { ids: junk, unavailable: 2 }, unavailable: 2 }];
    for (const { shape, reply, unavailable } of replies) {
      const store = new WishlistStore({ list: async () => reply, add: async () => {}, remove: async () => {} });
      store.setOwner({ kind: 'user', id: 'c'.repeat(24) });
      await new Promise((resolve) => setImmediate(resolve));
      const snap = store.getSnapshot();
      assert.equal(snap.status, 'ready', shape);
      assert.deepEqual(snap.ids, good, `${shape} reply: only valid, unique ids reach the screen, in order`);
      assert.equal(snap.unavailable, unavailable, `${shape} reply: the unavailable count is read from the object shape only`);
    }
  });
  test('no other file calls useLocalStorage without a decision about its sanitizer', () => {
    const files = ['../src/context/CartContext.tsx', '../src/context/WishlistContext.tsx'];
    const calls = files.flatMap((f) => [...read(f).matchAll(/useLocalStorage<[^>]*>\(([^)]*)\)/g)].map((m) => m[1]));
    assert.equal(calls.length, 2, 'only the cart (items and coupon) still uses browser storage; the wishlist does not');
    for (const args of calls) assert.match(args, /sanitize(CartItems|Coupon)$/);
  });
});
