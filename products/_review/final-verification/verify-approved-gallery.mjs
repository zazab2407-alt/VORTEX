// Approved-product gallery check (Hydra Shaker Bottle), real Microsoft Edge via Playwright, desktop 1280px and mobile 390px.
// Stack: client http://localhost:5180 -> API http://localhost:5050 -> DB vortex_test_hydra (disposable, seeded from the demo catalogue).
// Appends its results under the key "approvedProductGallery" in evidence-log.json, keeping every existing key unchanged.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const BASE = 'http://localhost:5180';
const SLUG = 'hydra-shaker-bottle';
const APPROVED = ['/images/products/fallback/hydra-shaker-bottle.webp', '/images/products/demo/hydra-shaker-bottle-orange.webp']; // approved base + approved extra
const BLOCKED = ['/images/products/demo/photo-10.webp']; // the product's STORED image, not on the approved list
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Real API response, read through the same proxy the storefront uses
const api = await (await fetch(`http://localhost:5050/api/products/${SLUG}`)).json();
check('API: the stored image list is returned unchanged (so the storefront must filter it)', JSON.stringify(api.data.images) === JSON.stringify(['/images/products/demo/photo-10.webp']), JSON.stringify(api.data.images));

const browser = await chromium.launch({ channel: 'msedge', headless: true });

async function galleryState(page) {
  return page.evaluate(() => {
    const thumbs = [...document.querySelectorAll('button[aria-label^="View image"]')].map((b) => ({
      label: b.getAttribute('aria-label'), current: b.getAttribute('aria-current') === 'true', src: b.querySelector('img')?.getAttribute('src') ?? null,
    }));
    const main = document.querySelector('.group.relative.flex-1 img');
    return { thumbs, main: main ? { src: main.getAttribute('src'), w: main.naturalWidth, complete: main.complete } : null,
      allSrcsOnPage: [...document.querySelectorAll('img')].map((i) => i.getAttribute('src')) };
  });
}

async function run(label, viewport, mobile) {
  const c = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const page = await c.newPage();
  await page.goto(`${BASE}/product/${SLUG}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('button[aria-label="View image 1"]', { timeout: 15000 });
  await wait(700);
  let s = await galleryState(page);
  check(`${label}: exactly the approved images are shown as thumbnails (no stored/blocked photo)`, s.thumbs.length === APPROVED.length && s.thumbs.every((t) => APPROVED.includes(t.src)), JSON.stringify(s.thumbs.map((t) => t.src)));
  check(`${label}: main image is the approved base photo and it loaded`, s.main && s.main.src === APPROVED[0] && s.main.w > 0, JSON.stringify(s.main));
  check(`${label}: thumbnail 1 is marked current on load`, s.thumbs[0]?.current === true);
  await shot(page, `${label}-approved-gallery-1`);
  const tap = mobile ? (sel) => page.tap(sel) : (sel) => page.click(sel);
  await tap('button[aria-label="View image 2"]');
  await wait(700);
  s = await galleryState(page);
  check(`${label}: selecting thumbnail 2 shows the approved extra as the main image and it loaded`, s.main && s.main.src === APPROVED[1] && s.main.w > 0, JSON.stringify(s.main));
  check(`${label}: thumbnail 2 is current, thumbnail 1 is not`, s.thumbs[1]?.current === true && s.thumbs[0]?.current === false);
  check(`${label}: the blocked stored photo never appears anywhere on the page`, s.allSrcsOnPage.every((src) => !BLOCKED.includes(src)), JSON.stringify(s.allSrcsOnPage.filter((x) => BLOCKED.includes(x))));
  await shot(page, `${label}-approved-gallery-2`);
  // Refresh keeps the rule: the same approved images, selection resets to image 1
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('button[aria-label="View image 1"]', { timeout: 15000 });
  s = await galleryState(page);
  check(`${label}: after refresh the same approved set is shown`, s.thumbs.length === 2 && s.thumbs.every((t) => APPROVED.includes(t.src)) && s.main.src === APPROVED[0]);
  await c.close();
}

async function shot(page, name) { await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }); }

await run('desktop', { width: 1280, height: 900 }, false);
await run('mobile', { width: 390, height: 844 }, true);
await browser.close();

// Append to the existing evidence log without touching its other keys
const logPath = path.join(OUT, 'evidence-log.json');
const log = JSON.parse(fs.readFileSync(logPath, 'utf8'));
log.approvedProductGallery = {
  generatedAt: new Date().toISOString(), product: SLUG, database: 'vortex_test_hydra', approvedImages: APPROVED, blockedStoredImages: BLOCKED,
  apiResponseFile: 'hydra-api-response.json', results, passed: results.filter((r) => r.ok).length, total: results.length,
};
fs.writeFileSync(logPath, JSON.stringify(log, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
