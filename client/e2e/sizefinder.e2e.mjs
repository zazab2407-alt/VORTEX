// Size Finder in a real Chromium against a REAL API and a THROWAWAY database (never a live one): an admin builds a chart in the
// UI, then a shopper uses it on desktop and mobile. Playwright lives outside the project, like storefront.e2e.mjs.
// Needs: an API whose database is a seeded vortex_test_* with an admin (E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD), and Vite
// (E2E_BASE_URL) proxying /api to it. The chart values are FICTIONAL.
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';

const modulesDir = process.env.VORTEX_E2E_MODULES || path.join(process.env.LOCALAPPDATA || '', 'vortex-e2e');
const { chromium } = createRequire(path.join(modulesDir, 'package.json'))('playwright');
const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173';
const SHOTS = process.env.E2E_SHOTS;
const { E2E_ADMIN_EMAIL: email, E2E_ADMIN_PASSWORD: password } = process.env;
if (!email || !password) throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (a test account on a test database)');

const browser = await chromium.launch();
const problems = [];
let passed = 0;
const step = async (name, fn) => { await fn(); passed += 1; console.log('PASS', name); };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const newPage = async (options) => {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  return page;
};

try {
  const admin = await newPage({ viewport: { width: 1280, height: 900 } });
  await step('admin creates and publishes a chart in the UI', async () => {
    await admin.goto(`${BASE}/login`);
    await admin.getByLabel(/email/i).fill(email);
    await admin.getByLabel('Password', { exact: true }).fill(password);
    await admin.getByRole('button', { name: /log ?in|sign ?in/i }).click();
    await admin.waitForURL('**/admin');
    await admin.getByRole('link', { name: 'Size charts' }).click();
    await admin.getByRole('button', { name: 'Add size chart' }).click();
    await admin.getByLabel('Chart name').fill('E2E fictional tee');
    for (const m of ['Chest', 'Height']) await admin.getByRole('checkbox', { name: m, exact: true }).check();
    await admin.getByRole('checkbox', { name: 'Key' }).first().check();
    await admin.getByLabel('Search products to link').fill('Apex Performance Tee');
    const pick = admin.getByRole('button', { name: /^\+ Apex Performance Tee/ });
    const sizes = (await pick.innerText()).match(/\((.*)\)/)[1].split(', ');
    await pick.click();
    for (let i = 0; i < sizes.length; i++) {
      if (i > 0) await admin.getByRole('button', { name: 'Add size', exact: true }).click();
      await admin.getByLabel('Size', { exact: true }).nth(i).fill(sizes[i]);
      await admin.getByLabel('Chest min').nth(i).fill(String(81 + i * 7));
      await admin.getByLabel('Chest max').nth(i).fill(String(87 + i * 7));
      await admin.getByLabel('Height min').nth(i).fill(String(160 + i * 6));
      await admin.getByLabel('Height max').nth(i).fill(String(170 + i * 6));
    }
    await admin.getByRole('checkbox', { name: /^Active/ }).check();
    await shot(admin, 'admin-editor');
    await admin.getByRole('button', { name: 'Save', exact: true }).click();
    await admin.getByRole('button', { name: 'Edit E2E fictional tee' }).waitFor();
  });

  for (const [label, options] of [['desktop', { viewport: { width: 1280, height: 800 } }], ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
    const page = await newPage(options);
    await page.goto(`${BASE}/product/apex-performance-tee`);
    const opener = page.getByRole('button', { name: 'Find My Size' });
    const dialog = page.getByRole('dialog', { name: /Find Your Perfect Fit|Basic|measurements|fit|recommendation/i });

    await step(`${label}: keyboard opens it, Tab stays inside, Escape closes and returns focus`, async () => {
      await opener.focus();
      await page.keyboard.press('Enter');
      await dialog.waitFor();
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        assert.ok(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')), 'focus left the dialog');
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Find My Size');
    });

    await step(`${label}: steps, unit switch, field errors, result and size selection`, async () => {
      await opener.click();
      await shot(page, `${label}-1-intro`);
      await dialog.getByRole('button', { name: 'Get Started' }).click();
      await dialog.getByLabel('Height in cm').fill('178');
      await dialog.getByRole('button', { name: 'ft / in' }).click();
      assert.equal(await dialog.getByLabel('Height, feet').inputValue(), '5');
      await dialog.getByRole('button', { name: 'cm', exact: true }).click();
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByLabel('Chest in cm').fill('900');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('alert').waitFor();
      await dialog.getByLabel('Chest in cm').fill('98');
      assert.equal(await dialog.getByRole('alert').count(), 0, 'stale field error');
      await shot(page, `${label}-2-measurements`);
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('radio', { name: /Regular Fit/ }).check();
      await dialog.getByRole('button', { name: 'Get my size' }).click();
      await dialog.getByText('Your Recommended Size').waitFor();
      await shot(page, `${label}-3-result`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'horizontal scroll');
      assert.equal(await page.evaluate(() => localStorage.getItem('vortex_fit_v1:guest')), null, 'saved without consent');
      const select = dialog.getByRole('button', { name: /^Select size/ }).last();
      const size = (await select.innerText()).replace(/^select size /i, '').trim();
      await select.click();
      await dialog.waitFor({ state: 'detached' });
      const checked = page.getByRole('radiogroup', { name: 'Size' }).getByRole('radio', { checked: true });
      assert.equal((await checked.innerText()).trim().toLowerCase(), size.toLowerCase());
      assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('cart')).map((k) => localStorage.getItem(k)).join('').includes('apex-performance-tee')), false, 'nothing was added to the cart');
    });

    await step(`${label}: not enough data says so and shows the chart; manual choice still works`, async () => {
      await opener.click();
      await dialog.getByRole('button', { name: 'Get Started' }).click();
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('button', { name: 'Get my size' }).click();
      await dialog.getByText(/Height and weight alone are not enough/).waitFor();
      await dialog.getByRole('table').waitFor();
      await dialog.getByRole('button', { name: 'Choose my size myself' }).click();
      await dialog.waitFor({ state: 'detached' });
      await page.getByRole('radiogroup', { name: 'Size' }).getByRole('radio').first().click();
    });

    await step(`${label}: a failed request shows a message and can be retried; saving only with consent, and deletable`, async () => {
      await opener.click();
      await dialog.getByRole('button', { name: 'Get Started' }).click();
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByLabel('Chest in cm').fill('98');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByRole('checkbox', { name: /Remember my measurements/ }).check();
      await page.route('**/api/size-recommendations', (r) => r.abort());
      await dialog.getByRole('button', { name: 'Get my size' }).click();
      await dialog.getByRole('alert').waitFor();
      await page.unroute('**/api/size-recommendations');
      await dialog.getByRole('button', { name: 'Get my size' }).click();
      await dialog.getByText('Your Recommended Size').waitFor();
      assert.match(await page.evaluate(() => localStorage.getItem('vortex_fit_v1:guest')), /"chest":98/);
      await dialog.getByRole('button', { name: 'Delete my saved measurements' }).click();
      assert.equal(await page.evaluate(() => localStorage.getItem('vortex_fit_v1:guest')), null);
      await page.keyboard.press('Escape');
    });
    await page.context().close();
  }
  assert.deepEqual(problems, [], 'errors thrown in the page');
  console.log(`ALL ${passed} browser checks passed`);
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
