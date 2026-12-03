import { Link, useLocation, useParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAsync } from '../hooks/useAsync';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { lastOrder, orderService } from '../services/shop';
import { emailNotice } from '../utils/emailNotice';
import type { Order } from '../types';
import type { EmailStatus } from '../utils/emailNotice';
import OrderView from '../components/OrderView';
import ErrorState from '../components/ErrorState';
import { PageSpinner } from '../components/RouteGuards';

const NOTICE_STYLE = { sent: 'bg-green-50 text-green-800', warning: 'border border-amber-300 bg-amber-50 text-amber-900', info: 'bg-neutral-100 text-neutral-700' };

const STEPS = [
  ['We confirm your order', 'You will get a call or message on the phone number you gave us if we need anything.'],
  ['We prepare and ship it', 'Your items are packed and handed to the courier.'],
  ['You pay on delivery', 'Pay the courier in cash when your order arrives.'],
];

export default function OrderConfirmation() {
  useDocumentTitle('Order confirmed');
  const { orderNumber = '' } = useParams();
  const nav = (useLocation().state ?? null) as { order?: Order; emailSent?: boolean; emailStatus?: EmailStatus; userId?: string | null } | null;
  const { user, loading: authLoading } = useAuth();
  // The browser keeps this state in its history. It is tagged with the account that placed the order (null = guest), so pressing Back
  // after another account signed in on the same tab shows nothing of the previous account's order. Untagged state is accepted as before.
  const stateIsMine = nav?.userId === undefined || nav.userId === (user?.id ?? null);
  const known = nav?.order?.orderNumber === orderNumber && stateIsMine ? { order: nav.order, emailSent: !!nav.emailSent, emailStatus: nav.emailStatus } : lastOrder.read(orderNumber);

  // After a page reload the browser still remembers the order; otherwise only the signed-in owner can load it
  const fetched = useAsync((s) => (known || !user ? Promise.resolve(null) : orderService.get(orderNumber, s)), [orderNumber, user?.id, !!known]);
  const order = known?.order ?? fetched.data;
  const trackHref = user ? `/orders/${orderNumber}` : `/track-order?order=${encodeURIComponent(orderNumber)}`;
  const notice = emailNotice(known?.emailSent, order?.customer?.email, known?.emailStatus);

  if (!known && (authLoading || fetched.loading)) return <PageSpinner />;
  if (!order) {
    return fetched.error && user ? <div className="container-x"><ErrorState error={fetched.error} onRetry={fetched.reload} /></div> : (
      <div className="container-x py-20 text-center">
        <h1 className="text-5xl font-extrabold">Order {orderNumber}</h1>
        <p className="mx-auto mt-3 max-w-md text-neutral-500">For your privacy we only show an order's details to the person who placed it. Enter your order number and email to see it.</p>
        <Link to={trackHref} className="btn btn-primary mt-8">Track this order</Link>
      </div>
    );
  }

  return (
    <div className="container-x py-8 lg:py-12">
      <div className="mx-auto max-w-3xl">
        <div className="flex flex-col items-center text-center">
          <CheckCircle2 size={64} className="text-brand" />
          <p className="mt-4 font-display text-lg font-bold uppercase tracking-[0.25em] text-brand">Order placed</p>
          <h1 className="text-5xl font-extrabold sm:text-6xl">Thank you{order.customer?.fullName ? `, ${order.customer.fullName.split(' ')[0]}` : ''}!</h1>
          <p className="mt-4 text-sm text-neutral-500">Your order number</p>
          <p className="font-display text-5xl font-extrabold tracking-wide" data-testid="order-number">{order.orderNumber}</p>
          <p className="mt-2 max-w-md text-sm text-neutral-600">Save this number. With the email you used at checkout, it lets you track your order any time.</p>
          <p role="status" className={`mt-3 max-w-md px-4 py-2 text-sm font-semibold ${NOTICE_STYLE[notice.tone]}`}>{notice.text}</p>
        </div>

        <section className="my-10 bg-neutral-100 p-6" aria-labelledby="next">
          <h2 id="next" className="mb-4 text-3xl font-extrabold">What happens next</h2>
          <ol className="space-y-4">
            {STEPS.map(([title, text], i) => (
              <li key={title} className="flex gap-4"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand font-display text-lg font-bold text-white">{i + 1}</span><div><p className="font-semibold">{title}</p><p className="text-sm text-neutral-600">{text}</p></div></li>
            ))}
          </ol>
        </section>

        <OrderView order={order} compact />

        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link to={trackHref} className="btn btn-dark">Track this order</Link>
          <Link to="/shop" className="btn btn-outline">Continue shopping</Link>
        </div>
      </div>
    </div>
  );
}
