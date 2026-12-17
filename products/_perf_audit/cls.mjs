// Which elements shift on a page? (layout-shift entries with their sources)
import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:5174';
const route = process.argv[2] || '/product/hydra-shaker-bottle';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__shifts = [];
  const desc = (n) => { if (!n || !n.tagName) return '?'; const c = (n.className && n.className.toString().slice(0, 60)) || ''; return n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (c ? '.' + c.replace(/\s+/g, '.') : ''); };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4), src: e.sources.map((s) => ({ el: desc(s.node), from: [Math.round(s.previousRect.y), Math.round(s.previousRect.height)], to: [Math.round(s.currentRect.y), Math.round(s.currentRect.height)] })) }); }).observe({ type: 'layout-shift', buffered: true });
});
await page.goto(BASE + route, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
console.log(JSON.stringify(await page.evaluate(() => window.__shifts), null, 1));
await browser.close();
