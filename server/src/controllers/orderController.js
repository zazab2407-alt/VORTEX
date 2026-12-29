import { Order } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { serializeGuestOrder, serializeOrder, serializeOrderSummary } from '../utils/serializers.js';
import { pageMeta, parsePaging } from '../utils/productQuery.js';
import { cancelOrder, createOrder, queueOrderNotification } from '../services/orderService.js';
import { isEmailConfigured } from '../services/mailer.js';
import { publishOrderCreated } from '../services/adminEvents.js';

const NOT_FOUND = 'We could not find an order matching those details';

/** Places an order for a logged-in customer or a guest. Only whitelisted fields are read; prices are never accepted. */
export const create = asyncHandler(async (req, res) => {
  const { items, couponCode, customer, shippingAddress, idempotencyKey } = req.body;
  const input = {
    items: items.map(({ productId, size, color, quantity }) => ({ productId, size, color, quantity })),
    couponCode,
    customer: { fullName: customer.fullName, email: customer.email, phone: customer.phone },
    shippingAddress: { address: shippingAddress.address, city: shippingAddress.city, ...(shippingAddress.notes && { notes: shippingAddress.notes }) },
    idempotencyKey,
  };
  const { order, duplicate } = await createOrder(input, req.user);
  // The confirmation email is sent in the background: the order exists, so mail trouble must never delay or fail this response.
  //   emailStatus: 'queued' (being sent now) | 'sent' | 'failed' | 'not_configured' (the last three are what was recorded).
  // `emailSent` is kept for older clients and is true only when delivery is KNOWN to have succeeded (a repeated request).
  // A repeated request never sends again: it reports what was recorded.
  let emailStatus;
  if (duplicate) emailStatus = order.confirmationEmail ?? 'queued';
  else {
    emailStatus = isEmailConfigured() ? 'queued' : 'not_configured';
    queueOrderNotification(order);
    // The order is saved at this point. The admin dashboard is told now; a failure there is logged and never changes this response.
    publishOrderCreated(order);
  }
  res.status(duplicate ? 200 : 201).json({ success: true, data: { order: serializeOrder(order), emailSent: emailStatus === 'sent', emailStatus, duplicate } });
});

export const ORDERS_PER_PAGE = 10;

/**
 * The caller's own orders, newest first, one page at a time. A page past the end answers with the last page.
 * `limit` must be a whole number of 1 or more and is capped at MAX_LIMIT; anything else (missing, text, 0, negative, "") means the
 * orders default, ORDERS_PER_PAGE, the same number a request without a limit gets.
 */
export const mine = asyncHandler(async (req, res) => {
  const owned = { user: req.user._id }; // never anything from the request
  const wanted = Number.parseInt(req.query.limit, 10);
  const asked = parsePaging({ page: req.query.page, limit: Number.isInteger(wanted) && wanted >= 1 ? wanted : ORDERS_PER_PAGE });
  const total = await Order.countDocuments(owned);
  const page = Math.min(asked.page, Math.max(1, Math.ceil(total / asked.limit)));
  const paging = { page, limit: asked.limit, skip: (page - 1) * asked.limit };
  const orders = await Order.find(owned).sort({ createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit).lean();
  res.json({ success: true, data: orders.map(serializeOrderSummary), meta: pageMeta(paging, total) });
});

const findOwn = async (req) => {
  const order = await Order.findOne({ orderNumber: req.params.orderNumber, user: req.user._id });
  if (!order) throw ApiError.notFound('Order not found'); // someone else's order looks exactly like a missing one
  return order;
};

export const getMine = asyncHandler(async (req, res) => res.json({ success: true, data: serializeOrder(await findOwn(req)) }));

export const cancelMine = asyncHandler(async (req, res) => {
  const order = await findOwn(req);
  res.json({ success: true, data: serializeOrder(await cancelOrder(order._id, { by: req.user._id })) });
});

/** Guest tracking: the order number AND the email used at checkout must both match, and only genuine guest orders (no account) qualify.
 *  Registered customers' orders need sign-in on the account routes; knowing their number and email is never enough. Failures are all the same generic 404. */
const findByLookup = async ({ orderNumber, email }) => {
  const order = await Order.findOne({ orderNumber, user: null, 'customer.email': email.trim().toLowerCase() });
  if (!order) throw ApiError.notFound(NOT_FOUND);
  return order;
};
export const lookup = asyncHandler(async (req, res) => res.json({ success: true, data: serializeGuestOrder(await findByLookup(req.body)) }));
export const cancelLookup = asyncHandler(async (req, res) => {
  const order = await findByLookup(req.body);
  res.json({ success: true, data: serializeGuestOrder(await cancelOrder(order._id)) });
});
