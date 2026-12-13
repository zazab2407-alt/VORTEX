// Diagnostic (read-only on the live-data copy): where exactly are the external Unsplash <img> elements rendered?
import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/package.json');
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
for (const [label, vp, mobile, url] of [['shop-desktop', { width: 1280, height: 900 }, false, '/shop'], ['apex-product', { width: 1280, height: 900 }, false, '/product/apex-performance-tee']]) {
  const c = await browser.newContext({ viewport: vp, isMobile: mobile });
  const page = await c.newPage();
  await page.goto('http://localhost:5180' + url, { waitUntil: 'networkidle' });
  await new Promise((r) => setTimeout(r, 1500));
  const hits = await page.evaluate(() => [...document.querySelectorAll('img')].filter((i) => (i.getAttribute('src') || '').includes('unsplash')).map((i) => {
    const a = i.closest('a'); const sec = i.closest('section');
    return { src: (i.getAttribute('src') || '').slice(0, 60), inLink: a ? a.getAttribute('href') : null, section: sec ? (sec.getAttribute('aria-labelledby') || sec.getAttribute('aria-label') || sec.className.slice(0, 60)) : null, cls: i.className.slice(0, 60) };
  }));
  console.log(label, 'unsplash img count:', hits.length);
  console.log(JSON.stringify(hits.slice(0, 6), null, 1));
  await c.close();
}
await browser.close();
