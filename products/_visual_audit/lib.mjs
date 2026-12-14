// Visual audit helper (disposable). Uses the Playwright package installed by an earlier session in products/_review/e2e (not modified).
import { createRequire } from 'node:module';
const require = createRequire('F:/vortex/products/_review/e2e/');
export const { chromium } = require('playwright');
export const BASE = 'http://localhost:5174';
export const OUT = 'F:/vortex/products/_visual_audit/shots';
export const CHROME = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
export const VIEWPORTS = {
  desktop: { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
export async function newContext(browser, kind) { return browser.newContext({ ...VIEWPORTS[kind], locale: 'en-US' }); }
/** Every <img> on the page: where it points, whether it loaded, its real size and how it is fitted. This supports, never replaces, looking at the screenshot. */
export async function imgReport(page) {
  return page.evaluate(() => [...document.querySelectorAll('img')].map((i) => {
    const r = i.getBoundingClientRect(); const cs = getComputedStyle(i);
    return { src: i.getAttribute('src'), loaded: i.complete && i.naturalWidth > 0, natural: `${i.naturalWidth}x${i.naturalHeight}`, box: `${Math.round(r.width)}x${Math.round(r.height)}`, fit: cs.objectFit, whole: i.dataset.whole || '', visible: r.width > 0 && r.height > 0 };
  }).filter((x) => x.visible));
}

