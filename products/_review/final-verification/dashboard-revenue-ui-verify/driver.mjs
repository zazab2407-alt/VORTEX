// Browser verification of Dashboard revenue. Drives installed Chrome over DevTools Protocol.
// Isolated: vortex_test_ui only. Orders are created via the API (not storefront checkout UI); totals set via set-total.mjs.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const DIR = 'C:/Users/ZIAD/Desktop/vortex-ui-verify';
const APP = 'http://127.0.0.1:4210';
const API = `${APP}/api`;
const CDP = 'http://127.0.0.1:9333';
const raw = fs.readFileSync(`${DIR}/bootstrap.out.txt`);
const txt = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8');
const creds = JSON.parse(txt.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter((l) => l.trim().startsWith('{')).pop());
const H = { 'content-type': 'application/json', 'x-requested-with': 'vortex-web' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const expect = (cond, msg) => { if (!cond) throw new Error(`assertion failed: ${msg}`); };
const checks = [];

async function api(method, p, { cookie, body } = {}) {
  const h = { ...H }; if (cookie) h.cookie = cookie;
  const r = await fetch(API + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, body: json, setCookie: r.headers.getSetCookie?.() ?? [] };
}
async function apiLogin(email) {
  const r = await api('POST', '/auth/login', { body: { email, password: creds.password } });
  const c = r.setCookie.map((x) => x.split(';')[0]).find((x) => x.startsWith('vortex_token='));
  if (!c) throw new Error(`login failed ${email} ${r.status}`);
  return c;
}

// ---------- Chrome over DevTools ----------
const target = await (await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const waiters = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; waiters.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');

async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return { __err: r.result.exceptionDetails.exception?.description ?? 'js exception' };
  return r.result?.result?.value;
}
async function waitFor(expr, ms = 25000, label = expr) {
  const t = Date.now();
  while (Date.now() - t < ms) { const v = await ev(expr); if (v && !v.__err) return true; await sleep(250); }
  throw new Error(`timeout waiting for: ${label}`);
}
const TEXT = 'document.body.textContent';
const hasText = async (t) => (await ev(`${TEXT}.includes(${JSON.stringify(t)})`)) === true;
async function goto(p) {
  await send('Page.navigate', { url: APP + p });
  await waitFor(`document.readyState==='complete'`, 25000, `load ${p}`);
  await sleep(1200);
}
async function setInput(selector, value) {
  const ok = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
  expect(ok === true, `input not found ${selector}`);
}
const CLICK = (text, last) => `(()=>{const all=[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()===${JSON.stringify(text)} && !b.disabled);
  const b=${last ? 'all.at(-1)' : 'all[0]'}; if(!b) return false; b.click(); return true;})()`;
async function clickWhenReady(text, opts = {}) {
  const { last = false, ms = 25000 } = typeof opts === 'boolean' ? { last: opts } : opts;
  await waitFor(CLICK(text, last), ms, `enabled button "${text}"`);
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${DIR}/${name}`, Buffer.from(r.result.data, 'base64'));
  return name;
}
async function loginUI(email) {
  await send('Network.clearBrowserCookies');
  await goto('/login');
  await waitFor(`!!document.querySelector('input[type=email]')`, 25000, 'login form');
  await setInput('input[type=email]', email);
  await setInput('input[type=password]', creds.password);
  await clickWhenReady('Log in');
  await waitFor(`!location.pathname.startsWith('/login')`, 25000, 'post-login redirect');
  await sleep(800);
}

// ---------- Dashboard reading: the displayed Revenue card ----------
const REV_JS = `(()=>{const label=[...document.querySelectorAll('span')].find(s=>s.textContent.trim()==='Revenue'); if(!label) return null; const card=label.closest('.bg-white'); const p=card && card.querySelector('p'); return p ? p.textContent.trim() : null;})()`;
const toNumber = (s) => (s == null ? null : Number(String(s).replace(/[^0-9.]/g, '')));
/** Loads the Dashboard, then REFRESHES it (full reload) and reads the displayed Revenue. */
async function dashboardRevenueAfterRefresh() {
  await goto('/admin');
  await waitFor(`${TEXT}.includes('Dashboard') && ${REV_JS} !== null`, 25000, 'dashboard revenue card');
  await send('Page.reload');
  await waitFor(`document.readyState==='complete' && ${REV_JS} !== null`, 25000, 'dashboard after refresh');
  await sleep(1500);
  return ev(REV_JS);
}

// ---------- setup: orders created via the API, totals set to the report's example figures ----------
const adminCookie = await apiLogin(creds.admin);
const customerCookie = await apiLogin(creds.customer);
const product = await api('GET', '/products/apex-performance-tee');
const productId = product.body?.data?.id;
expect(productId, 'product lookup');

async function makeDelivered(total) {
  const created = await api('POST', '/orders', {
    cookie: customerCookie,
    body: {
      items: [{ productId, size: 'L', color: 'Black', quantity: 1 }],
      customer: { fullName: 'UI Customer', email: creds.customer, phone: '+20 100 123 4567' },
      shippingAddress: { address: '12 Nile Corniche, Maadi', city: 'Cairo' },
    },
  });
  expect(created.status === 201, `order create ${created.status}`);
  const id = created.body.data.order.id;
  const number = created.body.data.order.orderNumber;
  execFileSync('node', ['set-total.mjs', id, String(total)], { cwd: DIR });
  for (const s of ['confirmed', 'processing', 'shipped', 'delivered']) {
    const r = await api('PATCH', `/admin/orders/${id}/status`, { cookie: adminCookie, body: { status: s } });
    expect(r.status === 200, `status ${s} ${r.status}`);
  }
  return { id, number };
}
const O1 = await makeDelivered(1000); // will be collected, partially and then fully refunded
const O2 = await makeDelivered(250);  // delivered, cash never recorded (unpaid COD)
log('orders', JSON.stringify({ O1, O2 }));
const apiRevenue = async () => (await api('GET', '/admin/stats', { cookie: adminCookie })).body.data.totals.revenue;

function record(step, label, expected, displayedText, extra = {}) {
  const shown = toNumber(displayedText);
  const ok = shown === expected;
  checks.push({ step, label, expected, displayed: displayedText, displayedNumber: shown, apiRevenue: extra.api ?? null, screenshot: extra.shot ?? null, pass: ok });
  log(ok ? 'PASS' : 'FAIL', step, label, `expected ${expected} displayed "${displayedText}"`);
  return ok;
}

// ---------- browser ----------
await loginUI(creds.admin);
await goto(`/admin/orders/${O1.id}`);
await waitFor(`${TEXT}.includes(${JSON.stringify(O1.number)})`, 25000, 'O1 page');

// Step 0: baseline, nothing recorded yet
let r0 = await dashboardRevenueAfterRefresh();
record(0, 'baseline: no cash recorded yet', 0, r0, { api: await apiRevenue(), shot: await shot('ui-0-baseline.png') });

// Step 1: record collection of O1 (1000) through the admin order page
await goto(`/admin/orders/${O1.id}`);
await waitFor(`${TEXT}.includes(${JSON.stringify(O1.number)})`, 25000, 'O1 page');
await clickWhenReady('Record cash collected');
await waitFor(`${TEXT}.includes('Record cash collected?')`, 15000, 'collect dialog');
await clickWhenReady('Record cash', { last: true });
await waitFor(`${TEXT}.includes('Cash collected:')`, 25000, 'collection recorded');
const r1 = await dashboardRevenueAfterRefresh();
record(1, 'collected 1000, no refund -> revenue 1000', 1000, r1, { api: await apiRevenue(), shot: await shot('ui-1-collected-1000.png') });

// Step 2: O2 is delivered but unpaid. It must not increase revenue.
await goto(`/admin/orders/${O2.id}`);
await waitFor(`${TEXT}.includes(${JSON.stringify(O2.number)}) && ${TEXT}.includes('Unpaid')`, 25000, 'O2 unpaid page');
const r2 = await dashboardRevenueAfterRefresh();
record(2, 'unpaid delivered COD 250 does not add revenue -> still 1000', 1000, r2, { api: await apiRevenue(), shot: await shot('ui-2-unpaid-order-ignored.png') });

// Step 3: partial refund 300 of O1 through the admin order page
await goto(`/admin/orders/${O1.id}`);
await waitFor(`!!document.querySelector('#refund-amount')`, 25000, 'refund form');
await setInput('#refund-amount', '300.00');
await setInput('#refund-reason', 'Damaged on arrival');
await clickWhenReady('Record refund');
await waitFor(`${TEXT}.includes('Record this refund?')`, 15000, 'refund dialog');
await clickWhenReady('Record refund', { last: true });
await waitFor(`${TEXT}.includes('Partially Refunded')`, 25000, 'partial refund recorded');
const r3 = await dashboardRevenueAfterRefresh();
record(3, 'partial refund 300 -> revenue 700', 700, r3, { api: await apiRevenue(), shot: await shot('ui-3-partial-refund-700.png') });

// Step 4: full refund of the remaining 700 -> O1 is fully refunded, net revenue 0
await goto(`/admin/orders/${O1.id}`);
await waitFor(`!!document.querySelector('#refund-amount')`, 25000, 'refund form (2)');
await setInput('#refund-amount', '700.00');
await setInput('#refund-reason', 'Full settlement');
await clickWhenReady('Record refund');
await waitFor(`${TEXT}.includes('Record this refund?')`, 15000, 'refund dialog (2)');
await clickWhenReady('Record refund', { last: true });
for (let i = 0; i < 100; i++) { const o = (await api('GET', `/admin/orders/${O1.id}`, { cookie: adminCookie })).body.data; if (o?.paymentState === 'refunded') break; await sleep(250); }
const r4 = await dashboardRevenueAfterRefresh();
record(4, 'full refund of 1000 total -> net revenue 0', 0, r4, { api: await apiRevenue(), shot: await shot('ui-4-full-refund-0.png') });

fs.writeFileSync(`${DIR}/ui-results.json`, JSON.stringify({ orders: { O1, O2 }, checks }, null, 2));
const pass = checks.filter((c) => c.pass).length;
log(`SUMMARY ${pass}/${checks.length} PASS`);
ws.close();
process.exit(pass === checks.length ? 0 : 1);
