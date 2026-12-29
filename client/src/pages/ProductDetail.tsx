import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronDown, Heart, RotateCcw, ShoppingBag, Truck } from 'lucide-react';
import { productService } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { setDescription, setNoIndex } from '../components/Seo';
import { shortDescription } from '../utils/seo';
import { useCart } from '../context/CartContext';
import { useWishlist } from '../context/WishlistContext';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { discountPercent, formatPrice, variantKey } from '../utils/format';
import { useShopConfig } from '../hooks/useShopConfig';
import { CART_LINE_LIMIT } from '../utils/cartLines';
import { ADMIN_SHOPPING_NOTICE, canShop } from '../utils/shopperAccess';
import { freeShippingLabel } from '../utils/storeText';
import Img from '../components/Img';
import SizeFinderEntry from '../components/SizeFinderEntry';
import { productGallery } from '../utils/productImage';
import { creditFor } from '../data/imageCredits';
import { changed, chooseColor, chooseSize, nextRadioValue, reconcile, rovingTabStop } from '../utils/optionPicker';
import Rating from '../components/Rating';
import QuantitySelector from '../components/QuantitySelector';
import ProductGrid from '../components/ProductGrid';
import SectionHeading from '../components/SectionHeading';
import ErrorState from '../components/ErrorState';
import NotFound from './NotFound';
import type { Product } from '../types';

function Accordion({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group border-b border-neutral-200 py-4">
      <summary className="flex cursor-pointer list-none items-center justify-between font-display text-xl font-bold uppercase tracking-wide">
        {title}<ChevronDown size={18} className="transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 text-sm leading-relaxed text-neutral-600">{children}</div>
    </details>
  );
}

