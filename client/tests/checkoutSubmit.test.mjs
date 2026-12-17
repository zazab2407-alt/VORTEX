// Task 3: ONE Place order button (desktop summary or mobile bar, never both), one gate, one submission at a time.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { isValidPhone } from '../src/utils/phone.ts';
import { checkoutGate, validateCheckoutForm } from '../src/utils/checkoutGate.ts';
import { createSubmitGuard, runSubmit } from '../src/utils/checkoutSubmit.ts';

const goodForm = () => ({ fullName: 'Sam Taylor', email: 'sam@example.com', phone: '+20 100 123 4567', city: 'Cairo', address: '12 Nile Street, Floor 3', notes: '' });
const okGate = () => ({ quote: { hasIssues: false }, loading: false, error: null, itemCount: 2 });
const tick = () => new Promise((r) => { setImmediate(r); });

describe('the client phone rule is the server rule', () => {
  test('accepts real-world formats', () => { for (const ok of ['+20 100 123 4567', '01001234567', '(02) 2345 6789', '+1 (415) 555-2671', '415.555.2671', '  +20 100 123 4567  ']) assert.equal(isValidPhone(ok), true, ok); });
  test('rejects what the server rejects', () => {
    for (const bad of ['123456', '+1234567890123456', '++201001234567', '20100123456+', 'abcdefghij', '0100123456x', '()()()()()()()()', '-------1234567', '0000000', '(02 2345 6789', '((02)) 2345 6789', '0100\n1234567', '', '   ', null, 5, undefined]) assert.equal(isValidPhone(bad), false, JSON.stringify(bad));
  });
  test('it is byte-for-byte the same logic as server/src/validators/phone.js (so the two cannot drift)', () => {
    const body = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('export function isValidPhone')[1].split('export const PHONE_MESSAGE')[0].replace(/\(value: unknown\): boolean/, '(value)').trim();
    const norm = (s) => s.replace(/\s+/g, ' ').replace(/: ?(unknown|boolean)\b/g, '');
    assert.equal(norm(body('../src/utils/phone.ts')), norm(body('../../server/src/validators/phone.js')));
  });
});

describe('validateCheckoutForm', () => {
  test('a good form has no errors', () => { assert.deepEqual(validateCheckoutForm(goodForm()), {}); });
  test('each required field blocks on its own', () => {
    const cases = { fullName: ['', 'A'], email: ['', 'nope', 'a@b', 'a b@c.d'], phone: ['', '12345', 'abc'], city: ['', 'C'], address: ['', 'abcd'] };
    for (const [field, values] of Object.entries(cases)) for (const v of values) { const e = validateCheckoutForm({ ...goodForm(), [field]: v }); assert.ok(e[field], `${field}=${JSON.stringify(v)}`); assert.deepEqual(Object.keys(e), [field], 'only that field is reported'); }
    assert.ok(validateCheckoutForm({ ...goodForm(), notes: 'x'.repeat(501) }).notes); assert.deepEqual(validateCheckoutForm({ ...goodForm(), notes: 'x'.repeat(500) }), {});
  });
  test('an invalid shipping address (blank or too short) is refused, whitespace does not count', () => { assert.ok(validateCheckoutForm({ ...goodForm(), address: '     ' }).address); assert.ok(validateCheckoutForm({ ...goodForm(), city: ' a ' }).city); });
});

describe('checkoutGate', () => {
  test('open only with a checked, clean, non-empty cart', () => { assert.deepEqual(checkoutGate(okGate()), { blocked: false, reason: null }); });
  test('empty cart is blocked', () => { assert.equal(checkoutGate({ ...okGate(), itemCount: 0 }).blocked, true); });
  test('no answer yet, or a NEW answer being fetched after a change, is blocked (never an order against a stale check)', () => {
    assert.deepEqual(checkoutGate({ ...okGate(), quote: null, loading: true }), { blocked: true, reason: 'loading' });
    assert.deepEqual(checkoutGate({ ...okGate(), loading: true }), { blocked: true, reason: 'loading' });
  });
  test('a failed check is blocked with the error reason, even if an older quote exists', () => { assert.deepEqual(checkoutGate({ ...okGate(), error: new Error('x') }), { blocked: true, reason: 'error' }); assert.equal(checkoutGate({ ...okGate(), quote: null, error: new Error('x') }).reason, 'error'); });
  test('unavailable products or stock shortages (hasIssues) are blocked', () => { assert.deepEqual(checkoutGate({ ...okGate(), quote: { hasIssues: true } }), { blocked: true, reason: 'issues' }); });
});

