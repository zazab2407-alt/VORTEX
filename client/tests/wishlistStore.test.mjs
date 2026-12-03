// Wishlist privacy: every account has its own list, and the list on screen always belongs to whoever is signed in.
// node:test only. The store (src/utils/wishlistStore.ts) is plain TypeScript, so Node runs it directly. The server is
// replaced by a small stand-in that, like the real one, decides WHOSE list a request touches from the "session" alone.
// The real API (ownership, 401/403, cross-account attempts) is covered by server/tests/wishlist.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WishlistStore, cleanIds, ownerFor, ownerKey, wishlistView } from '../src/utils/wishlistStore.ts';

const id = (n) => n.toString(16).padStart(24, '0'); // a valid 24-character product id
const [X, Y, Z] = [id(1), id(2), id(3)];
const tick = () => new Promise((resolve) => setImmediate(resolve));

const customer = (userId) => ({ id: userId, role: 'customer' });
const A = customer('aaaaaaaaaaaaaaaaaaaaaaaa');
const B = customer('bbbbbbbbbbbbbbbbbbbbbbbb');

/** Server stand-in: one list per account, chosen by the session cookie at the moment the request is sent. */
function makeServer() {
  const lists = new Map();
  const server = {
    session: null,      // who the cookie belongs to (the real server reads this from the login cookie)
    manual: false,      // true: responses wait until release() so tests can finish them in any order
    held: [],
    failNext: 0,
    calls: [],
    unavailable: new Set(), // saved, but not shown for now (like a product in a hidden category)
    listOf: (account) => [...(lists.get(account) ?? [])],
    api: null,
    release: (i = 0) => server.held.splice(i, 1)[0](),
  };
  const respond = (compute) => {
    if (server.failNext > 0) { server.failNext -= 1; return Promise.reject(new Error('network')); }
    const result = compute(); // evaluated NOW, with the session of the moment the request was sent
    return server.manual ? new Promise((resolve) => server.held.push(() => resolve(result))) : Promise.resolve(result);
  };
  const mine = () => {
    if (!server.session) throw new Error('401');
    if (!lists.has(server.session)) lists.set(server.session, []);
    return lists.get(server.session);
  };
  server.api = {
    list: () => { server.calls.push(['list', server.session]); return respond(() => mine().filter((p) => !server.unavailable.has(p))); },
    add: (productId) => { server.calls.push(['add', server.session, productId]); return respond(() => { const l = mine(); if (!l.includes(productId)) l.push(productId); }); },
    remove: (productId) => { server.calls.push(['remove', server.session, productId]); return respond(() => { const l = mine(); const i = l.indexOf(productId); if (i >= 0) l.splice(i, 1); }); },
  };
  return server;
}

/** Signs in as `account` (the cookie changes first, then the page learns who it is) and waits for the list to load. */
async function signIn(server, store, account) {
  server.session = account.id;
  store.setOwner(ownerFor(account, false));
  await tick();
}
async function signOut(server, store) { server.session = null; store.setOwner(ownerFor(null, false)); await tick(); }
const ids = (store) => store.getSnapshot().ids;

describe('who owns the list', () => {
  test('owner keys: loading, guest, admin and each customer are all different', () => {
    assert.equal(ownerKey(ownerFor(undefined, true)), 'loading');
    assert.equal(ownerKey(ownerFor(A, true)), 'loading', 'while the session loads nobody owns a list, even if a user is already known');
    assert.equal(ownerKey(ownerFor(null, false)), 'guest');
    assert.equal(ownerKey(ownerFor({ id: 'x'.repeat(24), role: 'admin' }, false)), 'none');
    assert.equal(ownerKey(ownerFor(A, false)), `user:${A.id}`);
    assert.notEqual(ownerKey(ownerFor(A, false)), ownerKey(ownerFor(B, false)));
  });
  test('cleanIds keeps valid unique ids in order and drops everything else', () => {
    assert.deepEqual(cleanIds([X, 'junk', Y, X, 5, null, Z]), [X, Y, Z]);
    assert.deepEqual(cleanIds('nope'), []);
    assert.deepEqual(cleanIds(undefined), []);
  });
});

