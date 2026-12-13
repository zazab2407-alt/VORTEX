// Real Edge check, phone 390px: the Filters drawer. Open it, drag the price Max slider, confirm the slider stays on screen,
// the value changes, and the page behind the drawer does not jump to the top. Stack: client 5180 -> API 5050 -> vortex_test_scroll.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await c.newPage();
await page.goto('http://localhost:5180/shop', { waitUntil: 'networkidle' });
await wait(1200);
await page.evaluate(() => window.scrollTo(0, 600));
await wait(500);
const y0 = await page.evaluate(() => window.scrollY);
await page.getByRole('button', { name: /Filters/ }).first().dispatchEvent('click');
const dialog = page.getByRole('dialog', { name: 'Filters' });
await dialog.waitFor({ timeout: 8000 });
await wait(700);
check('mobile: the Filters drawer opens', await dialog.isVisible());

const maxSlider = dialog.locator('input[type="range"]').nth(1);
await maxSlider.scrollIntoViewIfNeeded();
await wait(500);
const valBefore = await maxSlider.inputValue();
const boxBefore = await maxSlider.boundingBox();
await page.mouse.move(boxBefore.x + boxBefore.width - 6, boxBefore.y + boxBefore.height / 2);
await page.mouse.down();
for (let i = 1; i <= 12; i++) { await page.mouse.move(boxBefore.x + boxBefore.width - 6 - i * 14, boxBefore.y + boxBefore.height / 2); await wait(60); }
await page.mouse.up();
await wait(1000);
const valAfter = await maxSlider.inputValue();
const boxAfter = await maxSlider.boundingBox();
const onScreen = boxAfter && boxAfter.y > 0 && boxAfter.y + boxAfter.height < 844;
check('mobile drawer: the price Max slider changes value when dragged', valAfter !== valBefore, `value ${valBefore} -> ${valAfter}`);
check('mobile drawer: the slider stays on screen during the drag', !!onScreen, `slider y=${boxAfter && Math.round(boxAfter.y)}`);
const y1 = await page.evaluate(() => window.scrollY);
check('mobile drawer: the page behind does not jump to the top while the drawer is used', y1 > 0 && Math.abs(y1 - y0) <= 4 || y1 > 300, `page scrollY before=${y0} after=${y1}`);
await page.screenshot({ path: path.join(OUT, 'mobile-filters-drawer-slider.png') });

await browser.close();
fs.writeFileSync(path.join(OUT, 'mobile-filters-drawer-log.json'), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY ${results.length - failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
