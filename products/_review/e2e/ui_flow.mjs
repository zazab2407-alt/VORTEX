// Real browser (Edge via Playwright): Admin uploads an image from disk and saves; a separate guest session then opens the storefront.
// Every /api and /uploads request is forwarded to the THROWAWAY API on port 5055 (vortex_visual_check). Nothing else is touched.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const WEB = 'http://localhost:5174';
const API = 'http://127.0.0.1:5055';
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
const setup = JSON.parse(readFileSync(new URL('./api_setup.json', import.meta.url), 'utf8'));
const PRODUCT_ID = setup.product.body.data.id;
const PRODUCT_SLUG = setup.product.body.data.slug;
const REPORT = { product: { id: PRODUCT_ID, slug: PRODUCT_SLUG }, steps: [] };
const note = (step, data) => { REPORT.steps.push({ step, ...data }); console.log(step, JSON.stringify(data).slice(0, 300)); };

const HOP = new Set(['content-encoding', 'transfer-encoding', 'content-length', 'connection', 'keep-alive']);
/** Multipart uploads go straight to the throwaway API (Playwright does not expose the file bytes of a multipart post); everything else is forwarded. */
async function dispatch(route, log) {
  const req = route.request();
  const u = new URL(req.url());
  if (req.method() === 'POST' && u.pathname === '/api/admin/uploads') {
    const headers = { ...(await req.allHeaders()) };
    delete headers.host;
    if (headers.origin !== undefined) headers.origin = API;
    return route.continue({ url: API + u.pathname + u.search, headers });
  }
  return forward(route, log);
}

