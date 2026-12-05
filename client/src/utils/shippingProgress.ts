import type { CartQuote } from '../types';

// Free-shipping progress shown in the cart drawer. It ONLY presents what the server's quote says: the threshold, the amount still
// missing, and whether shipping is already free are all computed by the server AFTER coupons (server/src/services/pricing.js).
// Nothing here knows the shipping rule, so the client and server can never disagree about it.

export type ShippingProgress =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'remaining'; remaining: number; percent: number }
  | { kind: 'unlocked' };

export function shippingProgress(state: { quote: Pick<CartQuote, 'freeShipping'> | null; loading: boolean; error: unknown }): ShippingProgress {
  const fs = state.quote?.freeShipping;
  if (!fs) return state.error ? { kind: 'unavailable' } : { kind: 'loading' };
  const { threshold, remaining } = fs;
  if (!(remaining > 0)) return { kind: 'unlocked' };
  const percent = threshold > 0 ? Math.min(100, Math.max(0, ((threshold - remaining) / threshold) * 100)) : 0;
  return { kind: 'remaining', remaining, percent };
}
