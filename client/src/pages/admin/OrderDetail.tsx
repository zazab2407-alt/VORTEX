import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { adminService } from '../../services/admin';
import { variantLabel } from '../../utils/orderItemLabel';
import { useAsync } from '../../hooks/useAsync';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useToast } from '../../context/ToastContext';
import { ApiClientError } from '../../services/http';
import { formatPrice } from '../../utils/format';
import type { Order, OrderStatus, PaymentState } from '../../types';
import ErrorState from '../../components/ErrorState';
import ConfirmDialog from '../../components/ConfirmDialog';
import StatusBadge from '../../components/StatusBadge';
import Img from '../../components/Img';
import { productImage } from '../../utils/productImage';
import { OrderProgress } from '../../components/OrderView';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const EMAIL_NOTE = { not_configured: 'No confirmation email was sent (email is not configured).', sent: 'Confirmation email sent to the customer.', failed: 'Confirmation email could not be sent.' } as const;
const Panel = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="bg-white p-5"><h2 className="mb-3 text-3xl font-extrabold">{title}</h2>{children}</section>;

const PAYMENT_LABEL: Record<PaymentState, string> = {
  unpaid: 'Unpaid',
  collected: 'Collected',
  partially_refunded: 'Partially Refunded',
  refunded: 'Refunded',
  legacy_unverified: 'Legacy Unverified',
};
const PAYMENT_TONE: Record<PaymentState, string> = {
  unpaid: 'bg-neutral-100 text-neutral-800',
  collected: 'bg-green-100 text-green-800',
  partially_refunded: 'bg-amber-100 text-amber-800',
  refunded: 'bg-red-100 text-red-800',
  legacy_unverified: 'bg-amber-100 text-amber-800',
};

/** Money check on the client, mirroring the server. The server always has the final say. */
function parseAmount(text: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) return null;
  const n = Number(text);
  return n > 0 && n <= 1000000 ? n : null;
}

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); // works on plain-HTTP origins too, unlike randomUUID

