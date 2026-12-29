import { Fragment, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Route, RouterProvider, Routes } from 'react-router-dom';
import { ToastProvider } from './context/ToastContext';
import { useShopSettings } from './hooks/useShopConfig';
import { AuthProvider } from './context/AuthContext';
import { WishlistProvider } from './context/WishlistContext';
import { CartScopedProvider } from './context/CartContext';
import Layout from './components/Layout';
import Seo from './components/Seo';
import { PageSpinner, RequireAdmin, RequireAuth, StorefrontRoute } from './components/RouteGuards';
import Home from './pages/Home';
import Cart from './pages/Cart'; // eager: shoppers often land on the cart directly, and a lazy cart made the footer jump (layout shift) on a cold load
import Shop from './pages/Shop';
import ProductDetail from './pages/ProductDetail';

// Storefront pages that are not the usual landing pages load on demand (code splitting): a first visit to the home, shop or product page
// no longer downloads checkout, account, login or policy code. The Suspense in <Root> shows the spinner while a chunk loads.
const Wishlist = lazy(() => import('./pages/Wishlist'));
const Checkout = lazy(() => import('./pages/Checkout'));
const OrderConfirmation = lazy(() => import('./pages/OrderConfirmation'));
const OrderDetail = lazy(() => import('./pages/OrderDetail'));
const TrackOrder = lazy(() => import('./pages/TrackOrder'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const Account = lazy(() => import('./pages/Account'));
const NotFound = lazy(() => import('./pages/NotFound'));
const Faq = lazy(() => import('./pages/Faq'));
const Contact = lazy(() => import('./pages/Contact'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Returns = lazy(() => import('./pages/Returns'));
const Credits = lazy(() => import('./pages/Credits'));

// The admin area is loaded only when an admin opens it, so shoppers never download it
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'));
const AdminDashboard = lazy(() => import('./pages/admin/Dashboard'));
const AdminProducts = lazy(() => import('./pages/admin/Products'));
const AdminOrders = lazy(() => import('./pages/admin/Orders'));
const AdminOrderDetail = lazy(() => import('./pages/admin/OrderDetail'));
const AdminProductForm = lazy(() => import('./pages/admin/ProductForm'));
const AdminCategories = lazy(() => import('./pages/admin/Categories'));
const AdminCoupons = lazy(() => import('./pages/admin/Coupons'));
const AdminCustomers = lazy(() => import('./pages/admin/Customers'));
const AdminSizeCharts = lazy(() => import('./pages/admin/SizeCharts'));
const AdminCustomerDetail = lazy(() => import('./pages/admin/CustomerDetail'));

/**
 * formatPrice() reads a module-level formatter, so pages do not re-render when the server's currency arrives.
 * The key only changes when the server's currency or locale differs from the defaults, so a USD store never remounts,
 * and a store configured for another currency remounts the page tree once when its settings load.
 */
function ConfigGate({ children }: { children: ReactNode }) {
  const { config } = useShopSettings();
  return <Fragment key={`${config.currency}|${config.locale}`}>{children}</Fragment>;
}

/**
 * Once the first page has loaded and the browser is idle, fetch the pages a shopper opens next (cart, checkout, sign in, account), so
 * clicking to them is instant and the loading spinner only ever shows for a visitor who lands on one of them directly.
 * Skipped when the visitor asked their browser to save data. Importing the same module twice costs nothing: the bundler loads it once.
 */
function usePrefetchLikelyPages() {
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    // Not on a data-saver connection, and not on a slow one: there the extra files would compete with the page's own images.
    if (conn?.saveData || (conn?.effectiveType && conn.effectiveType !== '4g')) return;
    const run = () => { [() => import('./pages/Checkout'), () => import('./pages/Login'), () => import('./pages/Account'), () => import('./pages/OrderConfirmation')].forEach((load) => { load().catch(() => {}); }); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    let timer = 0; let idleHandle = 0;
    // Start only a few seconds AFTER the page's own load has finished, so the prefetch can never delay the first paint, the hero image or the product images.
    const schedule = () => { timer = window.setTimeout(() => { if (typeof w.requestIdleCallback === 'function') idleHandle = w.requestIdleCallback(run, { timeout: 4000 }); else run(); }, 4000); };
    if (document.readyState === 'complete') schedule(); else window.addEventListener('load', schedule, { once: true });
    return () => { window.removeEventListener('load', schedule); window.clearTimeout(timer); if (idleHandle) w.cancelIdleCallback?.(idleHandle); };
  }, []);
}

/** Everything the app shows. It is the element of the router's single catch-all route, so the <Routes> below keep working as before. */
function Root() {
  usePrefetchLikelyPages();
  return (
    <>
      <Seo />
      <ToastProvider>
        <AuthProvider>
          <WishlistProvider>
            <CartScopedProvider>
              <ConfigGate>
              <Suspense fallback={<PageSpinner />}>
                <Routes>
                  <Route element={<StorefrontRoute><Layout /></StorefrontRoute>}>
                    <Route index element={<Home />} />
                    <Route path="shop" element={<Shop />} />
                    <Route path="product/:slug" element={<ProductDetail />} />
                    <Route path="cart" element={<Cart />} />
                    <Route path="wishlist" element={<Wishlist />} />
                    <Route path="checkout" element={<Checkout />} />
                    <Route path="order-confirmation/:orderNumber" element={<OrderConfirmation />} />
                    <Route path="orders/:orderNumber" element={<RequireAuth><OrderDetail /></RequireAuth>} />
                    <Route path="track-order" element={<TrackOrder />} />
                    <Route path="login" element={<Login />} />
                    <Route path="register" element={<Register />} />
                    <Route path="forgot-password" element={<ForgotPassword />} />
                    <Route path="reset-password" element={<Navigate to="/forgot-password" replace />} />
                    {/* Links in emails sent before codes replaced them: there is no page for them any more, so they land on sign-up */}
                    <Route path="verify-email" element={<Navigate to="/register" replace />} />
                    <Route path="account" element={<RequireAuth><Account /></RequireAuth>} />
                    <Route path="faq" element={<Faq />} />
                    <Route path="contact" element={<Contact />} />
                    <Route path="privacy" element={<Privacy />} />
                    <Route path="returns" element={<Returns />} />
                    <Route path="credits" element={<Credits />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                  <Route path="admin" element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
                    <Route index element={<AdminDashboard />} />
                    <Route path="orders" element={<AdminOrders />} />
                    <Route path="orders/:id" element={<AdminOrderDetail />} />
                    <Route path="products" element={<AdminProducts />} />
                    <Route path="products/new" element={<AdminProductForm />} />
                    <Route path="products/:id" element={<AdminProductForm />} />
                    <Route path="categories" element={<AdminCategories />} />
                    <Route path="coupons" element={<AdminCoupons />} />
                    <Route path="size-charts" element={<AdminSizeCharts />} />
                    <Route path="customers" element={<AdminCustomers />} />
                    <Route path="customers/:id" element={<AdminCustomerDetail />} />
                  </Route>
                </Routes>
              </Suspense>
              </ConfigGate>
            </CartScopedProvider>
          </WishlistProvider>
        </AuthProvider>
      </ToastProvider>
    </>
  );
}

export default function App() {
  // A DATA router (not the BrowserRouter component): only it supports useBlocker, which stops in-app navigation (links and the Back button)
  // away from a form with unsaved changes. Created once per mount, never at import time, so Node tests can import this file.
  const [router] = useState(() => createBrowserRouter([{ path: '*', element: <Root /> }]));
  return <RouterProvider router={router} />;
}
