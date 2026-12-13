// Real Edge check of the home-page category row: every active category present, desktop arrows + keyboard, 390px swipe row.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const cats = await (await fetch('http://localhost:5050/api/categories')).json();
const activeCount = (cats.data ?? cats).filter((c) => c.isActive !== false).length;
check('API: the number of active categories is known', activeCount > 4, `active=${activeCount}`);

const browser = await chromium.launch({ channel: 'msedge', headless: true });

// Desktop
{
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await c.newPage();
  await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' });
  const region = page.getByRole('region', { name: 'Categories' });
  await region.waitFor({ timeout: 15000 });
  await region.scrollIntoViewIfNeeded();
  await wait(800);
  const tiles = await region.locator('a[aria-label^="Shop "]').count();
  check('desktop: every active category is in the row (not just four)', tiles === activeCount, `tiles=${tiles} active=${activeCount}`);
  const prev = page.getByRole('button', { name: 'Previous categories' });
  const next = page.getByRole('button', { name: 'Next categories' });
  check('desktop: next arrow is visible when there are more than four categories', await next.isVisible());
  check('desktop: previous arrow is disabled at the start', await prev.isDisabled());
  const s0 = await region.evaluate((el) => el.scrollLeft);
  await next.click();
  await wait(1000);
  const s1 = await region.evaluate((el) => el.scrollLeft);
  check('desktop: next arrow scrolls the row to the right', s1 > s0, `scrollLeft ${s0} -> ${s1}`);
  check('desktop: previous arrow is enabled after scrolling', await prev.isEnabled());
  await region.focus();
  await page.keyboard.press('ArrowRight');
  await wait(1000);
  const s2 = await region.evaluate((el) => el.scrollLeft);
  check('desktop keyboard: the arrow keys scroll the row', s2 > s1, `scrollLeft ${s1} -> ${s2}`);
  await page.screenshot({ path: path.join(OUT, 'home-categories-desktop.png') });
  await c.close();
}

// Mobile 390px
{
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await c.newPage();
  await page.goto('http://localhost:5180/', { waitUntil: 'networkidle' });
  const region = page.getByRole('region', { name: 'Categories' });
  await region.waitFor({ timeout: 15000 });
  await region.scrollIntoViewIfNeeded();
  await wait(800);
  const tiles = await region.locator('a[aria-label^="Shop "]').count();
  check('mobile: every active category is in the swipe row', tiles === activeCount, `tiles=${tiles}`);
  check('mobile: the row scrolls sideways (more tiles than fit)', await region.evaluate((el) => el.scrollWidth > el.clientWidth + 4));
  const arrowShown = await page.getByRole('button', { name: 'Next categories' }).isVisible().catch(() => false);
  check('mobile: the desktop arrow buttons are hidden (swipe is used instead)', !arrowShown);
  const noPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check('mobile: the page itself does not scroll sideways', noPageOverflow);
  await page.screenshot({ path: path.join(OUT, 'home-categories-mobile.png') });
  await c.close();
}

await browser.close();
fs.writeFileSync(path.join(OUT, 'home-categories-log.json'), JSON.stringify({ generatedAt: new Date().toISOString(), activeCategories: activeCount, results }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY ${results.length - failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
