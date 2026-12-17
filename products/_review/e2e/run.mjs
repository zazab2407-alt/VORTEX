// Real-browser visual check of the storefront and admin. Runs against the project's own Vite dev server (real client code and real
// image files). The API is answered by route interception with fixtures built from the real catalogue. No database is used.
import { chromium } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'http://127.0.0.1:5173';
const FIX = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const OUT = new URL('./results/', import.meta.url);
const SHOTS = new URL('./shots/', import.meta.url);
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const meta = (n) => ({ page: 1, limit: 24, total: n, totalPages: 1, hasNext: false, hasPrev: false });
const ok = (data, m) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, ...(m && { meta: m }) }) });
const notFound = (message = 'Not found') => ({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, message }) });

const unmocked = new Set();
function route(url, method, body, role) {
  const u = new URL(url);
  const p = u.pathname.replace(/^\/api/, '');
  const q = u.searchParams;
  const { products, categories, user, config } = FIX;
  const list = (items) => ok(items, meta(items.length));
  if (p === '/auth/session') return ok({ user: role === 'admin' ? user : null });
  if (p === '/cart/config') return ok(config);
  if (p === '/categories' || p === '/admin/categories') return ok(categories);
  if (p === '/products/price-range') return ok({ min: 10, max: 300 });
  if (p === '/products') {
    let items = products;
    if (q.get('ids')) { const ids = new Set(q.get('ids').split(',')); items = items.filter((x) => ids.has(x.id)); }
    return list(items);
  }
  if (p === '/cart/quote' && method === 'POST') {
    const req = JSON.parse(body || '{}');
    const lines = (req.items || []).map((it) => {
      const prod = products.find((x) => x.id === it.productId);
      const unit = prod ? prod.price : 0;
      return { productId: it.productId, slug: prod?.slug, name: prod?.name, image: prod?.images?.[0], size: it.size, color: it.color, quantity: it.quantity, unitPrice: unit, lineTotal: unit * it.quantity, available: 8, status: 'ok' };
    });
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    return ok({ lines, subtotal, discount: 0, shipping: subtotal >= 100 ? 0 : 5, total: subtotal + (subtotal >= 100 ? 0 : 5), hasIssues: false, coupon: null, freeShipping: { threshold: 100, remaining: Math.max(0, 100 - subtotal) } });
  }
  const bySlug = p.match(/^\/products\/([a-z0-9-]+)$/);
  if (bySlug) { const prod = products.find((x) => x.slug === bySlug[1]); return prod ? ok(prod) : notFound('Product not found'); }
  const rel = p.match(/^\/products\/([a-f0-9]{24})\/related$/);
  if (rel) return ok(products.slice(0, 4));
  if (p === '/admin/stats') return ok({ totals: { orders: 0, revenue: 0, products: products.length, customers: 1, pendingOrders: 0 }, lowStock: { threshold: 3, total: 0, items: [] }, recentOrders: [], bestSellers: products.slice(0, 5).map((x) => ({ id: x.id, name: x.name, slug: x.slug, sold: 10, price: x.price, image: x.images[0] })) });
  if (p === '/admin/products') return list(products);
  const adminProd = p.match(/^\/admin\/products\/([a-f0-9]{24})$/);
  if (adminProd) { const prod = products.find((x) => x.id === adminProd[1]); return prod ? ok(prod) : notFound('Product not found'); }
  if (/^\/admin\/(orders|customers|coupons)$/.test(p)) return list([]);
  unmocked.add(`${method} ${p}`);
  return notFound(`not mocked in this visual check: ${method} ${p}`);
}

const PAGES = [
  // storefront
  { name: 'shop', path: '/shop', role: 'guest' },
  { name: 'pdp-lagoon', path: '/product/lagoon-two-piece-set', role: 'guest' },
  { name: 'pdp-titan-verified-real', path: '/product/titan-compression-tank', role: 'guest' },
  { name: 'pdp-stealth-verified-real', path: '/product/stealth-windrunner-jacket', role: 'guest' },
  { name: 'pdp-cadence-unreviewed-landscape', path: '/product/cadence-crop-tee', role: 'guest' },
  { name: 'pdp-pace-pending-real', path: '/product/pace-running-tights', role: 'guest' },
  { name: 'pdp-pacific-placeholder', path: '/product/pacific-swim-cap', role: 'guest' },
  { name: 'pdp-grip-approved-stored', path: '/product/grip-training-gloves', role: 'guest' },
  { name: 'pdp-hydra-approved-stored', path: '/product/hydra-shaker-bottle', role: 'guest' },
  { name: 'cart', path: '/cart', role: 'guest', cart: true },
  { name: 'checkout', path: '/checkout', role: 'guest', cart: true },
  // admin
  { name: 'admin-dashboard', path: '/admin', role: 'admin' },
  { name: 'admin-products', path: '/admin/products', role: 'admin' },
  { name: 'admin-product-form-lagoon', path: '/admin/products/LAGOON_ID', role: 'admin' },
];
const VIEWPORTS = { desktop: { width: 1366, height: 900 }, mobile: { width: 390, height: 844 } };

