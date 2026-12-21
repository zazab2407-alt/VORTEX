import mongoose from 'mongoose';
import { generateOrderNumber } from '../utils/orderNumber.js';
import { round2 } from '../utils/money.js';

export const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'];
export const PAYMENT_METHODS = ['cod', 'online'];
export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];
/** What the money actually is, derived from the ledger (never stored and never trusted from a client). */
export const PAYMENT_STATES = ['unpaid', 'collected', 'partially_refunded', 'refunded', 'legacy_unverified'];
export const LEDGER_KINDS = ['collection', 'refund'];

/** The only forward path an order can take. Cancelling is handled separately (see the lists below). */
export const ORDER_FLOW = { pending: 'confirmed', confirmed: 'processing', processing: 'shipped', shipped: 'delivered' };
/** Customers can cancel until we start processing; admins until the parcel is shipped. */
export const CUSTOMER_CANCELLABLE = ['pending', 'confirmed'];
export const ADMIN_CANCELLABLE = ['pending', 'confirmed', 'processing'];
/** Statuses an admin may move an order to from `status`. */
export const nextStatuses = (status) => [ORDER_FLOW[status], ADMIN_CANCELLABLE.includes(status) ? 'cancelled' : null].filter(Boolean);

/** Snapshot of what was bought, so later price or name changes never rewrite order history. */
const itemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    slug: { type: String },
    // The picture the shopper saw when ordering, kept as an immutable copy ("/uploads/products/<hash>.webp", see snapshotCatalogPhoto) or the
    // admin's own upload. Orders from before this existed hold the catalogue address (or nothing): those still render through the slug rules.
    image: { type: String },
    // Only when `image` is a copy of an approved catalogue photo: where that photo came from. Never shown; it keeps the photo-credit line of a
    // CC BY photo working for the copy. Absent on uploads and on older orders.
    imageOrigin: { type: String },
    size: { type: String, required: true },
    color: { type: String, default: null, set: (v) => (v == null || v === '' ? null : v) }, // null = the product has no colour options
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: [1, 'Quantity must be at least 1'], validate: { validator: Number.isInteger, message: 'Quantity must be a whole number' } },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

/**
 * One append-only financial record. Entries are only ever pushed, never edited or removed: a mistake is corrected by a
 * new (compensating) refund entry that says why. Stored inside the order so every change is one atomic update.
 */
const ledgerSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: { values: LEDGER_KINDS, message: 'Invalid ledger entry' }, required: true },
    amount: { type: Number, required: true, min: 0.01 },
    at: { type: Date, required: true, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, maxlength: 300 },
    idempotencyKey: { type: String, required: true, maxlength: 64 },
    legacyVerification: { type: Boolean, default: false },
  },
  { _id: true }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, unique: true, default: () => generateOrderNumber() },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true }, // empty for guest checkout
    customer: {
      fullName: { type: String, required: [true, 'Full name is required'], trim: true, maxlength: 100 },
      email: { type: String, required: [true, 'Email is required'], lowercase: true, trim: true, match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'], index: true },
      phone: { type: String, required: [true, 'Phone number is required'], trim: true, maxlength: 30 },
    },
    shippingAddress: {
      address: { type: String, required: [true, 'Address is required'], trim: true, maxlength: 300 },
      city: { type: String, required: [true, 'City is required'], trim: true, maxlength: 80 },
      notes: { type: String, trim: true, maxlength: 500 },
    },
    items: { type: [itemSchema], validate: { validator: (v) => v.length >= 1, message: 'An order needs at least one item' } },
    subtotal: { type: Number, required: true, min: 0 },
    couponCode: { type: String, uppercase: true, trim: true },
    discount: { type: Number, default: 0, min: 0 },
    shippingCost: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, enum: { values: PAYMENT_METHODS, message: 'Invalid payment method' }, default: 'cod' },
    paymentStatus: { type: String, enum: { values: PAYMENT_STATUSES, message: 'Invalid payment status' }, default: 'pending' },
    status: { type: String, enum: { values: ORDER_STATUSES, message: 'Invalid order status' }, default: 'pending', index: true },
    statusHistory: {
      type: [new mongoose.Schema({ status: String, at: { type: Date, default: Date.now }, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, note: { type: String, maxlength: 300 } }, { _id: false })],
      default: [],
    },
    /** Client-generated key that makes "place order" safe to retry or double-click: the same key can only ever create one order. */
    idempotencyKey: { type: String, unique: true, sparse: true, select: false },
    couponRedeemed: { type: Boolean, default: false },
    /** Set once stock (and coupon use) was given back after a cancellation. A cancelled order without it needs attention. */
    stockRestoredAt: { type: Date },
    confirmationEmail: { type: String, enum: ['not_configured', 'sent', 'failed'] },
    /** Cash actually collected (COD). Changed only by the payment service, with a conditional update. */
    amountCollected: { type: Number, default: 0, min: 0 },
    /** Total refunded so far. Never greater than amountCollected. */
    amountRefunded: { type: Number, default: 0, min: 0 },
    paymentLedger: { type: [ledgerSchema], default: [] },
  },
  { timestamps: true }
);

orderSchema.index({ createdAt: -1 });
orderSchema.index({ user: 1, createdAt: -1 }); // customer order history, one page at a time

/** Integrity guard: totals must add up exactly, whoever built the order. */
orderSchema.pre('validate', async function checkTotals() {
  const lineSum = round2(this.items.reduce((s, i) => s + i.lineTotal, 0));
  for (const i of this.items) {
    if (round2(i.unitPrice * i.quantity) !== round2(i.lineTotal)) this.invalidate('items', `Line total is wrong for ${i.name}`);
  }
  if (lineSum !== round2(this.subtotal)) this.invalidate('subtotal', 'Subtotal does not match the order items');
  if (round2(this.subtotal - this.discount + this.shippingCost) !== round2(this.total)) this.invalidate('total', 'Total does not match subtotal, discount and shipping');
  if (this.discount > this.subtotal) this.invalidate('discount', 'Discount cannot exceed the subtotal');
});

orderSchema.pre('save', async function recordStatus() {
  if (this.isNew || this.isModified('status')) this.statusHistory.push({ status: this.status });
});

/**
 * Payment state derived from the ledger. Orders that were marked paid by the old automatic delivery rule have no collection
 * entry, so they are reported as `legacy_unverified` instead of being treated as collected.
 */
export function derivePaymentState(o) {
  const hasCollection = (o.paymentLedger ?? []).some((e) => e.kind === 'collection');
  if (!hasCollection) return o.paymentStatus === 'paid' ? 'legacy_unverified' : 'unpaid';
  const collected = round2(o.amountCollected ?? 0);
  const refunded = round2(o.amountRefunded ?? 0);
  if (refunded <= 0) return 'collected';
  return refunded >= collected ? 'refunded' : 'partially_refunded';
}

export default mongoose.model('Order', orderSchema);
