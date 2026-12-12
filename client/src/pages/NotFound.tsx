import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

/** Shown for any unknown URL. Every link here is a real route, so the visitor always has somewhere useful to go. */
export default function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <div className="container-x flex flex-col items-center py-20 text-center lg:py-28">
      <p aria-hidden="true" className="font-display text-[7rem] font-extrabold leading-none text-brand sm:text-[11rem]">404</p>
      <h1 className="mt-2 text-4xl font-extrabold sm:text-5xl">Page not found</h1>
      <p className="mt-3 max-w-md text-neutral-600">The page you are looking for does not exist or may have moved. Try the shop, or one of these pages.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link to="/" className="btn btn-primary">Back Home</Link>
        <Link to="/shop" className="btn btn-outline">Shop All</Link>
      </div>
      <nav aria-label="Helpful links" className="mt-10 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-semibold">
        <Link to="/track-order" className="underline underline-offset-4 hover:text-brand">Track an order</Link>
        <Link to="/faq" className="underline underline-offset-4 hover:text-brand">FAQ</Link>
        <Link to="/contact" className="underline underline-offset-4 hover:text-brand">Contact us</Link>
      </nav>
    </div>
  );
}
