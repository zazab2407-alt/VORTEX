import { chromium, BASE, CHROME, newContext } from './lib.mjs';
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await newContext(browser, 'desktop');
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('console.error:', m.text().slice(0, 160)); });
await page.goto(BASE + '/product/hydra-shaker-bottle', { waitUntil: 'networkidle' });
console.log('title:', await page.title());
console.log('radios:', await page.$$eval('[role=radio]', (e) => e.map((x) => x.getAttribute('aria-label') || x.dataset.value + (x.disabled ? '(disabled)' : ''))));
for (const el of await page.$$('[role=radio][data-value]')) { if (!(await el.isDisabled())) { await el.click(); break; } }
await page.getByRole('button', { name: /add to cart/i }).click();
await page.waitForTimeout(800);
await page.goto(BASE + '/checkout', { waitUntil: 'networkidle' });
console.log('url:', page.url());
console.log(JSON.stringify(await page.$$eval('input,textarea,select,button', (els) => els.map((e) => ({ tag: e.tagName, type: e.type, id: e.id, name: e.name, ph: e.placeholder, aria: e.getAttribute('aria-label'), label: e.labels?.[0]?.textContent?.trim(), text: e.tagName === 'BUTTON' ? e.textContent.trim().slice(0, 30) : undefined })).filter((x) => x.tag !== 'BUTTON' || /order|place|pay|confirm/i.test(x.text || ''))), null, 1));
await browser.close();
