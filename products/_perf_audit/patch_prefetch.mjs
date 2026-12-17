import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/client/src/App.tsx';
let t = readFileSync(F, 'utf8');
const a = t.indexOf('function usePrefetchLikelyPages() {');
const b = t.indexOf('/** Everything the app shows.');
if (a < 0 || b < 0) throw new Error('markers missing');
const fn = `function usePrefetchLikelyPages() {
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    // Not on a data-saver connection, and not on a slow one: there the extra files would compete with the page's own images.
    if (conn?.saveData || (conn?.effectiveType && conn.effectiveType !== '4g')) return;
    const run = () => { [() => import('./pages/Checkout'), () => import('./pages/Login'), () => import('./pages/Account'), () => import('./pages/OrderConfirmation')].forEach((load) => { load().catch(() => {}); }); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    let timer = 0; let idleHandle = 0;
    // Start only a few seconds AFTER the page's own load has finished, so the prefetch can never delay the first paint, the hero image or the product images.
    const schedule = () => { timer = window.setTimeout(() => { if (typeof w.requestIdleCallback === 'function') idleHandle = w.requestIdleCallback(run, { timeout: 4000 }); else run(); }, 4000); };
    if (document.readyState === 'complete') schedule(); else window.addEventListener('load', schedule, { once: true });
    return () => { window.removeEventListener('load', schedule); window.clearTimeout(timer); if (idleHandle) w.cancelIdleCallback?.(idleHandle); };
  }, []);
}

`;
t = t.slice(0, a) + fn + t.slice(b);
writeFileSync(F, t);
console.log('ok');