describe('two accounts, two private wishlists', () => {
  test('User A saves a product; User B does not see it and has an empty list and counter', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A);
    const added = store.toggle(X); await added.settled;
    assert.equal(added.action, 'added');
    assert.deepEqual(ids(store), [X]);
    assert.equal(ids(store).length, 1, 'counter for A');

    await signOut(server, store);
    await signIn(server, store, B);
    assert.deepEqual(ids(store), [], 'B must not see A\'s product');
    assert.equal(ids(store).length, 0, 'counter for B');
    assert.deepEqual(server.listOf(A.id), [X]);
    assert.deepEqual(server.listOf(B.id), []);
  });

  test('adding for A does not change B, and removing for A does not change B', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, B); await store.toggle(X).settled; await store.toggle(Y).settled;   // B saves X and Y
    await signOut(server, store);
    await signIn(server, store, A); await store.toggle(X).settled; await store.toggle(Z).settled;   // A saves X and Z
    assert.deepEqual(server.listOf(B.id), [X, Y], 'B untouched by A adding');
    await store.toggle(X).settled;                                                                  // A removes X
    assert.deepEqual(server.listOf(A.id), [Z]);
    assert.deepEqual(server.listOf(B.id), [X, Y], 'B untouched by A removing the same product');
    await signOut(server, store); await signIn(server, store, B);
    assert.deepEqual(ids(store), [X, Y]);
    assert.equal(ids(store).length, 2, 'counter for B');
  });

  test('each account gets its own counter when they alternate', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    const counters = [];
    for (const [account, product] of [[A, X], [B, Y], [A, Z], [B, X]]) {
      await signIn(server, store, account);
      await store.toggle(product).settled;
      counters.push([account === A ? 'A' : 'B', ids(store).length]);
      await signOut(server, store);
    }
    assert.deepEqual(counters, [['A', 1], ['B', 1], ['A', 2], ['B', 2]]);
  });

  test('User A logs back in and gets their saved list restored', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled; await store.toggle(Y).settled;
    await signOut(server, store);
    await signIn(server, store, B); await store.toggle(Z).settled;
    await signOut(server, store);
    await signIn(server, store, A);
    assert.deepEqual(ids(store), [X, Y]);
    assert.equal(store.getSnapshot().status, 'ready');
  });

  test('reloading the page restores the right account\'s list (a new store starts from the server)', async () => {
    const server = makeServer();
    const first = new WishlistStore(server.api);
    await signIn(server, first, A); await first.toggle(X).settled;
    const afterReload = new WishlistStore(server.api); // same cookie, fresh page
    assert.deepEqual(ids(afterReload), [], 'nothing shown before the session is known');
    server.session = A.id;
    afterReload.setOwner(ownerFor(A, false)); await tick();
    assert.deepEqual(ids(afterReload), [X]);
    const otherBrowserTab = new WishlistStore(server.api);
    server.session = B.id; otherBrowserTab.setOwner(ownerFor(B, false)); await tick();
    assert.deepEqual(ids(otherBrowserTab), [], 'a different account reloading sees only its own list');
  });

  test('the store cannot write a wishlist to the browser at all: it has no storage access, so lists are never shared between accounts', () => {
    const source = fs.readFileSync(new URL('../src/utils/wishlistStore.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|document\.cookie|\bstorage\b|getItem|setItem/);
    assert.equal(WishlistStore.length, 1, 'the constructor takes the API only (no storage argument)');
  });
});

