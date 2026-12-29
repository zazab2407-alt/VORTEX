import { CheckoutAttempt, Category, Coupon, Order, Product } from '../models/index.js';
import { ADMIN_CANCELLABLE, CUSTOMER_CANCELLABLE, ORDER_FLOW } from '../models/Order.js';
import ApiError from '../utils/ApiError.js';
import { runInTransaction } from '../utils/transaction.js';
import { buildQuote } from './pricing.js';
import { claimUploads, orderLineImage } from './imageService.js';
import { enqueueOrderConfirmation, pump, settleOutboxPumps } from './emailOutbox.js';
import { SHUTDOWN_DRAIN_MS } from '../lifecycle/shutdown.js';
import { isEmailConfigured } from './mailer.js';
import { ADMIN_SHOPPING_MESSAGE, isAdminShopper } from '../utils/shopperRules.js';

const unavailable = (line) => ({ field: 'items', message: `${line.name} (${line.size} / ${line.color}): ${line.message ?? 'not available'}`, productId: line.productId });

/** Only used without a transaction (standalone MongoDB): hands back what was taken so far. */
async function rollback(reserved, couponId) {
  for (const l of reserved) await Product.releaseStock(l.productId, l.size, l.color, l.quantity);
  if (couponId) await Coupon.unredeem(couponId);
}

/** Why a reservation was refused, so the shopper hears the true reason. Only runs on the failure path. */
async function refusalReason(line, session) {
  const p = await Product.findById(line.productId).select('isActive deletedAt categoryHidden').session(session ?? null).lean();
  // Same rule as reserveStock: a product is only for sale when its categoryHidden flag is exactly false
  return !p || p.deletedAt || !p.isActive || p.categoryHidden !== false ? 'gone' : 'stock';
}

// A submission key is replayed ONLY to its owner: the same signed-in account, or the same guest (no account) with the same e-mail.
// Knowing a key and an e-mail is not enough to read someone else's order.
const replay = (existing, email, user) => {
  const ownerId = existing.user ? String(existing.user) : null;
  const actorId = user?._id ? String(user._id) : null;
  if (ownerId !== actorId || existing.customer.email !== email.toLowerCase()) throw ApiError.conflict('This checkout was already submitted with different details. Refresh the page and try again.');
  return { order: existing, duplicate: true };
};

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Timing of the idempotency claim. `staleMs` must be comfortably longer than a normal checkout (a few hundred ms) and
 * shorter than a customer's patience. Exported as an object so the tests can shrink it.
 */
export const claimTiming = { staleMs: 30_000, pollMs: 100, waitMs: 10_000 };

const RETRYABLE = 'Your order is still being processed. Please wait a moment and check your orders before trying again.';

/**
 * Another request holds the claim for this key. Returns:
 *   { order }  the original finished: replay it;
 *   'takeover' the original crashed (claim stale, no order): THIS request now owns the claim and must place the order;
 *   'retry'    the claim was released (the original failed and let the customer retry): claim it again.
 * Throws a retryable 409 if the original is still working when the wait runs out.
 */
async function awaitClaimedOrder(key, email, user) {
  const deadline = Date.now() + claimTiming.waitMs;
  for (;;) {
    // Look for the order itself, not only the claim: the original may have saved the order and died before recording it on the claim.
    const order = await Order.findOne({ idempotencyKey: key }).select('+idempotencyKey');
    if (order) return { order: replay(order, email, user) };
    const attempt = await CheckoutAttempt.findOne({ key });
    if (!attempt) return 'retry';
    if (attempt.orderId) {
      const done = await Order.findById(attempt.orderId);
      if (done) return { order: replay(done, email, user) };
    }
    if (!attempt.orderId && Date.now() - new Date(attempt.claimedAt ?? attempt.createdAt).getTime() > claimTiming.staleMs) {
      // Compare-and-swap on the exact claimedAt we saw: of any number of racing requests exactly ONE matches and wins.
      const won = await CheckoutAttempt.findOneAndUpdate({ key, orderId: null, claimedAt: attempt.claimedAt }, { claimedAt: new Date() });
      if (won) return 'takeover';
    }
    if (Date.now() >= deadline) throw ApiError.conflict(RETRYABLE);
    await wait(claimTiming.pollMs);
  }
}

