import { lazy, Suspense, useState } from 'react';
import { Ruler } from 'lucide-react';
import { useAsync } from '../hooks/useAsync';
import { useAuth } from '../context/AuthContext';
import { sizeFinderService } from '../services/sizeFinder';

const SizeFinder = lazy(() => import('./SizeFinder'));

/**
 * "Find My Size" next to the size picker. It only offers the finder when the product has an approved chart; otherwise it says so.
 * It never adds to the cart: it can only select a size, which the shopper can change.
 */
export default function SizeFinderEntry({ productId, slug, color, onSelect }: { productId: string; slug: string; color: string | null; onSelect: (size: string) => void }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useAsync((s) => sizeFinderService.chart(slug, s), [slug]);

  if (error) return <p className="mt-3 text-sm text-neutral-500">Size Finder couldn't load. <button type="button" className="underline" onClick={reload}>Try again</button></p>;
  if (!data) return null;
  if (!data.available) return data.reason === 'no_chart' ? <p className="mt-3 text-sm text-neutral-500">A size recommendation isn't available for this product yet.</p> : null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4 hover:text-brand">
        <Ruler size={18} className="text-brand" /> Find My Size
      </button>
      {open && (
        <Suspense fallback={<p role="status" className="text-sm text-neutral-500">Loading...</p>}>
          <SizeFinder productId={productId} chart={data.chart} color={color} userId={user?.id} onSelect={onSelect} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