describe('logout and account switching', () => {
  test('logging out clears the active list at once', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled;
    assert.deepEqual(ids(store), [X]);
    server.session = null; store.setOwner(ownerFor(null, false));
    assert.deepEqual(ids(store), [], 'A\'s list is not visible to the guest who is now using the browser');
    assert.equal(store.getSnapshot().owner, 'guest');
  });

  test('switching straight from A to B empties the list in the same step, before B\'s list arrives', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled;
    server.session = B.id; server.manual = true;
    const seen = [];
    store.subscribe(() => seen.push([store.getSnapshot().owner, [...ids(store)]]));
    store.setOwner(ownerFor(B, false));
    assert.deepEqual(ids(store), [], 'empty immediately');
    assert.equal(store.getSnapshot().owner, `user:${B.id}`);
    assert.equal(store.getSnapshot().status, 'loading');
    server.release(); await tick();
    assert.ok(seen.every(([, list]) => !list.includes(X)), `A's product was never shown to B: ${JSON.stringify(seen)}`);
  });

  test('while the session is loading no list is shown, and nothing can be saved', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled;
    store.setOwner(ownerFor(A, true)); // page reload / re-check: session loading again
    assert.deepEqual(ids(store), []);
    assert.equal(store.getSnapshot().owner, 'loading');
    const r = store.toggle(Y);
    assert.equal(r.action, 'ignored');
    assert.deepEqual(server.listOf(A.id), [X], 'nothing was sent while nobody was identified');
  });

  test('a slow response for A that arrives after B signed in is dropped', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled; await signOut(server, store);
    server.manual = true;
    server.session = A.id; store.setOwner(ownerFor(A, false));      // A's list request is sent (and held)
    server.session = B.id; store.setOwner(ownerFor(B, false));      // B signs in before it returns
    server.release(1);                                              // B's (empty) list arrives first
    await tick();
    assert.deepEqual(ids(store), []);
    server.release(0);                                              // now A's stale response arrives
    await tick();
    assert.deepEqual(ids(store), [], 'A\'s late response must not overwrite B\'s list');
    assert.equal(store.getSnapshot().owner, `user:${B.id}`);
  });

  test('a slow response for A that arrives after logout is dropped', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled; await signOut(server, store);
    server.manual = true; server.session = A.id;
    store.setOwner(ownerFor(A, false));
    server.session = null; store.setOwner(ownerFor(null, false));
    server.release(); await tick();
    assert.deepEqual(ids(store), [], 'the guest must not receive A\'s list');
  });

  test('a failed save for A that is undone after B signed in does not touch B\'s list', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A);
    server.failNext = 1;
    const r = store.toggle(X);
    assert.deepEqual(ids(store), [X], 'optimistic update for A');
    await signOut(server, store); await signIn(server, store, B); await store.toggle(Y).settled;
    assert.equal(await r.settled, false);
    assert.deepEqual(ids(store), [Y], 'B\'s list is exactly what B saved');
  });

  test('a failed save is undone for the same account', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled;
    server.failNext = 1;
    const r = store.toggle(Y);
    assert.deepEqual(ids(store), [X, Y]);
    assert.equal(await r.settled, false);
    assert.deepEqual(ids(store), [X]);
    server.failNext = 1;
    const removal = store.toggle(X);
    assert.deepEqual(ids(store), []);
    assert.equal(await removal.settled, false);
    assert.deepEqual(ids(store), [X], 'a failed removal puts the product back');
  });

  test('if the list cannot be loaded, nothing is shown and saving is refused until a retry works', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    server.session = A.id; server.failNext = 1;
    store.setOwner(ownerFor(A, false)); await tick();
    assert.equal(store.getSnapshot().status, 'error');
    assert.deepEqual(ids(store), []);
    assert.equal(store.toggle(X).action, 'unavailable');
    await tick();                                                   // the refused tap started a reload
    assert.equal(store.getSnapshot().status, 'ready');
    assert.equal(store.toggle(X).action, 'added');
  });

  test('admin accounts have no wishlist and send nothing', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    server.session = 'adminadminadminadminadmin';
    store.setOwner(ownerFor({ id: 'adminadminadminadminadmin', role: 'admin' }, false)); await tick();
    assert.equal(store.toggle(X).action, 'ignored');
    assert.deepEqual(server.calls, []);
  });
});