/**
 * Places an order exactly once per idempotency key. The key is claimed first, so a double click or a retry never competes
 * with the original request for stock and always gets the original order back. A claim whose owner crashed is taken over
 * after `claimTiming.staleMs` by exactly one request; the unique idempotencyKey on the order is the final guard, so even a
 * "crashed" owner that was merely slow can never produce a second order.
 */
export async function createOrder(input, user) {
  if (isAdminShopper(user)) throw ApiError.forbidden(ADMIN_SHOPPING_MESSAGE); // service-level guard: no route can bypass it
  const { idempotencyKey, customer } = input;
  let claimed = false;
  if (idempotencyKey) {
    for (let round = 0; !claimed; round++) {
      const existing = await Order.findOne({ idempotencyKey }).select('+idempotencyKey');
      if (existing) return replay(existing, customer.email, user);
      try { await CheckoutAttempt.create({ key: idempotencyKey, email: customer.email.toLowerCase() }); claimed = true; }
      catch (e) {
        if (e.code !== 11000) throw e;
        const outcome = await awaitClaimedOrder(idempotencyKey, customer.email, user);
        if (outcome.order) return outcome.order;
        if (outcome === 'takeover') claimed = true;
        else if (round >= 3) throw ApiError.conflict(RETRYABLE); // 'retry' keeps losing the claim race: ask the customer to retry
      }
    }
  }
  try {
    const result = await placeOrder(input, user);
    if (claimed) await CheckoutAttempt.updateOne({ key: idempotencyKey }, { orderId: result.order._id });
    return result;
  } catch (err) {
    if (claimed) await CheckoutAttempt.deleteOne({ key: idempotencyKey, orderId: null }); // let the customer retry after fixing the problem
    throw err;
  }
}

/**
 * All prices come from the database. Stock, the coupon redemption and the order itself are written in ONE transaction when
 * MongoDB supports it (replica set / Atlas), so a crash can never leave stock taken without an order. On a standalone server
 * the same steps run with atomic conditional updates (two shoppers can never buy the same last unit) and are handed back
 * if anything later fails.
 */
