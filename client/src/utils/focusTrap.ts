/** Keyboard focus inside a modal dialog. Plain DOM, no React, so it can be tested without a browser. */
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where Tab should go: an index into the dialog's focusable elements, or null to let the browser move on its own.
 * `current` is -1 when focus is not on one of them (for example after the focused element was removed).
 */
export function trapTarget(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (current < 0) return backwards ? count - 1 : 0;
  if (backwards && current === 0) return count - 1;
  if (!backwards && current === count - 1) return 0;
  return null;
}