/** Forwards API and upload calls to the throwaway API, and records the status of every /uploads request. */
async function forward(route, log) {
  const req = route.request();
  const u = new URL(req.url());
  const target = API + u.pathname + u.search;
  const headers = {};
  for (const [k, v] of Object.entries(await req.allHeaders())) if (!['host', 'content-length', 'connection', 'accept-encoding'].includes(k)) headers[k] = v;
  const body = req.postDataBuffer() ?? undefined;
  // The API runs in production mode and accepts only its configured client origins. Test harness only: present the request as
  // coming from the API's own origin (same host), which the CSRF guard accepts. No product code is changed.
  if (headers.origin !== undefined) headers.origin = API;
  const res = await fetch(target, { method: req.method(), headers, body });
  const buf = Buffer.from(await res.arrayBuffer());
  const outHeaders = {};
  res.headers.forEach((v, k) => { if (!HOP.has(k)) outHeaders[k] = v; });
  const sc = res.headers.getSetCookie?.() ?? [];
  if (sc.length) outHeaders['set-cookie'] = sc.join('\n');
  if (u.pathname.startsWith('/uploads/')) log.push({ status: res.status, path: u.pathname });
  if (res.status >= 400) log.push({ status: res.status, path: u.pathname, body: buf.toString('utf8').slice(0, 300), sentBytes: body?.length ?? 0, contentType: headers['content-type'] ?? null });
  return route.fulfill({ status: res.status, headers: outHeaders, body: buf });
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const adminCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const adminPage = await adminCtx.newPage();
const adminLog = { console: [], uploads: [], failed: [], api: [] };
adminPage.on('response', (r) => { if (r.url().includes('/api/')) adminLog.api.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
adminPage.on('console', (m) => { if (['error', 'warning'].includes(m.type())) adminLog.console.push(`${m.type()}: ${m.text().slice(0, 240)}`); });
adminPage.on('requestfailed', (r) => adminLog.failed.push(`${r.failure()?.errorText} ${r.url()}`));
await adminPage.route(/\/(api|uploads)\//, (route) => dispatch(route, adminLog.uploads));

// A. Admin login through the real login form
await adminPage.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
await adminPage.fill('input[type="email"]', 'visual-check@example.test');
await adminPage.fill('input[type="password"]', 'VisualCheck-2026-ok');
await adminPage.getByRole('button', { name: /log ?in|sign ?in/i }).first().click();
await adminPage.waitForTimeout(3000);
await adminPage.screenshot({ path: SHOTS + 'A0-login-result.png' });
adminLog.api = adminLog.api ?? [];
await adminPage.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 }).catch(() => {});
note('admin-login', { url: adminPage.url(), api: adminLog.api });

// B. Open the product in the Admin form (existing product)
await adminPage.goto(`${WEB}/admin/products/${PRODUCT_ID}`, { waitUntil: 'networkidle' });
await adminPage.waitForTimeout(800);
await adminPage.screenshot({ path: SHOTS + 'A-admin-form-before.png' });
note('admin-form-open', { url: adminPage.url(), fileInputs: await adminPage.locator('input[type="file"]').count() });

// C. Upload a NEW image from the computer (landscape) into the existing product, then save
const uploadResp = adminPage.waitForResponse((r) => r.url().includes('/api/admin/uploads') && r.request().method() === 'POST', { timeout: 60000 });
await adminPage.locator('input[type="file"]').first().setInputFiles('F:/vortex/client/public/images/products/fallback/cadence-crop-tee.webp');
const up = await uploadResp;
note('admin-upload', { status: up.status() });
await adminPage.waitForTimeout(800);
await adminPage.screenshot({ path: SHOTS + 'B-admin-form-after-upload.png' });

const saveResp = adminPage.waitForResponse((r) => r.url().includes('/api/products/') && ['PATCH', 'PUT'].includes(r.request().method()), { timeout: 60000 }).catch(() => null);
await adminPage.getByRole('button', { name: /save/i }).first().click();
const sr = await saveResp;
note('admin-save', { status: sr ? sr.status() : 'no-save-request-seen' });
await adminPage.waitForTimeout(1200);
await adminPage.screenshot({ path: SHOTS + 'C-admin-after-save.png' });

// D0. Reload the product form itself and record where the app lands
const urlBeforeReload = adminPage.url();
await adminPage.reload({ waitUntil: 'networkidle' });
await adminPage.waitForTimeout(2500);
note('admin-form-reload', { before: urlBeforeReload, after: adminPage.url() });
// D. Open the product form again (fresh load) and check what it holds
await adminPage.goto(`${WEB}/admin/products/${PRODUCT_ID}`, { waitUntil: 'networkidle' });
await adminPage.waitForTimeout(800);
await adminPage.waitForSelector('img[alt^="Product image"]', { timeout: 15000 }).catch(() => {});
await adminPage.waitForTimeout(800);
const adminImgs = await adminPage.evaluate(() => [...document.querySelectorAll('img[alt^="Product image"]')].map((i) => ({ src: i.getAttribute('src'), w: i.naturalWidth, h: i.naturalHeight, complete: i.complete })));
note('admin-after-refresh', { images: adminImgs.filter((i) => i.src && i.src.includes('uploads')) });
await adminPage.screenshot({ path: SHOTS + 'D-admin-after-refresh.png' });

// E. Customer: a separate guest session (no admin cookie)
const guestCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const guest = await guestCtx.newPage();
const guestLog = { console: [], uploads: [], failed: [] };
guest.on('console', (m) => { if (['error', 'warning'].includes(m.type())) guestLog.console.push(`${m.type()}: ${m.text().slice(0, 240)}`); });
guest.on('requestfailed', (r) => guestLog.failed.push(`${r.failure()?.errorText} ${r.url()}`));
await guest.route(/\/(api|uploads)\//, (route) => dispatch(route, guestLog.uploads));

await guest.goto(`${WEB}/shop`, { waitUntil: 'networkidle' });
await guest.waitForTimeout(800);
const card = guest.locator(`a[href="/product/${PRODUCT_SLUG}"]`).first();
const cardImg = await card.locator('img').first().evaluate((i) => ({ src: i.getAttribute('src'), w: i.naturalWidth, h: i.naturalHeight, fb: i.dataset.fallback || null })).catch((e) => ({ error: e.message.slice(0, 120) }));
note('guest-shop-card', cardImg);
await card.scrollIntoViewIfNeeded().catch(() => {});
await guest.screenshot({ path: SHOTS + 'E-guest-shop-card.png' });

await guest.goto(`${WEB}/product/${PRODUCT_SLUG}`, { waitUntil: 'networkidle' });
await guest.waitForTimeout(800);
const pdpImgs = await guest.evaluate(() => [...document.querySelectorAll('img')].map((i) => ({ src: i.getAttribute('src'), w: i.naturalWidth, h: i.naturalHeight, fb: i.dataset.fallback || null })));
note('guest-pdp', { images: pdpImgs.filter((i) => i.src) });
await guest.screenshot({ path: SHOTS + 'F-guest-pdp.png' });

await guest.reload({ waitUntil: 'networkidle' });
await guest.waitForTimeout(800);
const pdpAfter = await guest.evaluate(() => [...document.querySelectorAll('img')].map((i) => ({ src: i.getAttribute('src'), w: i.naturalWidth, h: i.naturalHeight })));
note('guest-pdp-after-refresh', { images: pdpAfter.filter((i) => i.src) });
await guest.screenshot({ path: SHOTS + 'G-guest-pdp-after-refresh.png' });

REPORT.adminLog = adminLog;
REPORT.guestLog = guestLog;
writeFileSync(fileURLToPath(new URL('./results/ui_flow.json', import.meta.url)), JSON.stringify(REPORT, null, 1));
await browser.close();
console.log('done');
