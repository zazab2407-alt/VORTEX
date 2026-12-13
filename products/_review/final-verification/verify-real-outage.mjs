// REAL outage check: mobile 390px search while the API is unreachable. No route injection: the failure comes from Vite's proxy.
import { createRequire } from 'node:module';
import path from 'node:path';

const OUT = 'F:/vortex/products/_review/final-verification';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const BASE = 'http://localhost:5181';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await c.newPage();
const apiStatuses = [];
page.on('response', (r) => { if (r.url().includes('/api/products')) apiStatuses.push({ status: r.status(), url: r.url() }); });
await page.goto(`${BASE}/shop`, { waitUntil: 'domcontentloaded' });
await wait(2500);
const input = page.locator('input[aria-label="Search products"]');
await input.click();
await input.pressSequentially('verification', { delay: 40 });
await page.waitForURL(/q=verification/, { timeout: 8000 });
await wait(2500);
const main = await page.locator('main').innerText();
check('real outage: the search reaches the proxy and gets a real failure status', apiStatuses.some((s) => s.status >= 500), JSON.stringify(apiStatuses.slice(0, 2)));
check('real outage: an error message is shown to the shopper (not an empty-results message, not a blank page)', /could not load|something went wrong|try again|error/i.test(main) && !/Try adjusting your filters/.test(main), JSON.stringify(main.slice(0, 160)));
check('real outage: the page did not crash (search input still usable)', await input.isVisible());
await page.screenshot({ path: path.join(OUT, 'mobile-search-real-outage.png') });
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY ${results.length - failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
