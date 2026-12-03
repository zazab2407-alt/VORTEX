import { useEffect, useRef, type RefObject } from 'react';
import { FOCUSABLE, trapTarget } from '../utils/focusTrap';

/**
 * While `open`: focus moves into the dialog and stays there with Tab and Shift+Tab, Escape closes it, the page behind does
 * not scroll, and on close focus returns to whatever opened it.
 */
export function useDialogFocus(open: boolean, dialog: RefObject<HTMLElement>, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close; // the effect must not restart (and move focus) just because the parent re-rendered

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((el) => el.getClientRects().length > 0);
    focusable()[0]?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeRef.current(); return; }
      if (e.key !== 'Tab') return;
      const items = focusable();
      const target = trapTarget(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (target === null) return;
      e.preventDefault();
      items[target].focus();
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [open, dialog]);
}
