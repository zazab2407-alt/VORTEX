// Role-based routing: admins live in the admin area, customers in the storefront. Pure rules (client/src/utils/routing.ts)
// plus wiring checks on the pages that use them. Node runs the .ts helper directly.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveRoute, postLoginPath, isAdminPath, isCustomerOnlyPath, ADMIN_HOME, CUSTOMER_HOME } from '../src/utils/routing.ts';

const SRC = new URL('../src/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, SRC), 'utf8');

const STOREFRONT = ['/', '/shop', '/shop?gender=men', '/product/flux-high-waist-leggings', '/cart', '/checkout', '/wishlist',
  '/account', '/orders/VTX-260101-ABCDEFGH', '/order-confirmation/VTX-260101-ABCDEFGH', '/track-order', '/login', '/register', '/faq'];
const CUSTOMER_ONLY = ['/account', '/cart', '/checkout', '/wishlist', '/orders/VTX-260101-ABCDEFGH', '/order-confirmation/VTX-260101-ABCDEFGH'];
const ADMIN_PAGES = ['/admin', '/admin/orders', '/admin/orders/64b7f0f0f0f0f0f0f0f0f0f0', '/admin/products', '/admin/products/new',
  '/admin/products/64b7f0f0f0f0f0f0f0f0f0f0', '/admin/categories', '/admin/coupons', '/admin/customers', '/admin/customers/64b7f0f0f0f0f0f0f0f0f0f0'];

describe('path classification', () => {
  test('admin area is /admin and everything below it, nothing else', () => {
    for (const p of ADMIN_PAGES) assert.equal(isAdminPath(p), true, p);
    for (const p of ['/', '/administrator', '/adminx', '/shop']) assert.equal(isAdminPath(p), false, p);
  });
  test('customer-only pages are recognised, with exact path boundaries', () => {
    for (const p of CUSTOMER_ONLY) assert.equal(isCustomerOnlyPath(p), true, p);
    for (const p of ['/shop', '/cartoon', '/accounts-help', '/checkouts', '/']) assert.equal(isCustomerOnlyPath(p), false, p);
  });
});

describe('admin users never see the storefront', () => {
  for (const p of STOREFRONT) {
    test(`admin on ${p} is redirected to the dashboard`, () => {
      assert.deepEqual(resolveRoute({ role: 'admin', loading: false, pathname: p.split('?')[0] }), { kind: 'redirect', to: ADMIN_HOME });
    });
  }
  test('admin on the root URL goes to the dashboard', () => {
    assert.deepEqual(resolveRoute({ role: 'admin', loading: false, pathname: '/' }), { kind: 'redirect', to: '/admin' });
  });
  test('admin cannot reach customer-only routes, directly or through navigation', () => {
    for (const p of CUSTOMER_ONLY) assert.equal(resolveRoute({ role: 'admin', loading: false, pathname: p }).kind, 'redirect', p);
  });
});

describe('admins stay in the admin area', () => {
  for (const p of ADMIN_PAGES) {
    test(`admin on ${p} is allowed`, () => assert.deepEqual(resolveRoute({ role: 'admin', loading: false, pathname: p }), { kind: 'allow' }));
  }
});

describe('customers keep the storefront and cannot enter the admin area', () => {
  for (const p of STOREFRONT) {
    test(`customer on ${p} is allowed`, () => assert.deepEqual(resolveRoute({ role: 'customer', loading: false, pathname: p.split('?')[0] }), { kind: 'allow' }));
  }
  for (const p of ADMIN_PAGES) {
    test(`customer on ${p} is forbidden`, () => assert.deepEqual(resolveRoute({ role: 'customer', loading: false, pathname: p }), { kind: 'forbidden' }));
  }
});

describe('guests', () => {
  test('guests can browse and use cart and checkout as before', () => {
    for (const p of ['/', '/shop', '/cart', '/checkout', '/track-order']) assert.deepEqual(resolveRoute({ role: null, loading: false, pathname: p }), { kind: 'allow' }, p);
  });
  test('guests are sent to log in for the admin area, keeping the admin page as next', () => {
    assert.deepEqual(resolveRoute({ role: null, loading: false, pathname: '/admin/orders' }), { kind: 'redirect', to: '/login?next=%2Fadmin%2Forders' });
  });
});

describe('refresh and session loading (no redirect loops, no flashing)', () => {
  test('while the session loads nothing redirects, for any path', () => {
    for (const p of [...STOREFRONT, ...ADMIN_PAGES]) assert.deepEqual(resolveRoute({ role: undefined, loading: true, pathname: p }), { kind: 'wait' }, p);
  });
  test('refreshing /admin/orders as an admin stays on /admin/orders', () => {
    // First render: session still loading. Then /auth/me answers with the admin.
    assert.equal(resolveRoute({ role: undefined, loading: true, pathname: '/admin/orders' }).kind, 'wait');
    assert.deepEqual(resolveRoute({ role: 'admin', loading: false, pathname: '/admin/orders' }), { kind: 'allow' });
  });
  test('refreshing the root as an admin lands on the dashboard after loading, not the storefront', () => {
    assert.equal(resolveRoute({ role: undefined, loading: true, pathname: '/' }).kind, 'wait');
    assert.deepEqual(resolveRoute({ role: 'admin', loading: false, pathname: '/' }), { kind: 'redirect', to: '/admin' });
  });
  test('every redirect target is itself allowed for that role (no loops)', () => {
    const roles = [null, 'customer', 'admin'];
    for (const role of roles) {
      for (const start of [...STOREFRONT, ...ADMIN_PAGES]) {
        let p = start;
        let d = resolveRoute({ role, loading: false, pathname: p });
        for (let hops = 0; d.kind === 'redirect' && hops < 3; hops++) {
          p = d.to.split('?')[0];
          d = resolveRoute({ role, loading: false, pathname: p });
        }
        assert.ok(d.kind === 'allow' || d.kind === 'forbidden', `${role} from ${start} ends at ${d.kind} (${p})`);
      }
    }
  });
  test('the role comes from the auth state only: a customer cannot pass /admin by claiming a role in the URL', () => {
    assert.equal(resolveRoute({ role: 'customer', loading: false, pathname: '/admin' }).kind, 'forbidden');
  });
});

describe('where a user goes after login or registration', () => {
  test('an admin logging in is opened on the Admin Dashboard', () => {
    assert.equal(postLoginPath('admin', null), ADMIN_HOME);
    assert.equal(postLoginPath('admin', undefined), ADMIN_HOME);
  });
  test('an admin with a storefront "next" (e.g. /account) still goes to the dashboard', () => {
    for (const next of ['/account', '/cart', '/checkout', '/', '/shop']) assert.equal(postLoginPath('admin', next), ADMIN_HOME, next);
  });
  test('an admin deep link into the admin area is honoured', () => {
    assert.equal(postLoginPath('admin', '/admin/orders'), '/admin/orders');
    assert.equal(postLoginPath('admin', '/admin/orders?status=pending'), '/admin/orders?status=pending');
  });
  test('a customer logging in or registering goes to the storefront homepage by default, not the account page', () => {
    assert.equal(CUSTOMER_HOME, '/');
    for (const next of [null, undefined, '']) {
      assert.equal(postLoginPath('customer', next), '/', String(next)); // Login and Register both call postLoginPath(role, next)
      assert.notEqual(postLoginPath('customer', next), '/account');
    }
  });
  test('the default customer destination is allowed for customers (no redirect loop, no loading flash)', () => {
    assert.deepEqual(resolveRoute({ role: 'customer', loading: false, pathname: postLoginPath('customer', null) }), { kind: 'allow' });
    assert.equal(resolveRoute({ role: undefined, loading: true, pathname: postLoginPath('customer', null) }).kind, 'wait');
  });
  test('a customer is still sent to a valid safe "next" destination', () => {
    assert.equal(postLoginPath('customer', '/checkout'), '/checkout');
    assert.equal(postLoginPath('customer', '/shop'), '/shop');
    assert.equal(postLoginPath('customer', '/account'), '/account');
    assert.equal(postLoginPath('customer', '/shop?gender=men&sort=new'), '/shop?gender=men&sort=new');
    assert.equal(postLoginPath('customer', '/product/flux-high-waist-leggings#reviews'), '/product/flux-high-waist-leggings#reviews');
    assert.equal(postLoginPath('customer', '/orders/VTX-260101-ABCDEFGH'), '/orders/VTX-260101-ABCDEFGH');
    assert.equal(postLoginPath('customer', '/track-order'), '/track-order');
  });
  test('names that only start with "admin" are ordinary pages, not the admin area', () => {
    for (const next of ['/administrator', '/adminx', '/admins-help']) assert.equal(postLoginPath('customer', next), next, next);
  });
  test('a customer is never sent into the admin area', () => {
    assert.equal(postLoginPath('customer', '/admin'), CUSTOMER_HOME);
    assert.equal(postLoginPath('customer', '/admin/orders'), CUSTOMER_HOME);
  });
  test('a customer cannot reach the admin area with a disguised "next" (query, hash, case, encoding, dot segments)', () => {
    const disguised = ['/admin?x=1', '/admin#top', '/admin/', '/ADMIN', '/Admin/Orders', '/admin/orders?status=pending',
      '/%61dmin', '/%41dmin/orders', '/admin%2Forders', '/shop/../admin', '/shop/%2e%2e/admin', '/./admin', '/x/../ADMIN/products',
      '/admin/../admin/customers', '/%E0%A4%A'];
    for (const next of disguised) assert.equal(postLoginPath('customer', next), '/', next);
  });
  test('an admin still defaults to /admin and is never sent to the storefront', () => {
    for (const next of [null, undefined, '', '/', '/shop', '/account', '/cart', '/checkout', '/wishlist', '/track-order', '/orders/VTX-260101-ABCDEFGH', '/login']) {
      assert.equal(postLoginPath('admin', next), '/admin', String(next));
    }
    assert.equal(isAdminPath(postLoginPath('admin', '/shop')), true);
  });
  test('an admin deep link keeps working after the customer change', () => {
    assert.equal(postLoginPath('admin', '/admin/products/new'), '/admin/products/new');
    assert.equal(postLoginPath('admin', '/admin/customers'), '/admin/customers');
  });
  test('whatever the input, an admin always ends in the admin area and a customer never does', () => {
    const inputs = [null, undefined, '', '/', '/shop', '/account', '/admin', '/admin/orders', '/ADMIN', '/admin?x=1', '/shop/../admin', '/%61dmin'];
    for (const next of inputs) {
      assert.equal(isAdminPath(postLoginPath('admin', next)), true, `admin ${String(next)}`);
      const c = postLoginPath('customer', next);
      assert.equal(isAdminPath(new URL(c, 'http://x.invalid').pathname.toLowerCase()), false, `customer ${String(next)} -> ${c}`);
    }
  });
});

describe('wiring: the pages and guards use these rules', () => {
  test('App wraps the whole storefront in StorefrontRoute and keeps the admin area behind RequireAdmin', () => {
    const app = read('App.tsx');
    assert.match(app, /<Route element=\{<StorefrontRoute><Layout \/><\/StorefrontRoute>\}>/);
    assert.match(app, /<Route path="admin" element=\{<RequireAdmin><AdminLayout \/><\/RequireAdmin>\}>/);
  });
  test('the storefront guard and the admin guard both use resolveRoute', () => {
    const guards = read('components/RouteGuards.tsx');
    assert.match(guards, /export function StorefrontRoute/);
    assert.equal((guards.match(/resolveRoute\(/g) ?? []).length, 2);
    assert.match(guards, /if \(loading\) return <PageSpinner \/>|decision\.kind === 'wait'/);
  });
  test('login and registration use postLoginPath for every redirect', () => {
    for (const f of ['pages/Login.tsx', 'pages/Register.tsx']) {
      const src = read(f);
      assert.match(src, /import \{ postLoginPath \} from '..\/utils\/routing'/, f);
      assert.doesNotMatch(src, /role === 'admin' \? '\/admin'/, f);
      assert.doesNotMatch(src, /['"`]\/account['"`]/, `${f} must not hard-code the account page as a destination`);
      assert.match(src, /safeNext\(/, `${f} still validates "next" with safeNext`);
    }
  });
  test('the account page stays reachable from the navbar and the footer', () => {
    assert.match(read('components/Navbar.tsx'), /to=\{user \? '\/account' : '\/login'\}/);
    assert.match(read('components/Footer.tsx'), /to=\{user \? '\/account' : '\/login'\}/);
    assert.match(read('App.tsx'), /path="account" element=\{<RequireAuth><Account \/><\/RequireAuth>\}/);
  });
  test('the customer account page no longer offers an Admin Dashboard button', () => {
    assert.doesNotMatch(read('pages/Account.tsx'), /Admin dashboard|to="\/admin"/);
  });
  test('the storefront navbar no longer links to the admin dashboard', () => {
    assert.doesNotMatch(read('components/Navbar.tsx'), /to="\/admin"/);
  });
  test('the admin layout has no link back to the storefront', () => {
    const layout = read('pages/admin/AdminLayout.tsx');
    assert.doesNotMatch(layout, /View store|to="\/"/);
  });
  test('the old customer-only wrapper is gone (replaced by the storefront guard)', () => {
    assert.doesNotMatch(read('App.tsx'), /CustomerShoppingOnly/);
    assert.doesNotMatch(read('components/RouteGuards.tsx'), /CustomerShoppingOnly/);
  });
});
