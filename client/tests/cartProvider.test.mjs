// The REAL CartScopedProvider (src/context/CartContext.tsx), rendered with the project's TSX test loader against a fake browser storage and a
// switchable signed-in user. Each render is one "mount" of the cart for that scope, exactly what React does when the account changes
// (the provider is keyed by scope). Effects do not run in server rendering, so user actions are simulated by writing the cart the way the
// persistence effect would (same keys, via cartScope). Real-browser behaviour (clicks, reloads, delayed requests) is verified separately.
import { describe, test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import * as cartScope from '../src/utils/cartScope.ts';

const { absorbGuestCart, cartKeyFor, couponKeyFor, scopeFor, LEGACY_CART_KEY, LEGACY_COUPON_KEY } = cartScope;
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

class FakeStore {
  constructor() { this.map = new Map(); this.broken = false; }
  getItem(k) { if (this.broken) throw new Error('SecurityError'); return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { if (this.broken) throw new Error('quota'); this.map.set(k, String(v)); }
  removeItem(k) { if (this.broken) throw new Error('blocked'); this.map.delete(k); }
  json(k) { return this.map.has(k) ? JSON.parse(this.map.get(k)) : null; }
}

const P = { tee: '507f1f77bcf86cd799439011', cap: '507f1f77bcf86cd799439012', bag: '507f1f77bcf86cd799439013', hat: '507f1f77bcf86cd799439014' };
const line = (productId, name, quantity = 1, over = {}) => ({
  key: `${productId}|M|Black`, productId, slug: name.toLowerCase(), name, size: 'M', color: 'Black', quantity, unitPrice: 20, maxStock: 9, image: '/i.jpg', ...over,
});
const A = { id: 'acc-A' };
const B = { id: 'acc-B' };

const store = new FakeStore();
const auth = { user: null };
let seen = null;
let mod;
const saved = { localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), window: Object.getOwnPropertyDescriptor(globalThis, 'window') };

before(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: { localStorage: store }, configurable: true, writable: true });
  mod = loadTsx('context/CartContext.tsx', {
    '../services/api': { isValidId: (id) => /^[a-f0-9]{24}$/i.test(id) },
    '../services/shop': { lastOrder: { clear() {} } },
    '../utils/cartScope': cartScope,
    './AuthContext': { useAuth: () => ({ user: auth.user }) },
  });
});
after(() => {
  for (const [name, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, name, d); else delete globalThis[name]; }
});
beforeEach(() => { store.map.clear(); store.broken = false; auth.user = null; seen = null; });

const Probe = () => { seen = mod.useCart(); return null; };
/** One mount of the cart for whoever is signed in. */
const mount = (user) => { auth.user = user; seen = null; renderToStaticMarkup(h(mod.CartScopedProvider, null, h(Probe))); return seen; };
/** What the persistence effect would have saved after the shopper changed this scope's cart. */
const save = (user, items, coupon = null) => {
  const scope = scopeFor(user?.id);
  store.setItem(cartKeyFor(scope), JSON.stringify(items));
  if (coupon !== null) store.setItem(couponKeyFor(scope), JSON.stringify(coupon));
};
const names = (c) => c.items.map((i) => i.name);

describe('guest cart', () => {
  test('a guest starts empty and sees only the guest cart', () => {
    assert.deepEqual([mount(null).scope, mount(null).count, names(mount(null))], ['guest', 0, []]);
    save(null, [line(P.tee, 'Tee', 2), line(P.cap, 'Cap')]);
    const c = mount(null);
    assert.deepEqual([c.scope, c.count, names(c)], ['guest', 3, ['Tee', 'Cap']]);
  });
  test('the guest coupon belongs to the guest and survives a reload', () => {
    save(null, [line(P.tee, 'Tee')], 'GUEST10');
    assert.equal(mount(null).couponCode, 'GUEST10');
    assert.equal(mount(null).couponCode, 'GUEST10');
  });
  test('a guest never sees an account\'s cart, even one saved moments ago on the same browser', () => {
    save(A, [line(P.tee, 'A-only Tee', 4)], 'A10');
    const c = mount(null);
    assert.deepEqual([c.count, names(c), c.couponCode], [0, [], null]);
  });
});