async function placeOrder(input, user) {
  const { items, couponCode, customer, shippingAddress, idempotencyKey } = input;

  if (idempotencyKey) {
    const existing = await Order.findOne({ idempotencyKey }).select('+idempotencyKey');
    if (existing) return replay(existing, customer.email, user);
  }

  const quote = await buildQuote({ items, couponCode });
  const problems = quote.lines.filter((l) => l.status !== 'ok');
  if (problems.length) throw ApiError.conflict('Some items in your cart are no longer available in the quantity you chose. Please review your cart.', problems.map(unavailable));
  if (quote.coupon && !quote.coupon.valid) throw ApiError.badRequest(quote.coupon.error, [{ field: 'couponCode', message: quote.coupon.error }]);

  // The picture each line shows is fixed NOW, once (the transaction below may run several times). See orderLineImage.
  const pictures = await Promise.all(quote.lines.map((l) => orderLineImage(l)));

  const orderData = () => ({
    user: user?._id, customer, shippingAddress, paymentMethod: 'cod',
    items: quote.lines.map((l, n) => ({ product: l.productId, name: l.name, slug: l.slug, ...pictures[n], size: l.size, color: l.color, unitPrice: l.unitPrice, quantity: l.quantity, lineTotal: l.lineTotal })),
    subtotal: quote.subtotal, couponCode: quote.coupon?.code, discount: quote.discount, shippingCost: quote.shipping, total: quote.total,
    couponRedeemed: Boolean(quote.coupon), ...(idempotencyKey && { idempotencyKey }),
  });

  /** One attempt. `session` is null on standalone MongoDB; this function may run more than once inside a transaction (retries). */
  const write = async (session) => {
    const opts = session ? { session } : {};
    const reserved = [];
    let couponId = null;
    try {
      for (const l of quote.lines) {
        if (!(await Product.reserveStock(l.productId, l.size, l.color, l.quantity, opts))) {
          if ((await refusalReason(l, session)) === 'gone') {
            throw ApiError.conflict(`${l.name} (${l.size} / ${l.color}) is no longer available. Please review your cart.`, [{ field: 'items', message: `${l.name} (${l.size} / ${l.color}): no longer available`, productId: l.productId }]);
          }
          throw ApiError.conflict(`${l.name} (${l.size} / ${l.color}) just sold out or has less stock than you asked for. Please review your cart.`, [{ field: 'items', message: `${l.name} (${l.size} / ${l.color}): stock changed`, productId: l.productId }]);
        }
        reserved.push(l);
      }
      if (quote.coupon) {
        if (!(await Coupon.redeem(quote.coupon.id, { ...opts, code: quote.coupon.code }))) {
          // Bound to the quoted code: if the coupon was renamed after the quote, the redemption fails rather than recording
          // usage under a code that no longer exists.
          const now = await Coupon.findById(quote.coupon.id).select('code isActive expiresAt').session(session ?? null).lean();
          if (!now || now.code !== quote.coupon.code) throw ApiError.badRequest('This coupon code is no longer valid. Please review your cart.', [{ field: 'couponCode', message: 'This coupon code is no longer valid' }]);
          // Name the real reason: the redemption refuses for three different causes, and only one of them is a usage limit.
          if (!now.isActive) throw ApiError.badRequest('This coupon is no longer active. Please review your cart.', [{ field: 'couponCode', message: 'This coupon is no longer active' }]);
          if (now.expiresAt && now.expiresAt < new Date()) throw ApiError.badRequest('This coupon has expired. Please review your cart.', [{ field: 'couponCode', message: 'This coupon has expired' }]);
          throw ApiError.conflict('This coupon has just reached its usage limit.', [{ field: 'couponCode', message: 'This coupon has just reached its usage limit' }]);
        }
        couponId = quote.coupon.id;
      }
      const data = orderData();
      // Every picture the order shows is attached inside this transaction: a picture being removed refuses the order, and the stock
      // reservations above are undone with it (on standalone the catch below releases them).
      await claimUploads(session, data.items.map((i) => i.image), { requireFile: true });
      return { order: await new Order(data).save(opts), duplicate: false };
    } catch (err) {
      if (!session) await rollback(reserved, couponId); // with a transaction the database undoes every write itself
      throw err;
    }
  };

  for (let attempt = 0; ; attempt++) {
    try {
      return await runInTransaction(write);
    } catch (err) {
      if (err.code !== 11000) throw err;
      if (err.keyPattern?.idempotencyKey) { // a parallel request with the same key won (everything of ours is already undone): return its order
        return replay(await Order.findOne({ idempotencyKey }).select('+idempotencyKey'), customer.email, user);
      }
      if (attempt >= 4) throw err; // order-number collision: a fresh number is generated on the next attempt
    }
  }
}

/**
 * Queues the order's confirmation email in the DURABLE outbox (a database row, written before this returns) and starts a
 * send in the background. Checkout never waits for SMTP, and nothing here can fail the order: the order already exists.
 * A crash after this point cannot lose the email: the row is recovered by the worker after a restart.
 * Returns a promise for tests and shutdown only.
 */
const pendingNotifications = new Set();
const track = (task) => {
  const tracked = task.finally(() => { pendingNotifications.delete(tracked); });
  pendingNotifications.add(tracked);
  return tracked;
};
export function queueOrderNotification(order) {
  if (!isEmailConfigured()) {
    // Nothing to send with: record it honestly and queue nothing (no pending rows for a store that does not send email).
    return track(Order.updateOne({ _id: order._id }, { confirmationEmail: 'not_configured' })
      .catch((err) => console.error(`Order ${order.orderNumber}: could not record the email status (${err.name})`)));
  }
  return track(enqueueOrderConfirmation(order._id)
    .then(() => pump())
    .catch((err) => { console.error(`Order ${order.orderNumber}: could not queue the confirmation email (${err.name})`); }));
}
/** Resolves when every queued confirmation email has been attempted or is waiting for its next retry. Used by tests. */
export const settleNotifications = () => Promise.allSettled([...pendingNotifications]);
/**
 * For graceful shutdown: sends what is due right now, waiting for in-flight sends, but never longer than `maxMs`, so a mail
 * server that hangs cannot keep the process alive. Jobs that are not yet due stay in the database for the next start.
 * Resolves true when everything finished in time.
 */
