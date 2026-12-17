// Item 3: logout is confirmed by the server before the user is forgotten; failures show the real error and never a success message.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { confirmedLogout, logoutAndReport, logoutFailureMessage, LOGOUT_OFFLINE_MESSAGE, LOGOUT_UNAVAILABLE_MESSAGE } from '../src/utils/logout.ts';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

describe('confirmedLogout', () => {
  test('clears the user only AFTER the server confirmed', async () => {
    const d = deferred(); const calls = [];
    const run = confirmedLogout({ serverLogout: () => d.promise, clearUser: () => calls.push('cleared') });
    await new Promise((r) => { setImmediate(r); });
    assert.deepEqual(calls, [], 'still waiting for the server: nothing is cleared yet');
    d.resolve(); await run; assert.deepEqual(calls, ['cleared']);
  });
  test('a 401 means the session was already gone: the user is cleared and no error is thrown', async () => {
    const calls = []; await confirmedLogout({ serverLogout: async () => { throw httpError(401, 'Authentication required'); }, clearUser: () => calls.push('cleared') });
    assert.deepEqual(calls, ['cleared']);
  });
  for (const [label, err] of [['503', httpError(503, 'down')], ['500', httpError(500, 'boom')], ['429', httpError(429, 'slow down')], ['403', httpError(403, 'no')], ['offline (no status)', new TypeError('Failed to fetch')], ['status 0', httpError(0, 'offline')]]) {
    test(`${label}: the user is NOT cleared and the very same error is thrown`, async () => {
      const calls = []; let caught;
      await confirmedLogout({ serverLogout: async () => { throw err; }, clearUser: () => calls.push('cleared') }).catch((e) => { caught = e; });
      assert.equal(caught, err, 'the real error is propagated, not replaced'); assert.deepEqual(calls, [], 'session preserved');
    });
  }
});

describe('logoutFailureMessage', () => {
  test('503 gets its own clear message', () => { assert.equal(logoutFailureMessage(httpError(503, 'whatever')), LOGOUT_UNAVAILABLE_MESSAGE); assert.match(LOGOUT_UNAVAILABLE_MESSAGE, /503/); });
  test('network failures say the server could not be reached', () => {
    assert.equal(logoutFailureMessage(new TypeError('Failed to fetch')), LOGOUT_OFFLINE_MESSAGE); assert.equal(logoutFailureMessage(httpError(0, 'Failed to fetch')), LOGOUT_OFFLINE_MESSAGE);
  });
  test('other errors keep the real message', () => {
    const m = logoutFailureMessage(httpError(500, 'Our server is not responding right now.')); assert.match(m, /Our server is not responding right now\./);
    assert.equal(logoutFailureMessage(httpError(429, 'Too many requests.')).includes('Too many requests.'), true);
  });
  test('every failure message states plainly that the user is NOT signed out and is still signed in', () => {
    for (const e of [httpError(503, 'x'), new TypeError('x'), httpError(500, 'x'), httpError(418, ''), 'plain string', undefined]) {
      const m = logoutFailureMessage(e); assert.match(m, /NOT signed out/); assert.match(m, /still signed in/i); assert.doesNotMatch(m, /have been logged out/i);
    }
  });
});

describe('logoutAndReport (what the buttons do)', () => {
  const run = (logout) => { const log = []; const p = logoutAndReport({ logout, notify: (m, t) => log.push(['notify', t, m]), goTo: (p2) => log.push(['goTo', p2]), destination: '/after' }); return p.then((ok) => ({ ok, log })); };
  test('success: success message, then redirect', async () => {
    const { ok, log } = await run(async () => {}); assert.equal(ok, true); assert.deepEqual(log, [['notify', 'success', 'You have been logged out'], ['goTo', '/after']]);
  });
  test('503: an error message, NO success message, NO redirect', async () => {
    const { ok, log } = await run(async () => { throw httpError(503, 'down'); });
    assert.equal(ok, false); assert.deepEqual(log, [['notify', 'error', LOGOUT_UNAVAILABLE_MESSAGE]]);
    assert.ok(!log.some((l) => l[1] === 'success') && !log.some((l) => l[0] === 'goTo'));
  });
  test('offline: error message only', async () => {
    const { ok, log } = await run(async () => { throw new TypeError('Failed to fetch'); }); assert.equal(ok, false); assert.deepEqual(log, [['notify', 'error', LOGOUT_OFFLINE_MESSAGE]]);
  });
});

