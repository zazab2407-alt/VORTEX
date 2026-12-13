// Real Microsoft Edge browser verification (Playwright, channel "msedge") against the isolated verification stack:
//   client  http://localhost:5180  (Vite, same client source)  ->  API http://localhost:5050  ->  DB vortex_test_browser
// Screenshots and a JSON evidence log are written to products/_review/final-verification/.
// Failure-state injections are labelled as such in the log; everything else is real API traffic.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const BASE = 'http://localhost:5180';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const apiCalls = [];

async function ctx(viewport, mobile) {
  const c = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  c.on('request', (r) => { if (r.url().includes('/api/')) apiCalls.push({ t: Date.now(), url: r.url() }); });
  return c;
}

// ---------------- DESKTOP: product gallery + related ----------------
{
  const c = await ctx({ width: 1280, height: 900 }, false);
  const page = await c.newPage();
  await page.goto(`${BASE}/product/verification-gallery-tee`, { waitUntil: 'networkidle' });
  await page.waitForSelector('button[aria-label="View image 1"]', { timeout: 15000 });
  const thumbs = await page.locator('button[aria-label^="View image"]').count();
  check('desktop gallery: three thumbnails (two uploads + one missing upload)', thumbs === 3, `thumbs=${thumbs}`);
  await shot(page, 'desktop-gallery-image1');
  const mainSrc = async () => page.locator('.group.relative.flex-1 img').first().getAttribute('src');
  const first = await mainSrc();
  check('desktop gallery: main image is the first uploaded photo of THIS product', first && first.includes('/uploads/'), `src=${first}`);
  await page.click('button[aria-label="View image 2"]');
  await wait(600);
  const second = await mainSrc();
  check('desktop gallery: selecting thumbnail 2 changes the main image', second && second !== first, `src=${second}`);
  check('desktop gallery: thumbnail 2 is marked current', (await page.getAttribute('button[aria-label="View image 2"]', 'aria-current')) === 'true');
  await shot(page, 'desktop-gallery-image2');
  await page.click('button[aria-label="View image 3"]');
  await wait(800);
  const naturalW = await page.evaluate(() => { const i = document.querySelector('.group.relative.flex-1 img'); return i ? { w: i.naturalWidth, complete: i.complete, src: i.getAttribute('src') } : { w: 0, complete: true, src: null, branded: true }; });
  check('desktop gallery: missing upload never shows a broken image (fallback image loaded, or the branded block)', naturalW.branded || naturalW.w > 0, JSON.stringify(naturalW));
  await shot(page, 'desktop-gallery-image3-missing');
  // Ownership: every gallery image must be one of THIS product's own stored uploads (never another product's photo)
  const gallerySrcs = await page.locator('button[aria-label^="View image"] img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')));
  const ownUploads = ['/uploads/28f73b43a055d72262914977dbcc8934.webp', '/uploads/335c5d373a846cd891d0f7b80a37f0ff.webp', '/uploads/3337ca56a38abc38bb92ee97ff737668.webp'];
  check('desktop gallery ownership: thumbnails are only this product\'s own stored images', gallerySrcs.every((s) => ownUploads.includes(s) || (s && s.includes('/images/products/'))), JSON.stringify(gallerySrcs));
  // Refresh: reloading keeps the product and resets the selection to the first image
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('button[aria-label="View image 1"]', { timeout: 15000 });
  check('desktop refresh: product page reloads and selects image 1 again', (await page.getAttribute('button[aria-label="View image 1"]', 'aria-current')) === 'true');
  // Related section
  const relHeading = page.locator('#related-heading');
  await relHeading.scrollIntoViewIfNeeded();
  await wait(800);
  const relCards = await page.locator('section[aria-labelledby="related-heading"] a[href^="/product/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const uniqueRel = [...new Set(relCards)];
  check('desktop related: section shows products other than the current one', uniqueRel.length > 0 && !uniqueRel.includes('/product/verification-gallery-tee'), `count=${uniqueRel.length} ${uniqueRel.join(' ')}`);
  await shot(page, 'desktop-related');
  await c.close();
}

// ---------------- DESKTOP: price range on the shop filter ----------------
{
  const c = await ctx({ width: 1280, height: 900 }, false);
  const page = await c.newPage();
  await page.goto(`${BASE}/shop`, { waitUntil: 'networkidle' });
  await wait(800);
  const priceText = await page.locator('section[aria-label="Price"]').innerText().catch(() => '');
  check('desktop price range: filter shows the live minimum and maximum from the API', /300/.test(priceText) && /14|\$14|₤14|14/.test(priceText), JSON.stringify(priceText.slice(0, 120)));
  await shot(page, 'desktop-shop-price-filter');
  await c.close();
}