describe('guest wishlist: guests must have an empty wishlist', () => {
  test('a guest always has an empty list, ready immediately, and nothing is requested from the server', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    store.setOwner(ownerFor(null, false));
    assert.deepEqual(ids(store), []);
    assert.equal(store.getSnapshot().status, 'ready');
    assert.equal(store.getSnapshot().owner, 'guest');
    await tick();
    assert.deepEqual(server.calls, [], 'a guest never calls the account API');
  });

  test('a guest cannot save: the heart returns the sign-in action, the list stays empty and nothing is sent', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    store.setOwner(ownerFor(null, false));
    for (const product of [X, Y, 'not-an-id']) {
      const r = store.toggle(product);
      assert.equal(r.action, 'sign-in', String(product));
      assert.equal(await r.settled, false);
    }
    assert.deepEqual(ids(store), [], 'the counter stays at 0');
    assert.deepEqual(server.calls, []);
  });

  test('a guest\'s empty list does not change when the same product is tapped repeatedly', () => {
    const store = new WishlistStore(makeServer().api);
    store.setOwner(ownerFor(null, false));
    for (let n = 0; n < 5; n++) store.toggle(X);
    assert.deepEqual(ids(store), []);
  });

  test('an old guest list left in the browser by an earlier version is never read or shown', () => {
    // The store has no storage access (see the structural test above), so a leftover "vortex_wishlist" value cannot appear.
    const store = new WishlistStore(makeServer().api);
    store.setOwner(ownerFor(null, false));
    assert.deepEqual(ids(store), []);
  });

  test('signing in starts from the account\'s own list, and signing out returns to an empty guest list', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    store.setOwner(ownerFor(null, false)); store.toggle(X);
    await signIn(server, store, A);
    assert.deepEqual(ids(store), [], 'nothing a guest tapped is carried into the account');
    assert.deepEqual(server.listOf(A.id), [], 'and nothing was uploaded for it');
    await store.toggle(Y).settled; await store.toggle(Z).settled;
    assert.deepEqual(ids(store), [Y, Z]);
    await signOut(server, store);
    assert.deepEqual(ids(store), [], 'after logout the guest sees an empty list, never the account\'s');
    assert.equal(store.getSnapshot().owner, 'guest');
    assert.deepEqual(server.listOf(A.id), [Y, Z], 'the account\'s saved list is still on the server');
  });

  test('logging out in the middle of a save never leaks into the guest view', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A);
    server.manual = true;
    const r = store.toggle(X);
    assert.deepEqual(ids(store), [X]);
    server.session = null; store.setOwner(ownerFor(null, false));
    assert.deepEqual(ids(store), []);
    server.release(); await r.settled;
    assert.deepEqual(ids(store), [], 'a late save or undo for A never reaches the guest');
  });
});

describe('long lists and cleaning up', () => {
  test('a list of more than 50 products is kept in full (the 50-per-request limit only applies when the pages are fetched)', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A);
    for (let n = 1; n <= 120; n++) await store.toggle(id(1000 + n)).settled;
    assert.equal(ids(store).length, 120);
    assert.equal(server.listOf(A.id).length, 120);
    await signOut(server, store); await signIn(server, store, A);
    assert.equal(ids(store).length, 120, 'all 120 come back after logging in again');
  });

  test('retain only hides missing products from the screen: it never deletes from the account', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, B); await store.toggle(X).settled; await store.toggle(Y).settled;
    await signOut(server, store);
    await signIn(server, store, A); await store.toggle(X).settled; await store.toggle(Y).settled; await store.toggle(Z).settled;
    store.retain([X, Z]); await tick();
    assert.deepEqual(ids(store), [X, Z]);
    assert.deepEqual(server.listOf(A.id), [X, Y, Z], 'the unavailable product is still saved');
    assert.deepEqual(server.calls.filter(([m]) => m === 'remove'), [], 'no delete request is sent');
    assert.deepEqual(server.listOf(B.id), [X, Y], 'B\'s list is not touched');
  });

  test('a product that becomes available again reappears the next time the list is loaded', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A); await store.toggle(X).settled; await store.toggle(Y).settled; await store.toggle(Z).settled;
    server.unavailable.add(Y);
    store.retain([X, Z]); await tick();
    assert.deepEqual(ids(store), [X, Z]);
    await signOut(server, store); await signIn(server, store, A);
    assert.deepEqual(ids(store), [X, Z], 'still hidden while unavailable');
    server.unavailable.delete(Y);
    await signOut(server, store); await signIn(server, store, A);
    assert.deepEqual(ids(store), [X, Y, Z], 'back in its original place');
    await signOut(server, store); await signIn(server, store, B);
    assert.deepEqual(ids(store), [], 'and only for its owner');
  });

  test('toggling something that is not a product id does nothing', async () => {
    const server = makeServer(); const store = new WishlistStore(server.api);
    await signIn(server, store, A);
    for (const bad of ['', 'abc', '../admin', 'x'.repeat(24), '<script>']) assert.equal(store.toggle(bad).action, 'ignored', bad);
    assert.deepEqual(server.calls.filter(([m]) => m === 'add'), []);
  });
});

/** A server whose requests take effect only when the test lets them, so they can complete in any order. */
function makeSlowServer() {
  const saved = new Set();
  const pending = [];
  const send = (type, productId) => new Promise((resolve, reject) => {
    pending.push({
      type,
      ok: () => { if (type === 'add') saved.add(productId); else saved.delete(productId); resolve(); },
      fail: () => reject(new Error('network')),
    });
  });
  return { saved, pending, api: { list: async () => [...saved], add: (p) => send('add', p), remove: (p) => send('remove', p) } };
}