describe('guest -> login: the guest cart is merged into the account', () => {
  test('lines are merged, duplicates add up once, and the guest cart is cleared afterwards', () => {
    save(null, [line(P.tee, 'Tee', 1), line(P.cap, 'Cap', 2)]);
    save(A, [line(P.tee, 'Tee', 2), line(P.bag, 'Bag', 1)]);
    const c = mount(A);
    assert.deepEqual(c.items.map((i) => [i.name, i.quantity]), [['Tee', 3], ['Bag', 1], ['Cap', 2]]);
    assert.equal(c.count, 6);
    assert.equal(store.map.has(cartKeyFor('guest')), false, 'guest cart cleared after the merge');
  });
  test('rendering the same login twice (React StrictMode, a re-mount) never doubles the quantities', () => {
    save(null, [line(P.tee, 'Tee', 1)]);
    save(A, [line(P.tee, 'Tee', 2)]);
    const first = mount(A);
    const second = mount(A);
    const third = mount(A);
    assert.equal(first.items[0].quantity, 3);
    assert.equal(second.items[0].quantity, 3);
    assert.equal(third.items[0].quantity, 3);
  });
  test('stock limits are respected: a merged line never exceeds its stock', () => {
    save(null, [line(P.tee, 'Tee', 4, { maxStock: 5 })]);
    save(A, [line(P.tee, 'Tee', 4, { maxStock: 5 })]);
    assert.equal(mount(A).items[0].quantity, 5);
  });
  test('the guest coupon is NOT given to the account; the account keeps its own', () => {
    save(null, [line(P.cap, 'Cap')], 'GUEST10');
    save(A, [line(P.tee, 'Tee')], 'ACCOUNT5');
    assert.equal(mount(A).couponCode, 'ACCOUNT5');
    store.map.clear();
    save(null, [line(P.cap, 'Cap')], 'GUEST10');
    assert.equal(mount(A).couponCode, null, 'an account with no coupon does not inherit the guest\'s');
    assert.equal(store.map.has(couponKeyFor('guest')), false);
  });
  test('if merging fails, the guest data is preserved (recoverable) and the account never sees anyone else\'s data', () => {
    save(null, [line(P.cap, 'Cap', 2)], 'GUEST10');
    store.map.set(cartKeyFor(scopeFor(A.id)), '{not json'); // the account cart cannot be read, so the merge must not touch anything
    const c = mount(A);
    assert.deepEqual(names(c), []);
    assert.deepEqual(store.json(cartKeyFor('guest')).map((l) => l.name), ['Cap'], 'guest cart preserved');
    assert.equal(store.json(couponKeyFor('guest')), 'GUEST10', 'guest coupon preserved');
    assert.equal(store.map.get(cartKeyFor(scopeFor(A.id))), '{not json', 'unreadable data left alone');
  });
});

describe('account switching on one browser', () => {
  const setup = () => { save(A, [line(P.tee, 'A Tee', 2), line(P.cap, 'A Cap', 1)], 'A10'); save(B, [line(P.bag, 'B Bag', 3)], 'B20'); };

  test('A logs out: the guest cart is empty and A\'s data stays saved only under A', () => {
    setup();
    assert.equal(mount(A).count, 3);
    const guest = mount(null);
    assert.deepEqual([guest.scope, guest.count, names(guest), guest.couponCode], ['guest', 0, [], null]);
    assert.deepEqual(store.json(cartKeyFor(scopeFor(A.id))).map((l) => l.name), ['A Tee', 'A Cap']);
  });
  test('A -> B without a reload: B sees only B\'s cart and coupon, never A\'s (checked on every field)', () => {
    setup();
    mount(A);
    const b = mount(B);
    assert.deepEqual([names(b), b.count, b.couponCode, b.scope], [['B Bag'], 3, 'B20', 'user:acc-B']);
    const everything = JSON.stringify({ ...b, openCart: undefined, closeCart: undefined, addItem: undefined, setQuantity: undefined, changeVariant: undefined, removeItem: undefined, clear: undefined, setCoupon: undefined, syncFromQuote: undefined });
    assert.doesNotMatch(everything, /A Tee|A Cap|A10|507f1f77bcf86cd799439011/);
  });
  test('B -> A restores A\'s original cart and coupon, with nothing B did', () => {
    setup();
    mount(A);
    save(B, [line(P.bag, 'B Bag', 3), line(P.hat, 'B Hat', 1)], 'B30'); // B keeps shopping
    mount(B);
    const a = mount(A);
    assert.deepEqual(a.items.map((i) => [i.name, i.quantity]), [['A Tee', 2], ['A Cap', 1]]);
    assert.equal(a.couponCode, 'A10');
    assert.doesNotMatch(JSON.stringify(a.items), /B Bag|B Hat/);
  });
  test('an account with no saved cart starts empty even if another account saved one a second ago', () => {
    setup();
    const fresh = mount({ id: 'acc-C' });
    assert.deepEqual([fresh.count, names(fresh), fresh.couponCode], [0, [], null]);
  });
  test('accounts are told apart by id only: similar-looking ids do not share a cart', () => {
    save({ id: 'acc-1' }, [line(P.tee, 'One', 1)]);
    assert.equal(mount({ id: 'acc-10' }).count, 0);
    assert.equal(mount({ id: 'acc-1' }).count, 1);
  });
});

