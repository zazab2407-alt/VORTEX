import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:5174';
const route = process.argv[2] || '/product/hydra-shaker-bottle';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__log = [];
  const snap = (why) => {
    const nav = document.querySelector('nav'); const hdr = document.querySelector('header');
    const c = document.querySelector('main div.container-x');
    window.__log.push({ t: Math.round(performance.now()), why, nav: !!nav, header: hdr ? Math.round(hdr.getBoundingClientRect().height) : null, announce: !!document.body.innerText.match(/FREE SHIPPING/i), firstContainerTop: c ? Math.round(c.getBoundingClientRect().top) : null, firstContainerClass: c ? c.className.slice(0, 50) : null, spinner: !!document.querySelector('[role=status]'), rootChildren: document.getElementById('root') ? document.getElementById('root').children.length : 0 });
  };
  new MutationObserver(() => snap('mut')).observe(document, { childList: true, subtree: true });
});
await page.goto(BASE + route, { waitUntil: 'networkidle' });
const log = await page.evaluate(() => window.__log);
let last = '';
for (const l of log) { const k = JSON.stringify({ ...l, t: 0 }); if (k !== last) { console.log(JSON.stringify(l)); last = k; } }
await browser.close();

