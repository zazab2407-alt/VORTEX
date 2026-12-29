import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/');
const { chromium } = require('playwright');
const BASE = 'http://localhost:5174';
const OUT = 'F:/vortex/products/_perf_audit/shots'; fs.mkdirSync(OUT, { recursive: true });
const routes = ['/', '/shop', '/product/hydra-shaker-bottle', '/cart', '/checkout', '/login', '/register', '/forgot-password', '/account', '/track-order', '/faq', '/contact', '/privacy', '/returns', '/wishlist', '/credits', '/nonexistent-page', '/admin'];
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const rows = [];
for (const [kind, vp] of [['desktop', { width: 1280, height: 800 }], ['mobile', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp, isMobile: kind === 'mobile', deviceScaleFactor: kind === 'mobile' ? 2 : 1 });
  for (const r of routes) {
    const page = await ctx.newPage(); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 100)); });
    page.on('pageerror', (e) => errs.push('pageerror ' + String(e.message).slice(0, 100)));
    page.on('response', (x) => { if (x.status() >= 400 && !/\/api\/(auth\/me|cart)/.test(x.url())) errs.push(`HTTP ${x.status()} ${x.url().replace(BASE, '')}`); });
    await page.goto(BASE + r, { waitUntil: 'networkidle' }); await page.waitForTimeout(500);
    const info = await page.evaluate(() => ({ h1: (document.querySelector('h1')?.textContent || '').trim().slice(0, 40), header: !!document.querySelector('header'), footer: !!document.querySelector('footer'), spinner: !!document.querySelector('[role=status][aria-label=Loading]'), path: location.pathname, overflowX: document.documentElement.scrollWidth > innerWidth + 1 }));
    rows.push(`${kind.padEnd(7)} ${r.padEnd(30)} -> ${info.path.padEnd(18)} h1="${info.h1}" header=${info.header} footer=${info.footer} stuckSpinner=${info.spinner} hOverflow=${info.overflowX} errors=${errs.length ? errs.join(' | ') : 'none'}`);
    if (['/login', '/faq', '/checkout'].includes(r)) await page.screenshot({ path: `${OUT}/${kind}-${r.replace(/\W/g, '') || 'home'}.png` });
    await page.close();
  }
  await ctx.close();
}
await browser.close();
console.log(rows.join('\n'));