describe('coupon isolation', () => {
  test('each account and the guest have separate coupons', () => {
    save(A, [line(P.tee, 'Tee')], 'A10');
    save(B, [line(P.tee, 'Tee')], 'B20');
    save(null, [line(P.tee, 'Tee')], 'G30');
    // The guest is read first: signing in as A afterwards would (correctly) merge and consume the guest cart and its coupon.
    assert.equal(mount(null).couponCode, 'G30');
    assert.deepEqual([mount(B).couponCode, mount(A).couponCode], ['B20', 'A10']);
  });
  test('removing the coupon for one scope leaves the others', () => {
    save(A, [line(P.tee, 'Tee')], 'A10');
    save(B, [line(P.tee, 'Tee')], 'B20');
    store.map.delete(couponKeyFor(scopeFor(A.id)));
    assert.deepEqual([mount(A).couponCode, mount(B).couponCode], [null, 'B20']);
  });
});

describe('legacy unowned cart', () => {
  const seedLegacy = () => { store.setItem(LEGACY_CART_KEY, JSON.stringify([line(P.tee, 'Legacy Tee', 5)])); store.setItem(LEGACY_COUPON_KEY, JSON.stringify('LEGACY5')); };
  test('the first account to sign in does not receive it, and it is deleted', () => {
    seedLegacy();
    const c = mount(A);
    assert.deepEqual([c.count, names(c), c.couponCode], [0, [], null]);
    assert.equal(store.map.has(LEGACY_CART_KEY), false);
    assert.equal(store.map.has(LEGACY_COUPON_KEY), false);
  });
  test('a guest does not receive it either', () => {
    seedLegacy();
    const c = mount(null);
    assert.deepEqual([c.count, c.couponCode], [0, null]);
    assert.equal(store.map.has(LEGACY_CART_KEY), false);
  });
  test('it cannot reach a second account afterwards', () => {
    seedLegacy();
    mount(A);
    assert.equal(mount(B).count, 0);
  });
});

describe('reload and unavailable storage', () => {
  test('reload persistence: mounting again restores the same cart and coupon for the same account or guest', () => {
    save(A, [line(P.tee, 'Tee', 2)], 'A10');
    save(null, [line(P.cap, 'Cap', 1)], 'G30');
    assert.equal(mount(null).couponCode, 'G30', 'the guest comes back with the guest coupon (read before anyone signs in and merges it)');
    assert.equal(mount(null).couponCode, 'G30');
    const a1 = JSON.stringify([mount(A).items, mount(A).couponCode]);
    const a2 = JSON.stringify([mount(A).items, mount(A).couponCode]);
    assert.equal(a1, a2);
  });
  test('corrupt saved data is ignored instead of crashing', () => {
    for (const raw of ['{bad', '"text"', '{"a":1}', 'null', '[1,2]']) {
      store.map.set(cartKeyFor(scopeFor(A.id)), raw);
      assert.deepEqual(names(mount(A)), [], raw);
    }
  });
  test('blocked storage: the cart still renders (empty) and nothing throws', () => {
    store.broken = true;
    assert.doesNotThrow(() => mount(A));
    assert.deepEqual([mount(A).count, mount(null).count], [0, 0]);
  });
});

describe('Navbar counter and cart surfaces use the same source of truth', () => {
  test('the count is the sum of quantities of the active scope\'s lines', () => {
    save(A, [line(P.tee, 'Tee', 2), line(P.cap, 'Cap', 3)]);
    assert.equal(mount(A).count, 5);
    assert.equal(mount(B).count, 0);
  });
  test('Navbar, Cart page and CartDrawer all read the cart from useCart() (no private copies)', () => {
    for (const file of ['components/Navbar.tsx', 'pages/Cart.tsx', 'components/CartDrawer.tsx']) {
      const src = read(`../src/${file}`);
      assert.match(src, /useCart\(\)/, file);
      assert.doesNotMatch(src, /localStorage|vortex_cart/, `${file} must not keep its own copy`);
    }
    assert.match(read('../src/components/Navbar.tsx'), /Open cart/);
  });
});