describe('AuthContext.logout is wired to the confirmed flow', () => {
  function mountAuth(authService) {
    let ctx; const Probe = () => { ctx = mod.useAuth(); return null; };
    const mod = loadTsx('context/AuthContext.tsx', {
      '../services/auth': { authService },
      '../services/http': { setUnauthorizedHandler: () => {} },
    });
    renderToStaticMarkup(h(mod.AuthProvider, null, h(Probe)));
    return ctx;
  }
  test('success: the server is asked once, and the session is not re-read', async () => {
    const calls = []; const ctx = mountAuth({ me: async () => { calls.push('me'); return null; }, logout: async () => { calls.push('logout'); } });
    const before = calls.length; await ctx.logout(); assert.deepEqual(calls.slice(before), ['logout']);
  });
  test('503: logout() rejects with the real error and does not quietly re-read the session', async () => {
    const calls = []; const err = httpError(503, 'down');
    const ctx = mountAuth({ me: async () => { calls.push('me'); return null; }, logout: async () => { calls.push('logout'); throw err; } });
    const before = calls.length; let caught; await ctx.logout().catch((e) => { caught = e; });
    assert.equal(caught, err); assert.deepEqual(calls.slice(before), ['logout']);
  });
  test('401: resolves (already signed out)', async () => {
    const ctx = mountAuth({ me: async () => null, logout: async () => { throw httpError(401, 'Authentication required'); } }); await ctx.logout();
  });
});

describe('the buttons on both pages', () => {
  const Stub = () => null;
  const common = { 'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children), NavLink: ({ to, children }) => h('a', { href: to }, typeof children === 'function' ? children({ isActive: false }) : children), Outlet: Stub },
    '../hooks/useDocumentTitle': { useDocumentTitle: () => {} }, '../components/Logo': { __esModule: true, default: Stub } };
  const user = { id: 'u1', name: 'Sam Taylor', email: 's@x.test', role: 'customer' };
  const accountMocks = (signingOut) => ({
    ...common,
    '../context/AuthContext': { useAuth: () => ({ user }) }, '../context/ToastContext': { useToast: () => ({ toast: () => {} }) },
    '../hooks/useAsync': { useAsync: () => ({ data: null, loading: true, error: null, reload() {} }) }, '../hooks/useLogout': { useLogout: () => ({ signOut() {}, signingOut }) },
    '../services/auth': { authService: {} }, '../services/http': { ApiClientError: class extends Error {} }, '../utils/format': { formatPrice: String },
    '../components/Field': { __esModule: true, default: Stub }, '../components/ErrorState': { __esModule: true, default: Stub }, '../components/Pagination': { __esModule: true, default: Stub }, '../components/StatusBadge': { __esModule: true, default: Stub },
    '../utils/shopperAccess': { tabsForRole: () => [] },
  });
  test('Account: the Log out button is enabled normally and disabled with a busy label while signing out', () => {
    const idle = renderToStaticMarkup(h(loadTsx('pages/Account.tsx', accountMocks(false)).default)); assert.match(idle, /<button class="btn btn-outline[^"]*">[\s\S]*Log out<\/button>/); assert.doesNotMatch(idle, /disabled=""[^>]*>[\s\S]{0,80}Log out/);
    const busy = renderToStaticMarkup(h(loadTsx('pages/Account.tsx', accountMocks(true)).default)); assert.match(busy, /disabled=""/); assert.match(busy, /Logging out\.\.\./);
  });
  test('AdminLayout: both Log out buttons use the shared flow and are disabled while signing out', () => {
    const mocks = (signingOut) => ({ ...common, '../../context/AuthContext': { useAuth: () => ({ user: { ...user, role: 'admin' } }) }, '../../hooks/useLogout': { useLogout: (dest) => { assert.equal(dest, '/login'); return { signOut() {}, signingOut }; } }, '../../components/Logo': { __esModule: true, default: Stub },
      // The live-events provider needs EventSource and Web Audio, which do not exist in a static render. Only the layout's own markup is under test here.
      '../../context/AdminEventsContext': { AdminEventsProvider: ({ children }) => children, useAdminEvents: () => ({ sound: 'on', connection: 'live', newOrders: 0, toggleSound() {}, enableSound: async () => {}, clearNewOrders() {} }) } });
    const idle = renderToStaticMarkup(h(loadTsx('pages/admin/AdminLayout.tsx', mocks(false)).default)); assert.equal((idle.match(/Log out/g) ?? []).length >= 2, true); assert.doesNotMatch(idle, /disabled=""/);
    const busy = renderToStaticMarkup(h(loadTsx('pages/admin/AdminLayout.tsx', mocks(true)).default)); assert.equal((busy.match(/disabled=""/g) ?? []).length, 2);
  });
});
