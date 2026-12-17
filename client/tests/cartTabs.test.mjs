// Item 40 (cart): account isolation and cross-tab synchronisation, plus CartContext behaviour. No browser: a fake localStorage is used.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { applyStorageEvent } from '../src/utils/storageSync.ts';
import { sanitizeCartItems, sanitizeCoupon } from '../src/utils/storageShape.ts';

const PID = (c) => c.repeat(24);
const line = (pid, size = 'M', color = 'Black', quantity = 1) => ({ key: `${pid}|${size}|${color}`, productId: pid, slug: 'tee', name: 'Tee', image: '', size, color, unitPrice: 20, quantity, maxStock: 9 });

/** A localStorage stand-in that, like a browser, notifies the OTHER tabs (listeners registered by other "windows") and never the writer. */
class FakeStorage {
  constructor() { this.map = new Map(); this.windows = new Set(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v, by) { const old = this.getItem(k); this.map.set(k, String(v)); if (old !== String(v)) this.#emit({ key: k, newValue: String(v) }, by); }
  removeItem(k, by) { if (this.map.delete(k)) this.#emit({ key: k, newValue: null }, by); }
  clear(by) { this.map.clear(); this.#emit({ key: null, newValue: null }, by); }
  #emit(ev, by) { for (const w of this.windows) if (w !== by) w.onStorage({ ...ev, storageArea: this }); }
}

describe('applyStorageEvent', () => {
  const area = {}; const key = 'vortex_cart:guest'; const ev = (over) => ({ key, newValue: JSON.stringify([line(PID('a'))]), storageArea: area, ...over });
  const apply = (e, current = []) => applyStorageEvent(e, area, key, [], sanitizeCartItems, current);

  test('a change to this key from another tab is taken over', () => { const r = apply(ev()); assert.equal(r.changed, true); assert.equal(r.value.length, 1); assert.equal(r.value[0].productId, PID('a')); });
  test('events about other keys, or from another storage (sessionStorage), are ignored', () => {
    assert.equal(apply(ev({ key: 'vortex_cart:user:u1' })).changed, false); assert.equal(apply(ev({ storageArea: {} })).changed, false); assert.equal(apply(ev({ key: 'something-else' })).changed, false);
  });
  test('a removed key means an empty cart', () => { const r = apply(ev({ newValue: null }), [line(PID('a'))]); assert.deepEqual([r.changed, r.value], [true, []]); });
  test('localStorage.clear() (key null) also empties it', () => { const r = apply(ev({ key: null, newValue: null }), [line(PID('a'))]); assert.deepEqual([r.changed, r.value], [true, []]); });
  test('a value equal to the current one is not a change (no echo between tabs)', () => { assert.equal(apply(ev(), [line(PID('a'))]).changed, false); });
  test('foreign data is untrusted: bad JSON falls back to empty, wrong shapes are sanitized, junk lines are dropped', () => {
    assert.deepEqual(apply(ev({ newValue: '{not json' }), [line(PID('a'))]), { changed: true, value: [] });
    assert.deepEqual(apply(ev({ newValue: '{"a":1}' }), [line(PID('a'))]).value, []);
    const mixed = apply(ev({ newValue: JSON.stringify([line(PID('b')), { evil: true }, null, 5, line(PID('c'), 'L', 'Red', -4)]) })).value;
    assert.ok(mixed.every((i) => typeof i.productId === 'string' && i.quantity >= 1), JSON.stringify(mixed));
  });
  test('works for the coupon too (a string or null)', () => {
    const c = (e, cur = null) => applyStorageEvent(e, area, 'vortex_coupon_code:guest', null, sanitizeCoupon, cur);
    assert.deepEqual(c({ key: 'vortex_coupon_code:guest', newValue: '"SAVE10"', storageArea: area }), { changed: true, value: 'SAVE10' });
    assert.deepEqual(c({ key: 'vortex_coupon_code:guest', newValue: null, storageArea: area }, 'SAVE10'), { changed: true, value: null });
  });
});

describe('two open tabs keep ONE cart', () => {
  /** A tab = React state + the effect that saves it + the listener that follows other tabs, using the same real functions as the hook. */
  function openTab(storage, key = 'vortex_cart:guest') {
    const tab = { items: sanitizeCartItems(JSON.parse(storage.getItem(key) ?? '[]')) };
    tab.onStorage = (e) => { const r = applyStorageEvent(e, storage, key, [], sanitizeCartItems, tab.items); if (r.changed) { tab.items = r.value; tab.save(); } };
    tab.save = () => storage.setItem(key, JSON.stringify(tab.items), tab);
    tab.update = (fn) => { tab.items = fn(tab.items); tab.save(); };
    storage.windows.add(tab); return tab;
  }
  const ids = (tab) => tab.items.map((i) => i.productId).sort();

  test('an item added in tab A appears in tab B', () => { const s = new FakeStorage(); const a = openTab(s); const b = openTab(s); a.update((l) => [...l, line(PID('a'))]); assert.deepEqual(ids(b), [PID('a')]); });
  test('REGRESSION: without syncing, tab B would overwrite A\'s item; with it, both items survive edits in either tab', () => {
    const s = new FakeStorage(); const a = openTab(s); const b = openTab(s);
    a.update((l) => [...l, line(PID('a'))]); b.update((l) => [...l, line(PID('b'))]); a.update((l) => [...l, line(PID('c'))]);
    assert.deepEqual(ids(a), [PID('a'), PID('b'), PID('c')]); assert.deepEqual(ids(b), ids(a)); assert.deepEqual(JSON.parse(s.getItem('vortex_cart:guest')).map((i) => i.productId).sort(), ids(a));
  });
  test('removing and changing quantities syncs too', () => {
    const s = new FakeStorage(); const a = openTab(s); const b = openTab(s); a.update(() => [line(PID('a'), 'M', 'Black', 1), line(PID('b'))]);
    b.update((l) => l.map((i) => (i.productId === PID('a') ? { ...i, quantity: 4 } : i))); assert.equal(a.items.find((i) => i.productId === PID('a')).quantity, 4);
    a.update((l) => l.filter((i) => i.productId !== PID('b'))); assert.deepEqual(ids(b), [PID('a')]);
  });
  test('clearing the cart in one tab (after an order) empties the other', () => { const s = new FakeStorage(); const a = openTab(s); const b = openTab(s); a.update(() => [line(PID('a'))]); b.update(() => []); assert.deepEqual(a.items, []); });
  test('no echo storm: a change makes each tab write at most once more, then everything is quiet', () => {
    const s = new FakeStorage(); let writes = 0; const orig = s.setItem.bind(s); s.setItem = (k, v, by) => { writes++; orig(k, v, by); };
    const a = openTab(s); const b = openTab(s); const c = openTab(s); writes = 0; a.update(() => [line(PID('a'))]); assert.ok(writes <= 3, `writes: ${writes}`); assert.deepEqual([ids(b), ids(c)], [[PID('a')], [PID('a')]]);
  });
  test('a tab opened later starts from the saved cart; tabs for another scope are not touched', () => {
    const s = new FakeStorage(); const a = openTab(s); a.update(() => [line(PID('a'))]); const later = openTab(s); assert.deepEqual(ids(later), [PID('a')]);
    const other = openTab(s, 'vortex_cart:user:u1'); a.update((l) => [...l, line(PID('b'))]); assert.deepEqual(other.items, [], 'the signed-in account\'s cart does not follow the guest cart');
  });
  test('removal from outside (guest cart absorbed by a login in another tab) leaves this tab with an empty guest cart, not an error', () => {
    const s = new FakeStorage(); const a = openTab(s); const b = openTab(s); a.update(() => [line(PID('a'))]); s.removeItem('vortex_cart:guest', null); assert.deepEqual([a.items, b.items], [[], []]);
  });
});

describe('CartScopedProvider: account isolation and the approved guest-merge policy (real component, fake storage)', () => {
  let store; const savedWindow = globalThis.window; const savedLocal = globalThis.localStorage;
  beforeEach(() => { store = new FakeStorage(); globalThis.localStorage = store; globalThis.window = { localStorage: store }; });
  afterEach(() => { globalThis.window = savedWindow; if (savedLocal === undefined) delete globalThis.localStorage; else globalThis.localStorage = savedLocal; });

  const put = (scope, items, coupon) => { store.setItem(`vortex_cart:${scope}`, JSON.stringify(items)); if (coupon !== undefined) store.setItem(`vortex_coupon_code:${scope}`, JSON.stringify(coupon)); };
  function mount(user) {
    let seen; const cleared = [];
    const mod = loadTsx('context/CartContext.tsx', {
      '../services/api': { isValidId: (id) => /^[a-f0-9]{24}$/.test(id) }, '../services/shop': { lastOrder: { clear: () => cleared.push(1) } },
      './AuthContext': { useAuth: () => ({ user }) },
    });
    const Probe = () => { seen = mod.useCart(); return null; };
    renderToStaticMarkup(h(mod.CartScopedProvider, null, h(Probe)));
    return seen;
  }
  const A = { id: 'a'.repeat(24) }; const B = { id: 'b'.repeat(24) };

  test('each account sees ONLY its own cart and coupon; the guest sees only the guest cart', () => {
    put(`user:${A.id}`, [line(PID('2'))], 'ACODE'); put(`user:${B.id}`, [line(PID('3'))], 'BCODE');
    const b = mount(B); assert.deepEqual([b.scope, b.items.map((i) => i.productId), b.couponCode], [`user:${B.id}`, [PID('3')], 'BCODE']);
    // The guest cart is saved only now: signing in absorbs a guest cart by design (see the LOGIN test below).
    put('guest', [line(PID('1'))], 'GUESTCODE');
    const guest = mount(null); assert.deepEqual([guest.scope, guest.items.map((i) => i.productId)], ['guest', [PID('1')]]); assert.equal(guest.couponCode, 'GUESTCODE');
  });
  test('LOGIN: the guest cart is merged into the account cart and then deleted; the guest coupon does NOT move over', () => {
    put('guest', [line(PID('1')), line(PID('2'), 'L', 'Red', 2)], 'GUESTCODE'); put(`user:${A.id}`, [line(PID('2'), 'L', 'Red', 1), line(PID('3'))], 'ACODE');
    const a = mount(A); const byKey = Object.fromEntries(a.items.map((i) => [i.key, i.quantity]));
    assert.deepEqual(Object.keys(byKey).sort(), [`${PID('1')}|M|Black`, `${PID('2')}|L|Red`, `${PID('3')}|M|Black`].sort(), 'union of both carts'); assert.equal(byKey[`${PID('2')}|L|Red`], 3, 'the same line adds its quantities');
    assert.equal(a.couponCode, 'ACODE', 'the account keeps its own coupon'); assert.equal(store.getItem('vortex_cart:guest'), null, 'the guest cart was absorbed'); assert.equal(store.getItem('vortex_coupon_code:guest'), null, 'the guest coupon is dropped, never migrated');
  });
  test('LOGIN to an account with no coupon does not inherit the guest coupon', () => { put('guest', [line(PID('1'))], 'GUESTCODE'); const a = mount(A); assert.equal(a.couponCode, null); assert.equal(a.items.length, 1); });
  test('one account\'s cart is never merged into another account\'s', () => { put(`user:${A.id}`, [line(PID('2'))]); const b = mount(B); assert.deepEqual(b.items, []); assert.equal(store.getItem(`vortex_cart:user:${A.id}`) !== null, true, 'A\'s saved cart is untouched'); });
  test('the legacy single cart key is deleted and never shown to anyone', () => { store.setItem('vortex_cart', JSON.stringify([line(PID('9'))])); store.setItem('vortex_coupon_code', '"OLD"'); const g = mount(null); assert.deepEqual(g.items, []); assert.equal(store.getItem('vortex_cart'), null); });
  test('garbage in storage cannot break the cart (wrong shapes, bad JSON, invalid ids)', () => {
    store.setItem('vortex_cart:guest', '{broken'); assert.deepEqual(mount(null).items, []);
    store.setItem('vortex_cart:guest', JSON.stringify([{ nope: 1 }, line(PID('a'))])); assert.deepEqual(mount(null).items.map((i) => i.productId), [PID('a')]);
    // Lines whose id is not real are removed by an effect, which a static render never runs, so check the code that does it.
    assert.match(fs.readFileSync(new URL('../src/context/CartContext.tsx', import.meta.url), 'utf8'), /l\.filter\(\(i\) => isValidId\(i\.productId\)\)/);
  });
  test('the cart that is shown is re-mounted per scope (keyed), so state can never leak when the account changes', () => {
    const src = fs.readFileSync(new URL('../src/context/CartContext.tsx', import.meta.url), 'utf8'); assert.match(src, /<CartProvider key=\{scope\} scope=\{scope\}>/);
  });
});

describe('the hook is wired to the storage event', () => {
  const src = fs.readFileSync(new URL('../src/hooks/useLocalStorage.ts', import.meta.url), 'utf8');
  test('it subscribes to "storage" for its key and unsubscribes on cleanup', () => {
    assert.match(src, /window\.addEventListener\('storage', onStorage\)/); assert.match(src, /window\.removeEventListener\('storage', onStorage\)/); assert.match(src, /\}, \[key\]\);/); assert.match(src, /applyStorageEvent\(event, area, key,/);
  });
  test('it keeps the unchanged state object when nothing changed (no needless re-render)', () => { assert.match(src, /return next\.changed \? next\.value : current;/); });
});
