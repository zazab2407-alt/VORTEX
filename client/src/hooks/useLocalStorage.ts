import { useEffect, useRef, useState } from 'react';
import { readStored } from '../utils/storageShape';
import { applyStorageEvent } from '../utils/storageSync';

/**
 * A value kept in localStorage. `sanitize` checks a value that parsed but may have the wrong shape (see utils/storageShape.ts);
 * without it the saved value is trusted as before.
 *
 * It stays in step with OTHER TABS of the same browser: when another tab changes this key, this tab takes the new value (see
 * utils/storageSync.ts), so two open tabs never keep different carts and a stale tab cannot overwrite a newer one.
 */
export function useLocalStorage<T>(key: string, initial: T, sanitize?: (value: unknown) => T) {
  const [value, setValue] = useState<T>(() => {
    try {
      return readStored(localStorage, key, initial, sanitize);
    } catch {
      return initial; // localStorage itself is unavailable
    }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  }, [key, value]);

  // `initial` and `sanitize` are usually new objects on every render; the listener reads the latest through refs and is only re-attached when the key changes.
  const latest = useRef({ initial, sanitize });
  latest.current = { initial, sanitize };
  useEffect(() => {
    let area: Storage;
    try { area = window.localStorage; } catch { return; } // storage blocked: nothing to listen to
    const onStorage = (event: StorageEvent) => {
      setValue((current) => {
        const next = applyStorageEvent(event, area, key, latest.current.initial, latest.current.sanitize, current);
        return next.changed ? next.value : current;
      });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  return [value, setValue] as const;
}
