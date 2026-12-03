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
//  - Every saved product keeps its position while a change to it is being saved, so a failed removal puts it back exactly
//    where it was, however many other changes are in flight.

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** What the server shows of a list: the ids that can be viewed now, and how many saved products cannot be at the moment. */
export interface WishlistContents { ids: string[]; unavailable?: number }

export interface WishlistApi {
  list(): Promise<string[] | WishlistContents>;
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
/** `ids` = what is shown; `unavailable` = how many more products are saved but cannot be shown right now. */
export interface WishlistSnapshot { owner: string; ids: string[]; status: WishlistStatus; unavailable: number }
/** `unavailable` = the list could not be loaded yet (try again); `sign-in` = a guest tried to save (guests have no wishlist); `ignored` = nothing to do (no owner yet, admin, or not a product id). */
export type ToggleAction = 'added' | 'removed' | 'unavailable' | 'sign-in' | 'ignored';
export interface ToggleResult { action: ToggleAction; /** Resolves true once the change is saved, false if it failed and was undone. */ settled: Promise<boolean> }

export type WishlistView = 'loading' | 'sign-in' | 'error' | 'unavailable' | 'empty' | 'list';
/** What the wishlist page should show. "Empty" is only claimed when nothing at all is saved. */
export function wishlistView(s: { signedIn: boolean; status: WishlistStatus; shown: number; unavailable: number }): WishlistView {
  if (s.shown > 0) return 'list';
  if (s.status === 'loading') return 'loading';
  if (!s.signedIn) return 'sign-in';
  if (s.status === 'error') return 'error';
  return s.unavailable > 0 ? 'unavailable' : 'empty';
}

const SETTLED_OK = Promise.resolve(true);
const NOTHING: ToggleResult = { action: 'ignored', settled: SETTLED_OK };

/** Valid, unique product ids in their original order. */
export function cleanIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const v of value) if (typeof v === 'string' && OBJECT_ID.test(v)) seen.add(v);
  return [...seen];
}

/** One product that is saved, or being saved. */
interface Item {
  rank: number;      // position in the saved list (lower = saved earlier)
  readd?: number;    // position it will take if the removal in flight succeeds and it is then saved again
  saved: boolean;    // the server has confirmed it holds this product
  want: boolean;     // what the customer last asked for
  hidden: boolean;   // saved, but not shown because it is not available right now
  wasHidden: boolean;
  removing: number;  // removals not answered yet
  removed: boolean;  // a removal succeeded and the following save has not been confirmed
  turn: number;      // number of the latest change
  tail: Promise<boolean> | null; // the last request in line, while one is unanswered
}

const newItem = (rank: number, saved: boolean): Item =>
  ({ rank, saved, want: saved, hidden: false, wasHidden: false, removing: 0, removed: false, turn: 0, tail: null });

/** A re-saved product moves to the end, as it does on the server, unless the removal before it turns out to have failed. */
const position = (item: Item): number =>
  item.want && item.readd !== undefined && (item.removing > 0 || item.removed) ? item.readd : item.rank;

export class WishlistStore {
  private api: WishlistApi;
  private current: WishlistOwner = { kind: 'loading' };
  private snapshot: WishlistSnapshot = { owner: 'loading', ids: [], status: 'loading', unavailable: 0 };
  private epoch = 0;
  private listeners = new Set<() => void>();
  private items = new Map<string, Item>();
  private nextRank = 0;
  private serverUnavailable = 0;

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

  private publish(status: WishlistStatus): void {
    const all = [...this.items.entries()];
    const ids = all.filter(([, i]) => i.want && !i.hidden).sort((a, b) => position(a[1]) - position(b[1])).map(([id]) => id);
    const unavailable = this.serverUnavailable + all.filter(([, i]) => i.want && i.hidden && i.saved).length;
    const owner = ownerKey(this.current);
    const before = this.snapshot;
    if (before.owner === owner && before.status === status && before.unavailable === unavailable && before.ids.join() === ids.join()) return;
    this.snapshot = { owner, ids, status, unavailable };
    this.listeners.forEach((l) => l());
  }