describe('source wiring: logout, checkout, confirmation page and quote requests', () => {
  const ctx = read('../src/context/CartContext.tsx');
  const authSrc = read('../src/context/AuthContext.tsx');
  const checkout = read('../src/pages/Checkout.tsx');
  const confirmation = read('../src/pages/OrderConfirmation.tsx');
  const quote = read('../src/hooks/useCartQuote.ts');

  test('CartContext: guest merge runs once per mount (state initializer), not during every render', () => {
    assert.match(ctx, /useState\(\(\) => \{ const store = browserStorage\(\); if \(store\) absorbGuestCart\(store, scope\); return true; \}\);/);
    assert.equal([...ctx.matchAll(/absorbGuestCart\(/g)].length, 1);
  });
  test('CartContext: the cart is keyed by scope and clears the remembered order whenever the account changes', () => {
    assert.match(ctx, /<CartProvider key=\{scope\} scope=\{scope\}>/);
    assert.match(ctx, /lastOrder\.clear\(\)/);
  });
  test('logout is confirmed by the server BEFORE the page forgets the user (behaviour covered in logout.test.mjs)', () => {
    const body = authSrc.slice(authSrc.indexOf('const logout = useCallback'), authSrc.indexOf('const refreshSession = useCallback'));
    assert.match(body, /confirmedLogout\(\{ serverLogout: \(\) => authService\.logout\(\), clearUser: \(\) => setUserState\(null\) \}\)/, 'the only path that clears the user goes through confirmedLogout');
    assert.ok(!/setUserState\(null\)[\s\S]*authService\.logout\(\)/.test(body.split('confirmedLogout')[0]), 'nothing is cleared before the request');
  });
  test('Checkout sends only the signed-in account\'s own cart lines (from useCart), priced by the server, cash on delivery', () => {
    assert.match(checkout, /const \{ items, couponCode, clear, scope \} = useCart\(\);/);
    assert.match(checkout, /items: items\.map\(\(\{ productId, size, color, quantity \}\) => \(\{ productId, size, color, quantity \}\)\)/);
    assert.doesNotMatch(checkout, /unitPrice[^\n]*paymentMethod|total:\s*quote|price:\s*/, 'no prices or totals are sent');
    assert.match(checkout, /paymentMethod: 'cod'/);
  });
  test('Checkout verifies the signed-in account still matches this cart BEFORE creating the order', async () => {
    // Behaviour, not source text: the account check is part of runSubmit (utils/checkoutSubmit.ts). A mismatch sends nothing.
    const { loadTsx: load } = await import('./helpers/loadTsx.mjs');
    const { runSubmit, createSubmitGuard } = load('utils/checkoutSubmit.ts');
    const form = { fullName: 'Sam Taylor', email: 'sam@example.com', phone: '+20 100 123 4567', city: 'Cairo', address: '12 Nile Street, Floor 3', notes: '' };
    const gate = { quote: { hasIssues: false }, loading: false, error: null, itemCount: 2 };
    let sent = 0;
    const send = async () => { sent += 1; return 'order'; };
    const changed = await runSubmit({ form, gate, guard: createSubmitGuard(), onStart() {}, accountStillMatches: async () => false, send });
    assert.equal(changed.status, 'account-changed');
    assert.equal(sent, 0, 'nothing is sent when the account changed');
    const same = await runSubmit({ form, gate, guard: createSubmitGuard(), onStart() {}, accountStillMatches: async () => true, send });
    assert.equal(same.status, 'sent');
    assert.equal(sent, 1, 'sent exactly once when the account matches');
  });

  test('an order that finishes after the account changed clears THAT account\'s saved cart and never navigates the new account', () => {
    assert.match(checkout, /const alive = useRef\(true\);/);
    assert.match(checkout, /return \(\) => \{ alive\.current = false; \}/);
    assert.match(checkout, /if \(!alive\.current\) \{[\s\S]*?clearScope\(window\.localStorage, scope\);[\s\S]*?return;[\s\S]*?\}/);
    assert.match(checkout, /if \(!alive\.current\) return;/);
  });
  test('the confirmation state is tagged with the account and only trusted for that account', () => {
    assert.match(checkout, /state: \{ order: res\.order, emailSent: res\.emailSent, emailStatus: res\.emailStatus, userId: user\?\.id \?\? null \}/);
    assert.match(confirmation, /const stateIsMine = nav\?\.userId === undefined \|\| nav\.userId === \(user\?\.id \?\? null\);/);
  });
  test('quote requests are cancelled when the cart changes or is replaced, and a cancelled answer is never applied', () => {
    assert.match(quote, /return \(\) => \{ clearTimeout\(timer\); ctrl\.abort\(\); \};/);
    assert.match(quote, /if \(ctrl\.signal\.aborted\) return;\s*\n\s*setQuote\(q\)/);
    assert.match(quote, /if \(!ctrl\.signal\.aborted\) setError/);
  });
});
