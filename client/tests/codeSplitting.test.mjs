// Code splitting and loading behaviour of the storefront (source-level checks of App.tsx, Layout.tsx, ProductDetail.tsx and vite.config.ts).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../src/App.tsx');
const layout = read('../src/components/Layout.tsx');
const pdp = read('../src/pages/ProductDetail.tsx');
const vite = read('../vite.config.ts');

describe('route code splitting', () => {
  test('the pages shoppers land on are in the entry bundle, so they appear without a second download', () => {
    for (const p of ['Home', 'Shop', 'ProductDetail', 'Cart']) assert.match(app, new RegExp(`^import ${p} from './pages/${p}';`, 'm'), `${p} must be an eager import`);
  });

  test('the other storefront pages load on demand', () => {
    // Pages another change has since removed (for example the old e-mail-link pages) are skipped; every page that still exists must be lazy.
    const candidates = ['Checkout', 'OrderConfirmation', 'OrderDetail', 'TrackOrder', 'Login', 'Register', 'ForgotPassword', 'ResetPassword', 'VerifyEmail', 'Account', 'Wishlist', 'Faq', 'Contact', 'Privacy', 'Returns', 'Credits', 'NotFound'];
    const present = candidates.filter((p) => existsSync(new URL(`../src/pages/${p}.tsx`, import.meta.url)));
    assert.ok(present.length >= 12, 'most of the storefront pages are still lazy candidates');
    for (const p of present) {
      assert.match(app, new RegExp(`const ${p} = lazy\\(\\(\\) => import\\('./pages/${p}'\\)\\);`), `${p} should be lazy`);
      assert.doesNotMatch(app, new RegExp(`^import ${p} from`, 'm'), `${p} must not also be imported eagerly`);
    }
  });

  test('a lazy page loads inside the layout, so the header and footer stay on screen', () => {
    assert.match(layout, /<Suspense fallback=\{<PageSpinner \/>\}><Outlet \/><\/Suspense>/);
  });

  test('the idle prefetch never runs on data-saver or slow connections and starts only after the page has loaded', () => {
    assert.match(app, /saveData/);
    assert.match(app, /effectiveType && conn\.effectiveType !== '4g'/);
    assert.match(app, /addEventListener\('load', schedule/);
    assert.match(app, /requestIdleCallback/);
  });

  test('React and the router are a separate, long-cached file', () => {
    assert.match(vite, /manualChunks/);
    assert.match(vite, /return 'react'/);
  });
});

describe('product page loading placeholder', () => {
  test('mirrors the finished layout (same padding, breadcrumb row, thumbnail column, 4:5 image, gaps), so nothing moves when the product arrives', () => {
    const loading = pdp.slice(pdp.indexOf('if (loading) return ('), pdp.indexOf('if (error) return'));
    assert.match(loading, /container-x animate-pulse py-6 pb-28 lg:py-10/);
    assert.match(loading, /mb-5 h-4/); // breadcrumb row
    assert.match(loading, /grid gap-8 lg:grid-cols-2 lg:gap-14/);
    assert.match(loading, /aspect-\[4\/5\] flex-1/);
    assert.match(loading, /w-20 shrink-0/); // thumbnail column
    assert.match(pdp, /<div className="container-x py-6 pb-28 lg:py-10">/, 'the real page uses the same container classes');
  });
});
