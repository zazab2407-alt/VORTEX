export type Gender = 'men' | 'women' | 'unisex';
export interface ColorOption { name: string; hex: string }
export interface Review { id: string; author: string; rating: number; title: string; comment: string; date: string }

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  sizeGuide?: string;
  price: number;
  salePrice?: number;
  images: string[];
  category: string;
  categorySlug?: string;
  gender: Gender;
  sizes: string[];
  colors: ColorOption[];
  /** Yes/no per size|colour: is it available to buy now? Sent to every visitor. The exact counts are never public. */
  inStock: Record<string, boolean>;
  /** Exact stock per size|colour. Admin responses ONLY (never sent to the storefront). */
  stock?: Record<string, number>;
  rating: number;
  reviewCount: number;
  /** Admin responses only: the public product JSON does not reveal sales volume. */
  sold?: number;
  /** Admin responses only: counts admin edits of the details; sent back as `expectedRevision` so two admins cannot overwrite each other. */
  revision?: number;
  totalStock?: number;
  categoryId?: string;
  isFeatured?: boolean;
  isActive?: boolean;
  isNew: boolean;
  isBestSeller: boolean;
  createdAt: string;
  reviews?: Review[]; // only on the single-product endpoint
}

export interface CartItem {
  key: string;
  productId: string;
  slug: string;
  name: string;
  image: string;
  unitPrice: number;
  size: string;
  /** null = the product has no colour options (never a placeholder name). */
  color: string | null;
  quantity: number;
  /** The most this line may hold (a server limit from the quote, never the real stock). Used for the quantity control and the add check. */
  maxStock: number;
}

export interface Category { id: string; name: string; slug: string; description: string; image: string; isActive?: boolean; productCount?: number }
export interface PageMeta { page: number; limit: number; total: number; totalPages: number; hasNext: boolean; hasPrev: boolean }
export interface Paginated<T> { items: T[]; meta: PageMeta }

/** 'random' is the storefront default: a random order fixed for one browsing session by its seed. */
export type SortOption = 'random' | 'newest' | 'best' | 'price-asc' | 'price-desc';
export interface ProductFilters {
  q?: string;
  category?: string;
  gender?: Gender;
  size?: string;
  color?: string;
  minPrice?: number;
  maxPrice?: number;
  collection?: 'new' | 'best' | 'sale';
  sort?: SortOption;
  /** Per browsing session: the server orders the random default by this token. Never put in the URL, so a refresh gets a new order. */
  seed?: string;
  page?: number;
  limit?: number;
}

export interface User { id: string; name: string; email: string; role: 'customer' | 'admin'; phone: string; address: string; city: string; createdAt: string }
export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export interface OrderSummary {
  id: string; orderNumber: string; status: OrderStatus; paymentMethod: string; paymentStatus: string; total: number; itemCount: number; canCancel?: boolean;
  items: { name: string; size: string; color: string | null; quantity: number }[]; createdAt: string; customerName?: string;
}
export interface AdminStats {
  totals: { orders: number; revenue: number; products: number; customers: number; pendingOrders: number };
  lowStock: { threshold: number; total: number; items: { id: string; name: string; slug: string; size: string; color: string | null; stock: number }[] };
  recentOrders: OrderSummary[];
  bestSellers: { id: string; name: string; slug: string; sold: number; price: number; image: string }[];
}

export interface QuoteLine {
  productId: string; slug?: string; name: string; image?: string; size: string; color: string | null; quantity: number;
  unitPrice?: number; originalPrice?: number; lineTotal?: number;
  /** Whether this exact variant has any stock left. The exact number is never sent to the browser. */
  inStock: boolean;
  /** Most units this line may ask for (a fixed server limit, or 0 when not orderable). Not the stock. */
  maxQuantity: number;
  status: 'ok' | 'insufficient' | 'out_of_stock' | 'unavailable'; message?: string;
  options?: { sizes: string[]; colors: ColorOption[]; inStock: Record<string, boolean> };
}
export interface CartQuote {
  lines: QuoteLine[]; subtotal: number; discount: number; shipping: number; total: number; hasIssues: boolean;
  coupon: { code: string; valid: boolean; error?: string; type?: 'percentage' | 'fixed'; value?: number } | null;
  freeShipping: { threshold: number; remaining: number };
}
/** Public store settings from GET /api/cart/config. Everything price-, shipping- and policy-related shown in the UI comes from here. */
export interface ShopConfig {
  currency: string; currencySymbol: string; locale: string; storeName: string;
  shipping: { flatRate: number; freeThreshold: number };
  contact: { formEnabled: boolean; email: string | null; phone: string | null; address: string | null };
  returns: { windowDays: number | null };
  promoCode: string | null;
}

export type CouponState = 'active' | 'inactive' | 'expired' | 'exhausted';
export interface AdminCoupon {
  id: string; code: string; type: 'percentage' | 'fixed'; value: number; minSubtotal: number; expiresAt: string | null; usageLimit: number | null; usedCount: number;
  isActive: boolean; state: CouponState; orderCount: number; canDelete: boolean; createdAt: string;
}
export interface AdminCustomer {
  id: string; name: string; email: string; phone: string; address: string; city: string; isActive: boolean; createdAt: string;
  orderCount: number; totalSpent: number; lastOrderAt: string | null;
}
export interface AdminCustomerDetail { customer: AdminCustomer; orders: OrderSummary[]; ordersShown: number; ordersTotal: number }

export interface OrderItem { productId: string; name: string; slug?: string; image?: string; size: string; color: string | null; unitPrice: number; quantity: number; lineTotal: number }
export interface OrderHistoryEntry { status: OrderStatus; at: string; note?: string; by?: string }
/** Derived on the server from the payment ledger. `legacy_unverified` = marked paid automatically before verification. */
export type PaymentState = 'unpaid' | 'collected' | 'partially_refunded' | 'refunded' | 'legacy_unverified';
export interface PaymentEntry {
  id: string; kind: 'collection' | 'refund'; amount: number; at: string;
  // admin only
  by?: string; byId?: string; reason?: string; legacyVerification?: boolean;
}
export interface Order {
  id: string; orderNumber: string; status: OrderStatus; paymentMethod: string; paymentStatus: string;
  paymentState: PaymentState; amountCollected: number; amountRefunded: number; refundableAmount: number; paymentHistory: PaymentEntry[];
  /** Absent in a guest tracking response (the guest is never sent contact details or the street address). */
  customer?: { fullName: string; email: string; phone: string };
  /** Absent in a guest tracking response. */
  shippingAddress?: { address: string; city: string; notes: string };
  items: OrderItem[]; subtotal: number; couponCode: string | null; discount: number; shippingCost: number; total: number;
  createdAt: string; statusHistory: OrderHistoryEntry[]; canCancel: boolean;
  // admin only
  isGuest?: boolean; confirmationEmail?: string | null; stockRestoredAt?: string | null; nextStatuses?: OrderStatus[];
}
export interface AdminOrderRow {
  id: string; orderNumber: string; status: OrderStatus; paymentMethod: string; paymentStatus: string; total: number; itemCount: number; createdAt: string;
  customer: { fullName: string; email: string; phone: string }; city: string; isGuest: boolean;
}
export interface CreateOrderPayload {
  items: { productId: string; size: string; color: string | null; quantity: number }[]; couponCode?: string | null;
  customer: { fullName: string; email: string; phone: string }; shippingAddress: { address: string; city: string; notes?: string };
  paymentMethod: 'cod'; idempotencyKey: string;
}
