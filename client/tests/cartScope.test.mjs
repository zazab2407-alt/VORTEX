import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  absorbGuestCart, cartKeyFor, clearScope, couponKeyFor, mergeCartLines, purgeLegacyCart, scopeFor, GUEST_SCOPE, LEGACY_CART_KEY, LEGACY_COUPON_KEY,
} from '../src/utils/cartScope.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** In-memory storage. `failWrites` makes every write throw, like a full or blocked localStorage. */
class FakeStore {
  constructor(initial = {}, { failWrites = false } = {}) { this.map = new Map(Object.entries(initial)); this.failWrites = failWrites; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { if (this.failWrites) throw new Error('quota'); this.map.set(k, String(v)); }
  removeItem(k) { if (this.failWrites) throw new Error('blocked'); this.map.delete(k); }
  has(k) { return this.map.has(k); }
  json(k) { return this.map.has(k) ? JSON.parse(this.map.get(k)) : null; }
}

const line = (productId, size, color, quantity, maxStock = 10, extra = {}) => ({
  key: `${productId}|${size}|${color}`, productId, slug: `slug-${productId}`, name: `Item ${productId}`, size, color,
  quantity, unitPrice: 100, maxStock, image: `/img/${productId}.jpg`, ...extra,
});
const accountA = scopeFor('acc-A');
const accountB = scopeFor('acc-B');

describe('scopes and keys', () => {
  test('guests and each account get different scopes and storage keys', () => {
    assert.equal(scopeFor(null), GUEST_SCOPE);
    assert.equal(scopeFor(undefined), GUEST_SCOPE);
    assert.notEqual(accountA, accountB);
    assert.notEqual(cartKeyFor(accountA), cartKeyFor(accountB));
    assert.notEqual(cartKeyFor(accountA), cartKeyFor(GUEST_SCOPE));
    assert.notEqual(couponKeyFor(accountA), couponKeyFor(accountB));
  });
});

describe('account isolation', () => {
  test('account B never sees account A cart, even on the same browser', () => {
    const store = new FakeStore();
    absorbGuestCart(store, accountA); // A is signed in
    store.setItem(cartKeyFor(accountA), JSON.stringify([line('p1', 'M', 'Black', 2)]));
    absorbGuestCart(store, accountB); // B signs in on the same browser
    assert.equal(store.getItem(cartKeyFor(accountB)), null, 'B starts empty');
    assert.deepEqual(store.json(cartKeyFor(accountA)).map((l) => l.productId), ['p1'], 'A cart untouched');
  });

  test('logout (guest scope) never shows the previous account cart', () => {
    const store = new FakeStore({ [cartKeyFor(accountA)]: JSON.stringify([line('p1', 'M', 'Black', 2)]) });
    absorbGuestCart(store, GUEST_SCOPE); // after logout
    assert.equal(store.getItem(cartKeyFor(GUEST_SCOPE)), null);
    assert.deepEqual(store.json(cartKeyFor(accountA)).map((l) => l.productId), ['p1'], 'A cart still saved for next login');
  });

  test('switching back to A restores only A cart, after B has used the browser', () => {
    const store = new FakeStore();
    store.setItem(cartKeyFor(accountA), JSON.stringify([line('p1', 'M', 'Black', 1)]));
    store.setItem(cartKeyFor(accountB), JSON.stringify([line('p2', 'L', 'Red', 3)]));
    absorbGuestCart(store, accountA);
    assert.deepEqual(store.json(cartKeyFor(accountA)).map((l) => l.productId), ['p1']);
    assert.deepEqual(store.json(cartKeyFor(accountB)).map((l) => l.productId), ['p2']);
  });
});

describe('guest to account merge', () => {
  test('guest items move into the account and the guest cart is cleared', () => {
    const store = new FakeStore({
      [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]),
      [cartKeyFor(accountA)]: JSON.stringify([line('p1', 'M', 'Black', 2)]),
    });
    absorbGuestCart(store, accountA);
    assert.equal(store.getItem(cartKeyFor(GUEST_SCOPE)), null, 'guest cart removed after merge');
    assert.deepEqual(store.json(cartKeyFor(accountA)).map((l) => [l.productId, l.quantity]), [['p1', 2], ['p2', 1]]);
  });

  test('same variant adds quantities but never goes beyond the stock limit', () => {
    const store = new FakeStore({
      [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p1', 'M', 'Black', 4, 5)]),
      [cartKeyFor(accountA)]: JSON.stringify([line('p1', 'M', 'Black', 3, 5)]),
    });
    absorbGuestCart(store, accountA);
    const [merged] = store.json(cartKeyFor(accountA));
    assert.equal(merged.quantity, 5, 'capped at maxStock');
    assert.equal(merged.maxStock, 5);
  });

  test('merging never reduces what the account already had', () => {
    const base = [line('p1', 'M', 'Black', 4, 3)]; // stock dropped below the account quantity
    const incoming = [line('p1', 'M', 'Black', 1, 3)];
    assert.equal(mergeCartLines(base, incoming)[0].quantity, 4);
  });

  test('merge is deterministic: account lines first, then guest lines in order', () => {
    const base = [line('a', 'M', 'Black', 1), line('b', 'M', 'Black', 1)];
    const incoming = [line('d', 'M', 'Black', 1), line('c', 'M', 'Black', 1)];
    assert.deepEqual(mergeCartLines(base, incoming).map((l) => l.productId), ['a', 'b', 'd', 'c']);
    assert.deepEqual(mergeCartLines(base, incoming), mergeCartLines(base, incoming));
  });

  test('merge is idempotent: running it again after success changes nothing', () => {
    const store = new FakeStore({ [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]) });
    absorbGuestCart(store, accountA);
    const once = store.getItem(cartKeyFor(accountA));
    absorbGuestCart(store, accountA);
    assert.equal(store.getItem(cartKeyFor(accountA)), once);
  });

  test('a failed write keeps the guest cart: nothing is lost', () => {
    const store = new FakeStore({ [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]) }, { failWrites: true });
    assert.doesNotThrow(() => absorbGuestCart(store, accountA));
    assert.deepEqual(store.json(cartKeyFor(GUEST_SCOPE)).map((l) => l.productId), ['p2'], 'guest cart still there');
  });

