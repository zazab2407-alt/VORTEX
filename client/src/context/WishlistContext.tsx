import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { wishlistService } from '../services/wishlist';
import { WishlistStore, ownerFor, ownerKey } from '../utils/wishlistStore';

interface WishlistCtx { ids: string[]; has: (id: string) => boolean; toggle: (id: string) => void; retain: (keep: string[]) => void }
const Ctx = createContext<WishlistCtx | null>(null);
const NO_IDS: string[] = [];

/**
 * The wishlist belongs to whoever is signed in: a signed-in customer's list is loaded from the server for that account only,
 * a guest has no wishlist (always empty; saving asks them to sign in), and an account switch or logout empties the list on
 * screen at once. All of the rules live in utils/wishlistStore.ts; this file only connects them to React and to the signed-in user.
 */
export function WishlistProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { toast } = useToast();
  const storeRef = useRef<WishlistStore | null>(null);
  if (!storeRef.current) storeRef.current = new WishlistStore(wishlistService);
  const store = storeRef.current;

  const owner = ownerFor(user, loading);
  const key = ownerKey(owner);
  useLayoutEffect(() => { store.setOwner(owner); }, [store, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // Until the store has switched to the current owner, show nothing: never the previous owner's list, not even for one render
  const current = snapshot.owner === key;
  const ids = current ? snapshot.ids : NO_IDS;

  const has = (id: string) => ids.includes(id);
  const toggle = (id: string) => {
    if (!current) return;
    const result = store.toggle(id);
    if (result.action === 'added') toast('Saved to wishlist');
    else if (result.action === 'removed') toast('Removed from wishlist');
    else if (result.action === 'sign-in') toast('Sign in to save products to your wishlist.', 'error');
    else if (result.action === 'unavailable') toast('Your wishlist is still loading. Please try again in a moment.', 'error');
    if (result.action === 'added' || result.action === 'removed') {
      void result.settled.then((saved) => { if (!saved) toast('We could not update your wishlist. Please try again.', 'error'); });
    }
  };
  const retain = (keep: string[]) => { if (current) store.retain(keep); };

  return <Ctx.Provider value={{ ids, has, toggle, retain }}>{children}</Ctx.Provider>;
}

export const useWishlist = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useWishlist must be used inside WishlistProvider');
  return c;
};
