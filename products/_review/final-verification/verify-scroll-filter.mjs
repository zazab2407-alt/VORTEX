// Real Edge check: the shop must NOT jump to the top while a filter (here the price slider) is being adjusted,
// but a navbar link must still start the page at the top. Desktop 1280px. Stack: client 5180 -> API 5050 -> vortex_test_scroll.
import { createRequire } from 'node:module';
import path from 'node:path';
const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await c.newPage();
await page.goto('http://localhost:5180/shop', { waitUntil: 'networkidle' });
await page.waitForSelector('input[type="range"]', { timeout: 15000 });
await wait(800);

const slider = page.locator('input[type="range"]').nth(1); // Max slider: it starts at the top of the range, so dragging it left changes the price
await slider.scrollIntoViewIfNeeded();
await wait(600);
const valBefore = await slider.inputValue();
const y0 = await page.evaluate(() => window.scrollY);
const box = await slider.boundingBox();
const urlBefore = page.url();
// Drag the Max handle left, as a shopper would
await page.mouse.move(box.x + box.width - 6, box.y + box.height / 2);
await page.mouse.down();
for (let i = 1; i <= 14; i++) { await page.mouse.move(box.x + box.width - 6 - i * 18, box.y + box.height / 2); await wait(60); }
await page.mouse.up();
await wait(1200);
const valAfter = await slider.inputValue();
const y1 = await page.evaluate(() => window.scrollY);
const boxAfter = await slider.boundingBox();
const urlAfter = page.url();
await page.screenshot({ path: path.join(OUT, 'scroll-price-slider-desktop.png') });
check('price slider drag: the page does not jump to the top (it stays near where the shopper was)', y1 > 300 && Math.abs(y1 - y0) <= 80, `scrollY before=${y0} after=${y1}`);
check('price slider drag: the slider stays on screen where the shopper is working', boxAfter && boxAfter.y > 0 && boxAfter.y < 900, `slider screen y before=${Math.round(box.y)} after=${Math.round(boxAfter.y)}`);
check('price slider drag: the slider value and the URL actually changed', valAfter !== valBefore && urlAfter !== urlBefore, `value ${valBefore} -> ${valAfter}; url ...${urlAfter.slice(-60)}`);

// Navigation still starts at the top: scroll down, then click a navbar link (a real push navigation)
await page.evaluate(() => window.scrollTo(0, 1200));
await wait(500);
const link = page.getByRole('link', { name: 'Unisex' }).first();
await link.click();
await page.waitForURL(/gender=unisex/, { timeout: 8000 });
await wait(1000);
const y2 = await page.evaluate(() => window.scrollY);
check('navbar link: clicking a link still starts the page at the top', y2 < 5, `scrollY after link=${y2}`);
await page.screenshot({ path: path.join(OUT, 'scroll-navbar-link-desktop.png') });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY ${results.length - failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