  test('an unreadable account cart is left alone and the guest cart is kept', () => {
    const store = new FakeStore({
      [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]),
      [cartKeyFor(accountA)]: '{not json',
    });
    absorbGuestCart(store, accountA);
    assert.equal(store.getItem(cartKeyFor(accountA)), '{not json', 'corrupt account data untouched');
    assert.ok(store.has(cartKeyFor(GUEST_SCOPE)), 'guest cart kept');
  });

  test('invalid guest lines are dropped, valid ones are merged', () => {
    const store = new FakeStore({ [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1), { junk: true }]) });
    absorbGuestCart(store, accountA);
    assert.deepEqual(store.json(cartKeyFor(accountA)).map((l) => l.productId), ['p2']);
  });
});

describe('coupons are never transferred between scopes', () => {
  // Changed from the earlier rule ("a guest coupon moves onto an account that has none"): the approved behavior is that a guest coupon
  // belongs to the guest cart only. The server still re-validates every coupon on every quote.
  test('a guest coupon is NOT moved onto the account; it is discarded together with the merged guest cart', () => {
    const store = new FakeStore({ [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]), [couponKeyFor(GUEST_SCOPE)]: JSON.stringify('GUEST10') });
    absorbGuestCart(store, accountA);
    assert.equal(store.getItem(couponKeyFor(accountA)), null, 'the account did not receive the guest coupon');
    assert.equal(store.getItem(couponKeyFor(GUEST_SCOPE)), null, 'the guest coupon was consumed with the guest cart');
  });

  test('the account keeps its own coupon untouched when a guest cart is merged', () => {
    const store = new FakeStore({
      [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]), [couponKeyFor(GUEST_SCOPE)]: JSON.stringify('GUEST10'),
      [cartKeyFor(accountA)]: JSON.stringify([line('p1', 'M', 'Black', 1)]), [couponKeyFor(accountA)]: JSON.stringify('ACCOUNT5'),
    });
    absorbGuestCart(store, accountA);
    assert.equal(store.json(couponKeyFor(accountA)), 'ACCOUNT5');
  });

  test('account A\'s coupon never reaches account B or the guest', () => {
    const store = new FakeStore({ [couponKeyFor(accountA)]: JSON.stringify('ACCOUNT5') });
    absorbGuestCart(store, accountB);
    absorbGuestCart(store, GUEST_SCOPE);
    assert.equal(store.getItem(couponKeyFor(accountB)), null);
    assert.equal(store.getItem(couponKeyFor(GUEST_SCOPE)), null);
    assert.equal(store.json(couponKeyFor(accountA)), 'ACCOUNT5', 'A keeps it for the next login');
  });

  test('a guest who stays a guest keeps the guest coupon (nothing to merge into)', () => {
    const store = new FakeStore({ [couponKeyFor(GUEST_SCOPE)]: JSON.stringify('GUEST10') });
    absorbGuestCart(store, GUEST_SCOPE);
    assert.equal(store.json(couponKeyFor(GUEST_SCOPE)), 'GUEST10');
  });

  test('when the guest cart cannot be merged, the guest coupon stays recoverable too', () => {
    const store = new FakeStore({ [cartKeyFor(GUEST_SCOPE)]: JSON.stringify([line('p2', 'S', 'Red', 1)]), [couponKeyFor(GUEST_SCOPE)]: JSON.stringify('GUEST10'), [cartKeyFor(accountA)]: '{not json' });
    absorbGuestCart(store, accountA);
    assert.equal(store.json(couponKeyFor(GUEST_SCOPE)), 'GUEST10');
    assert.ok(store.has(cartKeyFor(GUEST_SCOPE)));
  });
});