describe('runSubmit: one order, however many clicks', () => {
  function harness(over = {}) {
    const log = { sends: 0, session: 0, started: 0 };
    const deps = { form: goodForm(), gate: okGate(), guard: createSubmitGuard(), onStart: () => { log.started++; }, accountStillMatches: async () => { log.session++; return true; }, send: async () => { log.sends++; await tick(); return { order: { orderNumber: 'VTX-1' } }; }, ...over };
    return { deps, log };
  }
  test('the happy path sends once and reports the result; the guard stays held so no second order can follow', async () => {
    const { deps, log } = harness(); const out = await runSubmit(deps);
    assert.deepEqual([out.status, out.result.order.orderNumber, log.sends, log.started], ['sent', 'VTX-1', 1, 1]); assert.equal(deps.guard.busy, true);
    assert.equal((await runSubmit(deps)).status, 'busy'); assert.equal(log.sends, 1);
  });
  test('RAPID CLICKS: 25 submissions at the same moment send exactly ONE order, and the rest are quietly "busy"', async () => {
    const { deps, log } = harness(); const outs = await Promise.all(Array.from({ length: 25 }, () => runSubmit(deps)));
    assert.equal(outs.filter((o) => o.status === 'sent').length, 1); assert.equal(outs.filter((o) => o.status === 'busy').length, 24); assert.equal(log.sends, 1); assert.equal(log.started, 1);
  });
  test('DESKTOP + MOBILE at once: two controls sharing the guard still produce one order', async () => {
    const { deps, log } = harness(); const [a, b] = await Promise.all([runSubmit(deps), runSubmit(deps)]); assert.deepEqual([a.status, b.status].sort(), ['busy', 'sent']); assert.equal(log.sends, 1);
  });
  test('an invalid form never takes the guard, sends nothing, and the customer can fix it and send', async () => {
    const { deps, log } = harness({ form: { ...goodForm(), phone: '123' } }); const out = await runSubmit(deps);
    assert.equal(out.status, 'invalid'); assert.ok(out.errors.phone); assert.deepEqual([log.sends, log.session, deps.guard.busy], [0, 0, false]);
    deps.form = goodForm(); assert.equal((await runSubmit(deps)).status, 'sent');
  });
  test('every missing required field is reported at once (so the page can focus the first)', async () => {
    const out = await runSubmit(harness({ form: { fullName: '', email: '', phone: '', city: '', address: '', notes: '' } }).deps); assert.deepEqual(Object.keys(out.errors), ['fullName', 'email', 'phone', 'city', 'address']);
  });
  test('BLOCKED carts never send: unavailable products, stock conflicts found by the check, still loading, failed check, empty cart', async () => {
    for (const [gate, reason] of [[{ ...okGate(), quote: { hasIssues: true } }, 'issues'], [{ ...okGate(), loading: true }, 'loading'], [{ ...okGate(), quote: null }, 'loading'], [{ ...okGate(), error: new Error('x') }, 'error'], [{ ...okGate(), itemCount: 0 }, 'issues']]) {
      const { deps, log } = harness({ gate }); const out = await runSubmit(deps); assert.deepEqual([out.status, out.reason], ['blocked', reason]); assert.deepEqual([log.sends, log.session, deps.guard.busy], [0, 0, false], reason);
    }
  });
  test('the form is checked BEFORE the cart: both problems at once report the form first', async () => { assert.equal((await runSubmit(harness({ form: { ...goodForm(), city: '' }, gate: { ...okGate(), quote: { hasIssues: true } } }).deps)).status, 'invalid'); });
  test('ACCOUNT CHANGED in another tab: nothing is sent and the guard is released', async () => {
    const { deps, log } = harness({ accountStillMatches: async () => false }); const out = await runSubmit(deps); assert.equal(out.status, 'account-changed'); assert.deepEqual([log.sends, deps.guard.busy], [0, false]);
  });
  test('STOCK CONFLICT (the server answers 409): reported as a failure with the very same error, the guard is released, and a retry is allowed', async () => {
    const conflict = Object.assign(new Error('Only 1 left'), { status: 409 }); let n = 0;
    const { deps } = harness({ send: async () => { n++; if (n === 1) throw conflict; return { order: { orderNumber: 'VTX-2' } }; } });
    const first = await runSubmit(deps); assert.equal(first.status, 'failed'); assert.equal(first.error, conflict); assert.equal(deps.guard.busy, false);
    assert.equal((await runSubmit(deps)).status, 'sent'); assert.equal(n, 2);
  });
  test('a network failure releases the guard too', async () => { const { deps } = harness({ send: async () => { throw new TypeError('Failed to fetch'); } }); assert.equal((await runSubmit(deps)).status, 'failed'); assert.equal(deps.guard.busy, false); });
  test('a failing session check also fails safely (guard released)', async () => { const { deps, log } = harness({ accountStillMatches: async () => { throw new Error('boom'); } }); assert.equal((await runSubmit(deps)).status, 'failed'); assert.deepEqual([deps.guard.busy, log.sends], [false, 0]); });
  test('while one submission is running, a second control does not even re-validate or re-check the account', async () => {
    let release; const gate = new Promise((r) => { release = r; }); const { deps, log } = harness({ send: async () => { log2.sends++; await gate; return { order: {} }; } }); const log2 = { sends: 0 };
    const first = runSubmit(deps); await tick(); const second = await runSubmit(deps); assert.equal(second.status, 'busy'); assert.equal(log.session, 1); release(); assert.equal((await first).status, 'sent'); assert.equal(log2.sends, 1);
  });
});

