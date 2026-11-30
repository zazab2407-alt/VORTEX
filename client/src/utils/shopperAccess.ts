/** Admin accounts manage the store and never shop. Guests and customers keep the full shopping experience. */
export const ADMIN_SHOPPING_NOTICE = 'Admin accounts manage the store and cannot shop. Sign in with a customer account to buy.';

/** Account sections that are about buying. Admins do not get them. */
export const CUSTOMER_ONLY_TABS = ['orders'] as const;

/** True for guests and customers; false only for admin accounts. Display helper only: the server enforces this too. */
export const canShop = (role: string | null | undefined): boolean => role !== 'admin';

/** Drops purchase-related account sections for admins; everything else (profile, password, ...) stays. */
export function tabsForRole<T extends { id: string }>(tabs: readonly T[], role: string | null | undefined): T[] {
  return canShop(role) ? [...tabs] : tabs.filter((t) => !(CUSTOMER_ONLY_TABS as readonly string[]).includes(t.id));
}
