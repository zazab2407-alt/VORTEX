// Items 21 and 22: honest account toggle buttons; product option pickers that clear unavailable selections and work with the keyboard.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { changed, chooseColor, chooseSize, nextRadioValue, reconcile, rovingTabStop } from '../src/utils/optionPicker.ts';

// stock grid used by the pure tests
const GRID = { 'S|Black': 5, 'M|Black': 0, 'L|Black': 3, 'S|Red': 2, 'M|Red': 0, 'L|Red': 0, 'S|Blue': 0, 'M|Blue': 4, 'L|Blue': 0 };
const stockOf = (s, c) => (GRID[`${s}|${c}`] ?? 0) > 0; // availability only (yes/no), as the storefront receives it
const SIZES = ['S', 'M', 'L']; const COLORS = ['Black', 'Red', 'Blue'];

describe('choosing a colour / size never leaves an impossible combination', () => {
  test('a colour that the selected size is not sold in clears the size, with a reason', () => {
    const r = chooseColor({ size: 'M', color: null }, 'Black', stockOf);
    assert.deepEqual([r.size, r.color], [null, 'Black']); assert.match(r.notice, /Size M is not available in Black/);
  });
  test('a colour that IS sold in the selected size keeps it, and says nothing', () => {
    assert.deepEqual(chooseColor({ size: 'S', color: null }, 'Red', stockOf), { size: 'S', color: 'Red', notice: null });
  });
  test('with no size chosen yet, any colour is fine', () => { assert.deepEqual(chooseColor({ size: null, color: null }, 'Blue', stockOf), { size: null, color: 'Blue', notice: null }); });
  test('a size that the selected colour is not sold in clears the colour, with a reason', () => {
    const r = chooseSize({ size: null, color: 'Red' }, 'L', stockOf); assert.deepEqual([r.size, r.color], ['L', null]); assert.match(r.notice, /Red is not available in size L/);
  });
  test('a size that is sold in the selected colour keeps it', () => { assert.deepEqual(chooseSize({ size: null, color: 'Black' }, 'L', stockOf), { size: 'L', color: 'Black', notice: null }); });
});

describe('reconcile: the product data changed under the customer', () => {
  test('a still-available pair is untouched', () => { const sel = { size: 'S', color: 'Black' }; const r = reconcile(sel, stockOf, SIZES, COLORS); assert.equal(changed(sel, r), false); assert.equal(r.notice, null); });
  test('a pair that went out of stock is cleared (both), with a notice', () => {
    const sel = { size: 'M', color: 'Black' }; const r = reconcile(sel, stockOf, SIZES, COLORS);
    assert.deepEqual([r.size, r.color], [null, null]); assert.equal(changed(sel, r), true); assert.match(r.notice, /M \/ Black is no longer available/);
  });
  test('a size or colour that no longer exists is cleared on its own', () => {
    assert.deepEqual(reconcile({ size: 'XL', color: 'Black' }, stockOf, SIZES, COLORS).size, null); assert.equal(reconcile({ size: 'XL', color: 'Black' }, stockOf, SIZES, COLORS).color, 'Black');
    const r = reconcile({ size: 'S', color: 'Green' }, stockOf, SIZES, COLORS); assert.deepEqual([r.size, r.color], ['S', null]); assert.match(r.notice, /Green is no longer offered/);
  });
  test('only one half selected is never cleared for stock reasons (the other half is unknown)', () => {
    assert.equal(changed({ size: 'M', color: null }, reconcile({ size: 'M', color: null }, stockOf, SIZES, COLORS)), false);
    assert.equal(changed({ size: null, color: 'Black' }, reconcile({ size: null, color: 'Black' }, stockOf, SIZES, COLORS)), false);
  });
  test('nothing selected stays nothing', () => { assert.equal(changed({ size: null, color: null }, reconcile({ size: null, color: null }, stockOf, SIZES, COLORS)), false); });
});

describe('radio keyboard model', () => {
  const V = ['S', 'M', 'L', 'XL']; const all = [true, true, true, true]; const noM = [true, false, true, true];
  test('ArrowRight / ArrowDown go to the next option, ArrowLeft / ArrowUp to the previous', () => {
    assert.equal(nextRadioValue(V, all, 'S', 'ArrowRight'), 'M'); assert.equal(nextRadioValue(V, all, 'S', 'ArrowDown'), 'M');
    assert.equal(nextRadioValue(V, all, 'L', 'ArrowLeft'), 'M'); assert.equal(nextRadioValue(V, all, 'L', 'ArrowUp'), 'M');
  });
  test('it wraps around at both ends', () => { assert.equal(nextRadioValue(V, all, 'XL', 'ArrowRight'), 'S'); assert.equal(nextRadioValue(V, all, 'S', 'ArrowLeft'), 'XL'); });
  test('disabled (unavailable) options are skipped', () => { assert.equal(nextRadioValue(V, noM, 'S', 'ArrowRight'), 'L'); assert.equal(nextRadioValue(V, noM, 'L', 'ArrowLeft'), 'S'); });
  test('Home and End jump to the first and last ENABLED option', () => {
    assert.equal(nextRadioValue(V, [false, true, true, false], 'L', 'Home'), 'M'); assert.equal(nextRadioValue(V, [false, true, true, false], 'M', 'End'), 'L');
  });
  test('with focus on nothing known, arrows start from the ends', () => { assert.equal(nextRadioValue(V, all, null, 'ArrowRight'), 'S'); assert.equal(nextRadioValue(V, all, null, 'ArrowLeft'), 'XL'); });
  test('other keys are not handled (Tab, Enter, Space, letters), so the browser keeps its behaviour', () => {
    for (const k of ['Tab', 'Enter', ' ', 'a', 'Escape', 'PageDown']) assert.equal(nextRadioValue(V, all, 'S', k), null, k);
  });
  test('nothing enabled: nothing to select', () => { for (const k of ['ArrowRight', 'Home', 'End']) assert.equal(nextRadioValue(V, [false, false, false, false], 'S', k), null); });
  test('a single enabled option stays on itself', () => { assert.equal(nextRadioValue(V, [false, true, false, false], 'M', 'ArrowRight'), 'M'); });
});

