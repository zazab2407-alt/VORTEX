// Storefront end-to-end checks in a real Chromium (Desktop and Mobile viewports).
// Playwright lives OUTSIDE the shared client/node_modules (in %LOCALAPPDATA%\vortex-e2e), so this file does not change the project's dependencies.
// The app runs on its own Vite process (E2E_BASE_URL). /api is answered by fixtures below. An endpoint that is not listed answers 404 and fails the check.
import { createRequire } from 'node:module';
import path from 'node:path';

const modulesDir = process.env.VORTEX_E2E_MODULES || path.join(process.env.LOCALAPPDATA || '', 'vortex-e2e');
const { chromium } = createRequire(path.join(modulesDir, 'package.json'))('playwright');

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:5180';
const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

const product = (over = {}) => ({
  id: '64b000000000000000000001', slug: 'apex-performance-tee', name: 'Apex Performance Tee', description: 'A tee.',
  price: 40, images: ['/images/products/demo/apex-performance-tee.webp'], category: 'Tops', categorySlug: 'tops', categoryId: '64c000000000000000000001',
  gender: 'unisex', sizes: ['S', 'M'], colors: [{ name: 'Black', hex: '#000000' }],
  inStock: { 'S|Black': true, 'M|Black': true }, rating: 4, reviewCount: 2, isNew: false, isBestSeller: false,
  createdAt: '2026-12-01T00:00:00.000Z', ...over,
});
const page1 = (items) => ({ success: true, data: items, meta: { page: 1, limit: 12, total: items.length, totalPages: 1, hasNext: false, hasPrev: false } });
const shopConfig = {
  currency: 'EGP', currencySymbol: 'EGP', locale: 'en-EG', storeName: 'VORTEX',
  shipping: { flatRate: 50, freeThreshold: 1000 }, contact: { formEnabled: true, email: null, phone: null, address: null },
  returns: { windowDays: 14 }, promoCode: null,
};
const CONFIG = { status: 200, body: { success: true, data: shopConfig } };

/** Answers /api/* from `api` (path prefix -> { status, body }). Unlisted paths answer 404, so a missing fixture fails loudly. */
async function mockApi(page, api) {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const key = Object.keys(api).sort((a, b) => b.length - a.length).find((k) => p.startsWith(k));
    const hit = key ? api[key] : { status: 404, body: { success: false, message: 'not mocked' } };
    await route.fulfill({ status: hit.status, contentType: 'application/json', body: JSON.stringify(hit.body) });
  });
}

async function open(browser, viewportName, urlPath, api) {
  const context = await browser.newContext(VIEWPORTS[viewportName]);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|favicon|net::/i.test(m.text())) problems.push(`console: ${m.text()}`); });
  await mockApi(page, api);
  await page.goto(BASE + urlPath, { waitUntil: 'domcontentloaded' });
  return { context, page, problems };
}

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`ok   - ${name}`); }
  catch (e) { results.push({ name, ok: false }); console.log(`FAIL - ${name}: ${e.message.split('\n')[0]}`); }
}
const T = 15000;

