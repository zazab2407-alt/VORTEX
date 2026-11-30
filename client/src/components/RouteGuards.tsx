import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';
import { resolveRoute } from '../utils/routing';

export function PageSpinner() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-neutral-200 border-t-brand" />
    </div>
  );
}

/**
 * Guards the whole customer storefront (home, shop, cart, checkout, wishlist, account, order pages). A signed-in admin is
 * redirected to the admin dashboard; nothing is rendered for them here. Waits while the session loads, so a page refresh
 * never flashes the storefront or bounces an admin out of the admin area.
 */
export function StorefrontRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  const decision = resolveRoute({ role: user?.role, loading, pathname: loc.pathname });
  if (decision.kind === 'wait') return <PageSpinner />;
  if (decision.kind === 'redirect') return <Navigate to={decision.to} replace />;
  return <>{children}</>;
}

/** Convenience only: the real protection is on the server. This just sends visitors to the right place. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <PageSpinner />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

/** Admin area: signed-in admins only. Customers see a 403 page; guests are sent to log in. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  const decision = resolveRoute({ role: user?.role, loading, pathname: loc.pathname });
  if (decision.kind === 'wait') return <PageSpinner />;
  if (decision.kind === 'redirect') return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (decision.kind === 'forbidden') {
    return (
      <div className="container-x flex min-h-screen flex-col items-center justify-center text-center">
        <Logo />
        <p className="mt-10 font-display text-[7rem] font-extrabold leading-none text-brand">403</p>
        <h1 className="text-4xl font-extrabold">No access</h1>
        <p className="mt-2 max-w-md text-neutral-500">This area is only for store administrators.</p>
        <div className="mt-8 flex gap-3"><Link to="/" className="btn btn-primary">Back to store</Link><Link to="/account" className="btn btn-outline">My account</Link></div>
      </div>
    );
  }
  return <>{children}</>;
}
