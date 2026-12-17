// Checkout rules in one place, so the desktop and mobile Place order controls (one button, shown where the layout needs it) can never
// disagree about when an order may be sent. Pure functions: tested in Node.
import type { CartQuote } from '../types';
import { PHONE_MESSAGE, isValidPhone } from './phone.ts';

export interface CheckoutForm { fullName: string; email: string; phone: string; city: string; address: string; notes: string }
export type FormErrors = Partial<Record<keyof CheckoutForm, string>>;

/** The same rules the server enforces; the server checks them again, so these only give instant feedback. */
export function validateCheckoutForm(f: CheckoutForm): FormErrors {
  const e: FormErrors = {};
  if (f.fullName.trim().length < 2) e.fullName = 'Please enter your full name';
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Please enter a valid email address';
  if (!isValidPhone(f.phone)) e.phone = PHONE_MESSAGE;
  if (f.city.trim().length < 2) e.city = 'Please enter your city';
  if (f.address.trim().length < 5) e.address = 'Please enter your full shipping address';
  if (f.notes.length > 500) e.notes = 'Notes are too long (max 500 characters)';
  return e;
}

export type BlockReason = 'loading' | 'error' | 'issues';

/**
 * Whether the cart itself allows an order right now, and if not, why (the reason is what the page tells the customer).
 * Blocked while: the cart is empty; the server's price/stock check has not answered yet or is being redone after a change (so an
 * order is never sent against a stale answer); the check failed; or the check found unavailable items or stock shortages.
 */
export function checkoutGate(state: { quote: Pick<CartQuote, 'hasIssues'> | null; loading: boolean; error: unknown; itemCount: number }): { blocked: boolean; reason: BlockReason | null } {
  if (state.itemCount === 0) return { blocked: true, reason: 'issues' };
  if (state.error) return { blocked: true, reason: 'error' };
  if (state.quote?.hasIssues) return { blocked: true, reason: 'issues' };
  if (!state.quote || state.loading) return { blocked: true, reason: 'loading' };
  return { blocked: false, reason: null };
}