describe('legacy unscoped cart (ownerless data is deleted, never adopted)', () => {
  // Changed from the earlier rule ("legacy becomes guest data and is merged into the first account that signs in"): the approved behavior
  // is that nobody can claim it, so it is neither shown to an account nor to the guest.
  const legacy = () => new FakeStore({ [LEGACY_CART_KEY]: JSON.stringify([line('p9', 'M', 'Black', 1)]), [LEGACY_COUPON_KEY]: JSON.stringify('OLD5'), vortex_coupon: JSON.stringify('OLDER') });

  test('an account that signs in first does NOT receive the legacy cart or coupon, and the legacy keys are deleted', () => {
    const store = legacy();
    absorbGuestCart(store, accountA);
    assert.equal(store.getItem(LEGACY_CART_KEY), null, 'legacy cart deleted');
    assert.equal(store.getItem(LEGACY_COUPON_KEY), null, 'legacy coupon deleted');
    assert.equal(store.getItem('vortex_coupon'), null, 'the older legacy coupon deleted');
    assert.equal(store.getItem(cartKeyFor(accountA)), null, 'nothing was assigned to the account');
    assert.equal(store.getItem(couponKeyFor(accountA)), null);
  });

  test('a guest does NOT receive the legacy cart or coupon either', () => {
    const store = legacy();
    absorbGuestCart(store, GUEST_SCOPE);
    assert.equal(store.getItem(cartKeyFor(GUEST_SCOPE)), null);
    assert.equal(store.getItem(couponKeyFor(GUEST_SCOPE)), null);
    assert.equal(store.getItem(LEGACY_CART_KEY), null);
  });

  test('the legacy data is gone for everyone afterwards (a second account cannot get it either)', () => {
    const store = legacy();
    absorbGuestCart(store, accountA);
    absorbGuestCart(store, accountB);
    assert.equal(store.getItem(cartKeyFor(accountB)), null);
    assert.equal(store.getItem(LEGACY_CART_KEY), null);
  });

  test('cleanup never touches the new, owned keys', () => {
    const store = legacy();
    store.setItem(cartKeyFor(accountA), JSON.stringify([line('p1', 'M', 'Black', 2)]));
    store.setItem(couponKeyFor(accountA), JSON.stringify('MINE'));
    purgeLegacyCart(store);
    assert.deepEqual(store.json(cartKeyFor(accountA)).map((l) => l.productId), ['p1']);
    assert.equal(store.json(couponKeyFor(accountA)), 'MINE');
  });

  test('cleanup survives a storage that refuses removal, and the legacy value is still never read', () => {
    const store = new FakeStore({ [LEGACY_CART_KEY]: JSON.stringify([line('p9', 'M', 'Black', 1)]) }, { failWrites: true });
    assert.doesNotThrow(() => absorbGuestCart(store, accountA));
    assert.equal(store.getItem(cartKeyFor(accountA)), null, 'still not adopted');
  });

  test('clearScope removes only that scope\'s cart and coupon', () => {
    const store = new FakeStore({
      [cartKeyFor(accountA)]: '[]', [couponKeyFor(accountA)]: '"A"', [cartKeyFor(accountB)]: '[]', [couponKeyFor(accountB)]: '"B"',
    });
    clearScope(store, accountA);
    assert.equal(store.getItem(cartKeyFor(accountA)), null);
    assert.equal(store.getItem(couponKeyFor(accountA)), null);
    assert.ok(store.has(cartKeyFor(accountB)) && store.has(couponKeyFor(accountB)), 'B untouched');
  });
});

describe('wiring in the app (source checks)', () => {
  test('App mounts the cart through CartScopedProvider, inside AuthProvider', () => {
    const app = read('../src/App.tsx');
    assert.match(app, /import \{ CartScopedProvider \} from '\.\/context\/CartContext'/);
    const auth = app.indexOf('<AuthProvider>');
    const cart = app.indexOf('<CartScopedProvider>');
    assert.ok(auth !== -1 && cart !== -1 && auth < cart, 'CartScopedProvider must sit inside AuthProvider');
  });

  test('the cart is re-mounted per scope (key) so accounts never share state or in-flight requests', () => {
    const ctx = read('../src/context/CartContext.tsx');
    assert.match(ctx, /<CartProvider key=\{scope\} scope=\{scope\}>/);
  });

  test('no code reads the old shared cart keys directly anymore', () => {
    const ctx = read('../src/context/CartContext.tsx');
    assert.ok(!/useLocalStorage<CartItem\[\]>\('vortex_cart'/.test(ctx));
    assert.ok(!/useLocalStorage<string \| null>\('vortex_coupon_code'/.test(ctx));
  });

  test('cartScope.ts is pure: no React, DOM or import.meta', () => {
    const code = read('../src/utils/cartScope.ts');
    assert.ok(!/from 'react'|import\.meta|window\.|document\./.test(code));
    assert.equal([...code.matchAll(/^import (?!type)/gm)].length, 1, 'only the storageShape import (plus type-only imports)');
  });
});