  /** Call whenever the signed-in user (or the session-loading state) changes. Calling it again with the same owner does nothing. */
  setOwner(next: WishlistOwner): void {
    if (ownerKey(next) === ownerKey(this.current)) return;
    this.epoch += 1; // everything still in flight for the previous owner is now stale
    this.items = new Map();
    this.nextRank = 0;
    this.serverUnavailable = 0;
    this.current = next;
    if (next.kind === 'guest' || next.kind === 'none') return this.publish('ready'); // guests and admins have no wishlist
    this.publish('loading'); // never leave the previous owner's list on screen
    if (next.kind === 'user') void this.load(this.epoch);
  }

  private async load(epoch: number): Promise<void> {
    let ids: string[];
    let unavailable = 0;
    try {
      const reply = await this.api.list();
      ids = cleanIds(Array.isArray(reply) ? reply : reply.ids);
      if (!Array.isArray(reply)) unavailable = Math.max(0, Number(reply.unavailable) || 0);
    } catch {
      if (epoch === this.epoch) this.publish('error');
      return;
    }
    if (epoch === this.epoch) { // a response for an owner who is no longer current is dropped
      this.items = new Map(ids.map((id, rank) => [id, newItem(rank, true)]));
      this.nextRank = ids.length;
      this.serverUnavailable = unavailable;
      this.publish('ready');
    }
  }

  /** Reads the list again after a failed load. */
  reload(): void {
    if (this.current.kind !== 'user' || this.snapshot.status !== 'error') return;
    this.publish('loading');
    void this.load(this.epoch);
  }

  /** Saves the product if it is not in the list, removes it if it is. The screen updates at once; a failed save is undone. */
  toggle(id: string): ToggleResult {
    const owner = this.current;
    const epoch = this.epoch;
    if (owner.kind === 'guest') return { action: 'sign-in', settled: Promise.resolve(false) }; // guests cannot save: nothing is stored anywhere
    if (owner.kind !== 'user' || !OBJECT_ID.test(id)) return NOTHING;
    if (this.snapshot.status === 'error') { void this.load(epoch); this.publish('loading'); return { action: 'unavailable', settled: Promise.resolve(false) }; }
    if (this.snapshot.status !== 'ready') return { action: 'unavailable', settled: Promise.resolve(false) };

    const adding = !this.snapshot.ids.includes(id);
    let item = this.items.get(id);
    if (!item) { item = newItem(this.nextRank++, false); this.items.set(id, item); }
    else if (adding && (item.removing > 0 || item.removed)) item.readd = this.nextRank++;
    item.want = adding;
    if (adding) { item.wasHidden = item.hidden; item.hidden = false; } else item.removing += 1;
    const settled = this.send(id, item, adding, epoch);
    this.publish('ready');
    return { action: adding ? 'added' : 'removed', settled };
  }

  /**
   * Changes to one product are sent one at a time, in click order: sent together, a quick remove could reach the database
   * before the add it follows. A change still waiting when the owner changes is dropped, never sent under another login.
   */
  private send(id: string, item: Item, adding: boolean, epoch: number): Promise<boolean> {
    const turn = ++item.turn;
    const answered = (ok: boolean): boolean => {
      if (!adding) item.removing -= 1;
      if (ok && adding) {
        item.saved = true;
        item.wasHidden = false;
        if (item.removed) item.rank = item.readd ?? item.rank;
        item.removed = false;
      } else if (ok) {
        item.saved = false;
        item.removed = true;
      }
      if (epoch !== this.epoch) return ok; // this owner is no longer on screen
      if (turn === item.turn) { // nothing else is waiting: show exactly what the server holds
        if (!ok) { item.want = item.saved; if (item.wasHidden && item.saved) item.hidden = true; }
        item.readd = undefined;
        item.removed = false;
        item.tail = null;
        if (!item.saved) this.items.delete(id);
      }
      this.publish('ready');
      return ok;
    };
    const run = () => (adding ? this.api.add(id) : this.api.remove(id)).then(() => answered(true), () => answered(false));
    const settled = item.tail ? item.tail.then(() => (epoch === this.epoch ? run() : true)) : run();
    item.tail = settled;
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
    for (const id of this.snapshot.ids) if (!keepSet.has(id)) this.items.get(id)!.hidden = true;
    this.publish('ready');
  }
}
