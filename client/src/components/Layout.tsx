import { Suspense, useEffect } from 'react';
import { Link, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import AnnouncementBar from './AnnouncementBar';
import Navbar from './Navbar';
import Footer from './Footer';
import CartDrawer from './CartDrawer';
import ErrorBoundary from './ErrorBoundary';
import { PageSpinner } from './RouteGuards';

export default function Layout() {
  const { pathname, search } = useLocation();
  const navigation = useNavigationType();
  // A real navigation (a link, or Back/Forward) starts at the top of the page. A REPLACE update is a filter, sort, search or slider
  // change on the same page: the shopper stays where they are, so the filter they are adjusting stays on screen.
  useEffect(() => { if (navigation !== 'REPLACE') window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname, search, navigation]);

  return (
    <div className="flex min-h-screen flex-col">
      <AnnouncementBar />
      <Navbar />
      <main className="flex-1">
        {/* A crashing page shows the fallback here while the navbar, footer and cart drawer keep working; changing route resets it */}
        <ErrorBoundary scope="route" resetKey={pathname} homeLink={<Link to="/" className="btn btn-outline">Back to Store</Link>}>
          {/* Lazy pages load inside the layout: the header, footer and cart drawer stay on screen while a page's code arrives. */}
          <Suspense fallback={<PageSpinner />}><Outlet /></Suspense>
        </ErrorBoundary>
      </main>
      <Footer />
      <CartDrawer />
    </div>
  );
}