export default function OrderDetail() {
  const { id = '' } = useParams();
  useDocumentTitle('Admin: order');
  const { toast } = useToast();
  const { data, loading, error, reload } = useAsync((s) => adminService.order(id, s), [id]);
  const [updated, setUpdated] = useState<Order | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [collectKey, setCollectKey] = useState(newKey);
  const [refundKey, setRefundKey] = useState(newKey);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [confirmCollect, setConfirmCollect] = useState(false);
  const [confirmRefund, setConfirmRefund] = useState(false);
  const o = updated ?? data;

  const move = async (status: OrderStatus) => {
    setBusy(true);
    try { setUpdated(await adminService.updateOrderStatus(id, status, note.trim() || undefined)); setNote(''); toast(status === 'cancelled' ? 'Order cancelled and stock returned' : `Order marked as ${status}`); }
    catch (e) { toast((e as Error).message, 'error'); setUpdated(null); reload(); } finally { setBusy(false); setConfirmCancel(false); }
  };

  const collect = async () => {
    if (!o) return;
    setBusy(true);
    try {
      setUpdated(await adminService.collectPayment(id, o.total, collectKey));
      setCollectKey(newKey());
      toast('Cash collection recorded');
    } catch (e) { toast((e as Error).message, 'error'); setUpdated(null); reload(); }
    finally { setBusy(false); setConfirmCollect(false); }
  };

  const refund = async () => {
    const amount = parseAmount(refundAmount);
    if (!o || amount === null) return;
    setBusy(true);
    try {
      setUpdated(await adminService.refundPayment(id, amount, refundReason.trim(), refundKey));
      setRefundKey(newKey()); setRefundAmount(''); setRefundReason('');
      toast('Refund recorded');
    } catch (e) { toast((e as Error).message, 'error'); setUpdated(null); reload(); }
    finally { setBusy(false); setConfirmRefund(false); }
  };

  if (loading) return <div className="space-y-4">{[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse bg-white" />)}</div>;
  if (error) return error instanceof ApiClientError && error.status === 404
    ? <p className="py-20 text-center text-neutral-500">Order not found. <Link to="/admin/orders" className="font-semibold text-brand underline">Back to orders</Link></p>
    : <ErrorState error={error} onRetry={reload} title="We could not load this order" />;
  if (!o) return null;
  const forward = (o.nextStatuses ?? []).filter((s) => s !== 'cancelled');
  const canCancel = (o.nextStatuses ?? []).includes('cancelled');

  // Payment actions are offered only where the server would accept them.
  const isCod = o.paymentMethod === 'cod';
  const canCollect = isCod && o.status === 'delivered' && (o.paymentState === 'unpaid' || o.paymentState === 'legacy_unverified');
  const refundable = o.refundableAmount ?? 0;
  const canRefund = isCod && o.status === 'delivered' && (o.paymentState === 'collected' || o.paymentState === 'partially_refunded') && refundable > 0;
  const parsedRefund = parseAmount(refundAmount);
  const refundError = refundAmount === '' ? null
    : parsedRefund === null ? 'Enter an amount with at most 2 decimals.'
    : parsedRefund > refundable ? `At most ${formatPrice(refundable)} can be refunded.`
    : null;
  const canSubmitRefund = canRefund && parsedRefund !== null && refundError === null && refundReason.trim().length >= 3 && !busy;

  return (
    <div className="max-w-5xl space-y-5">
      <div>
        <Link to="/admin/orders" className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-neutral-600 hover:text-brand"><ArrowLeft size={16} /> Orders</Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="font-display text-5xl font-extrabold tracking-wide">{o.orderNumber}</h1><p className="text-sm text-neutral-500">Placed {when(o.createdAt)} &middot; {o.isGuest ? 'Guest checkout' : 'Customer account'}</p></div>
          <StatusBadge status={o.status} />
        </div>
      </div>

      <section className="bg-white p-5"><OrderProgress status={o.status} /></section>

      {(forward.length > 0 || canCancel) && (
        <Panel title="Update status">
          <label htmlFor="note" className="mb-1.5 block text-sm font-semibold">Internal note (optional, shown in the history)</label>
          <input id="note" className="input mb-4 max-w-xl" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Courier: Aramex, tracking 123" />
          <div className="flex flex-wrap gap-3">
            {forward.map((s) => <button key={s} className="btn btn-primary !px-6 !py-3" disabled={busy} onClick={() => move(s)}>Mark as {s}</button>)}
            {canCancel && <button className="btn btn-outline !px-6 !py-3 hover:!border-red-600 hover:!bg-red-600" disabled={busy} onClick={() => setConfirmCancel(true)}>Cancel order</button>}
          </div>
          <p className="mt-3 text-xs text-neutral-500">Marking an order as delivered does not record payment. Cash is recorded separately in the Payment panel.</p>
        </Panel>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Customer">
          <p className="font-semibold">{o.customer?.fullName}</p>
          <p className="text-sm text-neutral-600">{o.customer?.email}<br />{o.customer?.phone}</p>
        </Panel>
        <Panel title="Shipping address">
          <p className="text-sm text-neutral-700">{o.shippingAddress?.address}<br />{o.shippingAddress?.city}</p>
          {o.shippingAddress?.notes && <p className="mt-2 bg-neutral-100 p-3 text-sm"><strong>Customer note:</strong> {o.shippingAddress.notes}</p>}
        </Panel>
      </div>

      <Panel title="Items">
        <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
          {o.items.map((i, idx) => (
            <li key={idx} className="flex gap-4 py-3">
              <div className="h-20 w-16 shrink-0 overflow-hidden bg-neutral-100"><Img {...productImage(i.slug, i.image)} alt={i.name} className="h-full w-full object-cover" /></div>
              <div className="min-w-0 flex-1 text-sm"><p className="font-semibold">{i.name}</p><p className="text-neutral-500">{variantLabel(i)}</p><p className="text-neutral-500">{i.quantity} &times; {formatPrice(i.unitPrice)}</p></div>
              <p className="font-bold">{formatPrice(i.lineTotal)}</p>
            </li>
          ))}
        </ul>
        <dl className="ml-auto mt-4 max-w-xs space-y-2 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatPrice(o.subtotal)}</dd></div>
          {o.discount > 0 && <div className="flex justify-between text-green-700"><dt>Discount{o.couponCode ? ` (${o.couponCode})` : ''}</dt><dd>-{formatPrice(o.discount)}</dd></div>}
          <div className="flex justify-between"><dt>Shipping</dt><dd>{o.shippingCost === 0 ? 'Free' : formatPrice(o.shippingCost)}</dd></div>
          <div className="flex justify-between border-t border-neutral-300 pt-3 text-lg font-bold"><dt>Total</dt><dd>{formatPrice(o.total)}</dd></div>
        </dl>
      </Panel>

      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Payment">
          <p className="font-semibold">{isCod ? 'Cash on Delivery' : o.paymentMethod}</p>
          <p className="mt-2"><span className={`inline-block px-2.5 py-1 text-xs font-bold uppercase tracking-wide ${PAYMENT_TONE[o.paymentState]}`}>{PAYMENT_LABEL[o.paymentState]}</span></p>
          <dl className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between"><dt>Total due</dt><dd>{formatPrice(o.total)}</dd></div>
            <div className="flex justify-between"><dt>Collected</dt><dd>{formatPrice(o.amountCollected ?? 0)}</dd></div>
            <div className="flex justify-between"><dt>Refunded</dt><dd>{formatPrice(o.amountRefunded ?? 0)}</dd></div>
            <div className="flex justify-between border-t border-neutral-200 pt-2 font-semibold"><dt>Refundable remaining</dt><dd>{formatPrice(refundable)}</dd></div>
          </dl>
          {o.paymentState === 'legacy_unverified' && (
            <p className="mt-3 bg-amber-50 p-3 text-xs text-amber-900">This order was marked paid automatically by an earlier version of the store. No cash was recorded for it. Verify it only after confirming the cash was received.</p>
          )}
          {o.status === 'cancelled' && <p className={`mt-3 text-xs font-semibold ${o.stockRestoredAt ? 'text-green-700' : 'text-red-600'}`}>{o.stockRestoredAt ? 'Stock returned to inventory.' : 'Stock was NOT fully returned. Please check the inventory.'}</p>}
          {o.confirmationEmail && <p className="mt-3 text-xs text-neutral-500">{EMAIL_NOTE[o.confirmationEmail as keyof typeof EMAIL_NOTE]}</p>}

          {canCollect && (
            <div className="mt-5 border-t border-neutral-200 pt-4">
              <p className="mb-3 text-sm">Record the cash received from the customer: <strong>{formatPrice(o.total)}</strong>.</p>
              <button className="btn btn-primary !px-6 !py-3" disabled={busy} onClick={() => setConfirmCollect(true)}>{o.paymentState === 'legacy_unverified' ? 'Verify cash received' : 'Record cash collected'}</button>
            </div>
          )}

          {canRefund && (
            <div className="mt-5 border-t border-neutral-200 pt-4">
              <p className="mb-3 text-sm font-semibold">Record a refund</p>
              <label htmlFor="refund-amount" className="mb-1 block text-xs font-semibold text-neutral-600">Amount (max {formatPrice(refundable)})</label>
              <input id="refund-amount" inputMode="decimal" className="input mb-1 max-w-xs" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} placeholder="0.00" />
              {refundError && <p className="mb-2 text-xs text-red-600">{refundError}</p>}
              <label htmlFor="refund-reason" className="mb-1 mt-2 block text-xs font-semibold text-neutral-600">Reason (required)</label>
              <input id="refund-reason" className="input mb-3" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} maxLength={300} placeholder="e.g. Customer returned item, damaged on arrival" />
              <button className="btn btn-outline !px-6 !py-3" disabled={!canSubmitRefund} onClick={() => setConfirmRefund(true)}>Record refund</button>
            </div>
          )}
        </Panel>

        <Panel title="Payment history">
          {(o.paymentHistory ?? []).length === 0
            ? <p className="text-sm text-neutral-500">No payments or refunds recorded yet.</p>
            : (
              <ol className="space-y-3 border-l-2 border-neutral-200 pl-5">
                {[...o.paymentHistory].reverse().map((e) => (
                  <li key={e.id} className="relative">
                    <span className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full bg-brand" aria-hidden="true" />
                    <p className="text-sm font-semibold">{e.kind === 'collection' ? 'Cash collected' : 'Refund'}: {formatPrice(e.amount)}{e.legacyVerification && <span className="ml-2 text-xs font-normal text-amber-700">(verified legacy order)</span>}</p>
                    <p className="text-xs text-neutral-500">{when(e.at)}{e.by && <> &middot; by {e.by}</>}</p>
                    {e.reason && <p className="text-sm text-neutral-600">Reason: {e.reason}</p>}
                  </li>
                ))}
              </ol>
            )}
        </Panel>
      </div>

      <Panel title="History">
        <ol className="space-y-3 border-l-2 border-neutral-200 pl-5">
          {[...o.statusHistory].reverse().map((h, i) => (
            <li key={i} className="relative">
              <span className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full bg-brand" aria-hidden="true" />
              <p className="text-sm font-semibold capitalize">{h.status}{h.by && <span className="ml-2 font-normal text-neutral-500">by {h.by}</span>}</p>
              <p className="text-xs text-neutral-500">{when(h.at)}</p>
              {h.note && <p className="text-sm text-neutral-600">{h.note}</p>}
            </li>
          ))}
        </ol>
      </Panel>
      <ConfirmDialog open={confirmCancel} title="Cancel this order?" message="The customer's items go back into stock and any coupon use is given back. This cannot be undone." confirmLabel="Cancel order" busy={busy} onConfirm={() => move('cancelled')} onCancel={() => setConfirmCancel(false)} />
      <ConfirmDialog open={confirmCollect} title={o.paymentState === 'legacy_unverified' ? 'Verify cash received?' : 'Record cash collected?'} message={`Confirm that ${formatPrice(o.total)} in cash was received for this order. This entry is permanent and recorded under your name.`} confirmLabel="Record cash" busy={busy} onConfirm={collect} onCancel={() => setConfirmCollect(false)} />
      <ConfirmDialog open={confirmRefund} title="Record this refund?" message={`Refund ${parsedRefund !== null ? formatPrice(parsedRefund) : ''} for: "${refundReason.trim()}". The refund is permanent and recorded under your name.`} confirmLabel="Record refund" busy={busy} onConfirm={refund} onCancel={() => setConfirmRefund(false)} />
    </div>
  );
}
