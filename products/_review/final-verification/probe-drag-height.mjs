// Probe: record scrollY and document height through the Max-slider drag inside the phone Filters drawer.
import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await c.newPage();
await page.goto('http://localhost:5180/shop', { waitUntil: 'networkidle' });
await wait(1200);
await page.evaluate(() => window.scrollTo(0, 600));
await wait(500);
await page.getByRole('button', { name: /Filters/ }).first().dispatchEvent('click');
const dialog = page.getByRole('dialog', { name: 'Filters' });
await dialog.waitFor({ timeout: 8000 });
await wait(700);
const probe = () => page.evaluate(() => ({ y: Math.round(window.scrollY), h: document.documentElement.scrollHeight, url: location.search }));
const max = dialog.locator('input[type="range"]').nth(1);
await max.scrollIntoViewIfNeeded();
await wait(400);
const b = await max.boundingBox();
console.log('start', JSON.stringify(await probe()));
await page.mouse.move(b.x + b.width - 6, b.y + b.height / 2);
await page.mouse.down();
for (let i = 1; i <= 12; i++) {
  await page.mouse.move(b.x + b.width - 6 - i * 14, b.y + b.height / 2);
  await wait(60);
  console.log('drag ' + i, JSON.stringify(await probe()));
}
await page.mouse.up();
for (let t = 0; t < 4; t++) { await wait(400); console.log('after release ' + t, JSON.stringify(await probe())); }
await browser.close();