describe('quick repeated clicks', () => {
  const ready = async () => {
    const server = makeSlowServer(); const store = new WishlistStore(server.api);
    store.setOwner(ownerFor(A, false)); await tick();
    return { server, store };
  };

  test('a remove is not sent until the add before it has finished, so they cannot be applied backwards', async () => {
    const { server, store } = await ready();
    const first = store.toggle(X); const second = store.toggle(X);
    assert.deepEqual(ids(store), []);
    assert.deepEqual(server.pending.map((r) => r.type), ['add']);
    server.pending.shift().ok(); await tick();
    assert.deepEqual(server.pending.map((r) => r.type), ['remove']);
    server.pending.shift().ok();
    assert.deepEqual(await Promise.all([first.settled, second.settled]), [true, true]);
    assert.deepEqual([...server.saved], []);
  });

  test('when every queued change fails, the screen returns to what the server still has', async () => {
    const { server, store } = await ready();
    store.toggle(X); const second = store.toggle(X);
    server.pending.shift().fail(); await tick();
    server.pending.shift().fail(); await second.settled;
    assert.deepEqual(ids(store), []);
    assert.deepEqual([...server.saved], []);
  });

  test('a change still queued for A is never sent once someone else is signed in', async () => {
    const { server, store } = await ready();
    store.toggle(X); const queued = store.toggle(X);
    store.setOwner(ownerFor(B, false)); await tick();
    server.pending.shift().ok(); await queued.settled;
    assert.deepEqual(server.pending, [], 'the queued remove would have gone out with B\'s cookie');
  });
});

/** A server that answers only when told to, keeps its list in saved order (like $addToSet / $pull) and can preload it. */
function makeOrderedServer(initial = [], unavailable = 0) {
  const lists = new Map([[A.id, [...initial]], [B.id, []]]);
  const server = { session: A.id, pending: [], listOf: (who = A.id) => [...lists.get(who)] };
  const send = (type, productId) => {
    const who = server.session; // the cookie at the moment the request leaves
    return new Promise((resolve, reject) => server.pending.push({
      type, productId, who,
      ok: () => { const l = lists.get(who); const i = l.indexOf(productId); if (type === 'add' && i < 0) l.push(productId); if (type === 'remove' && i >= 0) l.splice(i, 1); resolve(); },
      fail: () => reject(new Error('network')),
    }));
  };
  server.api = {
    list: async () => ({ ids: server.listOf(server.session), unavailable }),
    add: (p) => send('add', p),
    remove: (p) => send('remove', p),
  };
  /** Answers the oldest unanswered request for a product. */
  server.answer = async (productId, how) => {
    const i = server.pending.findIndex((r) => r.productId === productId);
    assert.ok(i >= 0, 'no request is waiting for that product');
    server.pending.splice(i, 1)[0][how]();
    await tick();
  };
  return server;
}
async function openList(initial, unavailable) {
  const server = makeOrderedServer(initial, unavailable); const store = new WishlistStore(server.api);
  store.setOwner(ownerFor(A, false)); await tick();
  return { server, store };
}
const [P, Q, R, S, T] = [id(11), id(12), id(13), id(14), id(15)];

