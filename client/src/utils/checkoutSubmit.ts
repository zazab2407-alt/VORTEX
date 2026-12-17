// One checkout submission, in the only order that is safe. The page calls this and turns the outcome into messages and focus;
// nothing here knows about React, so the rules are tested directly (rapid clicks, blocked carts, invalid forms, account changes).
import { checkoutGate, validateCheckoutForm, type BlockReason, type CheckoutForm, type FormErrors } from './checkoutGate.ts';

/** Allows ONE submission at a time. Synchronous, so two clicks in the same tick cannot both get through before React re-renders. */
export interface SubmitGuard { tryStart: () => boolean; finish: () => void; readonly busy: boolean }
export function createSubmitGuard(): SubmitGuard {
  let busy = false;
  return {
    tryStart() { if (busy) return false; busy = true; return true; },
    finish() { busy = false; },
    get busy() { return busy; },
  };
}

export type SubmitOutcome<R> =
  | { status: 'busy' }                                  // a submission is already running: this click does nothing
  | { status: 'invalid'; errors: FormErrors }           // a required field is missing or wrong
  | { status: 'blocked'; reason: BlockReason | null }   // the cart does not allow an order right now (unavailable items, stock, loading, error)
  | { status: 'account-changed' }                       // the signed-in account is no longer the one this cart belongs to
  | { status: 'sent'; result: R }
  | { status: 'failed'; error: unknown };

export interface SubmitDeps<R> {
  form: CheckoutForm;
  gate: { quote: { hasIssues: boolean } | null; loading: boolean; error: unknown; itemCount: number };
  guard: SubmitGuard;
  /** true = the account the server sees is the one that owns this cart; false = it changed in another tab. */
  accountStillMatches: () => Promise<boolean>;
  send: () => Promise<R>;
  /** Called the moment the guard is taken (the page shows its "Placing your order..." state). */
  onStart?: () => void;
}

/**
 * Order of checks: busy, then the form, then the cart, then (holding the guard) the account, then the request.
 *  - `busy` is answered first and costs nothing, so a double click or a click on both bars never shows an error or sends anything;
 *  - a form or cart that is not ready never takes the guard, so the customer can fix it and click again;
 *  - after `sent` the guard stays held on purpose: the page is about to leave, and no further click may place a second order;
 *  - after any other outcome that took the guard, it is released so the customer can try again.
 */
export async function runSubmit<R>(deps: SubmitDeps<R>): Promise<SubmitOutcome<R>> {
  if (deps.guard.busy) return { status: 'busy' };
  const errors = validateCheckoutForm(deps.form);
  if (Object.keys(errors).length) return { status: 'invalid', errors };
  const gate = checkoutGate(deps.gate);
  if (gate.blocked) return { status: 'blocked', reason: gate.reason };
  if (!deps.guard.tryStart()) return { status: 'busy' };
  deps.onStart?.();
  try {
    if (!(await deps.accountStillMatches())) { deps.guard.finish(); return { status: 'account-changed' }; }
    const result = await deps.send();
    return { status: 'sent', result };
  } catch (error) {
    deps.guard.finish();
    return { status: 'failed', error };
  }
}
