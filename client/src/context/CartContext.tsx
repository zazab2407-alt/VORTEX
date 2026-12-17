import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CartItem, QuoteLine } from '../types';
import { isValidId } from '../services/api';
import { lastOrder } from '../services/shop';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { sanitizeCartItems, sanitizeCoupon } from '../utils/storageShape';
import { absorbGuestCart, cartKeyFor, couponKeyFor, scopeFor } from '../utils/cartScope';
import { addLine, applyQuote, cartCount, cartSubtotal, changeLineVariant, removeLine, setLineQuantity } from '../utils/cartLines';
import { useAuth } from './AuthContext';

interface CartCtx {
  /** Who this cart belongs to: "guest" or "user:<id>". Anything asynchronous that finishes later must compare it before acting. */
  scope: string;
  items: CartItem[];
  count: number;
  /** Quick local estimate for the drawer. Real prices, discounts and totals always come from the server (useCartQuote). */
  subtotal: number;
  couponCode: string | null;
  isOpen: boolean;
  openCart: () => void;
  closeCart: () => void;
  addItem: (item: Omit<CartItem, 'key'>) => { ok: boolean; message: string };
  setQuantity: (key: string, qty: number) => void;
  /** Switch a line to another size/colour; merges with an existing line for that variant. */
  changeVariant: (key: string, size: string, color: string | null, maxStock: number) => void;
  removeItem: (key: string) => void;
  clear: () => void;
  setCoupon: (code: string | null) => void;
  /** Applies what the server says: current price, stock limit, and trims quantities that exceed stock. Returns names that were trimmed. */
  syncFromQuote: (lines: QuoteLine[]) => string[];
}
const Ctx = createContext<CartCtx | null>(null);

function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; } // storage can be blocked entirely
}

/**
 * Holds the cart of one scope (a signed-in account, or the guest). It is re-mounted whenever the scope changes, see
 * CartScopedProvider, so state from one account can never leak into another and in-flight requests are cancelled.
 */
function CartProvider({ children, scope }: { children: ReactNode; scope: string }) {
  // Once per mount, before the cart is read: legacy data is deleted and a signed-in account absorbs the guest cart
  // (merge only; idempotent, so React StrictMode running it twice is harmless). See utils/cartScope.ts.
  useState(() => { const store = browserStorage(); if (store) absorbGuestCart(store, scope); return true; });
  const cartKey = cartKeyFor(scope);
  const couponKey = couponKeyFor(scope);
  const [items, setItems] = useLocalStorage<CartItem[]>(cartKey, [], sanitizeCartItems);
  const [couponCode, setCouponCode] = useLocalStorage<string | null>(couponKey, null, sanitizeCoupon);
  const [isOpen, setOpen] = useState(false);

  // Drop anything saved before real product ids existed
  useEffect(() => {
    if (items.some((i) => !isValidId(i.productId))) setItems((l) => l.filter((i) => isValidId(i.productId)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const subtotal = useMemo(() => cartSubtotal(items), [items]);
  const count = useMemo(() => cartCount(items), [items]);

  const addItem: CartCtx['addItem'] = (item) => {
    const check = addLine(items, item);
    if (!check.ok) return { ok: false, message: check.message };
    setItems((l) => addLine(l, item).lines);
    return { ok: true, message: check.message };
  };

  const syncFromQuote: CartCtx['syncFromQuote'] = (quoteLines) => {
    const applied = applyQuote(items, quoteLines);
    if (applied.changed) setItems((l) => applyQuote(l, quoteLines).lines);
    return applied.trimmed;
  };

  const value: CartCtx = {
    scope, items, count, subtotal, couponCode, isOpen,
    openCart: () => setOpen(true), closeCart: () => setOpen(false),
    addItem,
    setQuantity: (key, qty) => setItems((l) => setLineQuantity(l, key, qty)),
    changeVariant: (key, size, color, maxStock) => setItems((l) => changeLineVariant(l, key, size, color, maxStock)),
    removeItem: (key) => setItems((l) => removeLine(l, key)),
    clear: () => { setItems([]); setCouponCode(null); },
    setCoupon: setCouponCode,
    syncFromQuote,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
/**
 * Chooses the cart for whoever is signed in. While the session is still being checked, the guest cart is used; the account's cart
 * takes over as soon as the account is known. Changing account (login, logout, another user) re-mounts the cart completely.
 * The last order shown on the confirmation page is cleared whenever the account changes, so it can never be shown to someone else.
 */
export function CartScopedProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const scope = scopeFor(user?.id);
  const previous = useRef(scope);
  useEffect(() => {
    if (previous.current !== scope) { lastOrder.clear(); previous.current = scope; }
  }, [scope]);
  return <CartProvider key={scope} scope={scope}>{children}</CartProvider>;
}

export const useCart = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCart must be used inside CartProvider');
  return c;
};
