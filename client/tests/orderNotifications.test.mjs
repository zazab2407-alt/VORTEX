// Live new-order sound for the admin dashboard: decision rules, event validation, the saved preference, and the chime.
// Runs without a browser: the AudioContext is a fake that behaves like a browser's (suspended until a user gesture).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTsx } from './helpers/loadTsx.mjs';

const { parseOrderCreated, createOrderNotifier, readSoundPref, writeSoundPref, SOUND_PREF_KEY } = loadTsx('utils/orderEvents.ts');
const { createChime } = loadTsx('utils/orderChime.ts');

const ID = (n) => String(n).padStart(24, '0').replace(/[^a-f0-9]/g, 'a');
const ev = (n = 1) => ({ id: ID(n), orderNumber: `VX-${n}`, status: 'pending', total: 100, itemCount: 2, createdAt: '2026-12-15T10:00:00Z', isGuest: false });

/** A notifier wired to counters, so each test can see exactly how many times the chime played. */
function rig({ muted = false, browserAllows = true } = {}) {
  const plays = { n: 0 };
  let isMuted = muted;
  const n = createOrderNotifier({ isMuted: () => isMuted, play: () => { if (browserAllows) plays.n += 1; return browserAllows; } });
  return { n, plays, setMuted: (v) => { isMuted = v; } };
}

describe('deciding what a new-order event means', () => {
  test('a new order that arrives on a live connection plays exactly one sound', () => {
    const r = rig(); assert.equal(r.n.handle(ev(1), true), 'sound'); assert.equal(r.plays.n, 1);
  });
  test('the same order delivered twice (duplicate event) plays once and is marked duplicate', () => {
    const r = rig(); r.n.handle(ev(2), true); assert.equal(r.n.handle(ev(2), true), 'duplicate'); assert.equal(r.plays.n, 1);
  });
  test('orders that arrive while catching up after a reconnection are shown but never announced', () => {
    const r = rig(); assert.equal(r.n.handle(ev(3), false), 'silent'); assert.equal(r.plays.n, 0);
    assert.equal(r.n.handle(ev(3), true), 'duplicate', 'and the same order later is not announced either');
  });
  test('with sound muted, a new order is recorded but makes no sound', () => {
    const r = rig({ muted: true }); assert.equal(r.n.handle(ev(4), true), 'muted'); assert.equal(r.plays.n, 0);
  });
  test('when the browser refuses audio, the result says so (blocked), not sound', () => {
    const r = rig({ browserAllows: false }); assert.equal(r.n.handle(ev(5), true), 'blocked'); assert.equal(r.plays.n, 0);
  });
  test('unmuting later affects only orders that arrive after it', () => {
    const r = rig({ muted: true }); r.n.handle(ev(6), true); r.setMuted(false);
    assert.equal(r.n.handle(ev(7), true), 'sound'); assert.equal(r.plays.n, 1);
    assert.equal(r.n.handle(ev(6), true), 'duplicate', 'the muted order is not announced when sound is switched back on');
  });
  test('a long session with many events announces each order once', () => {
    const r = rig(); for (let i = 1; i <= 50; i++) { r.n.handle(ev(i), true); r.n.handle(ev(i), true); r.n.handle(ev(i), false); }
    assert.equal(r.plays.n, 50);
  });
});

describe('validating an event from the server', () => {
  const ok = { id: ID(9), orderNumber: 'VX-9', status: 'pending', total: 250, itemCount: 3, createdAt: '2026-12-15T10:00:00Z', isGuest: true };
  test('a well-formed summary is accepted and keeps only the known fields', () => {
    const e = parseOrderCreated(JSON.stringify({ ...ok, email: 'leak@example.com', phone: '123' }));
    assert.deepEqual(e, { ...ok }); assert.ok(!('email' in e), 'extra fields are dropped');
  });
  test('anything malformed is ignored: not JSON, bad id, missing or non-numeric total, non-string input', () => {
    assert.equal(parseOrderCreated('{not json'), null);
    assert.equal(parseOrderCreated(JSON.stringify({ ...ok, id: '../../etc' })), null);
    assert.equal(parseOrderCreated(JSON.stringify({ ...ok, total: 'NaN' })), null);
    assert.equal(parseOrderCreated(JSON.stringify({ ...ok, total: null })), null);
    assert.equal(parseOrderCreated(JSON.stringify({ ...ok, orderNumber: '' })), null);
    assert.equal(parseOrderCreated(undefined), null);
    assert.equal(parseOrderCreated('null'), null);
  });
  test('the order number is never treated as HTML: it is only plain text here', () => {
    const e = parseOrderCreated(JSON.stringify({ ...ok, orderNumber: '<img src=x onerror=alert(1)>' }));
    assert.equal(e.orderNumber, '<img src=x onerror=alert(1)>', 'kept as data; the UI renders it as text, never as markup');
  });
});

