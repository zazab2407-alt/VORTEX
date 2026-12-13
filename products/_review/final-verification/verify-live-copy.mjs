// Storefront check on the LIVE-DATA COPY (vortex_test_livecopy), real Microsoft Edge, desktop and 390px mobile.
// Answers: does the storefront load the external Unsplash images stored in the live catalogue, and what does it show instead?
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const BASE = 'http://localhost:5180';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'msedge', headless: true });

async function visit(label, viewport, mobile, url, shotName) {
  const c = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const page = await c.newPage();
  const imageRequests = [];
  page.on('request', (r) => { if (/\.(webp|jpg|jpeg|png)(\?|$)/i.test(r.url()) || r.resourceType() === 'image') imageRequests.push(r.url()); });
  await page.goto(`${BASE}${url}`, { waitUntil: 'networkidle' });
  await wait(1500);
  const srcs = await page.evaluate(() => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src')).filter(Boolean));
  await page.screenshot({ path: path.join(OUT, shotName), fullPage: false });
  await c.close();
  const external = imageRequests.filter((u) => !u.startsWith(BASE));
  return { srcs, external, imageRequests };
}

// 1. Shop, desktop
const shop = await visit('shop', { width: 1280, height: 900 }, false, '/shop', 'live-copy-shop-desktop.png');
check('live-copy shop desktop: storefront loads the product grid from the live data', shop.srcs.length > 0, `img srcs on page=${shop.srcs.length}`);
check('live-copy shop desktop: no external Unsplash image is requested by the storefront', shop.external.every((u) => !u.includes('unsplash.com')), JSON.stringify(shop.external.slice(0, 3)));

// 2. Non-approved product (apex-performance-tee): what does the gallery show?
const apex = await visit('apex', { width: 1280, height: 900 }, false, '/product/apex-performance-tee', 'live-copy-product-apex-desktop.png');
check('live-copy product (non-approved apex): no Unsplash image is displayed', apex.srcs.every((s) => !s.includes('unsplash.com')), JSON.stringify(apex.srcs.filter((s) => s.includes('unsplash')).slice(0, 2)));
check('live-copy product (non-approved apex): the storefront shows only local approved/placeholder images', apex.srcs.filter((s) => s.startsWith('/images/')).length > 0 && apex.srcs.every((s) => !/^https?:/.test(s) || s.startsWith(BASE)), JSON.stringify(apex.srcs.slice(0, 4)));

// 3. Approved product (Hydra): the approved base photo is shown, not the Unsplash URL
const hydra = await visit('hydra', { width: 390, height: 844 }, true, '/product/hydra-shaker-bottle', 'live-copy-product-hydra-mobile.png');
check('live-copy product (approved Hydra, mobile 390px): shows the approved local photo', hydra.srcs.some((s) => s === '/images/products/fallback/hydra-shaker-bottle.webp'), JSON.stringify(hydra.srcs.slice(0, 4)));
check('live-copy product (approved Hydra, mobile): no Unsplash image is displayed', hydra.srcs.every((s) => !s.includes('unsplash.com')));

// 4. Shop, mobile
const shopM = await visit('shop-mobile', { width: 390, height: 844 }, true, '/shop', 'live-copy-shop-mobile.png');
check('live-copy shop mobile (390px): no Unsplash image is displayed', shopM.srcs.every((s) => !s.includes('unsplash.com')), JSON.stringify(shopM.srcs.filter((s) => s.includes('unsplash')).slice(0, 2)));

await browser.close();
const log = { generatedAt: new Date().toISOString(), database: 'vortex_test_livecopy (copy of the live storefront data; live DB only read)', results,
  externalImageRequests: { shop: shop.external, apex: apex.external, hydra: hydra.external } };
fs.writeFileSync(path.join(OUT, 'live-copy-storefront-log.json'), JSON.stringify(log, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY ${results.length - failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
