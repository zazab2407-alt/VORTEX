import { useEffect, useState } from 'react';
import { readStored } from '../utils/storageShape';

/** `sanitize` checks a value that parsed but may have the wrong shape (see utils/storageShape.ts); without it the saved value is trusted as before. */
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
  return [value, setValue] as const;
}