const findId = (slug) => FIX.products.find((p) => p.slug === slug)?.id;
const cartLine = (slug) => { const p = FIX.products.find((x) => x.slug === slug); const s = p.sizes[0]; const c = p.colors[0].name; return { key: `${p.id}|${s}|${c}`, productId: p.id, slug: p.slug, name: p.name, image: p.images[0], unitPrice: p.price, size: s, color: c, quantity: 1, maxStock: 8 }; };

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const report = { startedAt: new Date().toISOString(), browser: 'Microsoft Edge 158 via Playwright (headless)', pages: [] };

for (const vpName of Object.keys(VIEWPORTS)) {
  for (const pg of PAGES) {
    const path = pg.path.replace('LAGOON_ID', findId('lagoon-two-piece-set'));
    const ctx = await browser.newContext({ viewport: VIEWPORTS[vpName], deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const consoleMsgs = [];
    const failed = [];
    const imageResponses = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleMsgs.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => consoleMsgs.push(`pageerror: ${String(e.message).slice(0, 300)}`));
    page.on('requestfailed', (r) => failed.push(`${r.failure()?.errorText} ${r.url()}`));
    page.on('response', (r) => { if (/\/images\//.test(r.url())) imageResponses.push({ status: r.status(), url: new URL(r.url()).pathname }); });
    await page.route('**/api/**', (r) => {
      const req = r.request();
      const f = route(req.url(), req.method(), req.postData(), pg.role === 'admin' ? 'admin' : 'guest');
      return r.fulfill(f);
    });
    if (pg.cart) {
      await page.addInitScript(({ lines }) => { try { localStorage.setItem('vortex_cart:guest', JSON.stringify(lines)); } catch {} }, { lines: [cartLine('lagoon-two-piece-set'), cartLine('titan-compression-tank'), cartLine('cadence-crop-tee')] });
    }
    let status = 'ok';
    try {
      await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForTimeout(800);
    } catch (e) { status = 'navigation_error: ' + e.message.slice(0, 200); }

    let images;
    try {
    images = await page.evaluate(() => {
      const out = [];
      for (const img of document.querySelectorAll('img')) {
        const r = img.getBoundingClientRect();
        const cs = getComputedStyle(img);
        out.push({
          src: img.getAttribute('src'), alt: img.alt, complete: img.complete, natural: [img.naturalWidth, img.naturalHeight],
          box: [Math.round(r.width), Math.round(r.height)], objectFit: cs.objectFit, objectPosition: cs.objectPosition,
          fallbackMarker: img.dataset.fallback || null, whole: img.dataset.whole || null,
          visible: r.width > 0 && r.height > 0,
        });
      }
      const blocks = [...document.querySelectorAll('div[role="img"]')].map((d) => {
        const r = d.getBoundingClientRect();
        const word = d.querySelector('span');
        const wr = word ? word.getBoundingClientRect() : null;
        return { label: d.getAttribute('aria-label'), box: [Math.round(r.width), Math.round(r.height)], wordmarkFits: wr ? wr.width <= r.width + 1 : null, wordmarkText: word?.textContent ?? null };
      });
      return { images: out, blocks };
    });
    } catch (e) { images = { error: String(e.message).slice(0, 200) }; }
    const finalUrl = page.url();

    const slug = pg.name;
    const shot = `${vpName}-${slug}.png`;
    await page.screenshot({ path: fileURLToPath(new URL(shot, SHOTS)), fullPage: false });
    report.pages.push({ viewport: vpName, page: pg.name, path, finalUrl, status, consoleMsgs, failedRequests: failed, imageResponses, images, screenshot: shot });
    await ctx.close();
  }
}
await browser.close();
report.unmockedApi = [...unmocked];
report.finishedAt = new Date().toISOString();
writeFileSync(fileURLToPath(new URL('report.json', OUT)), JSON.stringify(report, null, 1));
console.log('pages', report.pages.length, 'unmocked', report.unmockedApi);