describe('failed changes restore the exact previous order', () => {
  test('a failed removal puts the product back where it was', async () => {
    const { server, store } = await openList([P, Q, R]);
    const r = store.toggle(Q);
    assert.deepEqual(ids(store), [P, R]);
    await server.answer(Q, 'fail');
    assert.equal(await r.settled, false);
    assert.deepEqual(ids(store), [P, Q, R]);
  });

  test('several removals in flight keep every position, whichever order they are answered in', async () => {
    for (const order of [[P, R, T], [T, R, P], [R, T, P]]) {
      const { server, store } = await openList([P, Q, R, S, T]);
      for (const p of [P, R, T]) store.toggle(p);
      for (const p of order) await server.answer(p, 'fail');
      assert.deepEqual(ids(store), [P, Q, R, S, T], `answered ${order}`);
    }
    const { server, store } = await openList([P, Q, R, S, T]);
    for (const p of [Q, R, S]) store.toggle(p);
    await server.answer(S, 'fail'); await server.answer(Q, 'ok'); await server.answer(R, 'fail');
    assert.deepEqual(ids(store), [P, R, S, T]);
    assert.deepEqual(ids(store), server.listOf());
  });

  test('remove then save again: every combination of answers ends with the server order and no duplicates', async () => {
    for (const [removal, save] of [['ok', 'ok'], ['ok', 'fail'], ['fail', 'ok'], ['fail', 'fail']]) {
      const { server, store } = await openList([P, Q, R]);
      store.toggle(Q); store.toggle(Q);
      assert.deepEqual(ids(store), [P, R, Q], 'a re-saved product is shown last at once');
      await server.answer(Q, removal);
      await server.answer(Q, save);
      assert.deepEqual(ids(store), server.listOf(), `${removal}/${save}`);
      assert.equal(new Set(ids(store)).size, ids(store).length);
    }
  });

  test('three quick taps with mixed failures still match the server', async () => {
    for (const answers of [['ok', 'ok', 'fail'], ['ok', 'fail', 'ok'], ['fail', 'ok', 'ok'], ['fail', 'fail', 'ok'], ['ok', 'fail', 'fail']]) {
      const { server, store } = await openList([P, Q, R]);
      store.toggle(Q); store.toggle(Q); store.toggle(Q);
      for (const how of answers) await server.answer(Q, how);
      assert.deepEqual(ids(store), server.listOf(), answers.join('/'));
    }
  });

  test('a removal that fails after switching accounts restores nothing into the new account', async () => {
    const { server, store } = await openList([P, Q, R]);
    const r = store.toggle(Q);
    server.session = B.id; store.setOwner(ownerFor(B, false)); await tick();
    await server.answer(Q, 'fail'); await r.settled;
    assert.deepEqual(ids(store), []);
    assert.deepEqual(server.listOf(A.id), [P, Q, R]);
    assert.deepEqual(server.listOf(B.id), []);
  });

  test('explicit removal sends exactly one remove request for that product', async () => {
    const { server, store } = await openList([P, Q]);
    store.toggle(Q);
    assert.deepEqual(server.pending.map((r) => [r.type, r.productId]), [['remove', Q]]);
  });
});

describe('empty is not the same as unavailable', () => {
  const view = (store, signedIn = true) => {
    const s = store.getSnapshot();
    return wishlistView({ signedIn, status: s.status, shown: s.ids.length, unavailable: s.unavailable });
  };
  test('nothing saved at all is "empty"', async () => {
    const { store } = await openList([], 0);
    assert.equal(view(store), 'empty');
  });
  test('only unavailable products saved is "unavailable", and none of them is listed', async () => {
    const { server, store } = await openList([], 2);
    assert.equal(view(store), 'unavailable');
    assert.deepEqual(ids(store), []);
    assert.deepEqual(server.pending, [], 'nothing is deleted');
  });
  test('hiding the last shown product on screen counts it as unavailable and deletes nothing', async () => {
    const { server, store } = await openList([P]);
    store.retain([]);
    assert.equal(view(store), 'unavailable');
    assert.equal(store.getSnapshot().unavailable, 1);
    assert.deepEqual(server.pending, []);
    assert.deepEqual(server.listOf(), [P]);
  });
  test('tapping a hidden product keeps its place if it works, and hides it again if it does not', async () => {
    for (const how of ['ok', 'fail']) {
      const { server, store } = await openList([P, Q, R]);
      store.retain([P, R]);
      store.toggle(Q);
      assert.deepEqual(ids(store), [P, Q, R]);
      await server.answer(Q, how);
      assert.deepEqual(ids(store), how === 'ok' ? [P, Q, R] : [P, R]);
      assert.deepEqual(server.listOf(), [P, Q, R]);
    }
  });
  test('loading, guest and load errors are never reported as empty', () => {
    const base = { shown: 0, unavailable: 0 };
    assert.equal(wishlistView({ ...base, signedIn: false, status: 'loading' }), 'loading');
    assert.equal(wishlistView({ ...base, signedIn: false, status: 'ready' }), 'sign-in');
    assert.equal(wishlistView({ ...base, signedIn: true, status: 'error' }), 'error');
    assert.equal(wishlistView({ ...base, signedIn: true, status: 'ready', shown: 1 }), 'list');
  });
  test('reload recovers from a failed load, and only then', async () => {
    let fail = true; let calls = 0;
    const store = new WishlistStore({ list: async () => { calls++; if (fail) throw new Error('x'); return { ids: [X], unavailable: 0 }; }, add: async () => {}, remove: async () => {} });
    store.setOwner(ownerFor(A, false)); await tick();
    assert.equal(store.getSnapshot().status, 'error');
    fail = false; store.reload(); await tick();
    assert.deepEqual(ids(store), [X]);
    store.reload(); await tick();
    assert.equal(calls, 2);
  });
});