describe('createSubmitGuard', () => {
  test('synchronous: of many tryStart calls in one tick exactly one wins', () => { const g = createSubmitGuard(); const wins = Array.from({ length: 100 }, () => g.tryStart()).filter(Boolean); assert.equal(wins.length, 1); });
  test('finish releases it, and finish is harmless when not busy', () => { const g = createSubmitGuard(); g.finish(); assert.equal(g.busy, false); assert.equal(g.tryStart(), true); assert.equal(g.tryStart(), false); g.finish(); assert.equal(g.tryStart(), true); });
});

describe('the Checkout page renders ONE Place order button, in the layout that needs it', () => {
  const Stub = () => null; let isDesktop = true;
  const quote = (over = {}) => ({ lines: [], subtotal: 100, discount: 0, shipping: 5, total: 105, hasIssues: false, coupon: null, freeShipping: { threshold: 100, remaining: 0 }, ...over });
  const item = { key: 'k', productId: 'a'.repeat(24), slug: 'tee', name: 'Tee', image: '', size: 'M', color: 'Black', unitPrice: 50, quantity: 2, maxStock: 9 };
  function render({ desktop, q = quote(), loading = false, error = null, items = [item] }) {
    isDesktop = desktop;
    const mod = loadTsx('pages/Checkout.tsx', {
      'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children), Navigate: () => h('div', null, 'REDIRECT'), useNavigate: () => () => {} },
      '../context/AuthContext': { useAuth: () => ({ user: null, refreshSession: async () => {} }) }, '../context/CartContext': { useCart: () => ({ items, couponCode: null, clear() {}, scope: 'guest' }) }, '../context/ToastContext': { useToast: () => ({ toast() {} }) },
      '../hooks/useCartQuote': { useCartQuote: () => ({ quote: q, loading, error, reload() {} }) }, '../hooks/useDocumentTitle': { useDocumentTitle() {} }, '../hooks/useMediaQuery': { useMediaQuery: () => isDesktop },
      '../services/http': { ApiClientError: class extends Error {} }, '../services/auth': { ACCOUNT_DEACTIVATED_MESSAGE: 'x', authService: { me: async () => null } }, '../services/shop': { lastOrder: { save() {} }, orderService: { create: async () => ({}) } },
      '../utils/format': { formatPrice: (n) => `$${Number(n).toFixed(2)}` }, '../utils/productImage': { productImage: () => ({ src: '/x.webp' }) },
      '../components/Field': { __esModule: true, default: ({ label }) => h('label', null, label) }, '../components/Img': { __esModule: true, default: Stub }, '../components/ErrorState': { __esModule: true, default: () => h('div', null, 'ERRORSTATE') },
    });
    return renderToStaticMarkup(h(mod.default));
  }
  const placeButtons = (html) => [...html.matchAll(/<button[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]).filter((b) => /Place order|Placing your order/.test(b));
  const disabled = (b) => /\sdisabled=""/.test(b);

  test('DESKTOP: exactly one Place order button, inside the order summary, and no bottom bar in the page', () => {
    const html = render({ desktop: true }); const b = placeButtons(html); assert.equal(b.length, 1);
    assert.ok(html.indexOf(b[0]) > html.indexOf('Order summary'), 'it lives in the summary'); assert.ok(!html.includes('fixed inset-x-0 bottom-0'), 'the mobile bar is not rendered');
    assert.match(b[0], /form="checkout-form"/); assert.match(b[0], /Place order · \$105\.00/);
  });
  test('MOBILE: exactly one Place order button, in the fixed bottom bar, and none in the summary', () => {
    const html = render({ desktop: false }); const b = placeButtons(html); assert.equal(b.length, 1);
    const bar = html.slice(html.indexOf('fixed inset-x-0 bottom-0')); assert.ok(bar.includes(b[0]), 'it lives in the bar'); assert.ok(html.indexOf('fixed inset-x-0 bottom-0') > html.indexOf('Order summary'));
    assert.match(b[0], /form="checkout-form"/); assert.ok(!html.slice(0, html.indexOf('fixed inset-x-0 bottom-0')).includes('Place order'), 'nothing before the bar says Place order');
  });
  test('the page has ONE checkout form and the button submits that same form in both layouts', () => {
    for (const desktop of [true, false]) { const html = render({ desktop }); assert.equal((html.match(/<form /g) ?? []).length, 1); assert.equal((html.match(/id="checkout-form"/g) ?? []).length, 1); assert.match(placeButtons(html)[0], /form="checkout-form"/); }
  });
  test('PARITY: the button is enabled or disabled identically in both layouts for every cart state', () => {
    const states = { ready: {}, loading: { q: null, loading: true }, refreshing: { loading: true }, issues: { q: quote({ hasIssues: true }) }, failed: { error: new Error('x') } };
    const expected = { ready: false, loading: true, refreshing: true, issues: true, failed: true };
    for (const [name, s] of Object.entries(states)) for (const desktop of [true, false]) assert.equal(disabled(placeButtons(render({ desktop, ...s }))[0]), expected[name], `${name} / ${desktop ? 'desktop' : 'mobile'}`);
  });
  test('the reason for a disabled button is shown exactly once and the button points at it', () => {
    for (const desktop of [true, false]) {
      const html = render({ desktop, q: quote({ hasIssues: true }) }); const b = placeButtons(html)[0]; const id = /aria-describedby="([^"]+)"/.exec(b)?.[1]; assert.ok(id, 'aria-describedby'); assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) ?? []).length, 1);
      assert.equal((html.match(/role="status"/g) ?? []).length, 1, 'one status message, not two');
    }
  });
  test('an empty cart redirects to the cart in both layouts (no button)', () => { for (const desktop of [true, false]) { const html = render({ desktop, items: [] }); assert.match(html, /REDIRECT/); assert.equal(placeButtons(html).length, 0); } });
  test('the source has no CSS-hidden duplicate: the two placements are mutually exclusive branches, and no button is hidden by a breakpoint class', () => {
    const src = fs.readFileSync(new URL('../src/pages/Checkout.tsx', import.meta.url), 'utf8');
    assert.match(src, /\{desktop && \(/); assert.match(src, /\{!desktop && <div ref=\{barRef\}/); assert.doesNotMatch(src, /<button[^>]*(max-lg:hidden|lg:hidden)/); assert.equal((src.match(/type="submit" form="checkout-form"/g) ?? []).length, 2, 'two placements, one rendered at a time');
    assert.match(src, /runSubmit\(/); assert.doesNotMatch(src, /inFlight/);
  });
});
