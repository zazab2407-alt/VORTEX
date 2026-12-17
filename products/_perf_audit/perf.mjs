// Performance probe: real Edge via Playwright + CDP. Cold load (cache disabled), median of N runs.
// Profiles follow Lighthouse's defaults: mobile = 390x844, 4x CPU slowdown, ~1.6 Mbps / 150 ms RTT ("slow 4G"); desktop = 1280x800, no throttling.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:5174';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RUNS = Number(process.env.RUNS || 3);
const LABEL = process.env.LABEL || 'run';
const ROUTES = (process.env.ROUTES || '/,/shop,/product/hydra-shaker-bottle,/cart').split(',');
const PROFILES = {
  mobile: { ctx: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, cpu: 4, net: { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 } },
  desktop: { ctx: { viewport: { width: 1280, height: 800 } }, cpu: 1, net: null },
};
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const results = [];
for (const [pname, prof] of Object.entries(PROFILES)) {
  if (process.env.ONLY && process.env.ONLY !== pname) continue;
  for (const route of ROUTES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const ctx = await browser.newContext({ ...prof.ctx, locale: 'en-US', serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      if (prof.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: prof.cpu });
      if (prof.net) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...prof.net });
      await page.addInitScript(() => {
        window.__m = { lcp: 0, cls: 0, longTasks: [], fcp: 0 };
        new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.longTasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__m.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
      });
      const reqs = new Map();
      cdp.on('Network.requestWillBeSent', (e) => reqs.set(e.requestId, { url: e.request.url, type: e.type, start: e.timestamp, bytes: 0 }));
      cdp.on('Network.responseReceived', (e) => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; r.enc = e.response.headers['content-encoding'] || e.response.headers['Content-Encoding'] || ''; r.mime = e.response.mimeType; } });
      cdp.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r) { r.bytes = e.encodedDataLength; r.end = e.timestamp; } });
      const t0 = Date.now();
      await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 120000 });
      await page.waitForTimeout(1500);
      const m = await page.evaluate(() => window.__m);
      const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: n.responseStart, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
      const all = [...reqs.values()];
      const tbt = m.longTasks.filter(([s]) => s >= m.fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0);
      const api = all.filter((r) => /\/api\//.test(r.url));
      const apiKeys = api.map((r) => r.url.replace(BASE, ''));
      const dupes = Object.entries(apiKeys.reduce((o, k) => ((o[k] = (o[k] || 0) + 1), o), {})).filter(([, n]) => n > 1).map(([k, n]) => `${k} x${n}`);
      runs.push({
        fcp: Math.round(m.fcp), lcp: Math.round(m.lcp), cls: +m.cls.toFixed(4), tbt: Math.round(tbt), ttfb: Math.round(nav.ttfb), load: Math.round(nav.load),
        requests: all.length, kb: Math.round(all.reduce((a, r) => a + r.bytes, 0) / 1024),
        jsKb: Math.round(all.filter((r) => r.type === 'Script').reduce((a, r) => a + r.bytes, 0) / 1024),
        cssKb: Math.round(all.filter((r) => r.type === 'Stylesheet').reduce((a, r) => a + r.bytes, 0) / 1024),
        fontKb: Math.round(all.filter((r) => r.type === 'Font').reduce((a, r) => a + r.bytes, 0) / 1024),
        imgKb: Math.round(all.filter((r) => r.type === 'Image').reduce((a, r) => a + r.bytes, 0) / 1024),
        imgs: all.filter((r) => r.type === 'Image').length, apiCalls: api.length, apiKb: Math.round(api.reduce((a, r) => a + r.bytes, 0) / 1024),
        apiMs: api.map((r) => Math.round(((r.end || r.start) - r.start) * 1000)), dupes, uncompressedText: all.filter((r) => /json|javascript|css|html/.test(r.mime || '') && !r.enc && r.bytes > 2048).map((r) => r.url.replace(BASE, '')).slice(0, 6),
      });
      await ctx.close();
    }
    const med = (k) => median(runs.map((r) => r[k]));
    const row = { profile: pname, route, runs: RUNS, fcp: med('fcp'), lcp: med('lcp'), cls: median(runs.map((r) => r.cls)), tbt: med('tbt'), ttfb: med('ttfb'), load: med('load'), requests: med('requests'), kb: med('kb'), jsKb: med('jsKb'), cssKb: med('cssKb'), fontKb: med('fontKb'), imgKb: med('imgKb'), imgs: med('imgs'), apiCalls: med('apiCalls'), apiKb: med('apiKb'), dupes: runs[0].dupes, apiMs: runs[0].apiMs, uncompressedText: runs[0].uncompressedText };
    results.push(row);
    console.log(JSON.stringify(row));
  }
}
await browser.close();
fs.writeFileSync(`F:/vortex/products/_perf_audit/result-${LABEL}.json`, JSON.stringify(results, null, 1));
console.log('saved', LABEL);