describe('roving tabindex: exactly one radio per group is in the Tab order', () => {
  const V = ['S', 'M', 'L'];
  test('the selected option, when it is enabled', () => { assert.equal(rovingTabStop(V, [true, true, true], 'M'), 'M'); });
  test('otherwise the first enabled option', () => { assert.equal(rovingTabStop(V, [true, true, true], null), 'S'); assert.equal(rovingTabStop(V, [false, true, true], null), 'M'); assert.equal(rovingTabStop(V, [true, false, true], 'M'), 'S', 'a selected option that became disabled hands the stop over'); });
  test('none when everything is disabled', () => { assert.equal(rovingTabStop(V, [false, false, false], null), null); });
});

describe('ProductDetail markup', () => {
  const Stub = () => null; const customer = { id: 'u1', name: 'Sam', email: 's@x.test', role: 'customer' };
  const base = { id: 'p1', slug: 'tee', name: 'Tee', description: 'A tee.', price: 40, images: ['/a.webp'], category: 'Tops', sizes: SIZES, colors: COLORS.map((name) => ({ name, hex: '#000000' })), inStock: Object.fromEntries(Object.entries(GRID).map(([k, v]) => [k, v > 0])), rating: 4, reviewCount: 1, isNew: false, isBestSeller: false, createdAt: new Date().toISOString() };
  function render(product) {
    let n = 0;
    const mod = loadTsx('pages/ProductDetail.tsx', {
      'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children), useParams: () => ({ slug: product.slug }) },
      '../services/api': { productService: { bySlug: async () => product, related: async () => [] } },
      '../hooks/useAsync': { useAsync: () => { n += 1; return n === 1 ? { data: product, loading: false, error: null, reload() {} } : { data: [], loading: false, error: null, reload() {} }; } },
      '../hooks/useDocumentTitle': { useDocumentTitle: () => {} }, '../components/Seo': { setDescription: () => {}, setNoIndex: () => {} },
      '../utils/seo': { shortDescription: (s) => s },
      '../context/CartContext': { useCart: () => ({ addItem: () => ({ ok: true }) }) }, '../context/WishlistContext': { useWishlist: () => ({ has: () => false, toggle: () => {}, ids: [] }) },
      '../context/ToastContext': { useToast: () => ({ toast: () => {} }) }, '../context/AuthContext': { useAuth: () => ({ user: customer }) },
      '../utils/format': { discountPercent: () => 0, formatPrice: (x) => `$${x}`, variantKey: (s, c) => `${s}|${c}` },
      // Same shape as the real ShopConfig (types/index.ts). The old fixture used retired field names, so shop.returns was undefined.
      '../hooks/useShopConfig': { useShopConfig: () => ({ currency: 'USD', currencySymbol: '$', locale: 'en-US', storeName: 'VORTEX', shipping: { flatRate: 5, freeThreshold: 100 }, contact: { formEnabled: false, email: null, phone: null, address: null }, returns: { windowDays: 30 }, promoCode: null }) },
      '../utils/storeText': { freeShippingLabel: () => 'Free shipping', returnsLabel: () => 'Returns' },
      '../utils/productImage': { isApprovedPhoto: () => true, productImage: () => ({ src: '/x.webp' }), productGallery: () => [{ src: '/x.webp' }] },
      '../components/Img': { __esModule: true, default: Stub }, '../components/Rating': { __esModule: true, default: Stub }, '../components/QuantitySelector': { __esModule: true, default: Stub },
      // The size finder is its own feature (with its own tests); it loads an API client that needs the bundler, so it is stubbed here.
      '../components/SizeFinderEntry': { __esModule: true, default: Stub },
      '../components/ProductGrid': { __esModule: true, default: Stub }, '../components/SectionHeading': { __esModule: true, default: Stub }, '../components/ErrorState': { __esModule: true, default: Stub }, './NotFound': { __esModule: true, default: Stub },
    });
    return renderToStaticMarkup(h(mod.default));
  }
  const group = (html, label) => { const m = new RegExp(`role="radiogroup" aria-label="${label}"[^>]*>([\\s\\S]*?)</div></div>`).exec(html) ?? new RegExp(`role="radiogroup" aria-label="${label}"[^>]*>([\\s\\S]*)`).exec(html); return m?.[1] ?? ''; };
  const radios = (g) => [...g.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0]);

  test('each group has exactly ONE radio in the Tab order (roving tabindex), and every radio knows its value', () => {
    const html = render(base);
    for (const label of ['Colour', 'Size']) {
      const rs = radios(group(html, label)); assert.ok(rs.length >= 3, `${label}: radios found`);
      assert.equal(rs.filter((r) => /tabindex="0"/.test(r)).length, 1, `${label}: one tab stop`); assert.equal(rs.filter((r) => /tabindex="-1"/.test(r)).length, rs.length - 1);
      assert.ok(rs.every((r) => /data-value="[^"]+"/.test(r)), `${label}: data-value on each`);
    }
  });
  test('with nothing selected the tab stop is the first available option', () => {
    const html = render(base); const sizes = radios(group(html, 'Size')); assert.match(sizes[0], /tabindex="0"/); assert.match(sizes[0], /data-value="S"/);
    const colors = radios(group(html, 'Colour')); assert.match(colors[0], /tabindex="0"/);
  });
  test('an option that is out of stock everywhere is disabled and is never the tab stop', () => {
    const noS = { ...base, inStock: { ...base.inStock, 'S|Black': false, 'S|Red': false } }; const sizes = radios(group(render(noS), 'Size'));
    assert.match(sizes[0], /disabled=""/); assert.match(sizes[0], /tabindex="-1"/); assert.match(sizes[1], /tabindex="0"/); assert.match(sizes[1], /data-value="M"/);
  });
  test('the groups are real radio groups with checked state and the keyboard handler attached in source', () => {
    const html = render(base); assert.equal((html.match(/role="radiogroup"/g) ?? []).length, 2); assert.ok((html.match(/aria-checked="false"/g) ?? []).length >= 6);
    const src = fs.readFileSync(new URL('../src/pages/ProductDetail.tsx', import.meta.url), 'utf8');
    assert.equal((src.match(/onKeyDown=\{radioKeys\(/g) ?? []).length, 2); assert.match(src, /role="status"[^>]*>\{notice\}/); assert.doesNotMatch(src, /onClick=\{\(\) => set(Size|Color)\(/, 'selection always goes through the rules');
  });
  test('the cleared-selection reconcile effect is registered before any early return (hooks order)', () => {
    const src = fs.readFileSync(new URL('../src/pages/ProductDetail.tsx', import.meta.url), 'utf8');
    assert.ok(src.indexOf('reconcile({ size, color }') > -1 && src.indexOf('reconcile({ size, color }') < src.indexOf('if (loading) return'));
  });
});

describe('Account switcher (item 21): honest buttons, not fake tabs', () => {
  const Stub = () => null; const user = { id: 'u1', name: 'Sam Taylor', email: 's@x.test', role: 'customer' };
  const mod = () => loadTsx('pages/Account.tsx', {
    'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children) },
    '../context/AuthContext': { useAuth: () => ({ user, setUser: () => {} }) }, '../context/ToastContext': { useToast: () => ({ toast: () => {} }) },
    '../hooks/useAsync': { useAsync: () => ({ data: null, loading: true, error: null, reload() {} }) }, '../hooks/useDocumentTitle': { useDocumentTitle: () => {} }, '../hooks/useLogout': { useLogout: () => ({ signOut() {}, signingOut: false }) },
    '../services/auth': { authService: {} }, '../services/http': { ApiClientError: class extends Error {} }, '../utils/format': { formatPrice: String },
    '../components/Field': { __esModule: true, default: Stub }, '../components/ErrorState': { __esModule: true, default: Stub }, '../utils/shopperAccess': { tabsForRole: (t) => t },
  });
  const html = renderToStaticMarkup(h(mod().default));
  test('no tab roles are claimed (the tab pattern needs arrow keys, roving focus and aria-controls that were never there)', () => {
    for (const role of ['tablist', 'tab', 'tabpanel']) assert.ok(!html.includes(`role="${role}"`), role); assert.ok(!html.includes('aria-selected'));
  });
  test('a labelled group of toggle buttons, with exactly one pressed (Profile first)', () => {
    assert.match(html, /role="group" aria-label="Account sections"/);
    const btns = [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[2], m[1]]);
    assert.deepEqual(btns, [['Profile', 'true'], ['My orders', 'false'], ['Password', 'false']]);
  });
  test('every switcher button is type="button" and the content is a labelled section', () => {
    assert.equal((html.match(/<button type="button" aria-pressed/g) ?? []).length, 3); assert.match(html, /<section aria-label="Profile">/);
  });
  test('they are ordinary buttons, so Tab / Enter / Space work with no extra key handling', () => { const src = fs.readFileSync(new URL('../src/pages/Account.tsx', import.meta.url), 'utf8'); assert.ok(!/onKeyDown/.test(src.slice(src.indexOf('Account sections'), src.indexOf('<section aria-label')))); });
});
