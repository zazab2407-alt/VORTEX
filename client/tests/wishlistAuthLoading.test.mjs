// Item 23: the wishlist page never shows "Sign in" to someone whose session is still being checked.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';

const SIGN_IN = 'Sign in to save products';

function render({ authLoading, user, status = 'ready', ids = [], unavailable = 0 }) {
  const mod = loadTsx('pages/Wishlist.tsx', {
    'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children) },
    '../services/api': { productService: { byIds: async () => [] } },
    '../hooks/useAsync': { useAsync: () => ({ data: ids.length ? [] : null, loading: false, error: null, reload() {} }) },
    '../hooks/useDocumentTitle': { useDocumentTitle: () => {} },
    '../context/WishlistContext': { useWishlist: () => ({ ids, retain() {} }), useWishlistState: () => ({ status, unavailable, reload() {} }) },
    '../context/AuthContext': { useAuth: () => ({ user, loading: authLoading }) },
    '../components/ProductGrid': { __esModule: true, default: ({ loading }) => h('div', { 'data-grid': loading ? 'skeleton' : 'products' }) },
    '../components/ErrorState': { __esModule: true, default: () => h('div', null, 'ERROR') },
  });
  return renderToStaticMarkup(h(mod.default));
}
const customer = { id: 'u1', name: 'Sam', email: 's@x.test', role: 'customer' };

describe('wishlist page while the session is being checked', () => {
  test('a SIGNED-IN customer sees a loading skeleton, not the sign-in panel (the bug)', () => {
    const html = render({ authLoading: true, user: null, status: 'ready' }); // the first check has not finished: user is still null
    assert.ok(!html.includes(SIGN_IN), 'must not tell a signed-in customer to sign in'); assert.match(html, /data-grid="skeleton"/);
  });
  test('also while loading when the user object is already known', () => {
    const html = render({ authLoading: true, user: customer, status: 'ready' }); assert.ok(!html.includes(SIGN_IN)); assert.match(html, /data-grid="skeleton"/);
    assert.ok(!html.includes('Nothing saved yet'), 'and it must not claim the list is empty yet');
  });
  test('loading hides every other state too (empty, unavailable, error)', () => {
    for (const extra of [{ status: 'error' }, { status: 'ready', unavailable: 3 }, { status: 'ready' }]) {
      const html = render({ authLoading: true, user: null, ...extra }); assert.match(html, /data-grid="skeleton"/, JSON.stringify(extra));
      for (const text of [SIGN_IN, 'Nothing saved yet', 'temporarily unavailable', 'ERROR']) assert.ok(!html.includes(text), `${text} / ${JSON.stringify(extra)}`);
    }
  });
});

describe('wishlist page once the session is known (behaviour unchanged)', () => {
  test('a guest sees the sign-in panel', () => { const html = render({ authLoading: false, user: null }); assert.ok(html.includes(SIGN_IN)); assert.match(html, /href="\/login"/); });
  test('a signed-in customer with nothing saved sees the empty state, not sign-in', () => {
    const html = render({ authLoading: false, user: customer }); assert.ok(html.includes('Nothing saved yet')); assert.ok(!html.includes(SIGN_IN));
  });
  test('a signed-in customer with saved products sees the grid', () => {
    const html = render({ authLoading: false, user: customer, ids: ['a'.repeat(24)] }); assert.match(html, /data-grid="products"/); assert.ok(!html.includes(SIGN_IN));
  });
  test('the wishlist failing to load shows the error for a signed-in customer', () => { assert.ok(render({ authLoading: false, user: customer, status: 'error' }).includes('ERROR')); });
});
