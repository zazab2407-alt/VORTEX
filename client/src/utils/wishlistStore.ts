// The wishlist on screen, owned by exactly one account (or the anonymous visitor) at a time.
// Pure TypeScript: no React, DOM or import.meta, and no runtime imports, so the plain Node test runner can import this file
// (tests/wishlistStore.test.mjs). WishlistContext.tsx connects it to React and to the signed-in user.
//
// Rules this file enforces:
//  - A signed-in customer's list lives on the server, tied to their account there, and is kept here in memory only. It is
//    never written to localStorage or any other browser storage, so one browser shared by several accounts cannot mix lists.
//  - A guest (nobody signed in) has NO wishlist: the list is always empty, nothing is read from or written to the browser,
//    and saving is refused with the 'sign-in' action so the screen can ask the visitor to sign in.
//  - Switching owner empties the list immediately, and anything still in flight for the previous owner is ignored when it
//    finishes (`epoch`), so a slow response from an old session can never overwrite the new owner's list.

const OBJECT_ID = /^[a-f0-9]{24}$/i;

export interface WishlistApi {
  list(): Promise<string[]>;
  add(productId: string): Promise<void>;
  remove(productId: string): Promise<void>;
}

/** Whose wishlist this is. `loading` = the session is still being checked; `none` = an admin account (admins do not shop). */
export type WishlistOwner = { kind: 'loading' } | { kind: 'none' } | { kind: 'guest' } | { kind: 'user'; id: string };

export const ownerKey = (owner: WishlistOwner): string => (owner.kind === 'user' ? `user:${owner.id}` : owner.kind);

export function ownerFor(user: { id: string; role: string } | null | undefined, sessionLoading: boolean): WishlistOwner {
  if (sessionLoading) return { kind: 'loading' };
  if (!user) return { kind: 'guest' };
  return user.role === 'admin' ? { kind: 'none' } : { kind: 'user', id: user.id };
}

export type WishlistStatus = 'loading' | 'ready' | 'error';
export interface WishlistSnapshot { owner: string; ids: string[]; status: WishlistStatus }
/** `unavailable` = the list could not be loaded yet (try again); `sign-in` = a guest tried to save (guests have no wishlist); `ignored` = nothing to do (no owner yet, admin, or not a product id). */
export type ToggleAction = 'added' | 'removed' | 'unavailable' | 'sign-in' | 'ignored';
export interface ToggleResult { action: ToggleAction; /** Resolves true once the change is saved, false if it failed and was undone. */ settled: Promise<boolean> }

const SETTLED_OK = Promise.resolve(true);
const NOTHING: ToggleResult = { action: 'ignored', settled: SETTLED_OK };

/** Valid, unique product ids in their original order. */
export function cleanIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const v of value) if (typeof v === 'string' && OBJECT_ID.test(v)) seen.add(v);
  return [...seen];
}

export class WishlistStore {
  private api: WishlistApi;
  private current: WishlistOwner = { kind: 'loading' };
  private snapshot: WishlistSnapshot = { owner: 'loading', ids: [], status: 'loading' };
  private epoch = 0;
  private listeners = new Set<() => void>();
  /** Products with a change still being saved: the last request in line, and what the server last confirmed. */
  private queue = new Map<string, { tail: Promise<boolean>; saved: boolean; turn: number }>();

  // No TypeScript parameter properties here: Node's built-in type stripping (used by the tests) does not support them.
  constructor(api: WishlistApi) {
    this.api = api;
  }

  /** Stable between changes (a new object on every change), as useSyncExternalStore requires. */
  getSnapshot = (): WishlistSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(ids: string[], status: WishlistStatus): void {
    this.snapshot = { owner: ownerKey(this.current), ids, status };
    this.listeners.forEach((l) => l());
  }

  /** Call whenever the signed-in user (or the session-loading state) changes. Calling it again with the same owner does nothing. */
  setOwner(next: WishlistOwner): void {
    if (ownerKey(next) === ownerKey(this.current)) return;
    this.epoch += 1; // everything still in flight for the previous owner is now stale
    this.queue.clear();
    this.current = next;
    if (next.kind === 'guest' || next.kind === 'none') return this.publish([], 'ready'); // guests and admins have no wishlist
    this.publish([], 'loading'); // never leave the previous owner's list on screen
    if (next.kind === 'user') void this.load(this.epoch);
  }

  private async load(epoch: number): Promise<void> {
    let ids: string[];
    try { ids = cleanIds(await this.api.list()); } catch {
      if (epoch === this.epoch) this.publish([], 'error');
      return;
    }
    if (epoch === this.epoch) this.publish(ids, 'ready'); // a response for an owner who is no longer current is dropped
  }

  /** Saves the product if it is not in the list, removes it if it is. The screen updates at once; a failed save is undone. */
  toggle(id: string): ToggleResult {
    const owner = this.current;
    const epoch = this.epoch;
    if (owner.kind === 'guest') return { action: 'sign-in', settled: Promise.resolve(false) }; // guests cannot save: nothing is stored anywhere
    if (owner.kind !== 'user' || !OBJECT_ID.test(id)) return NOTHING;
    if (this.snapshot.status === 'error') { void this.load(epoch); this.publish([], 'loading'); return { action: 'unavailable', settled: Promise.resolve(false) }; }
    if (this.snapshot.status !== 'ready') return { action: 'unavailable', settled: Promise.resolve(false) };

    const adding = !this.snapshot.ids.includes(id);
    this.publish(adding ? [...this.snapshot.ids, id] : this.snapshot.ids.filter((x) => x !== id), 'ready');
    const action: ToggleAction = adding ? 'added' : 'removed';
    return { action, settled: this.send(id, adding, epoch) };
  }

  /**
   * Changes to one product are sent one at a time, in click order: sent together, a quick remove could reach the database
   * before the add it follows. A change still waiting when the owner changes is dropped, never sent under another login.
   */
  private send(id: string, adding: boolean, epoch: number): Promise<boolean> {
    const waiting = this.queue.get(id);
    const entry = waiting ?? { tail: SETTLED_OK, saved: !adding, turn: 0 };
    const turn = ++entry.turn;
    const run = () => (adding ? this.api.add(id) : this.api.remove(id)).then(
      () => { entry.saved = adding; return true; },
      () => {
        // Undo only for the latest click, and only if this owner is still the one on screen
        if (epoch === this.epoch && turn === entry.turn) {
          const ids = this.snapshot.ids;
          this.publish(!entry.saved ? ids.filter((x) => x !== id) : ids.includes(id) ? ids : [...ids, id], 'ready');
        }
        return false;
      });
    const settled = waiting ? waiting.tail.then(() => (epoch === this.epoch ? run() : true)) : run();
    entry.tail = settled;
    this.queue.set(id, entry);
    void settled.then(() => { if (this.queue.get(id) === entry && entry.turn === turn) this.queue.delete(id); });
    return settled;
  }

  /**
   * Hides saved products the wishlist page could not find, on screen only. Nothing is deleted from the account: a product can be
   * missing for a while (its category is hidden), and what is saved or forgotten is the server's decision. The list is read
   * again from the server at the next sign-in or page load.
   */
  retain(keep: string[]): void {
    if (this.snapshot.status !== 'ready') return;
    const keepSet = new Set(keep);
    const shown = this.snapshot.ids.filter((id) => keepSet.has(id));
    if (shown.length !== this.snapshot.ids.length) this.publish(shown, 'ready');
  }
}
