import type { CartItem } from '../types';
import { sanitizeCartItems, sanitizeCoupon } from './storageShape.ts';

// Account-scoped cart storage. Pure helpers only (no React, DOM, or module metadata) so the Node test runner can import this file.
//
// Policy (deterministic, approved):
//  - A visitor who is not signed in uses the "guest" scope: a temporary guest cart and coupon that belong to the guest only.
//  - A signed-in customer uses a scope built from their account id, so accounts never share a cart or a coupon.
//  - Logging in folds the guest cart INTO the account cart: quantities for the same variant are added (capped at the stock
//    limit), other lines are appended after the account's own lines. Nothing in the account cart is replaced or removed.
//  - Coupons are never transferred between scopes. The account keeps its own coupon; a guest coupon belongs to the guest cart
//    and is discarded together with it once that cart has been merged. (The server re-validates every coupon on every quote.)
//  - LEGACY data (the old unscoped `vortex_cart` and `vortex_coupon_code`) has no owner: it was written by whoever last used this
//    browser, signed in or not. Ownership cannot be established, so it is never adopted by a guest or by an account. It is deleted.
//  - Storage is only cleared after the destination has been written successfully, so a failed write loses nothing.

export const GUEST_SCOPE = 'guest';
/** The pre-account keys. Their contents have no owner (see the policy above): they are deleted, never read into a cart. */
export const LEGACY_CART_KEY = 'vortex_cart';
export const LEGACY_COUPON_KEY = 'vortex_coupon_code';
/** An even older, locally calculated coupon that the app already stopped using. Deleted with the rest. */
const LEGACY_OLD_COUPON_KEY = 'vortex_coupon';

/** Scope for a signed-in account id, or the guest scope when nobody is signed in. */
export const scopeFor = (userId: string | null | undefined): string => (userId ? `user:${userId}` : GUEST_SCOPE);
export const cartKeyFor = (scope: string): string => `vortex_cart:${scope}`;
export const couponKeyFor = (scope: string): string => `vortex_coupon_code:${scope}`;

/** Minimal storage surface, so tests can pass a fake and the app passes the browser's local storage. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Adds `incoming` lines into `base` without replacing anything. Same variant (line key): quantities add up, but never beyond the
 * stock limit, and never below what `base` already had. The stock limit used is the incoming line's when it is known.
 * Lines that are new to `base` are appended (quantity kept within their own known stock limit).
 * Result order: all of `base` first (unchanged order), then the new lines in their incoming order.
 */
export function mergeCartLines(base: CartItem[], incoming: CartItem[]): CartItem[] {
  const out: CartItem[] = base.map((line) => ({ ...line }));
  for (const add of incoming) {
    const index = out.findIndex((line) => line.key === add.key);
    if (index === -1) {
      out.push({ ...add, quantity: add.maxStock > 0 ? Math.min(add.quantity, add.maxStock) : add.quantity });
      continue;
    }
    const current = out[index];
    const limit = Math.max(1, add.maxStock > 0 ? add.maxStock : current.maxStock);
    const summed = Math.min(current.quantity + add.quantity, limit);
    out[index] = {
      ...current,
      quantity: Math.max(current.quantity, summed),
      maxStock: add.maxStock > 0 ? add.maxStock : current.maxStock,
    };
  }
  return out;
}

/** Reads a saved cart list. `ok: false` means the value is present but unreadable, so the caller must leave it alone. */
function readCartList(store: KeyValueStore, key: string): { ok: boolean; items: CartItem[]; present: boolean } {
  const raw = store.getItem(key);
  if (raw === null) return { ok: true, items: [], present: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { ok: false, items: [], present: true };
    return { ok: true, items: sanitizeCartItems(parsed), present: true };
  } catch {
    return { ok: false, items: [], present: true };
  }
}

/** Removes a key. If the storage refuses removal, an empty list is written instead so the data can never be merged twice. */
function drop(store: KeyValueStore, key: string, emptyValue: string): void {
  try {
    store.removeItem(key);
  } catch {
    store.setItem(key, emptyValue);
  }
}

/** Deletes the ownerless legacy keys. Each key is handled on its own, so one failure cannot keep the others. Never reads them into a cart. */
export function purgeLegacyCart(store: KeyValueStore): void {
  for (const key of [LEGACY_CART_KEY, LEGACY_COUPON_KEY, LEGACY_OLD_COUPON_KEY]) {
    try { store.removeItem(key); } catch { /* storage blocked: the value is still never read */ }
  }
}

/** Deletes the saved cart and coupon of one scope (for example after that account's order succeeded). Missing keys are fine. */
export function clearScope(store: KeyValueStore, scope: string): void {
  for (const key of [cartKeyFor(scope), couponKeyFor(scope)]) {
    try { store.removeItem(key); } catch { /* storage blocked */ }
  }
}

/**
 * Run once, before the cart for `scope` is loaded. Idempotent: once the source keys are removed, running it again changes nothing.
 * Any failure leaves the guest data in place (it is only removed after the account copy was written).
 *
 *  1. Legacy unscoped data is deleted (nobody can claim it).
 *  2. A signed-in customer absorbs the guest cart; the guest cart and the guest coupon are then removed. The guest coupon is never
 *     moved onto the account.
 */
export function absorbGuestCart(store: KeyValueStore, scope: string): void {
  purgeLegacyCart(store);
  try {
    if (scope === GUEST_SCOPE) return;
    const guestKey = cartKeyFor(GUEST_SCOPE);
    const guest = readCartList(store, guestKey);
    let consumed = true; // may the guest coupon be discarded? Not while the guest cart could not be merged.

    if (guest.present) {
      if (!guest.ok) {
        consumed = false; // unreadable guest data is left exactly as it is
      } else if (guest.items.length > 0) {
        const account = readCartList(store, cartKeyFor(scope));
        if (account.ok) {
          store.setItem(cartKeyFor(scope), JSON.stringify(mergeCartLines(account.items, guest.items)));
          drop(store, guestKey, '[]');
        } else {
          consumed = false; // unreadable account data is left alone and the guest cart stays recoverable
        }
      } else {
        drop(store, guestKey, '[]'); // empty list, nothing to keep
      }
    }
    if (consumed) {
      try { store.removeItem(couponKeyFor(GUEST_SCOPE)); } catch { /* storage blocked */ }
    }
  } catch {
    // Storage unavailable or full: keep everything where it is. Nothing is removed unless its copy was written first.
  }
}