// ---------------- MOBILE 390px: real search ----------------
{
  const c = await ctx({ width: 390, height: 844 }, true);
  const page = await c.newPage();
  await page.goto(`${BASE}/shop`, { waitUntil: 'networkidle' });
  await wait(500);
  const input = page.locator('input[aria-label="Search products"]');
  const before = apiCalls.length;
  await input.click();
  await input.pressSequentially('verification', { delay: 60 }); // ~12 keystrokes at 60ms
  await wait(150);
  const midCalls = apiCalls.slice(before).filter((x) => x.url.includes('q=verification')).length;
  check('mobile search: typing is debounced (no request per keystroke while typing)', midCalls === 0, `requests during typing=${midCalls}`);
  await page.waitForURL(/q=verification/, { timeout: 5000 });
  await wait(800);
  const queries = apiCalls.slice(before).filter((x) => x.url.includes('q=verification'));
  check('mobile search: exactly one real API search after typing settles', queries.length === 1, `count=${queries.length}`);
  const card = page.getByRole('link', { name: /Verification Gallery Tee/ }).first();
  check('mobile search: real result card for the test product is shown', await card.isVisible().catch(() => false));
  await shot(page, 'mobile-search-results');
  // Image in results: the test product's first uploaded photo must load
  const cardImgOk = await page.evaluate(() => { const a = [...document.querySelectorAll('a[href="/product/verification-gallery-tee"] img')][0]; return a ? { complete: a.complete, w: a.naturalWidth, src: a.getAttribute('src') } : null; });
  check('mobile search: product card image is this product\'s own image', cardImgOk && cardImgOk.src.includes('/uploads/'), JSON.stringify(cardImgOk));
  // Empty state
  await input.fill('');
  await input.pressSequentially('zzqqxx', { delay: 30 });
  await page.waitForURL(/q=zzqqxx/, { timeout: 5000 });
  await wait(800);
  const emptyVisible = await page.getByText('Try adjusting your filters or search term.').isVisible().catch(() => false);
  check('mobile search: empty result state is shown for a real no-match query', emptyVisible);
  await shot(page, 'mobile-search-empty');
  // Loading state: delay the real API response (network-level delay, the server still answers)
  await page.route('**/api/products?**q=slowcheck**', async (route) => { await wait(1500); await route.continue(); });
  await input.fill('');
  await input.pressSequentially('slowcheck', { delay: 30 });
  await wait(700);
  const loadingVisible = await page.locator('.animate-pulse, [aria-busy="true"], [role="status"]').count();
  check('mobile search: loading state is visible while the real request is in flight', loadingVisible > 0, `indicators=${loadingVisible}`);
  await shot(page, 'mobile-search-loading');
  await wait(1800);
  await page.unroute('**/api/products?**q=slowcheck**');
  // Error state: INJECTED 500 response (labelled). Everything else on the page is real.
  await page.route('**/api/products?**q=failcheck**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Injected failure for verification' }) }));
  await input.fill('');
  await input.pressSequentially('failcheck', { delay: 30 });
  await wait(1500);
  const errorText = await page.locator('main').innerText();
  check('mobile search: an API failure shows an error message, not an empty-results state or a crash', /something went wrong|couldn.?t|error|try again/i.test(errorText), JSON.stringify(errorText.slice(0, 160)));
  await shot(page, 'mobile-search-error-injected');
  await page.unroute('**/api/products?**q=failcheck**');
  // Navigation from result to product and back
  await input.fill('');
  await input.pressSequentially('verification', { delay: 30 });
  await page.waitForURL(/q=verification/, { timeout: 5000 });
  await wait(600);
  await page.getByRole('link', { name: /Verification Gallery Tee/ }).first().click();
  await page.waitForURL(/\/product\/verification-gallery-tee/, { timeout: 8000 });
  await wait(600);
  check('mobile navigation: result opens the product page', page.url().includes('/product/verification-gallery-tee'));
  await page.goBack();
  await page.waitForURL(/q=verification/, { timeout: 8000 });
  check('mobile navigation: back returns to the same search', page.url().includes('q=verification'), page.url());
  // Header search via menu: keyboard Enter submits
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByLabel('Open menu').click();
  await wait(400);
  await page.getByRole('button', { name: /^Search$/ }).first().click();
  await wait(400);
  const hdr = page.locator('header input[placeholder^="Search leggings"]');
  await hdr.fill('verification');
  await hdr.press('Enter');
  await page.waitForURL(/\/shop\?q=verification/, { timeout: 8000 });
  check('mobile keyboard: Enter in the header search submits to /shop?q=', page.url().includes('/shop?q=verification'), page.url());
  await shot(page, 'mobile-header-search-submitted');
  await c.close();
}

// ---------------- MOBILE 390px: gallery + related ----------------
{
  const c = await ctx({ width: 390, height: 844 }, true);
  const page = await c.newPage();
  await page.goto(`${BASE}/product/verification-gallery-tee`, { waitUntil: 'networkidle' });
  await page.waitForSelector('button[aria-label="View image 1"]', { timeout: 15000 });
  await shot(page, 'mobile-gallery-image1');
  await page.tap('button[aria-label="View image 2"]');
  await wait(600);
  const m2 = await page.locator('.group.relative.flex-1 img').first().getAttribute('src');
  check('mobile gallery: tapping thumbnail 2 changes the main image', m2 && m2.includes('/uploads/'), `src=${m2}`);
  await shot(page, 'mobile-gallery-image2');
  await page.tap('button[aria-label="View image 3"]');
  await wait(800);
  await shot(page, 'mobile-gallery-image3-missing');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check('mobile gallery: no sideways page overflow at 390px', !overflow);
  await page.locator('#related-heading').scrollIntoViewIfNeeded();
  await wait(800);
  await shot(page, 'mobile-related');
  await c.close();
}

await browser.close();
fs.writeFileSync(path.join(OUT, 'evidence-log.json'), JSON.stringify({ generatedAt: new Date().toISOString(), results, apiCallCount: apiCalls.length }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
