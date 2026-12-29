import { Coupon, Product } from '../models/index.js';
import { variantKey } from '../models/Product.js';
import { config } from '../config/env.js';
import { round2 } from '../utils/money.js';
import { hiddenCategoryIds } from './visibility.js';

/**
 * What EVERY refused coupon code is answered with: the same words whether the code does not exist or exists but cannot be used (switched off, expired,
 * used up, order below the minimum). A different answer for each would tell anyone trying codes which ones exist.
 * The real reason is kept for the operator: it sits on the coupon under REFUSAL_REASON (a Symbol key, which JSON.stringify skips, so it never reaches
 * the shopper) and is written to the server log by noteCouponRefusal.
 */
export const COUPON_REFUSED_MESSAGE = "This coupon code can't be applied to this order";
export const REFUSAL_REASON = Symbol('couponRefusalReason');

/**
 * Logs WHY a code was refused, for the operator only. Only codes that EXIST are logged, by their id and never by the text that was typed, so a guesser
 * can neither flood the log nor put text of their choosing into it. Returns what it recorded (null for an unknown code), so tests can check it.
 */
export function noteCouponRefusal(coupon) {
  const r = coupon?.[REFUSAL_REASON];
  if (!r?.couponId) return null;
  const entry = { coupon: r.couponId, reason: r.reason };
  if (config.env !== 'test') console.info('[coupon] refused', entry);
  return entry;
}

export const shippingFor = (amountAfterDiscount) =>
  amountAfterDiscount <= 0 || amountAfterDiscount >= config.shipping.freeThreshold ? 0 : config.shipping.flatRate;

/**
 * Most units one cart line may ask for: the SAME per-line limit the order endpoint already enforces (orderValidators: 1 to 99).
 * It is not a new purchase rule. The real stock is still checked on the server (quote status and order creation), and the
 * browser never receives the exact count.
 */
export const MAX_QUANTITY_PER_LINE = 99;

/** A line is identified by product + size + colour. A colourless line has colour null (absent in old carts is the same thing). */
const keyOf = (i) => `${i.productId}|${i.size}|${i.color ?? ''}`;
const sameColour = (a, b) => (a ?? null) === (b ?? null);

/**
 * The single source of truth for money. The browser only says WHAT it wants (product, size, colour, quantity, coupon code);
 * every price, discount, shipping cost and total is computed here from the database. Used by the cart and by checkout.
 */
export async function buildQuote({ items, couponCode }) {
  // The same variant listed twice is one line
  const merged = new Map();
  for (const raw of items) {
    const it = { ...raw, color: raw.color ?? null };
    const k = keyOf(it);
    merged.set(k, merged.has(k) ? { ...merged.get(k), quantity: merged.get(k).quantity + it.quantity } : it);
  }
  const wanted = [...merged.values()];
  const products = await Product.find({ _id: { $in: [...new Set(wanted.map((w) => w.productId))] } }).lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const hidden = new Set((await hiddenCategoryIds()).map(String)); // a hidden category takes its products off sale

  const lines = wanted.map((w) => {
    const p = byId.get(String(w.productId));
    const base = { productId: String(w.productId), size: w.size, color: w.color, quantity: w.quantity };
    // Public contract: the browser gets only whether a variant is in stock (inStock) and the per-line quantity limit (maxQuantity).
    // The exact stock number is never sent. Stock is still checked here, on the server, for every quote and order.
    if (!p || !p.isActive || hidden.has(String(p.category))) return { ...base, name: p?.name ?? 'Unavailable product', slug: p?.slug, image: p?.images?.[0], status: 'unavailable', inStock: false, maxQuantity: 0, message: 'This product is no longer available' };

    const variant = p.variants.find((v) => v.size === w.size && sameColour(v.color, w.color));
    const unitPrice = p.salePrice ?? p.price;
    const inStock = Object.fromEntries(p.variants.map((v) => [variantKey(v.size, v.color), v.stock > 0]));
    const stockLeft = variant?.stock ?? 0;
    const line = {
      ...base, name: p.name, slug: p.slug, image: p.images[0], unitPrice, originalPrice: p.salePrice != null ? p.price : undefined,
      lineTotal: round2(unitPrice * w.quantity), inStock: stockLeft > 0, maxQuantity: stockLeft > 0 ? MAX_QUANTITY_PER_LINE : 0,
      options: { sizes: p.sizes, colors: p.colors.map((c) => ({ name: c.name, hex: c.hex })), inStock },
    };
    if (!variant) return { ...line, lineTotal: 0, inStock: false, maxQuantity: 0, status: 'unavailable', message: 'This size and colour is not available' };
    if (stockLeft <= 0) return { ...line, status: 'out_of_stock', message: 'Out of stock' };
    if (w.quantity > stockLeft) return { ...line, status: 'insufficient', message: 'The quantity you chose is more than we have in stock. Please lower it.' };
    return { ...line, status: 'ok' };
  });


  const subtotal = round2(lines.filter((l) => l.status !== 'unavailable').reduce((s, l) => s + l.lineTotal, 0));

  let coupon = null; let discount = 0;
  const code = typeof couponCode === 'string' ? couponCode.trim().toUpperCase() : '';
  if (code) {
    const doc = await Coupon.findOne({ code });
    const reason = !doc ? 'unknown code' : doc.check(subtotal); // the real reason: for the operator only (see COUPON_REFUSED_MESSAGE)
    coupon = { code, valid: !reason, ...(reason && { error: COUPON_REFUSED_MESSAGE }) };
    if (reason) { coupon[REFUSAL_REASON] = { reason, couponId: doc ? String(doc._id) : null }; noteCouponRefusal(coupon); }
    else { discount = doc.discountFor(subtotal); coupon = { ...coupon, id: String(doc._id), type: doc.type, value: doc.value }; }
  }

  const afterDiscount = round2(subtotal - discount);
  const shipping = shippingFor(afterDiscount);
  return {
    lines, subtotal, discount, shipping, total: round2(afterDiscount + shipping), coupon,
    hasIssues: lines.some((l) => l.status !== 'ok'),
    freeShipping: { threshold: config.shipping.freeThreshold, remaining: shipping > 0 ? round2(config.shipping.freeThreshold - afterDiscount) : 0 },
  };
}
