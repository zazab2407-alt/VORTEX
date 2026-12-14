import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import type { Product } from '../types';
import { discountPercent, formatPrice } from '../utils/format';
import { useWishlist } from '../context/WishlistContext';
import Img, { isPlaceholderSrc } from './Img';
import { productCover, productHoverImage } from '../utils/productImage';
import { mediaUrl } from '../utils/media';
import Rating from './Rating';

/** Storefront stock hint from the public product data. Only says "out" when every variant is 0, and "low" for 1 to 3 units. */
function stockHint(p: Product): { text: string; tone: string } | null {
  const values = Object.values(p.stock ?? {});
  if (values.length === 0) return null;
  const total = typeof p.totalStock === 'number' ? p.totalStock : values.reduce((sum, n) => sum + n, 0);
  if (total <= 0) return { text: 'Out of stock', tone: 'text-neutral-500' };
  if (total <= 3) return { text: `Only ${total} left`, tone: 'text-brand' };
  return null;
}

export default function ProductCard({ product: p }: { product: Product }) {
  const { has, toggle } = useWishlist();
  const liked = has(p.id);
  const off = discountPercent(p);
  const stockNote = stockHint(p);
  const cover = productCover(p.slug, p.images);
  const hover = productHoverImage(p.slug, p.images, cover.src);
  return (
    <article className="group relative">
      <Link to={`/product/${p.slug}`} className="block">
        <div className="relative aspect-[4/5] overflow-hidden bg-neutral-100">
          <Img {...cover} alt={p.name} className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ease-in-out${hover ? ' [@media(hover:hover)]:group-hover:opacity-0' : ''}`} />
          {/* Hover (mouse devices only): this product's OWN secondary picture (a saved upload / approved extra of THIS product) replaces the photo;
              the photo returns on leave. A product with no secondary picture shows nothing different on hover: a placeholder is never laid over a real photo.
              Chosen by productHoverImage(), never an arbitrary array entry or another product's file. It is in the page from the start, so hovering makes no request. */}
          {hover && <img src={mediaUrl(hover.src)} alt="" aria-hidden="true" data-hover-image={hover.kind} decoding="async" onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-500 ease-in-out [@media(hover:hover)]:group-hover:opacity-100" />}
          {/* On a placeholder card the badges move to the empty right side under the heart, so "New" never covers the VORTEX wordmark at the top left. */}
          <div className={`absolute flex flex-col gap-1.5 ${isPlaceholderSrc(cover.src) ? 'right-3 top-14 items-end' : 'left-3 top-3'}`} data-badges={isPlaceholderSrc(cover.src) ? 'right' : 'left'}>
            {p.isNew && <span className="bg-neutral-950 px-2.5 py-1 font-display text-sm font-bold uppercase tracking-wider text-white">New</span>}
            {off > 0 && <span className="bg-brand px-2.5 py-1 font-display text-sm font-bold uppercase tracking-wider text-white">-{off}%</span>}
          </div>
          <div className="absolute inset-x-0 bottom-0 translate-y-full bg-neutral-950/90 py-3 text-center font-display text-base font-bold uppercase tracking-widest text-white transition-transform duration-300 group-hover:translate-y-0 max-md:hidden">
            View Product
          </div>
        </div>
      </Link>
      <button type="button" onClick={() => toggle(p.id)} aria-label={liked ? 'Remove from wishlist' : 'Add to wishlist'} aria-pressed={liked}
        className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 shadow transition-transform hover:scale-110">
        <Heart size={18} className={liked ? 'fill-brand text-brand' : 'text-neutral-800'} />
      </button>
      <div className="pt-3">
        <p className="text-xs uppercase tracking-wider text-neutral-500">{p.category}</p>
        <Link to={`/product/${p.slug}`} className="mt-0.5 block font-semibold leading-snug hover:text-brand">{p.name}</Link>
        <div className="mt-1 flex items-center gap-2">
          {p.salePrice ? (
            <>
              <span className="font-bold text-brand">{formatPrice(p.salePrice)}</span>
              <span className="text-sm text-neutral-400 line-through">{formatPrice(p.price)}</span>
            </>
          ) : <span className="font-bold">{formatPrice(p.price)}</span>}
        </div>
        {stockNote && <p className={`mt-1 text-xs font-semibold uppercase tracking-wider ${stockNote.tone}`}>{stockNote.text}</p>}
        <div className="mt-1.5 flex items-center justify-between">
          {p.reviewCount > 0 ? <Rating value={p.rating} count={p.reviewCount} /> : <span />}
          <div className="flex items-center gap-1" role="img" aria-label={`Colours: ${p.colors.map((c) => c.name).join(', ')}`}>
            {p.colors.slice(0, 4).map((c) => (
              <span key={c.name} title={c.name} className="h-3.5 w-3.5 rounded-full border border-neutral-300" style={{ background: c.hex }} />
            ))}
            {p.colors.length > 4 && <span className="ml-0.5 text-xs text-neutral-500" aria-hidden="true">+{p.colors.length - 4}</span>}
          </div>
        </div>
      </div>
    </article>
  );
}