describe('the sound preference is remembered in this browser', () => {
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; };
  test('sound is on by default', () => { assert.equal(readSoundPref(store()), 'on'); });
  test('a muted choice is saved and read back', () => { const s = store(); writeSoundPref(s, 'off'); assert.equal(s.map.get(SOUND_PREF_KEY), 'off'); assert.equal(readSoundPref(s), 'off'); });
  test('unavailable or failing storage (private mode) never breaks the page: falls back to on', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
    assert.equal(readSoundPref(broken), 'on'); assert.doesNotThrow(() => writeSoundPref(broken, 'off'));
    assert.equal(readSoundPref(null), 'on'); assert.doesNotThrow(() => writeSoundPref(undefined, 'on'));
  });
});

describe('the chime respects browser autoplay rules', () => {
  /** A fake AudioContext: starts suspended, like Chrome/Safari before a click. resume() works only when `allowed` is true. */
  function fakeHost({ allowed = true, throwOnResume = false, noAudio = false } = {}) {
    const created = { oscillators: 0 };
    class FakeCtx {
      constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {}; }
      async resume() { if (throwOnResume) throw new Error('blocked'); if (allowed) this.state = 'running'; }
      createOscillator() { created.oscillators += 1; return { connect() { return this; }, start() {}, stop() {}, frequency: {}, type: '' }; }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; } }; }
    }
    return { host: noAudio ? {} : { AudioContext: FakeCtx }, created };
  }

  test('a browser without Web Audio reports unavailable and never plays', async () => {
    const { host } = fakeHost({ noAudio: true }); const c = createChime(host);
    assert.equal(c.state(), 'unavailable'); assert.equal(c.play(), false); assert.equal(await c.unlock(), false);
  });
  test('before any click the chime is suspended: play() refuses and plays nothing', () => {
    const { host, created } = fakeHost(); const c = createChime(host);
    assert.equal(c.state(), 'suspended'); assert.equal(c.play(), false); assert.equal(created.oscillators, 0, 'no sound was produced');
  });
  test('after a click (unlock) the chime plays a two-note sound', async () => {
    const { host, created } = fakeHost(); const c = createChime(host);
    assert.equal(await c.unlock(), true); assert.equal(c.state(), 'running');
    assert.equal(c.play(), true); assert.equal(created.oscillators, 2, 'two notes');
  });
  test('a browser that keeps blocking audio is reported honestly: unlock resolves false', async () => {
    const { host } = fakeHost({ allowed: false }); const c = createChime(host);
    assert.equal(await c.unlock(), false); assert.equal(c.state(), 'suspended'); assert.equal(c.play(), false);
  });
  test('a rejected resume() (autoplay refused by the browser) is handled gracefully', async () => {
    const { host } = fakeHost({ throwOnResume: true }); const c = createChime(host);
    await assert.doesNotReject(c.unlock()); assert.equal(await c.unlock(), false);
  });
});

describe('wiring: one connection, no duplicate sound paths', () => {
  const ctx = fs.readFileSync(new URL('../src/context/AdminEventsContext.tsx', import.meta.url), 'utf8');
  const layout = fs.readFileSync(new URL('../src/pages/admin/AdminLayout.tsx', import.meta.url), 'utf8');
  test('the admin area opens exactly one EventSource, in the provider', () => {
    assert.equal((ctx.match(/new EventSource\(/g) ?? []).length, 1);
    assert.match(layout, /<AdminEventsProvider>/); assert.doesNotMatch(layout, /new EventSource/);
  });
  test('only the verified order.created path can play the chime, and only for live events', () => {
    assert.equal((ctx.match(/chime\.play\(\)/g) ?? []).length, 1, 'chime played from one place');
    const block = ctx.slice(ctx.indexOf("addEventListener('order.created'"));
    assert.match(block, /parseOrderCreated/); assert.match(block, /notifier\.handle\(ev, live\)/);
  });
  test('an order that is only being replayed is never announced (live flag starts false, set by ready)', () => {
    assert.match(ctx, /let live = false/); assert.match(ctx, /addEventListener\('ready', \(\) => \{ live = true/);
    assert.match(ctx, /es\.onerror = \(\) => \{ live = false/);
  });
  test('the sound status shown is what the browser really allows, not an assumption', () => {
    assert.match(ctx, /audio === 'running' \? 'on' : 'blocked'/);
  });
  test('pages refresh from the same subscription, so nothing is announced twice', () => {
    for (const p of ['Orders.tsx', 'Dashboard.tsx']) {
      const src = fs.readFileSync(new URL(`../src/pages/admin/${p}`, import.meta.url), 'utf8');
      assert.match(src, /useOrderEventRefresh\(reload\)/);
      assert.doesNotMatch(src, /chime|Audio|new EventSource/);
    }
  });
});
