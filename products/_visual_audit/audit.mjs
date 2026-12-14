import fs from 'node:fs';
import { chromium, BASE, CHROME, OUT, newContext, imgReport } from './lib.mjs';

fs.mkdirSync(OUT, { recursive: true });
const ADMIN = { email: 'audit-admin@example.test', password: 'Audit-Only-Pass-2026!x' };
const kinds = process.argv[2] ? [process.argv[2]] : ['desktop', 'mobile'];
const report = {};
const PDP = ['hydra-shaker-bottle', 'stealth-windrunner-jacket', 'current-swim-shorts', 'pace-running-tights', 'cadence-crop-tee', 'lagoon-two-piece-set', 'tide-racerback-swimsuit', 'stretch-band-set', 'pacific-swim-cap'];

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); });
  await page.waitForTimeout(700);
}
async function shot(page, kind, name, { full = false, note } = {}) {
  await page.waitForTimeout(300);
  const file = `${OUT}/${kind}-${name}.png`;
  await page.screenshot({ path: file, fullPage: full });
  report[`${kind}-${name}`] = { url: page.url(), images: await imgReport(page), note };
  console.log('shot', `${kind}-${name}`);
}
async function step(label, fn) { try { await fn(); } catch (e) { console.log('STEP FAILED', label, '-', String(e.message).split('\n')[0]); report[`FAILED-${label}`] = String(e.message).split('\n')[0]; } }

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
for (const kind of kinds) {
  const ctx = await newContext(browser, kind);
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
  page.on('response', (r) => { if (r.status() >= 400 && /\.(webp|png|jpg|jpeg|svg)(\?|$)/.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url().replace(BASE, '')}`); });

  // ---- guest: shop (product cards)
  await step('shop', async () => { await page.goto(BASE + '/shop', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'shop-cards-top'); await shot(page, kind, 'shop-all', { full: true }); });
  // ---- hover on cards (desktop only: a phone has no hover)
  if (kind === 'desktop') await step('hover', async () => {
    for (const slug of ['hydra-shaker-bottle', 'stealth-windrunner-jacket', 'cadence-crop-tee']) {
      const card = page.locator(`a[href="/product/${slug}"]`).first();
      await card.scrollIntoViewIfNeeded(); await page.mouse.move(5, 5); await page.waitForTimeout(500);
      const box = await card.boundingBox();
      const clip = { x: Math.max(0, box.x - 10), y: Math.max(0, box.y - 10), width: box.width + 20, height: Math.min(box.height + 20, 700) };
      await page.screenshot({ path: `${OUT}/${kind}-hover-${slug}-before.png`, clip });
      await card.hover(); await page.waitForTimeout(120); await page.screenshot({ path: `${OUT}/${kind}-hover-${slug}-during.png`, clip });
      await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/${kind}-hover-${slug}-after.png`, clip });
      await page.mouse.move(5, 5); await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/${kind}-hover-${slug}-left.png`, clip });
      console.log('hover shots', slug);
    }
  });
  // ---- guest: product details
  for (const slug of PDP) await step('pdp-' + slug, async () => { await page.goto(`${BASE}/product/${slug}`, { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, `pdp-${slug}`); });
  // Hydra gallery: second image and the orange colour
  await step('hydra-gallery', async () => {
    await page.goto(`${BASE}/product/hydra-shaker-bottle`, { waitUntil: 'domcontentloaded' }); await settle(page);
    const thumbs = await page.locator('button[aria-label^="View image"]').count(); console.log('hydra thumbnails:', thumbs);
    report[`${kind}-hydra-thumb-count`] = thumbs;
    if (thumbs > 1) { await page.locator('button[aria-label="View image 2"]').click(); await page.waitForTimeout(600); await shot(page, kind, 'pdp-hydra-image2'); }
  });
  if (process.argv[3] === 'early') { report[kind + '-errors'] = errors; await ctx.close(); continue; }
  // ---- guest: add to cart (hydra, cadence) then cart
  for (const slug of ['hydra-shaker-bottle', 'cadence-crop-tee']) await step('add-' + slug, async () => {
    await page.goto(`${BASE}/product/${slug}`, { waitUntil: 'domcontentloaded' }); await settle(page);
    for (const el of await page.$$('[role=radio][data-value]')) { if (!(await el.isDisabled())) { await el.click(); break; } }
    await page.getByRole('button', { name: /add to cart/i }).click(); await page.waitForTimeout(900);
    if (slug === 'hydra-shaker-bottle') await shot(page, kind, 'after-add-drawer-or-toast');
  });
  await step('cart', async () => { await page.goto(BASE + '/cart', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'cart', { full: true }); });
  // ---- log in as the throwaway admin, then checkout
  await step('login', async () => {
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.locator('input[type=email]').fill(ADMIN.email); await page.locator('input[type=password]').first().fill(ADMIN.password);
    await page.getByRole('button', { name: /^log in$/i }).click(); await page.waitForTimeout(2500);
    console.log('after login url', page.url());
  });
  await step('checkout', async () => {
    await page.goto(BASE + '/checkout', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'checkout', { full: true });
    await page.locator('#co-fullName').fill('Audit Customer'); if (await page.locator('#co-email').inputValue() === '') await page.locator('#co-email').fill('audit-customer@example.test');
    await page.locator('#co-phone').fill('01000000000'); await page.locator('#co-city').fill('Cairo'); await page.locator('#co-address').fill('1 Audit Street, Test District');
    await page.getByRole('button', { name: /place order/i }).first().click(); await page.waitForURL(/order-confirmation|orders\//, { timeout: 20000 });
    await settle(page); await shot(page, kind, 'order-confirmation', { full: true });
    const num = decodeURIComponent(page.url().split('/').pop().split('?')[0]); report[`${kind}-orderNumber`] = num; console.log('order', num);
    await page.goto(`${BASE}/orders/${num}`, { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'order-details', { full: true });
  });
  // ---- admin
  await step('admin-products', async () => { await page.goto(BASE + '/admin/products', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'admin-products-top'); await shot(page, kind, 'admin-products-all', { full: true }); });
  for (const name of ['Hydra Shaker Bottle', 'Cadence Crop Tee', 'Stealth Windrunner Jacket']) await step('admin-edit-' + name, async () => {
    await page.goto(BASE + '/admin/products', { waitUntil: 'domcontentloaded' }); await settle(page);
    const search = page.locator('input[type=search], input[placeholder*="earch"]').first(); if (await search.count()) { await search.fill(name); await page.waitForTimeout(900); }
    await page.locator('a[href^="/admin/products/"]', { hasText: /edit/i }).first().click().catch(async () => { await page.getByText(name, { exact: false }).first().click(); });
    await page.waitForURL(/admin\/products\/[a-f0-9]{24}/, { timeout: 10000 }); await settle(page);
    await shot(page, kind, 'admin-edit-' + name.toLowerCase().replace(/ /g, '-'), { full: true });
  });
  await step('admin-order', async () => {
    await page.goto(BASE + '/admin/orders', { waitUntil: 'domcontentloaded' }); await settle(page); await shot(page, kind, 'admin-orders');
    await page.locator('a[href^="/admin/orders/"]').first().click(); await settle(page); await shot(page, kind, 'admin-order-detail', { full: true });
  });
  report[`${kind}-errors`] = errors;
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${OUT}/report-${kinds.join('-')}.json`, JSON.stringify(report, null, 1));
console.log('done');


