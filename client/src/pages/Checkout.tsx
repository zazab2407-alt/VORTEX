import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertTriangle, Banknote, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useToast } from '../context/ToastContext';
import { useCartQuote } from '../hooks/useCartQuote';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { ApiClientError } from '../services/http';
import { ACCOUNT_DEACTIVATED_MESSAGE, authService } from '../services/auth';
import { lastOrder, orderService } from '../services/shop';
import { clearScope, scopeFor } from '../utils/cartScope';
import { checkoutGate, type CheckoutForm } from '../utils/checkoutGate';
import { makeKeyKeeper, sendCheckout } from '../utils/checkoutKey';
import { createSubmitGuard, runSubmit } from '../utils/checkoutSubmit';
import { formatPrice } from '../utils/format';
import Field from '../components/Field';
import Img from '../components/Img';
import { productImage } from '../utils/productImage';
import ErrorState from '../components/ErrorState';

type Form = CheckoutForm;
const BLOCKED_MESSAGES = { loading: 'We are still checking your cart. Please try again in a moment.', error: 'We could not check your cart. Reload the summary and try again.', issues: 'Some items are unavailable. Review your cart to continue.' } as const;
const FIELD_MAP: Record<string, keyof Form> = { 'customer.fullName': 'fullName', 'customer.email': 'email', 'customer.phone': 'phone', 'shippingAddress.city': 'city', 'shippingAddress.address': 'address', 'shippingAddress.notes': 'notes' };