export default function ProductDetail() {
  const { slug = '' } = useParams();
  const shop = useShopConfig();
  const { data: product, loading, error, reload } = useAsync((s) => productService.bySlug(slug, s), [slug]);
  const { data: related, loading: relLoading, error: relError } = useAsync((s) => (product ? productService.related(product, 4, s) : Promise.resolve([] as Product[])), [product?.id]);
  const cart = useCart();
  const wishlist = useWishlist();
  const { toast } = useToast();
  const { user } = useAuth();
  const shopper = canShop(user?.role); // admins manage products here; they do not buy
  const [img, setImg] = useState(0);
  const [size, setSize] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [attempted, setAttempted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null); // why a selection was cleared (announced to screen readers)

  useEffect(() => {
    setImg(0); setColor(null); setQty(1); setAttempted(false); setNotice(null);
    setSize(product && product.sizes.length === 1 ? product.sizes[0] : null);
  }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useDocumentTitle(product?.name);
  useEffect(() => {
    if (product) setDescription(shortDescription(product.description));
    else if (error) setNoIndex(true); // a product that cannot be shown should not be indexed
  }, [product, error]);

  // A product without colour options has ONE stock row per size, keyed with no colour: the colour is then null, never a placeholder.
  const colourless = product ? product.colors.length === 0 : false;
  // Yes/no only: the storefront never receives the exact stock. null = nothing chosen yet.
  const available = useMemo(() => (product && size && (color || colourless) ? product.inStock[variantKey(size, colourless ? null : color)] === true : null), [product, size, color, colourless]);
  // The quantity box offers up to the per-line limit when the variant is available (the server still checks the real stock at quote and order).
  useEffect(() => { if (available !== null) { const cap = available ? CART_LINE_LIMIT : 1; if (qty > cap) setQty(cap); } }, [available, qty]);
  // If the product data changes under the customer (refreshed stock, edited product) a selected size or colour that is no longer
  // available is cleared, so Add to cart is never offered for something that cannot be bought. See utils/optionPicker.ts.
  useEffect(() => {
    if (!product) return;
    const r = reconcile({ size, color }, (s, c) => product.inStock[variantKey(s, c)] === true, product.sizes, product.colors.map((c) => c.name));
    if (changed({ size, color }, r)) { setSize(r.size); setColor(r.color); setNotice(r.notice); }
  }, [product, size, color]);

  // The placeholder mirrors the finished page (same padding, breadcrumb row, thumbnail column, 4:5 image box and column gap), so nothing jumps when the product arrives (layout shift).
  if (loading) return (
    <div className="container-x animate-pulse py-6 pb-28 lg:py-10" role="status" aria-label="Loading product">
      <div className="mb-5 h-4 w-56 bg-neutral-200" />
      <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        <div className="flex flex-col-reverse gap-3 self-start sm:flex-row">
          <div className="flex gap-3 sm:flex-col"><div className="aspect-square w-20 shrink-0 bg-neutral-200" /></div>
          <div className="aspect-[4/5] flex-1 bg-neutral-200" />
        </div>
        <div className="space-y-4"><div className="h-4 w-40 bg-neutral-200" /><div className="h-12 w-2/3 bg-neutral-200 sm:h-14" /><div className="h-8 w-1/4 bg-neutral-200" /><div className="h-40 bg-neutral-200" /></div>
      </div>
    </div>
  );
  if (error) return <div className="container-x"><ErrorState error={error} onRetry={reload} /></div>;
  if (!product) return <NotFound />;

  const p = product;
  const off = discountPercent(p);
  const price = p.salePrice ?? p.price;
  const sizeAvailable = (s: string) => (colourless
    ? p.inStock[variantKey(s, null)] === true
    : color ? p.inStock[variantKey(s, color)] === true : p.colors.some((c) => p.inStock[variantKey(s, c.name)] === true));
  const colorAvailable = (c: string) => (size ? p.inStock[variantKey(size, c)] === true : p.sizes.some((s) => p.inStock[variantKey(s, c)] === true));
  const stockOf = (s: string, c: string | null) => p.inStock[variantKey(s, c)] === true;
  const pickColor = (c: string) => { const r = chooseColor({ size, color }, c, stockOf); setSize(r.size); setColor(r.color); setNotice(r.notice); };
  const pickSize = (s: string) => { const r = chooseSize({ size, color }, s, stockOf); setSize(r.size); setColor(r.color); setNotice(r.notice); };
  const colorNames = p.colors.map((c) => c.name);
  const colorStop = rovingTabStop(colorNames, colorNames.map(colorAvailable), color);
  const sizeStop = rovingTabStop(p.sizes, p.sizes.map(sizeAvailable), size);
  // Radio-group keyboard model: arrows move AND select, Home/End jump, unavailable options are skipped. Only one radio per group is in the Tab order.
  const radioKeys = (values: string[], enabled: boolean[], select: (v: string) => void) => (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>('[role="radio"]')?.dataset.value ?? null;
    const next = nextRadioValue(values, enabled, from, e.key);
    if (next === null) return;
    e.preventDefault();
    select(next);
    Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')).find((b) => b.dataset.value === next)?.focus();
  };

  const addToCart = () => {
    setAttempted(true);
    const needsColour = !colourless;
    if (!size || (needsColour && !color)) return toast(`Please select ${!size && needsColour && !color ? 'a size and colour' : !size ? 'a size' : 'a colour'}`, 'error');
    const res = cart.addItem({ productId: p.id, slug: p.slug, name: p.name, image: p.images[0], unitPrice: price, size, color: needsColour ? color : null, quantity: qty, maxStock: available ? CART_LINE_LIMIT : 0 });
    if (!res.ok) return toast(res.message, 'error');
    cart.openCart(); // the drawer itself is the confirmation
  };

  const liked = wishlist.has(p.id);
  const stockLabel = available === null ? (colourless ? 'Select a size to see availability' : 'Select a size and colour to see availability')
    : available ? 'In stock' : 'Out of stock';
  const stockColor = available === null ? 'text-neutral-500' : available ? 'text-green-700' : 'text-red-600';

  // Verified products show their primary photo (plus approved extras); approved products their stored photos; everyone else one placeholder (utils/productImage.ts).
  const shots = productGallery(p.slug, p.images);
  const credit = creditFor(shots[img]?.src);
  return (
    <div className="container-x py-6 pb-28 lg:py-10">
      <nav className="mb-5 text-xs text-neutral-500" aria-label="Breadcrumb">
        <Link to="/" className="hover:text-brand">Home</Link> / <Link to="/shop" className="hover:text-brand">Shop</Link> / <Link to={`/shop?category=${encodeURIComponent(p.category)}`} className="hover:text-brand">{p.category}</Link> / <span className="text-neutral-900">{p.name}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        <div className="flex flex-col-reverse gap-3 self-start sm:flex-row lg:sticky lg:top-28">
          <div className="flex gap-3 sm:flex-col">
            {shots.map((shot, i) => (
              <button key={i} onClick={() => setImg(i)} aria-label={`View image ${i + 1}`} aria-current={i === img ? 'true' : undefined}
                className={`aspect-square w-20 shrink-0 overflow-hidden border-2 bg-neutral-100 transition-colors ${i === img ? 'border-brand' : 'border-transparent hover:border-neutral-400'}`}>
                <Img {...shot} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
          <div className="group relative flex-1 overflow-hidden bg-neutral-100">
            <Img key={img} {...shots[img]} alt={p.name} loading="eager" className="aspect-[4/5] w-full animate-[fade-in_.5s_ease-in-out_both] object-cover transition-transform duration-700 group-hover:scale-105" />
            <div className="absolute left-4 top-4 flex flex-col gap-1.5">
              {p.isNew && <span className="bg-neutral-950 px-3 py-1 font-display text-base font-bold uppercase tracking-wider text-white">New</span>}
              {off > 0 && <span className="bg-brand px-3 py-1 font-display text-base font-bold uppercase tracking-wider text-white">-{off}%</span>}
            </div>
            {credit && (
              <Link to="/credits" className="absolute bottom-2 right-2 bg-black/60 px-2 py-1 text-[11px] text-white hover:bg-black/80">
                Photo: {credit.artist}, {credit.licence}
              </Link>
            )}
          </div>
        </div>

        <div>
          <p className="text-sm uppercase tracking-wider text-neutral-500">{p.category} / {p.gender}</p>
          <h1 className="mt-1 text-5xl font-extrabold leading-none sm:text-6xl">{p.name}</h1>
          {p.reviewCount > 0 && <div className="mt-3"><Rating value={p.rating} count={p.reviewCount} size={16} /></div>}
          <div className="mt-4 flex items-baseline gap-3">
            <span className={`text-3xl font-bold ${p.salePrice ? 'text-brand' : ''}`}>{formatPrice(price)}</span>
            {p.salePrice && <span className="text-lg text-neutral-400 line-through">{formatPrice(p.price)}</span>}
          </div>
          <p className="mt-5 leading-relaxed text-neutral-600">{p.description}</p>

          {!colourless && (
          <div className="mt-7">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-display text-xl font-bold uppercase tracking-wide">Colour: <span className="font-sans text-base font-normal normal-case">{color ?? 'Select'}</span></h2>
              {attempted && !color && <span className="text-sm font-medium text-red-600">Required</span>}
            </div>
            <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Colour" onKeyDown={radioKeys(colorNames, colorNames.map(colorAvailable), pickColor)}>
              {p.colors.map((c) => {
                const ok = colorAvailable(c.name);
                return (
                  <button key={c.name} role="radio" aria-checked={color === c.name} aria-label={c.name} title={ok ? c.name : `${c.name} (unavailable)`}
                    onClick={() => pickColor(c.name)} disabled={!ok} data-value={c.name} tabIndex={c.name === colorStop ? 0 : -1}
                    className={`relative flex h-11 w-11 items-center justify-center rounded-full border-2 transition-all disabled:cursor-not-allowed disabled:opacity-35 ${color === c.name ? 'border-brand' : 'border-neutral-300 hover:border-neutral-950'}`}>
                    <span className="h-8 w-8 rounded-full border border-black/10" style={{ background: c.hex }} />
                    {!ok && <span className="absolute h-0.5 w-9 rotate-45 bg-neutral-500" />}
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {!(p.sizes.length === 1 && p.sizes[0] === 'One Size') && (
            <div className="mt-6">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-display text-xl font-bold uppercase tracking-wide">Size: <span className="font-sans text-base font-normal normal-case">{size ?? 'Select'}</span></h2>
                {attempted && !size && <span className="text-sm font-medium text-red-600">Required</span>}
              </div>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Size" onKeyDown={radioKeys(p.sizes, p.sizes.map(sizeAvailable), pickSize)}>
                {p.sizes.map((s) => {
                  const ok = sizeAvailable(s);
                  return (
                    <button key={s} role="radio" aria-checked={size === s} disabled={!ok} onClick={() => pickSize(s)} data-value={s} tabIndex={s === sizeStop ? 0 : -1}
                      className={`h-11 min-w-14 border px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:text-neutral-300 disabled:line-through ${size === s ? 'border-neutral-950 bg-neutral-950 text-white' : 'border-neutral-300 hover:border-neutral-950'}`}>
                      {s}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {p.sizes.length > 1 && <SizeFinderEntry key={p.id} productId={p.id} slug={p.slug} color={colourless ? null : color} onSelect={pickSize} />}

          <p className={`mt-4 text-sm font-semibold ${stockColor}`} aria-live="polite">{stockLabel}</p>
          {notice && <p role="status" className="mt-2 text-sm font-medium text-amber-700">{notice}</p>}

          {shopper ? (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <QuantitySelector value={qty} max={available === false ? 1 : CART_LINE_LIMIT} onChange={setQty} />
            <button onClick={addToCart} disabled={available === false} className="btn btn-primary min-w-0 flex-1"><ShoppingBag size={20} /> {available === false ? 'Out of stock' : size && color ? 'Add to cart' : 'Choose size & colour'}</button>
            <button onClick={() => wishlist.toggle(p.id)} aria-pressed={liked} aria-label={liked ? 'Remove from wishlist' : 'Add to wishlist'}
              className="flex h-[52px] w-[52px] items-center justify-center border-2 border-neutral-950 transition-colors hover:bg-neutral-100">
              <Heart size={22} className={liked ? 'fill-brand text-brand' : ''} />
            </button>
          </div>
          ) : (
            <div className="mt-5 border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-700" role="note">
              <p>{ADMIN_SHOPPING_NOTICE}</p>
              <Link to={`/admin/products/${p.id}`} className="mt-2 inline-block font-semibold text-brand underline underline-offset-4">Manage this product</Link>
            </div>
          )}

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <div className="flex items-center gap-3 bg-neutral-100 p-4 text-sm"><Truck size={22} className="text-brand" /> {freeShippingLabel(shop)}</div>
            <div className="flex items-center gap-3 bg-neutral-100 p-4 text-sm"><RotateCcw size={22} className="text-brand" /> {shop.returns.windowDays ? `${shop.returns.windowDays}-day returns` : <Link to="/returns" className="underline hover:text-brand">Returns policy</Link>}</div>
          </div>

          <div className="mt-6 border-t border-neutral-200">
            {p.sizeGuide && <Accordion title="Size guide"><p className="whitespace-pre-line">{p.sizeGuide}</p></Accordion>}
            <Accordion title="Shipping & Returns">{freeShippingLabel(shop)}, otherwise a flat {formatPrice(shop.shipping.flatRate)} rate. For returns and refunds, see our <Link to="/returns" className="underline hover:text-brand">Returns &amp; Refunds Policy</Link>.</Accordion>
          </div>
        </div>
      </div>

      {p.reviewCount > 0 && (
      <section className="mt-16 border-t border-neutral-200 pt-12" aria-labelledby="reviews">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <h2 id="reviews" className="text-4xl font-extrabold sm:text-5xl">Customer reviews</h2>
          <div className="flex items-center gap-3"><span className="font-display text-5xl font-extrabold">{p.rating.toFixed(1)}</span><div><Rating value={p.rating} size={18} /><p className="text-xs text-neutral-500">{p.reviewCount} reviews</p></div></div>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {(p.reviews ?? []).map((r) => (
            <article key={r.id} className="border border-neutral-200 p-5">
              <Rating value={r.rating} />
              <h3 className="mt-2 text-xl font-bold">{r.title}</h3>
              <p className="mt-1 text-sm text-neutral-600">{r.comment}</p>
              <p className="mt-3 text-xs text-neutral-400">{r.author} &middot; {new Date(r.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            </article>
          ))}
        </div>
      </section>
      )}

      {!relError && !(relLoading === false && related?.length === 0) && (
      <section className="mt-16" aria-labelledby="related-heading">
        <div id="related-heading"><SectionHeading eyebrow="Complete the look" title="You may also like" linkTo="/shop" /></div>
        <ProductGrid products={related} loading={relLoading} />
      </section>
      )}

      {/* Mobile-only add-to-cart bar: the main button scrolls out of view on small screens. Uses the same addToCart and rules. */}
      {shopper && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200 bg-white/95 px-4 pt-3 backdrop-blur lg:hidden" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <div className="flex items-center gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{p.name}</p>
              <p className="text-sm font-bold">{formatPrice(price)}</p>
            </div>
            <button onClick={addToCart} disabled={available === false} className="btn btn-primary min-w-0 flex-1 !py-3 !text-base">
              {available === false ? 'Out of stock' : size && color ? 'Add to cart' : 'Choose options'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
