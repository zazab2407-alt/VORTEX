import type { CartItem, QuoteLine } from '../types';

/** Most units one cart line may hold. Matches the server's per-line order limit (99), so it adds no purchase rule. The real stock is never shown. */
export const CART_LINE_LIMIT = 99;

// The arithmetic of a cart's lines. Pure functions (no React, DOM or storage) so the plain Node test runner can import this file.
// CartContext applies these to the state of ONE scope (guest or one account); nothing here knows about accounts.

/** One line per product + size + colour. A colourless line uses an empty colour part (old and new carts of colour-less products match). */
export const lineKey = (productId: string, size: string, color: string | null): string => `${productId}|${size}|${color ?? ''}`;

export const cartCount = (lines: CartItem[]): number => lines.reduce((s, i) => s + i.quantity, 0);
/** Quick local estimate for the drawer. Real prices, discounts and totals always come from the server quote. */
export const cartSubtotal = (lines: CartItem[]): number => Math.round(lines.reduce((s, i) => s + i.unitPrice * i.quantity, 0) * 100) / 100;

export interface AddResult { ok: boolean; message: string; lines: CartItem[] }

/** Adds a product line, or increases the existing line for that variant. Refuses when the line would exceed its quantity limit (never reveals the stock). */
export function addLine(lines: CartItem[], item: Omit<CartItem, 'key'>): AddResult {
  const key = lineKey(item.productId, item.size, item.color);
  const existing = lines.find((i) => i.key === key);
  const current = existing?.quantity ?? 0;
  if (item.maxStock <= 0) return { ok: false, message: 'This variant is out of stock', lines };
  if (current + item.quantity > item.maxStock) {
    return { ok: false, message: current ? 'You already have the most of this item allowed in your cart' : 'You cannot add more of this item', lines };
  }
  const next = existing
    ? lines.map((i) => (i.key === key ? { ...i, quantity: i.quantity + item.quantity, maxStock: item.maxStock } : i))
    : [...lines, { ...item, key }];
  return { ok: true, message: 'Added to cart', lines: next };
}

/** Sets a quantity between 1 and the line's stock limit (at least 1). Unknown keys change nothing. */
export const setLineQuantity = (lines: CartItem[], key: string, qty: number): CartItem[] =>
  lines.map((i) => (i.key === key ? { ...i, quantity: Math.max(1, Math.min(qty, Math.max(1, i.maxStock))) } : i));

export const removeLine = (lines: CartItem[], key: string): CartItem[] => lines.filter((i) => i.key !== key);

/** Switches a line to another size/colour; merges with an existing line for that variant (quantities add, within the stock limit). */
export function changeLineVariant(lines: CartItem[], key: string, size: string, color: string | null, maxStock: number): CartItem[] {
  const line = lines.find((i) => i.key === key);
  if (!line) return lines;
  const newKey = lineKey(line.productId, size, color);
  if (newKey === key) return lines;
  const other = lines.find((i) => i.key === newKey);
  const cap = Math.max(1, maxStock);
  if (other) return lines.filter((i) => i.key !== key).map((i) => (i.key === newKey ? { ...i, quantity: Math.min(i.quantity + line.quantity, cap), maxStock } : i));
  return lines.map((i) => (i.key === key ? { ...i, key: newKey, size, color, maxStock, quantity: Math.min(i.quantity, cap) } : i));
}

export interface QuoteApplied { lines: CartItem[]; trimmed: string[]; changed: boolean }

/** Applies what the server says: current price, quantity limit, name and image, and trims quantities above that limit.
 * The browser never sees the real stock; an out-of-stock or unsaleable line keeps its quantity and the quote shows the reason. */
export function applyQuote(lines: CartItem[], quoteLines: QuoteLine[]): QuoteApplied {
  const byKey = new Map(quoteLines.map((q) => [lineKey(q.productId, q.size, q.color), q]));
  const trimmed: string[] = [];
  let changed = false;
  const next = lines.map((i) => {
    const q = byKey.get(i.key);
    if (!q || q.status === 'unavailable') return i;
    const limit = q.maxQuantity;
    const quantity = limit > 0 && i.quantity > limit ? limit : i.quantity;
    const upd = { ...i, maxStock: limit, unitPrice: q.unitPrice ?? i.unitPrice, image: q.image ?? i.image, name: q.name, quantity };
    if (quantity !== i.quantity) trimmed.push(i.name);
    if (upd.maxStock !== i.maxStock || upd.unitPrice !== i.unitPrice || upd.quantity !== i.quantity || upd.image !== i.image || upd.name !== i.name) changed = true;
    return upd;
  });
  return { lines: changed ? next : lines, trimmed, changed };
}
