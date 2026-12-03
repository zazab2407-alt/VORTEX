/**
 * Role-based routing decisions. Pure functions, no React: the route guards, the login/register redirects and the tests
 * all use these, so they cannot disagree. The role must come from the trusted auth state (the server's /auth/me answer),
 * never from the URL.
 *
 * Two areas:
 *  - Admin area: every path under /admin. Admins only.
 *  - Storefront: everything else (home, shop, cart, checkout, account, ...). Guests and customers only; an admin is always
 *    sent to the admin dashboard instead of the storefront.
 */
export type Role = 'customer' | 'admin';
export type Decision =
  | { kind: 'wait' }                       // session still loading: render nothing that could redirect yet
  | { kind: 'allow' }
  | { kind: 'redirect'; to: string }
  | { kind: 'forbidden' };                 // signed in, wrong area (customer on /admin)

export const ADMIN_HOME = '/admin';
export const CUSTOMER_HOME = '/'; // storefront homepage; the account page stays reachable through the navbar and footer

const WAIT: Decision = { kind: 'wait' };
const ALLOW: Decision = { kind: 'allow' };

export const isAdminPath = (pathname: string): boolean => pathname === ADMIN_HOME || pathname.startsWith(`${ADMIN_HOME}/`);

/**
 * True when opening this destination would land in the admin area. Unlike isAdminPath it looks at what the browser and the
 * router really resolve: query and hash are ignored, "../" is resolved, %-encoding is decoded and letter case does not matter
 * (React Router matches paths case-insensitively). Used so a customer's `next` can never reach /admin by a disguised path.
 */
const opensAdminArea = (target: string): boolean => {
  try {
    return isAdminPath(decodeURIComponent(new URL(target, 'http://redirect.invalid').pathname).toLowerCase());
  } catch {
    return true; // cannot be read safely, so do not follow it
  }
};

/** Customer-only pages (purchase flows and account data). Guests may still use cart and checkout; admins never may. */
const CUSTOMER_ONLY_ROOTS = ['/account', '/cart', '/checkout', '/wishlist', '/orders', '/order-confirmation'];
export const isCustomerOnlyPath = (pathname: string): boolean =>
  CUSTOMER_ONLY_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`));

/** Where a signed-in user of this role must be instead of the requested path, or null when they may stay. */
export function resolveRoute({ role, loading, pathname }: { role: Role | null | undefined; loading: boolean; pathname: string }): Decision {
  if (loading) return WAIT;

  if (isAdminPath(pathname)) {
    if (!role) return { kind: 'redirect', to: `/login?next=${encodeURIComponent(pathname)}` };
    return role === 'admin' ? ALLOW : { kind: 'forbidden' };
  }

  // Storefront: an admin is never shown the shop, cart, checkout, wishlist or account pages.
  if (role === 'admin') return { kind: 'redirect', to: ADMIN_HOME };
  return ALLOW;
}

/**
 * Where to go right after login or registration. An admin always ends in the admin area (a deep link to another admin
 * page is honoured; anything else, including customer pages, goes to the dashboard). A customer goes to their safe `next`
 * destination, or to the storefront homepage when there is none, and is never sent into /admin.
 */
export function postLoginPath(role: Role, next: string | null | undefined): string {
  if (role === 'admin') return next && isAdminPath(next) ? next : ADMIN_HOME;
  if (next && !opensAdminArea(next)) return next;
  return CUSTOMER_HOME;
}
