// What a browser "storage" event means for one saved value. The event fires in the OTHER tabs of the same browser when a tab changes
// localStorage, which is how two open tabs keep one cart. Pure (no browser APIs), so it is tested in Node.

export interface StorageEventLike { key: string | null; newValue: string | null; storageArea: unknown }

/**
 * Given an event, the storage it must come from and the key this state lives under, returns the value the state should now have.
 *  - an event about another key, or from another storage (sessionStorage), is ignored;
 *  - a removed key (newValue null) or clear() (key null) means "empty": the initial value;
 *  - anything that arrives is untrusted (another tab, an old version of the app, a browser extension): it is parsed and run through
 *    the same sanitizer as a normal read, and unreadable text falls back to the initial value instead of throwing;
 *  - `changed` is false when the result equals the current value, so the caller skips the update and two tabs can never echo
 *    the same change back and forth.
 */
export function applyStorageEvent<T>(event: StorageEventLike, area: unknown, key: string, initial: T, sanitize: ((value: unknown) => T) | undefined, current: T): { changed: boolean; value: T } {
  if (event.storageArea !== area) return { changed: false, value: current };
  if (event.key !== null && event.key !== key) return { changed: false, value: current };
  let next: T = initial;
  if (event.key !== null && event.newValue !== null) {
    try {
      const parsed: unknown = JSON.parse(event.newValue);
      next = sanitize ? sanitize(parsed) : (parsed as T);
    } catch {
      next = initial;
    }
  }
  return JSON.stringify(next) === JSON.stringify(current) ? { changed: false, value: current } : { changed: true, value: next };
}
