// Guessing coupon codes through the cart quote is limited: only a code the quote REFUSES counts, and going over the limit never answers 429
// (that would take the cart total away). The request carries on flagged (req.couponThrottled) and the controller prices the cart without the
// coupon. The limiter is tested here on its own, with a stand-in route that follows the controller's contract. No database is used.
// The end-to-end behaviour on the real route is in couponGuessQuote.test.mjs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

// Limiters switch themselves off when NODE_ENV=test, so run as development.
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'development';

const { createCouponGuessLimiter, COUPON_GUESS_LIMIT, COUPON_GUESS_WINDOW_MS } = await import('../src/middleware/rateLimiter.js');

/** The same contract as cartController.quote: a throttled request is not looked up; a refused code marks the response. */
const route = (req, res) => {
  const code = typeof req.body?.couponCode === 'string' ? req.body.couponCode.trim().toUpperCase() : '';
  if (req.couponThrottled === true && code) return res.json({ paused: true });
  if (code && code !== 'GOOD') res.locals.couponRejected = true;
  return res.json({ paused: false, flagged: req.couponThrottled === true });
};
const serve = (build) => new Promise((resolve) => {
  const app = express();
  app.set('trust proxy', 1); // so tests can act as different clients with X-Forwarded-For
  app.use(express.json());
  build(app);
  const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
});
const send = (ctx, body, ip = '10.0.0.1') => fetch(`${ctx.url}/quote`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
const paused = async (ctx, body, ip) => { const r = await send(ctx, body, ip); assert.equal(r.status, 200, 'never a 429'); return (await r.json()).paused; };
/** Moves the clock past the window instead of sleeping, so "the block expires" is deterministic. */
async function pastWindow(t, windowMs) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(windowMs + 1);
}

describe('production defaults', () => {
  test('20 refused codes per 15 minutes per IP', () => {
    assert.equal(COUPON_GUESS_LIMIT, 20);
    assert.equal(COUPON_GUESS_WINDOW_MS, 15 * 60 * 1000);
  });
});

describe('couponGuessLimiter', () => {
  let ctx;
  before(async () => { ctx = await serve((app) => app.post('/quote', createCouponGuessLimiter({ windowMs: 600, limit: 3 }), route)); });
  after(() => ctx.server.close());

  test('a valid code is never counted, however often the cart is re-priced', async () => {
    for (let i = 0; i < 12; i++) assert.equal(await paused(ctx, { couponCode: 'good' }, '10.0.1.1'), false, `request ${i + 1}`);
    for (let i = 0; i < 3; i++) assert.equal(await paused(ctx, { couponCode: `bad${i}` }, '10.0.1.1'), false, 'still has its full budget of refused codes');
  });

  test('the refused code over the limit is paused: answered 200 (never 429), flagged, and not looked up', async () => {
    const ip = '10.0.2.1';
    for (let i = 0; i < 3; i++) assert.equal(await paused(ctx, { couponCode: `wrong${i}` }, ip), false);
    assert.equal(await paused(ctx, { couponCode: 'wrong4' }, ip), true);
    assert.equal(await paused(ctx, { couponCode: 'good' }, ip), true, 'even a real code waits until the window ends (documented trade-off)');
  });

  test('a request with no code, a blank code or a code that is not a string is never counted and never paused, even after the limit is reached', async () => {
    const ip = '10.0.3.1';
    for (let i = 0; i < 4; i++) await send(ctx, { couponCode: `wrong${i}` }, ip);
    for (const body of [{}, { couponCode: '' }, { couponCode: '   ' }, { couponCode: null }, { couponCode: 5 }, { couponCode: { $ne: '' } }, { couponCode: ['A'] }]) {
      const r = await send(ctx, body, ip);
      assert.equal(r.status, 200, JSON.stringify(body));
      assert.equal((await r.json()).flagged, false, `${JSON.stringify(body)} is not flagged`);
    }
  });

  test('one client being paused does not affect another', async () => {
    for (let i = 0; i < 4; i++) await send(ctx, { couponCode: `wrong${i}` }, '10.0.4.1');
    assert.equal(await paused(ctx, { couponCode: 'wrong' }, '10.0.4.1'), true);
    assert.equal(await paused(ctx, { couponCode: 'wrong' }, '10.0.4.2'), false);
  });

  test('the pause ends by itself when the window ends: no permanent block', async (t) => {
    const ip = '10.0.5.1';
    for (let i = 0; i < 4; i++) await send(ctx, { couponCode: `wrong${i}` }, ip);
    assert.equal(await paused(ctx, { couponCode: 'wrong' }, ip), true);
    await pastWindow(t, 600);
    assert.equal(await paused(ctx, { couponCode: 'wrong' }, ip), false);
  });

  test('a paused request does not push the counter further, so the pause ends with the window and not later', async (t) => {
    const ip = '10.0.6.1';
    for (let i = 0; i < 3; i++) await send(ctx, { couponCode: `wrong${i}` }, ip);
    for (let i = 0; i < 25; i++) assert.equal(await paused(ctx, { couponCode: `hammer${i}` }, ip), true);
    await pastWindow(t, 600);
    assert.equal(await paused(ctx, { couponCode: 'wrong' }, ip), false);
  });
});

describe('the limiter is off in the test environment like every other limiter', () => {
  test('config.env === "test" skips it (so DB suites are never throttled by accident)', async () => {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `
      const { createCouponGuessLimiter } = await import('./src/middleware/rateLimiter.js');
      const express = (await import('express')).default;
      const app = express(); app.use(express.json());
      app.post('/q', createCouponGuessLimiter({ windowMs: 60000, limit: 1 }), (req, res) => { res.locals.couponRejected = true; res.json({ flagged: req.couponThrottled === true }); });
      const s = app.listen(0, async () => { const u = 'http://127.0.0.1:' + s.address().port + '/q'; let any = false;
        for (let i = 0; i < 5; i++) { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ couponCode: 'x' + i }) }); if ((await r.json()).flagged) any = true; }
        console.log('FLAGGED=' + any); s.close(); });
    `], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, MONGO_URI: 'mongodb://127.0.0.1:1/x', JWT_SECRET: 'test-secret-test-secret-test-secret-123', NODE_ENV: 'test' } }).toString();
    assert.match(out, /FLAGGED=false/);
  });
});
