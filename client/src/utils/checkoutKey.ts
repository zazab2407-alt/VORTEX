// The idempotency key of a checkout. One key means "this exact order": the server returns the SAME order for a repeated key, so a
// double click or a retry after a network failure can never create two orders. That only holds while the order is really the same:
// if the customer changes the cart or the form after a failed attempt, the next attempt is a DIFFERENT order and needs a new key,
// otherwise the server could answer with the outcome of the old one.

export const newCheckoutKey = (): string => `co_${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

export interface CheckoutPayloadForKey {
  items: { productId: string; size: string; color: string | null; quantity: number }[]; // null = a product without colour options
  couponCode?: string | null;
  customer: { fullName: string; email: string; phone: string };
  shippingAddress: { address: string; city: string; notes?: string };
  paymentMethod: string;
}

/** Same order, same text. The order of the cart lines does not matter; everything the server would act on does. */
export function checkoutFingerprint(p: CheckoutPayloadForKey): string {
  const items = p.items.map((i) => [i.productId, i.size, i.color ?? '', i.quantity] as const).sort((a, b) => (a.join('|') < b.join('|') ? -1 : a.join('|') > b.join('|') ? 1 : 0));
  return JSON.stringify([items, p.couponCode ?? null, p.customer.fullName, p.customer.email, p.customer.phone, p.shippingAddress.address, p.shippingAddress.city, p.shippingAddress.notes ?? '', p.paymentMethod]);
}

export interface KeyKeeper {
  /** Call right before sending. Returns the key to send. */
  keyFor: (fingerprint: string) => string;
  /** Call when a sent attempt ended in any error. */
  markFailed: () => void;
  current: () => string;
}

/**
 * Sends one checkout attempt with the right key, and records the failure if it fails. This is the function the checkout page calls,
 * so the key rules cannot be bypassed by forgetting to mark a failure.
 */
export async function sendCheckout<T, P extends CheckoutPayloadForKey>(keys: KeyKeeper, create: (body: P & { idempotencyKey: string }) => Promise<T>, order: P): Promise<T> {
  const idempotencyKey = keys.keyFor(checkoutFingerprint(order));
  try {
    return await create({ ...order, idempotencyKey });
  } catch (err) {
    keys.markFailed();
    throw err;
  }
}

/**
 * - the first attempt, and any retry of the SAME payload, use the same key;
 * - after a failed attempt, a DIFFERENT payload gets a fresh key (and keeps it for its own retries).
 */
export function makeKeyKeeper(generate: () => string = newCheckoutKey): KeyKeeper {
  let key = generate();
  let attempted: string | null = null;
  let failed = false;
  return {
    keyFor(fingerprint) {
      if (failed && attempted !== fingerprint) key = generate();
      attempted = fingerprint; failed = false;
      return key;
    },
    markFailed() { if (attempted !== null) failed = true; },
    current: () => key,
  };
}