export async function drainNotifications(maxMs = SHUTDOWN_DRAIN_MS) {
  let timer;
  const gaveUp = new Promise((resolve) => { timer = setTimeout(() => resolve(false), maxMs); });
  const finished = (async () => { await settleNotifications(); await settleOutboxPumps(); await pump(); await settleOutboxPumps(); await settleNotifications(); return true; })();
  try { return await Promise.race([finished, gaveUp]); } finally { clearTimeout(timer); }
}

/**
 * Cancels an order exactly once. The status flip is one atomic conditional update, so if two cancels race only one wins,
 * and only the winner gives the stock back. With a transaction (replica set / Atlas) the flip, the stock restoration, the
 * coupon refund and the `stockRestoredAt` stamp commit together or not at all, so stock is also restored exactly once
 * through a crash. Without one, a crash between the flip and the restore leaves `stockRestoredAt` empty so it can be found.
 */
export async function cancelOrder(orderId, { by, byAdmin = false, note } = {}) {
  const allowed = byAdmin ? ADMIN_CANCELLABLE : CUSTOMER_CANCELLABLE;
  const cancelled = await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    const order = await Order.findOneAndUpdate(
      { _id: orderId, status: { $in: allowed } },
      { $set: { status: 'cancelled' }, $push: { statusHistory: { status: 'cancelled', at: new Date(), ...(by && { by }), ...(note && { note }) } } },
      { returnDocument: 'after', ...opts }
    );
    if (!order) return null;
    // Every line's units go back, including lines of a product that was soft-deleted after the order (approved decision): the
    // product stays unsellable until it is restored, because reserveStock refuses deleted products. A cancellation happens once
    // (the status flip above is the only claim), so no line is restored twice. `stockRestoredAt` is stamped only when every line
    // really went back.
    let allRestored = true;
    for (const i of order.items) {
      if (!(await Product.releaseStock(i.product, i.size, i.color, i.quantity, opts))) allRestored = false;
    }
    if (order.couponRedeemed && order.couponCode) {
      const c = await Coupon.findOne({ code: order.couponCode }).select('_id').session(session ?? null);
      if (c) await Coupon.unredeem(c._id, opts);
    }
    return Order.findByIdAndUpdate(order._id, allRestored ? { stockRestoredAt: new Date() } : {}, { returnDocument: 'after', ...opts });
  });
  if (!cancelled) {
    const current = await Order.findById(orderId).select('status');
    if (!current) throw ApiError.notFound('Order not found');
    throw ApiError.conflict(current.status === 'cancelled' ? 'This order has already been cancelled.' : `This order can no longer be cancelled because it is ${current.status}.`);
  }
  return cancelled;
}

/** Admin status change along the allowed path only (pending > confirmed > processing > shipped > delivered). */
export async function changeStatus(orderId, to, { by, note } = {}) {
  if (to === 'cancelled') return cancelOrder(orderId, { by, byAdmin: true, note });
  const order = await Order.findById(orderId);
  if (!order) throw ApiError.notFound('Order not found');
  if (ORDER_FLOW[order.status] !== to) {
    const next = ORDER_FLOW[order.status];
    throw ApiError.conflict(next ? `An order that is ${order.status} can only move to ${next} (or be cancelled).` : `A ${order.status} order cannot change status.`);
  }
  // Fulfilment only. Delivery never touches payment: cash is recorded separately by an admin (see paymentService).
  const set = { status: to };
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, status: order.status },
    { $set: set, $push: { statusHistory: { status: to, at: new Date(), ...(by && { by }), ...(note && { note }) } } },
    { returnDocument: 'after' }
  );
  if (!updated) throw ApiError.conflict('This order was just changed by someone else. Refresh and try again.');
  return updated;
}