export default function Checkout() {
  useDocumentTitle('Checkout');
  const { items, couponCode, clear, scope } = useCart();
  const { user, refreshSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { quote, loading, error, reload } = useCartQuote();

  const [form, setForm] = useState<Form>({ fullName: '', email: '', phone: '', city: '', address: '', notes: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [issues, setIssues] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // ONE submission at a time, decided synchronously (a second click in the same tick, or on another control, never gets through).
  const guard = useRef(createSubmitGuard());
  // The layout decides where the ONE Place order button lives: in the order summary on desktop, in the fixed bottom bar on mobile.
  // Only that copy exists in the page; the other is not rendered (no hidden duplicate that could still be reached).
  const desktop = useMediaQuery('(min-width: 1024px)', true);
  const done = useRef(false);       // set once the order exists, so emptying the cart does not bounce us to /cart
  // False once this page has been replaced because the signed-in account changed (the cart is re-mounted per account).
  // An order that finishes after that still belongs to the account that placed it and must never steer the new account's screen.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // One idempotency key per DISTINCT order: a retry or double click of the same order reuses it (so only one order can exist), but
  // after a failed attempt a changed cart or form gets a fresh key (see utils/checkoutKey.ts).
  const keys = useRef(makeKeyKeeper());
  const prefilled = useRef(false);
  // Element id to focus once React has rendered the feedback it refers to (server field error or 409 alert)
  const focusAfterRender = useRef<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // Logged-in customers: fill in what we already know (never overwrites anything they typed)
  useEffect(() => {
    if (!user || prefilled.current) return;
    prefilled.current = true;
    setForm((f) => ({ ...f, fullName: f.fullName || user.name, email: f.email || user.email, phone: f.phone || user.phone, city: f.city || user.city, address: f.address || user.address }));
  }, [user]);

  // Focus server feedback only after React has rendered it. Runs after every render; does nothing unless a target was requested.
  useEffect(() => {
    const id = focusAfterRender.current;
    if (!id) return;
    focusAfterRender.current = null;
    document.getElementById(id)?.focus();
  });

  // Mobile only: keep everything clear of the fixed Place order bar, using the bar's real height (it grows when the reason line shows):
  //  - toasts sit above it;
  //  - scroll padding, so a focused or scrolled-to field stops above the bar instead of underneath it;
  //  - body padding, so the end of the page (including the footer links) can be scrolled above it.
  // All three are removed on unmount and when the layout becomes desktop, so other pages are not affected.
  useEffect(() => {
    const root = document.documentElement;
    const bar = barRef.current;
    if (!bar) return;
    const apply = () => {
      const height = Math.ceil(bar.getBoundingClientRect().height);
      root.style.setProperty('--toast-bottom-mobile', `${height + 16}px`);
      root.style.scrollPaddingBottom = `${height + 8}px`;
      document.body.style.paddingBottom = `${height}px`;
    };
    apply();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null;
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--toast-bottom-mobile');
      root.style.scrollPaddingBottom = '';
      document.body.style.paddingBottom = '';
    };
  }, [desktop]);

  if (items.length === 0 && !done.current) return <Navigate to="/cart" replace />;

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  // One rule for the one button (utils/checkoutGate.ts): blocked while the cart is empty, being re-checked, failed to check, or has unavailable items.
  const gate = checkoutGate({ quote, loading, error, itemCount: items.length });
  const blocked = gate.blocked;
  // Why the button is disabled, so a disabled button always has a reason. Hidden while submitting.
  const blockedReason = submitting ? null : gate.reason;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const outcome = await runSubmit({
      form,
      gate: { quote, loading, error, itemCount: items.length },
      guard: guard.current,
      onStart: () => setSubmitting(true),
      // The account can change in another tab or window while this page stays open. The cart on screen belongs to `scope`; if the
      // server now sees someone else, sending it would put this cart into that other account's order. Check first, send only on a match.
      accountStillMatches: async () => {
        const session = await authService.me().catch(() => undefined); // undefined = could not ask (the order request will then fail on its own)
        return session === undefined || scopeFor(session?.id) === scope;
      },
      send: () => {
        const order = {
          items: items.map(({ productId, size, color, quantity }) => ({ productId, size, color, quantity })), couponCode,
          customer: { fullName: form.fullName.trim(), email: form.email.trim(), phone: form.phone.trim() },
          shippingAddress: { address: form.address.trim(), city: form.city.trim(), ...(form.notes.trim() && { notes: form.notes.trim() }) },
          paymentMethod: 'cod' as const,
        };
        return sendCheckout(keys.current, orderService.create, order);
      },
    });

    if (outcome.status === 'busy') return; // a submission is already running: this click does nothing at all
    setIssues([]);
    if (outcome.status === 'invalid') {
      setErrors(outcome.errors);
      toast('Please check the highlighted fields', 'error');
      document.getElementById(`co-${Object.keys(outcome.errors)[0]}`)?.focus();
      return;
    }
    setErrors({});
    if (outcome.status === 'blocked') { toast(BLOCKED_MESSAGES[outcome.reason ?? 'issues'], 'error'); return; }
    if (outcome.status === 'account-changed') {
      await refreshSession();
      toast('Your account changed in another tab. Please review your cart and try again.', 'error');
      setSubmitting(false);
      return;
    }
    if (outcome.status === 'sent') {
      const res = outcome.result;
      if (!alive.current) {
        // The account changed while the order was being placed. The order is real and belongs to the account that sent it: empty THAT
        // account's saved cart (this page's own state is gone), and show nothing of it to whoever is signed in now.
        try { clearScope(window.localStorage, scope); } catch { /* storage blocked */ }
        return;
      }
      done.current = true;
      lastOrder.save(res.order, res.emailSent, res.emailStatus);
      clear();
      navigate(`/order-confirmation/${res.order.orderNumber}`, { replace: true, state: { order: res.order, emailSent: res.emailSent, emailStatus: res.emailStatus, userId: user?.id ?? null } });
      return;
    }

    // failed: the guard has already been released by runSubmit
    const err = outcome.error;
    if (!alive.current) return; // this page belongs to an account that is no longer signed in: nothing here may speak to the new one
    const fe = err instanceof ApiClientError ? err.fieldErrors : undefined;
    if (err instanceof ApiClientError && err.status === 403 && err.message === ACCOUNT_DEACTIVATED_MESSAGE) {
      // The server has cleared the stale login cookie. Refresh so the page shows the guest state, which matches it. Form values are kept.
      await refreshSession();
      toast(err.message, 'error');
    } else if (err instanceof ApiClientError && err.status === 409) {
      setIssues(fe?.length ? fe.map((x) => x.message) : [err.message]);
      focusAfterRender.current = 'co-issues';
      reload(); // refresh prices and stock so the cart shows what is really available
    } else if (fe?.length) {
      const mapped: Partial<Record<keyof Form, string>> = {};
      fe.forEach((x) => { const k = FIELD_MAP[x.field]; if (k) mapped[k] = x.message; });
      setErrors(mapped);
      if (!Object.keys(mapped).length) toast((err as Error).message, 'error');
      else focusAfterRender.current = `co-${Object.keys(mapped)[0]}`; // first field the server rejected, scrolled into view
    } else toast((err as Error).message, 'error');
    setSubmitting(false);
  };

  const lines = quote?.lines ?? [];
  return (
    <div className="container-x py-8 max-lg:pb-[calc(8rem+env(safe-area-inset-bottom))] lg:py-12">
      <h1 className="mb-8 text-5xl font-extrabold sm:text-6xl">Checkout</h1>
      <form id="checkout-form" onSubmit={submit} noValidate className="grid gap-10 max-lg:grid-cols-1 lg:grid-cols-[1fr_420px]">
        <div className="space-y-10">
          {issues.length > 0 && (
            <div id="co-issues" tabIndex={-1} role="alert" className="border border-red-200 bg-red-50 p-4 text-sm text-red-800 focus:outline-none">
              <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={18} /> Some items changed while you were checking out</p>
              <ul className="mt-2 list-disc pl-6">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>
              <Link to="/cart" className="mt-3 inline-block font-semibold underline underline-offset-4">Review your cart</Link>
            </div>
          )}

          <section aria-labelledby="contact">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="contact" className="text-3xl font-extrabold">Contact</h2>
              <p className="text-sm text-neutral-500">{user ? <>Signed in as <strong>{user.email}</strong></> : <>Checking out as a guest. <Link to="/login?next=/checkout" className="font-semibold text-brand underline underline-offset-4">Log in</Link> to use your saved details.</>}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field id="co-fullName" label="Full name" autoComplete="name" value={form.fullName} onChange={set('fullName')} error={errors.fullName} maxLength={100} /></div>
              <Field id="co-email" label="Email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} hint="Used to track your order." />
              <Field id="co-phone" label="Phone number" type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} error={errors.phone} hint="The courier will call this number." />
            </div>
          </section>

          <section aria-labelledby="shipping">
            <h2 id="shipping" className="mb-4 text-3xl font-extrabold">Shipping address</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="co-city" label="City" autoComplete="address-level2" value={form.city} onChange={set('city')} error={errors.city} maxLength={80} />
              <div className="sm:col-span-2"><Field id="co-address" label="Full address" autoComplete="street-address" value={form.address} onChange={set('address')} error={errors.address} maxLength={300} hint="Street, building, floor and apartment." /></div>
              <div className="sm:col-span-2"><Field id="co-notes" multiline label="Order notes (optional)" rows={3} value={form.notes} onChange={set('notes')} error={errors.notes} maxLength={500} /></div>
            </div>
          </section>

          <section aria-labelledby="payment">
            <h2 id="payment" className="mb-4 text-3xl font-extrabold">Payment</h2>
            {/* Only one way to pay, so it is stated rather than offered as a choice */}
            <div className="flex items-start gap-3 border-2 border-neutral-950 p-4">
              <Banknote size={18} className="mt-1 shrink-0" aria-hidden="true" />
              <p><span className="block font-semibold">Cash on Delivery</span><span className="block text-sm text-neutral-600">Pay in cash when your order arrives. This is the only payment method.</span></p>
            </div>
          </section>
        </div>

        <aside className="h-fit bg-neutral-100 p-6 lg:sticky lg:top-28" aria-labelledby="summary">
          <h2 id="summary" className="mb-5 text-3xl font-extrabold">Order summary</h2>
          {error && <ErrorState error={error} onRetry={reload} compact title="We could not check your cart" />}
          <ul className="divide-y divide-neutral-300">
            {(lines.length ? lines : items.map((i) => ({ productId: i.productId, slug: i.slug, size: i.size, color: i.color, quantity: i.quantity, name: i.name, image: i.image, unitPrice: i.unitPrice, lineTotal: i.unitPrice * i.quantity, status: 'ok' as const, inStock: i.maxStock > 0, maxQuantity: i.maxStock }))).map((l) => (
              <li key={`${l.productId}-${l.size}-${l.color}`} className="flex gap-3 py-3">
                <div className="h-16 w-14 shrink-0 overflow-hidden bg-neutral-200"><Img {...productImage(l.slug, l.image)} alt={l.name} className="h-full w-full object-cover" /></div>
                <div className="min-w-0 flex-1 text-sm"><p className="truncate font-semibold">{l.name}</p><p className="text-neutral-500">{l.color} / {l.size} &times; {l.quantity}</p>{l.status !== 'ok' && <p className="font-semibold text-red-600">{l.message}</p>}</div>
                <p className="text-sm font-bold">{formatPrice(l.lineTotal ?? 0)}</p>
              </li>
            ))}
          </ul>
          <dl className={`mt-4 space-y-2 border-t border-neutral-300 pt-4 text-sm transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <div className="flex justify-between"><dt>Subtotal</dt><dd className="font-semibold">{quote ? formatPrice(quote.subtotal) : '-'}</dd></div>
            {quote && quote.discount > 0 && <div className="flex justify-between text-green-700"><dt>Discount ({couponCode})</dt><dd className="font-semibold">-{formatPrice(quote.discount)}</dd></div>}
            <div className="flex justify-between"><dt>Shipping</dt><dd className="font-semibold">{quote ? (quote.shipping === 0 ? 'Free' : formatPrice(quote.shipping)) : '-'}</dd></div>
            <div className="flex justify-between border-t border-neutral-300 pt-3 text-xl font-bold"><dt>Total</dt><dd>{quote ? formatPrice(quote.total) : '-'}</dd></div>
          </dl>
          {desktop && (
            <>
              <button type="submit" form="checkout-form" className="btn btn-primary mt-6 w-full" disabled={submitting || blocked} aria-describedby={blockedReason ? 'checkout-desktop-reason' : undefined}>{submitting ? 'Placing your order...' : <><Lock size={16} /> Place order{quote ? ` · ${formatPrice(quote.total)}` : ''}</>}</button>
              {blockedReason && (
                <p id="checkout-desktop-reason" role="status" className="mt-2 text-center text-xs text-neutral-700">
                  {blockedReason === 'loading' && 'Calculating your total…'}
                  {blockedReason === 'error' && 'We could not check your cart. Try reloading the summary.'}
                  {blockedReason === 'issues' && 'Some items are unavailable. Review your cart to continue.'}
                </p>
              )}
            </>
          )}
          {quote?.hasIssues && <p className="mt-2 text-center text-xs text-red-600">Some items are unavailable. <Link to="/cart" className="underline">Review your cart</Link>.</p>}
          <p className="mt-3 text-center text-xs text-neutral-500">You pay the courier in cash on delivery. <Link to="/cart" className="underline">Edit cart</Link></p>
        </aside>
      </form>

      {/* Mobile layout only: the total and the (only) Place order button stay reachable while the customer fills in the form. On desktop this bar is not rendered at all. */}
      {!desktop && <div ref={barRef} className="fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-neutral-200 bg-white px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.08)] max-[359px]:gap-3">
        {blockedReason && (
          <p id="checkout-blocked-reason" role="status" className="w-full text-sm text-neutral-700">
            {blockedReason === 'loading' && 'Calculating your total…'}
            {blockedReason === 'error' && <>We couldn&apos;t check your cart. <button type="button" onClick={() => reload()} className="font-semibold text-brand underline underline-offset-4">Try again</button></>}
            {blockedReason === 'issues' && <>Some items are unavailable. <Link to="/cart" className="font-semibold text-brand underline underline-offset-4">Review your cart</Link>.</>}
          </p>
        )}
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Total</p>
          <p className="font-display text-2xl font-bold max-[359px]:text-xl">{quote ? formatPrice(quote.total) : '-'}</p>
        </div>
        <button type="submit" form="checkout-form" className="btn btn-primary shrink-0 max-[359px]:px-4" disabled={submitting || blocked}
          aria-describedby={blockedReason ? 'checkout-blocked-reason' : undefined}>
          {submitting ? 'Placing your order...' : <><Lock size={16} /> Place order</>}
        </button>
      </div>}
    </div>
  );
}
