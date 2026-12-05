// Item 25: toast timers are cleared on dismiss, on replacement and on unmount; stale timers can never remove newer toasts;
// errors are announced with role="alert".
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { ToastQueue, TOAST_MS, MAX_TOASTS } from '../src/utils/toastQueue.ts';

/** A scheduler we control: nothing runs until the test says so, and cleared timers are really gone. */
function fakeScheduler() {
  let seq = 0; const pending = new Map(); const log = { set: 0, cleared: 0 };
  return {
    log, pending,
    set: (fn, ms) => { const h2 = ++seq; log.set++; pending.set(h2, { fn, ms }); return h2; },
    clear: (h2) => { if (pending.delete(h2)) log.cleared++; },
    fire: (h2) => { const t = pending.get(h2); pending.delete(h2); t?.fn(); },
    fireAll: () => { for (const [k] of [...pending]) { const t = pending.get(k); pending.delete(k); t.fn(); } },
    handles: () => [...pending.keys()],
  };
}
const texts = (q) => q.getSnapshot().map((t) => t.message);

describe('ToastQueue timers', () => {
  test('a toast disappears when its own timer fires, after TOAST_MS', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s); q.add('Saved'); assert.deepEqual(texts(q), ['Saved']);
    assert.equal([...s.pending.values()][0].ms, TOAST_MS); s.fireAll(); assert.deepEqual(texts(q), []); assert.equal(q.pendingTimers(), 0);
  });
  test('dismissing a toast clears its timer', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s); const id = q.add('One'); q.dismiss(id);
    assert.equal(s.pending.size, 0); assert.equal(s.log.cleared, 1); assert.equal(q.pendingTimers(), 0);
  });
  test('toasts pushed out by newer ones lose their timers immediately (replacement)', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s);
    for (let i = 1; i <= MAX_TOASTS + 2; i++) q.add(`T${i}`);
    assert.deepEqual(texts(q), ['T3', 'T4', 'T5'], 'only the newest MAX_TOASTS are kept');
    assert.equal(s.pending.size, MAX_TOASTS, 'exactly one live timer per visible toast: none left over for the pushed-out ones');
    assert.equal(q.pendingTimers(), MAX_TOASTS);
  });
  test('a STALE timer can never remove a newer message', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s);
    q.add('Old 1'); q.add('Old 2'); q.add('Old 3');
    const staleHandle = s.handles()[0]; const staleFn = s.pending.get(staleHandle).fn; // the oldest toast's timer
    q.add('New');                                                     // pushes 'Old 1' out and clears its timer
    assert.ok(!s.pending.has(staleHandle), 'the pushed-out toast\'s timer was cleared');
    staleFn();                                                        // even if a browser still ran that callback...
    assert.deepEqual(texts(q), ['Old 2', 'Old 3', 'New'], '...it removes only its own (already gone) toast, never a newer one');
  });
  test('ids are never reused, even after dismissals', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s); const ids = []; for (let i = 0; i < 6; i++) { const id = q.add(`m${i}`); ids.push(id); q.dismiss(id); }
    assert.equal(new Set(ids).size, ids.length);
  });
  test('dispose (unmount) clears every pending timer and every toast, and the queue still works afterwards', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s); q.add('a'); q.add('b'); q.add('c');
    q.dispose(); assert.equal(s.pending.size, 0, 'no timer survives'); assert.deepEqual(texts(q), []); assert.equal(q.pendingTimers(), 0);
    q.add('again'); assert.deepEqual(texts(q), ['again'], 'StrictMode remounts keep working'); assert.equal(s.pending.size, 1);
  });
  test('subscribers are notified once per real change and the snapshot is stable otherwise', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s); let calls = 0; const off = q.subscribe(() => { calls++; });
    const before = q.getSnapshot(); q.dismiss(999); assert.equal(calls, 0, 'dismissing something that is not there changes nothing'); assert.equal(q.getSnapshot(), before);
    q.add('x'); assert.equal(calls, 1); off(); q.add('y'); assert.equal(calls, 1, 'unsubscribed listeners are not called');
  });
  test('a timer that fires for an already-dismissed toast does nothing', () => {
    const s = fakeScheduler(); const q = new ToastQueue(s); const id = q.add('x'); const fn = s.pending.get(s.handles()[0]).fn; q.dismiss(id); let calls = 0; q.subscribe(() => { calls++; });
    fn(); assert.equal(calls, 0);
  });
});

describe('ToastList accessibility', () => {
  const { ToastList } = loadTsx('context/ToastContext.tsx', {});
  const render = (items) => renderToStaticMarkup(h(ToastList, { items, onDismiss() {} }));
  test('error toasts are role="alert"', () => {
    const html = render([{ id: 1, message: 'Payment failed', type: 'error' }]); assert.match(html, /<div[^>]*role="alert"[^>]*>[\s\S]*Payment failed/); assert.ok(!html.includes('role="status"'));
  });
  test('success toasts are role="status" (polite), never alert', () => {
    const html = render([{ id: 1, message: 'Saved', type: 'success' }]); assert.match(html, /role="status"/); assert.ok(!html.includes('role="alert"'));
  });
  test('mixed list: each toast has the right role and a labelled dismiss button', () => {
    const html = render([{ id: 1, message: 'Saved', type: 'success' }, { id: 2, message: 'Failed', type: 'error' }]);
    assert.equal((html.match(/role="status"/g) ?? []).length, 1); assert.equal((html.match(/role="alert"/g) ?? []).length, 1); assert.equal((html.match(/aria-label="Dismiss"/g) ?? []).length, 2);
  });
  test('an empty list renders an empty container (no stray roles)', () => { const html = render([]); assert.ok(!html.includes('role=')); });
});
