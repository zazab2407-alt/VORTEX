import { useSyncExternalStore } from 'react';

/**
 * Whether a CSS media query matches right now, and it re-renders when that changes (window resized, phone rotated).
 * Used to render ONE copy of a control in the place the current layout needs it, instead of rendering two and hiding one with CSS.
 * `fallback` is what it answers where there is no window (tests, server rendering).
 */
export function useMediaQuery(query: string, fallback = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : fallback),
    () => fallback,
  );
}
