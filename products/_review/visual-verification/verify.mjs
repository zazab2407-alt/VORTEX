// READ-ONLY visual verification of four restored products (desktop 1440px and mobile 390px).
// Product list/detail data come from the catalogue fixtures (the throwaway DB has no catalogue); every image is a REAL file
// loaded from the app's own public folder through the dev server. No project file, image or database is written.
import { chromium } from '../e2e/node_modules/playwright/index.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const WEB = 'http://localhost:5174';
const API = 'http://127.0.0.1:5055';
const OUT = fileURLToPath(new URL('./', import.meta.url));
const FIX = JSON.parse(readFileSync(new URL('../e2e/fixtures.json', import.meta.url), 'utf8'));
const TARGETS = ['aura-seamless-sports-bra', 'flux-high-waist-leggings', 'elevate-longline-bra', 'stretch-band-set'];
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };

const bySlug = (slug) => FIX.products.find((p) => p.slug === slug);
const json = (data, meta) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, ...(meta && { meta }) }) });
const notFound = () => ({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'not found' }) });
const HOP = new Set(['content-encoding', 'transfer-encoding', 'content-length', 'connection', 'keep-alive']);

async function handle(route, log) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^\/api/, '');
  if (req.method() === 'GET' && p === '/products') {
    let items = FIX.products;
    const q = (u.searchParams.get('q') || u.searchParams.get('search') || '').toLowerCase();
    if (q) items = items.filter((x) => x.name.toLowerCase().includes(q));
    log.searches.push({ q, count: items.length });
    return route.fulfill(json(items, { page: 1, limit: 24, total: items.length, totalPages: 1, hasNext: false, hasPrev: false }));
  }
  const detail = p.match(/^\/products\/([a-z0-9-]+)$/);
  if (req.method() === 'GET' && detail) {
    const prod = bySlug(detail[1]);
    return prod ? route.fulfill(json(prod)) : route.fulfill(notFound());
  }
  // everything else (cart config, categories, session) is answered by the real API
  const headers = { ...(await req.allHeaders()) };
  delete headers.host;
  const res = await fetch(API + u.pathname + u.search, { method: req.method(), headers, body: req.postDataBuffer() ?? undefined });
  const buf = Buffer.from(await res.arrayBuffer());
  const outH = {};
  res.headers.forEach((v, k) => { if (!HOP.has(k)) outH[k] = v; });
  return route.fulfill({ status: res.status, headers: outH, body: buf });
}

const imgProbe = (page, sel) => page.evaluate((s) => {
  const el = s ? document.querySelector(s) : null;
  if (!el) return null;
  const i = el.tagName === 'IMG' ? el : el.querySelector('img');
  if (!i) return { note: 'no img' };
  const r = i.getBoundingClientRect();
  return { src: i.getAttribute('src'), natural: [i.naturalWidth, i.naturalHeight], box: [Math.round(r.width), Math.round(r.height)], fit: getComputedStyle(i).objectFit, complete: i.complete, fallback: i.dataset.fallback || null };
}, sel);

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const report = { started: new Date().toISOString(), viewports: {} };

for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const log = { console: [], failed: [], imageResponses: [], searches: [] };
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.console.push(`${m.type()}: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => log.console.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on('requestfailed', (r) => log.failed.push(`${r.failure()?.errorText} ${r.url()}`));
  page.on('response', (r) => { if (/\/images\/|\/uploads\//.test(r.url())) log.imageResponses.push({ status: r.status(), path: new URL(r.url()).pathname }); });
  log.errorResponses = [];
  page.on('response', (r) => { if (r.status() >= 400) log.errorResponses.push({ status: r.status(), method: r.request().method(), path: new URL(r.url()).pathname }); });
  await page.route('**/api/**', (route) => handle(route, log));
  const res = { shop: {}, detail: {}, refresh: {}, search: null };

  // Shop grid
  await page.goto(`${WEB}/shop`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1200);
  for (const slug of TARGETS) {
    const card = page.locator(`a[href="/product/${slug}"]`).first();
    const visible = await card.count();
    if (!visible) { res.shop[slug] = { found: false }; continue; }
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const probe = await imgProbe(page, `a[href="/product/${slug}"] img`);
    const box = await card.boundingBox();
    res.shop[slug] = { found: true, img: probe, cardBox: box && [Math.round(box.width), Math.round(box.height)] };
    await card.screenshot({ path: `${OUT}${vpName}-shop-${slug}.png` });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${OUT}${vpName}-shop-grid.png`, fullPage: false });

  // Search (desktop only; mobile uses the same API)
  if (vpName === 'desktop') {
    await page.goto(`${WEB}/shop?q=Aura`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    const found = await page.locator(`a[href="/product/aura-seamless-sports-bra"]`).count();
    res.search = { query: 'Aura', productCardFound: found > 0 };
    await page.screenshot({ path: `${OUT}${vpName}-search-aura.png` });
  }

  // Product details (first load, then refresh)
  for (const slug of TARGETS) {
    await page.goto(`${WEB}/product/${slug}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(1200);
    const main = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('img')].filter((i) => i.getAttribute('alt') && !/logo/i.test(i.alt));
      return imgs.map((i) => ({ src: i.getAttribute('src'), alt: i.alt.slice(0, 40), natural: [i.naturalWidth, i.naturalHeight], complete: i.complete, fit: getComputedStyle(i).objectFit, fallback: i.dataset.fallback || null }));
    });
    res.detail[slug] = { images: main.slice(0, 8) };
    await page.screenshot({ path: `${OUT}${vpName}-pdp-${slug}.png`, fullPage: false });

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => [...document.querySelectorAll('img')].filter((i) => i.getAttribute('alt')).map((i) => ({ src: i.getAttribute('src'), natural: [i.naturalWidth, i.naturalHeight] })));
    res.refresh[slug] = after.slice(0, 8);
  }
  report.viewports[vpName] = { ...res, log };
  await ctx.close();
}
await browser.close();
report.finished = new Date().toISOString();
writeFileSync(`${OUT}report.json`, JSON.stringify(report, null, 1));
console.log('done', Object.keys(report.viewports));