describe('the app is wired to the private wishlist', () => {
  const read = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  const ctx = read('context/WishlistContext.tsx');

  test('WishlistContext follows the signed-in user and no longer uses one shared localStorage key', () => {
    assert.match(ctx, /useAuth\(\)/);
    assert.match(ctx, /ownerFor\(user, loading\)/);
    assert.match(ctx, /store\.setOwner\(owner\)/);
    assert.doesNotMatch(ctx, /useLocalStorage/);
    assert.doesNotMatch(ctx, /vortex_wishlist/);
    assert.doesNotMatch(ctx, /localStorage\.(setItem|getItem)/, 'no browser storage access in the context');
  });
  test('the list on screen is empty until the store has switched to the current owner', () => {
    assert.match(ctx, /snapshot\.owner === key/);
    assert.match(ctx, /useSyncExternalStore\(store\.subscribe, store\.getSnapshot\)/);
  });
  test('the provider sits inside the auth provider so it can see who is signed in', () => {
    const app = read('App.tsx');
    assert.ok(app.indexOf('<AuthProvider>') < app.indexOf('<WishlistProvider>'));
  });
  test('the store has no storage access at all, and the context tells guests to sign in', () => {
    const store = read('utils/wishlistStore.ts');
    assert.doesNotMatch(store, /GUEST_WISHLIST_KEY|vortex_wishlist/);
    assert.doesNotMatch(store, /this\.storage/);
    assert.match(store, /if \(epoch === this\.epoch\)/, 'late responses are checked against the owner epoch');
    assert.match(ctx, /result\.action === 'sign-in'/);
    assert.match(ctx, /Sign in to save products to your wishlist/);
    assert.match(ctx, /new WishlistStore\(wishlistService\)/);
  });
  test('the service sends only a product id: no user id in the URL or body', () => {
    const svc = read('services/wishlist.ts');
    assert.match(svc, /'\/wishlist'/);
    assert.match(svc, /apiSend\('PUT', `\/wishlist\/\$\{encodeURIComponent\(productId\)\}`\)/);
    assert.match(svc, /apiSend\('DELETE', `\/wishlist\/\$\{encodeURIComponent\(productId\)\}`\)/);
    assert.doesNotMatch(svc, /userId|user_id|body:/);
  });
  test('the navbar counter reads the list of the current account', () => {
    const nav = read('components/Navbar.tsx');
    assert.match(nav, /const wishlist = useWishlist\(\)/);
    assert.match(nav, /wishlist\.ids\.length/);
  });
  test('wishlist pages still fetch products in chunks of 50 and use the context list', () => {
    const api = read('services/api.ts');
    assert.match(api, /MAX_IDS_PER_REQUEST = 50/);
    assert.match(api, /for \(let i = 0; i < valid\.length; i \+= MAX_IDS_PER_REQUEST\)/);
    assert.match(api, /Promise\.all\(chunks\.map/);
    const page = read('pages/Wishlist.tsx');
    assert.match(page, /const \{ ids, retain \} = useWishlist\(\)/);
    assert.match(page, /productService\.byIds\(ids, s\)/);
  });
  test('the page tells "nothing saved" apart from "saved but unavailable" and never lists unavailable products', () => {
    const page = read('pages/Wishlist.tsx');
    assert.match(page, /wishlistView\(\{ signedIn: !!user, status, shown: ids\.length, unavailable \}\)/);
    assert.match(page, /view === 'unavailable'/);
    assert.match(page, /temporarily unavailable/);
    assert.match(page, /Nothing saved yet/);
    assert.doesNotMatch(page, /ProductCard/, 'only the visible products are drawn, by the shared grid');
  });
  test('the context passes the load state and the unavailable count on, and the service reads them from the server', () => {
    assert.match(ctx, /status: WishlistStatus/);
    assert.match(ctx, /unavailable: number/);
    assert.match(ctx, /export const useWishlistState/);
    assert.match(read('services/wishlist.ts'), /unavailable\?: number/);
  });
});
