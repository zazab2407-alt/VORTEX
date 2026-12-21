import mongoose from 'mongoose';
import { Order } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { round2 } from '../utils/money.js';

/*
 * Admin-only COD collection and refunds. Every financial change is ONE conditional update on the order document, which
 * MongoDB applies atomically, so no transaction is needed (works on standalone servers too). Each change appends an
 * immutable ledger entry. Re-sending the same idempotency key returns the original record instead of creating another.
 */

const isSameAmount = (a, b) => round2(a) === round2(b);

/** Explains why an order is not eligible. Used only to build a clear error after a failed conditional update. */
function ineligibleError(order, kind) {
  if (!order) return ApiError.notFound('Order not found');
  if (order.paymentMethod !== 'cod') return ApiError.conflict('Only Cash on Delivery orders have payments recorded here.');
  if (order.status !== 'delivered') {
    return ApiError.conflict(`Cash can only be recorded after the order is delivered. This order is ${order.status}.`);
  }
  if (kind === 'collection') {
    return ApiError.conflict('Cash for this order has already been recorded. Refresh the page to see the current payment state.');
  }
  return ApiError.conflict('Nothing has been collected for this order, so there is nothing to refund.');
}

/** Admin records that the full payable total was collected in cash. Duplicate and concurrent requests cannot both succeed. */
export async function recordCollection(orderId, { amount, idempotencyKey, by }) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw ApiError.notFound('Order not found');

  const sameKey = (order.paymentLedger ?? []).find((e) => e.idempotencyKey === idempotencyKey);
  if (sameKey) {
    if (sameKey.kind !== 'collection' || !isSameAmount(sameKey.amount, amount)) {
      throw ApiError.conflict('This submission key was already used for a different payment. Refresh the page and try again.');
    }
    return { order, duplicate: true };
  }

  if (order.paymentMethod !== 'cod' || order.status !== 'delivered') throw ineligibleError(order, 'collection');
  if (!isSameAmount(amount, order.total)) {
    throw ApiError.badRequest(`The collected amount must equal the order total (${round2(order.total).toFixed(2)}).`, [{ field: 'amount', message: 'Amount must equal the order total' }]);
  }

  const entry = { _id: new mongoose.Types.ObjectId(), kind: 'collection', amount: round2(amount), at: new Date(), by, idempotencyKey, legacyVerification: order.paymentStatus === 'paid' };
  const updated = await Order.findOneAndUpdate(
    {
      _id: orderId, status: 'delivered', paymentMethod: 'cod', total: order.total,
      // no collection on the order yet. Legacy auto-paid orders have no ledger entry, so an admin may verify them exactly once.
      'paymentLedger.kind': { $ne: 'collection' },
      $or: [{ amountCollected: { $exists: false } }, { amountCollected: 0 }],
    },
    { $set: { amountCollected: round2(amount), paymentStatus: 'paid' }, $push: { paymentLedger: entry } },
    { returnDocument: 'after' }
  );
  if (updated) return { order: updated.toObject(), duplicate: false };

  // Lost the race: a parallel request with the same key may have just won.
  const current = await Order.findById(orderId).lean();
  const winner = (current?.paymentLedger ?? []).find((e) => e.idempotencyKey === idempotencyKey);
  if (winner) return { order: current, duplicate: true };
  throw ineligibleError(current, 'collection');
}

/**
 * Admin refunds part or all of the collected cash. "already refunded + this amount <= collected" is checked inside the same
 * atomic update, so two concurrent refunds can never together exceed what was collected.
 */
export async function recordRefund(orderId, { amount, reason, idempotencyKey, by }) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw ApiError.notFound('Order not found');

  const sameKey = (order.paymentLedger ?? []).find((e) => e.idempotencyKey === idempotencyKey);
  if (sameKey) {
    if (sameKey.kind !== 'refund' || !isSameAmount(sameKey.amount, amount) || sameKey.reason !== reason) {
      throw ApiError.conflict('This submission key was already used for a different refund. Refresh the page and try again.');
    }
    return { order, duplicate: true };
  }

  const collected = round2(order.amountCollected ?? 0);
  if (order.paymentMethod !== 'cod' || order.status !== 'delivered' || collected <= 0) throw ineligibleError(order, 'refund');
  const remaining = round2(collected - round2(order.amountRefunded ?? 0));
  if (round2(amount) > remaining) {
    throw ApiError.badRequest(`The refund is more than the remaining refundable amount (${remaining.toFixed(2)}).`, [{ field: 'amount', message: `At most ${remaining.toFixed(2)} can be refunded` }]);
  }

  const amt = round2(amount);
  const entry = { _id: new mongoose.Types.ObjectId(), kind: 'refund', amount: amt, at: new Date(), by, reason, idempotencyKey };
  const sumRefunded = { $round: [{ $add: [{ $ifNull: ['$amountRefunded', 0] }, amt] }, 2] };
  const updated = await Order.findOneAndUpdate(
    {
      _id: orderId, status: 'delivered', paymentMethod: 'cod',
      amountCollected: { $gt: 0 },
      'paymentLedger.idempotencyKey': { $ne: idempotencyKey },
      $expr: { $lte: [sumRefunded, { $round: [{ $ifNull: ['$amountCollected', 0] }, 2] }] },
    },
    [
      { $set: { amountRefunded: sumRefunded } },
      { $set: { paymentStatus: { $cond: [{ $gte: [{ $round: ['$amountRefunded', 2] }, { $round: ['$amountCollected', 2] }] }, 'refunded', 'paid'] } } },
      { $set: { paymentLedger: { $concatArrays: [{ $ifNull: ['$paymentLedger', []] }, { $literal: [entry] }] } } },
    ],
    // updatePipeline: Mongoose 9 refuses pipeline updates unless asked. This is the refund's ONE atomic write: the sum, the status and the
    // ledger append change together. Every value is a computed number or a $literal, never request text used as an expression.
    { returnDocument: 'after', updatePipeline: true }
  );
  if (updated) return { order: updated.toObject(), duplicate: false };

  // Lost the race: a parallel request with the same key may have just won, or the remaining balance changed.
  const current = await Order.findById(orderId).lean();
  const winner = (current?.paymentLedger ?? []).find((e) => e.idempotencyKey === idempotencyKey);
  if (winner) return { order: current, duplicate: true };
  if (current && current.status === 'delivered' && (current.amountCollected ?? 0) > 0) {
    const left = round2((current.amountCollected ?? 0) - (current.amountRefunded ?? 0));
    throw ApiError.conflict(`The refundable balance changed while you were working. ${left.toFixed(2)} is now refundable.`);
  }
  throw ineligibleError(current, 'refund');
}
