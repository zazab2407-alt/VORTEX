/** Turns database documents into the exact JSON shape the storefront consumes. Accepts lean objects or documents. */
import { CUSTOMER_CANCELLABLE, derivePaymentState } from '../models/Order.js';
import { variantKey } from '../models/Product.js';
import { round2 } from './money.js';

const NEW_ARRIVAL_DAYS = 30;
/**
 * Public product JSON never reveals inventory. A shopper gets only `inStock`: one boolean per size/colour ("can I buy this now?").
 * The exact stock (`stock`, `totalStock`) and the `sold` counter (which tells competitors your sales volume) are included only for
 * admin responses. Stock is still checked on the server for every cart quote and order (see services/pricing.js, orderService.js).
 */
const plain = (d) => (d && typeof d.toObject === 'function' ? d.toObject() : d);

export function serializeProduct(doc, { reviews, admin = false } = {}) {
  const p = plain(doc);
  const variants = p.variants ?? [];
  const inStock = {};
  for (const v of variants) inStock[variantKey(v.size, v.color)] = v.stock > 0;
  const cat = p.category && typeof p.category === 'object' && 'name' in p.category ? p.category : null;
  const created = p.createdAt ? new Date(p.createdAt) : null;
  const out = {
    id: String(p._id),
    slug: p.slug,
    name: p.name,
    description: p.description,
    sizeGuide: p.sizeGuide ?? '',
    price: p.price,
    images: p.images,
    category: cat ? cat.name : undefined,
    categorySlug: cat ? cat.slug : undefined,
    // Never the text "undefined"/"null": a product without a readable category has an empty id, which no client treats as an id.
    categoryId: cat ? String(cat._id) : (p.category ? String(p.category) : ''),
    gender: p.gender,
    sizes: p.sizes,
    colors: p.colors.map((c) => ({ name: c.name, hex: c.hex })),
    inStock,
    rating: p.rating,
    reviewCount: p.reviewCount,
    ...(admin && {
      stock: Object.fromEntries(variants.map((v) => [variantKey(v.size, v.color), v.stock])),
      totalStock: variants.reduce((s, v) => s + v.stock, 0),
      sold: p.sold,
      revision: p.revision ?? 0,
    }),
    isNew: created ? Date.now() - created.getTime() < NEW_ARRIVAL_DAYS * 864e5 : false,
    isBestSeller: Boolean(p.isFeatured), // "featured" is the merchandising flag that powers Best Sellers
    isFeatured: Boolean(p.isFeatured),
    isActive: p.isActive !== false,
    createdAt: created ? created.toISOString() : undefined,
  };
  if (p.salePrice != null) out.salePrice = p.salePrice;
  if (reviews) out.reviews = reviews.map(serializeReview);
  return out;
}

export function serializeReview(doc) {
  const r = plain(doc);
  return { id: String(r._id), author: r.name, rating: r.rating, title: r.title ?? '', comment: r.comment, date: new Date(r.createdAt).toISOString() };
}

export function serializeCategory(doc, productCount) {
  const c = plain(doc);
  const out = { id: String(c._id), name: c.name, slug: c.slug, description: c.description ?? '', image: c.image ?? '', isActive: c.isActive !== false };
  if (productCount !== undefined) out.productCount = productCount;
  return out;
}

export function serializeUser(doc) {
  const u = plain(doc);
  return { id: String(u._id), name: u.name, email: u.email, role: u.role, phone: u.phone ?? '', address: u.address ?? '', city: u.city ?? '', createdAt: new Date(u.createdAt).toISOString() };
}

/**
 * What a GUEST may see while tracking an order with its number and email: status, what was bought and paid, totals and the public timeline.
 * No phone, no street address, no customer e-mail, no internal staff notes. The guest already has the email; nothing else is needed.
 */
