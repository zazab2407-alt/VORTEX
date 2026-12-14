import fs from 'node:fs';
import { chromium, BASE, CHROME, OUT, newContext } from './lib.mjs';
fs.mkdirSync(OUT, { recursive: true });
const H = { 'content-type': 'application/json', 'x-requested-with': 'vortex-web' };
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const out = [];
async function settle(page) { await page.waitForLoadState('networkidle').catch(() => {}); await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); }); await page.waitForTimeout(600); }

for (const kind of ['desktop', 'mobile']) {
  const ctx = await newContext(browser, kind); const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  // 1. badges on a placeholder card (shop, first page has Tide = placeholder + NEW)
  await page.goto(BASE + '/shop', { waitUntil: 'domcontentloaded' }); await settle(page);
  const card = page.locator('a[href="/product/tide-racerback-swimsuit"]').first(); await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  await page.screenshot({ path: `${OUT}/final-${kind}-badge-placeholder-card.png`, clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: Math.min(box.height + 16, 620) } });
  out.push(`${kind} badge side: ` + (await page.locator('[data-badges]').first().getAttribute('data-badges')));
  if (kind === 'desktop') {
    // 2. hover: Stealth (real photo, no secondary) must not swap to a placeholder; Hydra (has orange extra) swaps to it
    for (const slug of ['stealth-windrunner-jacket', 'hydra-shaker-bottle']) {
      const c = page.locator(`a[href="/product/${slug}"]`).first(); await c.scrollIntoViewIfNeeded(); await page.mouse.move(5, 5); await page.waitForTimeout(500);
      const b = await c.boundingBox(); const clip = { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.width + 16, height: Math.min(b.height + 16, 700) };
      await c.hover(); await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/final-hover-${slug}.png`, clip });
      out.push(`hover ${slug}: img count in card = ` + (await c.locator('img').count()) + ', hover layers = ' + (await c.locator('[data-hover-image]').count()));
    }
  }
  await ctx.close();
  // 3. admin form note
  const actx = await newContext(browser, kind); const ap = await actx.newPage(); ap.setDefaultTimeout(15000);
  await ap.request.post(BASE + '/api/auth/login', { headers: H, data: { email: 'audit-admin@example.test', password: 'Audit-Only-Pass-2026!x' } });
  for (const slug of ['cadence-crop-tee', 'stealth-windrunner-jacket']) {
    const j = await (await fetch(`${BASE}/api/products/${slug}`)).json(); const id = j.data?.product?.id ?? j.data?.id ?? j.data?._id;
    await ap.goto(`${BASE}/admin/products/${id}`, { waitUntil: 'domcontentloaded' }); await settle(ap);
    const note = ap.locator('[data-store-image-note]'); const n = await note.count();
    out.push(`${kind} admin ${slug}: note shown = ${n > 0}`);
    const sec = ap.locator('h2', { hasText: /^images$/i }).first(); if (await sec.count()) await sec.scrollIntoViewIfNeeded();
    await ap.screenshot({ path: `${OUT}/final-${kind}-admin-edit-${slug}.png` });
  }
  await actx.close();
}
await browser.close();
console.log(out.join('\n'));