const browser = await chromium.launch({ headless: true });
try {
  for (const vp of ['desktop', 'mobile']) {
    const L = (s) => `[${vp}] ${s}`;

    await check(L('home page renders and links to the shop'), async () => {
      const { context, page, problems } = await open(browser, vp, '/', { '/cart/config': CONFIG, '/products': { status: 200, body: page1([product()]) } });
      try {
        await page.waitForLoadState('networkidle');
        if ((await page.locator('a[href="/shop"]').count()) < 1) throw new Error('no link to /shop');
        if (problems.length) throw new Error(problems.join(' | '));
      } finally { await context.close(); }
    });

    await check(L('shop lists the products the API returns'), async () => {
      const second = product({ id: '64b000000000000000000002', slug: 'drift-oversized-tee', name: 'Drift Oversized Tee' });
      const { context, page, problems } = await open(browser, vp, '/shop', { '/cart/config': CONFIG, '/products': { status: 200, body: page1([product(), second]) } });
      try {
        await page.getByText('Apex Performance Tee').first().waitFor({ timeout: T });
        await page.getByText('Drift Oversized Tee').first().waitFor({ timeout: T });
        if (problems.length) throw new Error(problems.join(' | '));
      } finally { await context.close(); }
    });

    await check(L('shop shows its error state when the API fails'), async () => {
      const { context, page } = await open(browser, vp, '/shop', { '/cart/config': CONFIG, '/products': { status: 500, body: { success: false, message: 'boom' } } });
      try { await page.getByText('We could not load products').first().waitFor({ timeout: T }); } finally { await context.close(); }
    });

    await check(L('shop shows the empty state when there are no products'), async () => {
      const { context, page } = await open(browser, vp, '/shop', { '/cart/config': CONFIG, '/products': { status: 200, body: page1([]) } });
      try { await page.getByText('No products found').first().waitFor({ timeout: T }); } finally { await context.close(); }
    });

    await check(L('product page asks for size and colour before adding to cart'), async () => {
      const { context, page, problems } = await open(browser, vp, '/product/apex-performance-tee', { '/cart/config': CONFIG, '/products/apex-performance-tee': { status: 200, body: { success: true, data: product() } }, '/products': { status: 200, body: page1([]) } });
      try {
        await page.getByRole('button', { name: /Choose size & colour/ }).first().waitFor({ timeout: T });
        if (problems.length) throw new Error(problems.join(' | '));
      } finally { await context.close(); }
    });

    await check(L('sticky purchase bar is visible on mobile and hidden on desktop'), async () => {
      const { context, page } = await open(browser, vp, '/product/apex-performance-tee', { '/cart/config': CONFIG, '/products/apex-performance-tee': { status: 200, body: { success: true, data: product() } }, '/products': { status: 200, body: page1([]) } });
      try {
        await page.getByRole('button', { name: /Choose size & colour/ }).first().waitFor({ timeout: T, state: 'attached' });
        const bars = page.locator('div.fixed.inset-x-0.bottom-0');
        await bars.first().waitFor({ state: 'attached', timeout: T });
        const visible = await bars.first().isVisible();
        if (visible !== (vp === 'mobile')) throw new Error(`bar visible=${visible} on ${vp}`);
      } finally { await context.close(); }
    });

    await check(L('empty cart shows its empty message'), async () => {
      const { context, page } = await open(browser, vp, '/cart', { '/cart/config': CONFIG });
      try { await page.getByText('Your cart is empty').first().waitFor({ timeout: T }); } finally { await context.close(); }
    });

    await check(L('choosing size and colour then adding to cart shows the item in the cart'), async () => {
      const quote = {
        lines: [{ productId: '64b000000000000000000001', slug: 'apex-performance-tee', name: 'Apex Performance Tee', image: '/images/products/demo/apex-performance-tee.webp', size: 'M', color: 'Black', quantity: 1, unitPrice: 40, lineTotal: 40, inStock: true, maxQuantity: 99, status: 'ok' }],
        subtotal: 40, discount: 0, shipping: 50, total: 90, hasIssues: false,
      };
      const api = { '/cart/config': CONFIG, '/cart/quote': { status: 200, body: { success: true, data: quote } }, '/products/apex-performance-tee': { status: 200, body: { success: true, data: product() } }, '/products': { status: 200, body: page1([]) } };
      const { context, page, problems } = await open(browser, vp, '/product/apex-performance-tee', api);
      try {
        await page.getByRole('radio', { name: 'M', exact: true }).first().click({ timeout: T });
        await page.getByRole('radio', { name: 'Black', exact: true }).first().click({ timeout: T });
        await page.getByRole('button', { name: /Add to cart/ }).first().click({ timeout: T });
        await page.goto(BASE + '/cart', { waitUntil: 'domcontentloaded' });
        await page.getByText('Apex Performance Tee').first().waitFor({ timeout: T });
        if (problems.length) throw new Error(problems.join(' | '));
      } finally { await context.close(); }
    });

    await check(L('unknown product shows a readable message, not a blank page'), async () => {
      const { context, page } = await open(browser, vp, '/product/does-not-exist', { '/cart/config': CONFIG, '/products/does-not-exist': { status: 404, body: { success: false, message: 'Product not found' } }, '/products': { status: 200, body: page1([]) } });
      try {
        await page.waitForLoadState('networkidle');
        const text = (await page.locator('body').innerText()).trim();
        if (text.length < 20) throw new Error('page is blank');
      } finally { await context.close(); }
    });
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nE2E storefront: ${results.length - failed} passed, ${failed} failed, ${results.length} total`);
process.exitCode = failed ? 1 : 0;