export function serializeGuestOrder(doc) {
  const o = plain(doc);
  return {
    id: String(o._id),
    orderNumber: o.orderNumber,
    status: o.status,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    couponCode: o.couponCode ?? null,
    ...paymentView(o), // customer view: amounts, dates and paymentState only; no staff names or reasons
    createdAt: new Date(o.createdAt).toISOString(),
    canCancel: CUSTOMER_CANCELLABLE.includes(o.status),
    items: o.items.map((i) => ({ name: i.name, size: i.size, color: i.color, quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal, image: i.image, slug: i.slug })),
    subtotal: o.subtotal,
    discount: o.discount,
    shippingCost: o.shippingCost,
    total: o.total,
    statusHistory: (o.statusHistory ?? []).map((h) => ({ status: h.status, at: new Date(h.at).toISOString() })),
  };
}

export function serializeOrderSummary(doc) {
  const o = plain(doc);
  return {
    id: String(o._id), orderNumber: o.orderNumber, status: o.status, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus, paymentState: derivePaymentState(o),
    total: o.total, canCancel: CUSTOMER_CANCELLABLE.includes(o.status), itemCount: o.items.reduce((s, i) => s + i.quantity, 0), items: o.items.map((i) => ({ name: i.name, size: i.size, color: i.color, quantity: i.quantity })),
    createdAt: new Date(o.createdAt).toISOString(), customerName: o.customer?.fullName,
  };
}

/**
 * Payment view. Customers see amounts and dates only. Admins also see who recorded each entry and the reason.
 * Remaining refundable = collected - refunded (0 when nothing was collected).
 */
export function paymentView(o, { admin = false } = {}) {
  const collected = round2(o.amountCollected ?? 0);
  const refunded = round2(o.amountRefunded ?? 0);
  return {
    paymentState: derivePaymentState(o),
    amountCollected: collected,
    amountRefunded: refunded,
    refundableAmount: collected > 0 ? round2(collected - refunded) : 0,
    paymentHistory: (o.paymentLedger ?? []).map((e) => ({
      id: String(e._id), kind: e.kind, amount: round2(e.amount), at: new Date(e.at).toISOString(),
      ...(admin && {
        by: e.by === null ? 'Former admin' : (e.by?.name ?? String(e.by)), // populated but the admin account was deleted
        byId: e.by === null ? null : String(e.by?._id ?? e.by),
        ...(e.reason && { reason: e.reason }),
        legacyVerification: Boolean(e.legacyVerification),
      }),
    })),
  };
}

/**
 * Full order as the owner (or a guest with the order number + email) sees it. `admin` adds who changed each status and the
 * internal status NOTES ("called customer, no answer"): those are staff-only and are never part of a customer response.
 */
export function serializeOrder(doc, { admin = false } = {}) {
  const o = plain(doc);
  return {
    id: String(o._id), orderNumber: o.orderNumber, status: o.status, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus,
    ...paymentView(o, { admin }),
    customer: { fullName: o.customer.fullName, email: o.customer.email, phone: o.customer.phone },
    shippingAddress: { address: o.shippingAddress.address, city: o.shippingAddress.city, notes: o.shippingAddress.notes ?? '' },
    items: o.items.map((i) => ({ productId: String(i.product), name: i.name, slug: i.slug, image: i.image, size: i.size, color: i.color, unitPrice: i.unitPrice, quantity: i.quantity, lineTotal: i.lineTotal })),
    subtotal: o.subtotal, couponCode: o.couponCode ?? null, discount: o.discount, shippingCost: o.shippingCost, total: o.total,
    createdAt: new Date(o.createdAt).toISOString(),
    statusHistory: (o.statusHistory ?? []).map((h) => ({ status: h.status, at: new Date(h.at).toISOString(), ...(admin && h.note && { note: h.note }), ...(admin && h.by && { by: typeof h.by === 'object' && h.by.name ? h.by.name : String(h.by) }) })),
    canCancel: CUSTOMER_CANCELLABLE.includes(o.status),
    ...(admin && { userId: o.user ? String(o.user) : null, isGuest: !o.user, confirmationEmail: o.confirmationEmail ?? null, stockRestoredAt: o.stockRestoredAt ?? null }),
  };
}
