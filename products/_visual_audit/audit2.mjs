import fs from 'node:fs';
import { chromium, BASE, CHROME, OUT, newContext, imgReport } from './lib.mjs';

fs.mkdirSync(OUT, { recursive: true });
const kinds = process.argv[2] ? [process.argv[2]] : ['desktop', 'mobile'];
const report = {};
const H = { 'content-type': 'application/json', 'x-requested-with': 'vortex-web' };
const ADMIN = { email: 'audit-admin@example.test', password: 'Audit-Only-Pass-2026!x' };
const CUSTOMER = { name: 'Audit Customer', email: 'audit-customer@example.test', password: 'Audit-Customer-Pass-2026!x' };

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); });
  await page.waitForTimeout(700);
}
async function shot(page, kind, name, { full = false } = {}) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${kind}-${name}.png`, fullPage: full });
  report[`${kind}-${name}`] = { url: page.url(), images: await imgReport(page) };
  console.log('shot', `${kind}-${name}`);
}
async function step(label, fn) { try { await fn(); } catch (e) { console.log('STEP FAILED', label, '-', String(e.message).split('\n')[0]); report[`FAILED-${label}`] = String(e.message).split('\n')[0]; } }
async function pickOptions(page) {
  for (const group of await page.$$('[role=radiogroup]')) {
    for (const el of await group.$$('[role=radio]')) { if (!(await el.isDisabled())) { await el.click(); break; } }
  }
}
async function productId(slug) { const j = await (await fetch(`${BASE}/api/products/${slug}`)).json(); return j.data?.product?.id ?? j.data?.id ?? j.data?._id; }

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ids = {}; for (const s of ['hydra-shaker-bottle', 'cadence-crop-tee', 'stealth-windrunner-jacket', 'stretch-band-set']) ids[s] = await productId(s);
console.log('ids', JSON.stringify(ids));

for (const kind of kinds) {
  // ================= customer session: cart, checkout, order details
  const ctx = await newContext(browser, kind); const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
  page.on('response', (r) => { if (r.status() >= 400 && /\.(webp|png|jpg|jpeg|svg)(\?|$)/.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url().replace(BASE, '')}`); });
  for (const slug of ['hydra-shaker-bottle', 'stealth-windrunner-jacket', 'cadence-crop-tee']) await step('add-' + slug, async () => {
    await page.goto(`${BASE}/product/${slug}`, { waitUntil: 'domcontentloaded' }); await settle(page); await pickOptions(page);
    await page.getByRole('button', { name: /add to cart/i }).locator('visible=true').first().click(); await page.waitForTimeout(1000);
    if (slug === 'cadence-crop-tee') await shot(page, kind, 'cart-drawer-or-toast');
  });
  await step('cart', async () => { await page.goto(BASE + '/cart', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'cart', { full: true }); });
  await step('customer-login', async () => {
    const reg = await page.request.post(BASE + '/api/auth/register', { headers: H, data: CUSTOMER }); console.log('register', reg.status());
    const lg = await page.request.post(BASE + '/api/auth/login', { headers: H, data: { email: CUSTOMER.email, password: CUSTOMER.password } }); console.log('login', lg.status());
    report[`${kind}-customer-login-status`] = lg.status();
  });
  await step('checkout', async () => {
    await page.goto(BASE + '/checkout', { waitUntil: 'domcontentloaded' }); await settle(page); console.log('checkout url', page.url());
    await shot(page, kind, 'checkout', { full: true });
    await page.locator('#co-fullName').fill('Audit Customer'); if ((await page.locator('#co-email').inputValue()) === '') await page.locator('#co-email').fill(CUSTOMER.email);
    await page.locator('#co-phone').fill('01000000000'); await page.locator('#co-city').fill('Cairo'); await page.locator('#co-address').fill('1 Audit Street, Test District');
    await page.getByRole('button', { name: /place order/i }).first().click(); await page.waitForURL(/order-confirmation|orders\//, { timeout: 25000 });
    await settle(page); await shot(page, kind, 'order-confirmation', { full: true });
    const num = decodeURIComponent(page.url().split('/').pop().split('?')[0]); report[`${kind}-orderNumber`] = num; console.log('order', num);
    await page.goto(`${BASE}/orders/${num}`, { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'order-details', { full: true });
  });
  await step('account', async () => { await page.goto(BASE + '/account', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'account-orders', { full: true }); });
  await step('wishlist', async () => { await page.goto(BASE + '/wishlist', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'wishlist'); });
  report[`${kind}-customer-errors`] = errors; await ctx.close();

  // ================= admin session
  const actx = await newContext(browser, kind); const ap = await actx.newPage(); ap.setDefaultTimeout(15000);
  await step('admin-login', async () => { const r = await ap.request.post(BASE + '/api/auth/login', { headers: H, data: ADMIN }); console.log('admin login', r.status()); });
  await step('admin-products', async () => { await ap.goto(BASE + '/admin/products', { waitUntil: 'domcontentloaded' }); await settle(ap); await shot(ap, kind, 'admin-products-top'); await shot(ap, kind, 'admin-products-all', { full: true }); });
  for (const slug of ['hydra-shaker-bottle', 'cadence-crop-tee', 'stealth-windrunner-jacket']) await step('admin-edit-' + slug, async () => {
    await ap.goto(`${BASE}/admin/products/${ids[slug]}`, { waitUntil: 'domcontentloaded' }); await settle(ap); await shot(ap, kind, 'admin-edit-' + slug, { full: true });
  });
  await step('admin-orders', async () => {
    await ap.goto(BASE + '/admin/orders', { waitUntil: 'domcontentloaded' }); await settle(ap); await shot(ap, kind, 'admin-orders');
    await ap.locator('a[href^="/admin/orders/"]').first().click(); await settle(ap); await shot(ap, kind, 'admin-order-detail', { full: true });
  });
  await step('admin-dashboard', async () => { await ap.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' }); await settle(ap); await shot(ap, kind, 'admin-dashboard'); });
  await actx.close();
}
await browser.close();
fs.writeFileSync(`${OUT}/report2-${kinds.join('-')}.json`, JSON.stringify(report, null, 1));
console.log('done');

