import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:5174';
const route = process.argv[2] || '/product/hydra-shaker-bottle';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__frames = [];
  const tick = () => {
    const c = document.querySelector('main div.container-x');
    const main = document.querySelector('main');
    const h = document.querySelector('header');
    window.__frames.push([Math.round(performance.now()), c ? Math.round(c.getBoundingClientRect().top) : null, c ? Math.round(c.getBoundingClientRect().height) : null, h ? Math.round(h.getBoundingClientRect().height) : null, Math.round(document.documentElement.scrollHeight), Math.round(window.scrollY), main ? Math.round(main.getBoundingClientRect().top) : null, document.fonts.status]);
    if (performance.now() < 1200) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__shifts = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__shifts.push([Math.round(e.startTime), +e.value.toFixed(4)]); }).observe({ type: 'layout-shift', buffered: true });
});
await page.goto(BASE + route, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
const f = await page.evaluate(() => ({ frames: window.__frames, shifts: window.__shifts }));
let last = '';
console.log('frame: [t, containerTop, containerH, headerH, docScrollH, scrollY, mainTop, fonts]');
for (const fr of f.frames) { const k = JSON.stringify(fr.slice(1)); if (k !== last) { console.log(JSON.stringify(fr)); last = k; } }
console.log('shifts', JSON.stringify(f.shifts));
await browser.close();
