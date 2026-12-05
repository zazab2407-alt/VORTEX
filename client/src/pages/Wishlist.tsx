import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Heart } from 'lucide-react';
import { productService } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useWishlist, useWishlistState } from '../context/WishlistContext';
import { useAuth } from '../context/AuthContext';
import { wishlistView } from '../utils/wishlistStore';
import ProductGrid from '../components/ProductGrid';
import ErrorState from '../components/ErrorState';

export default function Wishlist() {
  useDocumentTitle('Wishlist');
  const { ids, retain } = useWishlist();
  const { status, unavailable, reload: reloadList } = useWishlistState();
  const { user, loading: authLoading } = useAuth();
  const { data, loading, error, reload } = useAsync((s) => productService.byIds(ids, s), [ids.join(',')]);

  // Hide saved products that are not available right now (this does not delete them from the account)
  useEffect(() => {
    if (!data) return;
    const found = new Set(data.map((p) => p.id));
    if (ids.some((id) => !found.has(id))) retain([...found]);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Nothing saved yet" is only shown when nothing at all is saved; saved-but-unavailable products get their own message
  // While the first "who is signed in?" check is still running, `user` is null for EVERYONE. Showing "Sign in to save products"
  // then would tell a signed-in customer they are logged out, so the page waits (skeleton) until the session is known.
  const view = authLoading ? 'loading' : wishlistView({ signedIn: !!user, status, shown: ids.length, unavailable });
  const many = unavailable !== 1;

  return (
    <div className="container-x py-8 lg:py-12">
      <h1 className="mb-8 text-5xl font-extrabold sm:text-6xl">Wishlist</h1>
      {view === 'loading' ? (
        <ProductGrid products={null} loading skeletons={4} />
      ) : view === 'sign-in' ? (
        <div className="flex flex-col items-center py-20 text-center">
          <Heart size={64} className="text-neutral-300" />
          <p className="mt-4 font-display text-3xl font-bold uppercase">Sign in to save products</p>
          <p className="mt-1 text-neutral-500">Your wishlist belongs to your account. Sign in to start saving products.</p>
          <Link to="/login" className="btn btn-primary mt-8">Sign in</Link>
        </div>
      ) : view === 'error' ? (
        <ErrorState error={new Error('We could not load your wishlist. Please try again.')} onRetry={reloadList} />
      ) : view === 'unavailable' ? (
        <div className="flex flex-col items-center py-20 text-center">
          <Clock size={64} className="text-neutral-300" />
          <p className="mt-4 font-display text-3xl font-bold uppercase">Your saved products are unavailable</p>
          <p className="mt-1 max-w-md text-neutral-500">
            {unavailable} {many ? 'products you saved are' : 'product you saved is'} temporarily unavailable. {many ? 'They stay' : 'It stays'} saved
            on your account and will appear here again when {many ? 'they are' : 'it is'} back in the shop.
          </p>
          <Link to="/shop" className="btn btn-primary mt-8">Browse Products</Link>
        </div>
      ) : view === 'empty' ? (
        <div className="flex flex-col items-center py-20 text-center">
          <Heart size={64} className="text-neutral-300" />
          <p className="mt-4 font-display text-3xl font-bold uppercase">Nothing saved yet</p>
          <p className="mt-1 text-neutral-500">Tap the heart on any product to save it here.</p>
          <Link to="/shop" className="btn btn-primary mt-8">Browse Products</Link>
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <>
          <ProductGrid products={data} loading={loading} skeletons={Math.min(ids.length, 8)} />
          {unavailable > 0 && (
            <p className="mt-10 text-center text-sm text-neutral-500">
              {unavailable} more saved {many ? 'products are' : 'product is'} temporarily unavailable and hidden. {many ? 'They stay' : 'It stays'} saved.
            </p>
          )}
        </>
      )}
    </div>
  );
}
