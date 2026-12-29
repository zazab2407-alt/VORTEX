import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, ImagePlus, Star, X } from 'lucide-react';
import { adminService, type ProductInput } from '../../services/admin';
import { useAsync } from '../../hooks/useAsync';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useToast } from '../../context/ToastContext';
import { ApiClientError } from '../../services/http';
import { ALL_SIZES, FILTER_COLORS } from '../../data/catalog';
import { useShopConfig } from '../../hooks/useShopConfig';
import { variantKey } from '../../utils/format';
import { applyBulkStock, parseStock, stockError, stockFieldKey, validateStock, type BulkOperation } from '../../utils/stock';
import type { ColorOption, Gender } from '../../types';
import Field from '../../components/Field';
import ErrorState from '../../components/ErrorState';
import Img, { isPlaceholderSrc } from '../../components/Img';
import { productImage } from '../../utils/productImage';
import { LEAVE_MESSAGE, baselineFrom, buildStockChanges, classifySaveError, colourSwitchProblem, formSnapshot, hasUnsavedChanges, refreshBaseline } from '../../utils/productSave';
import { UploadTracker } from '../../utils/uploadTracker';

interface FormState {
  name: string; description: string; sizeGuide: string; price: string; salePrice: string; category: string; gender: Gender;
  sizes: string[]; colors: ColorOption[]; stock: Record<string, string>; images: string[]; isFeatured: boolean; isActive: boolean;
  /** Does this product have colour options? No = its stock rows have colour null; the colour list is kept (not sent) so Yes restores it. */
  multiColour: boolean;
}
const EMPTY: FormState = { name: '', description: '', sizeGuide: '', price: '', salePrice: '', category: '', gender: 'men', sizes: [], colors: [], stock: {}, images: [], isFeatured: false, isActive: true, multiColour: true };
const MAX_IMAGES = 10;

const Section = ({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) => (
  <section className="bg-white p-5 sm:p-6">
    <h2 className="text-3xl font-extrabold">{title}</h2>
    {hint && <p className="mb-4 mt-0.5 text-sm text-neutral-500">{hint}</p>}
    <div className={hint ? '' : 'mt-4'}>{children}</div>
  </section>
);
const chip = (on: boolean) => `border px-3.5 py-2 text-sm font-medium transition-colors ${on ? 'border-neutral-950 bg-neutral-950 text-white' : 'border-neutral-300 bg-white hover:border-neutral-950'}`;

export default function ProductForm() {
  const { id } = useParams();
  const isNew = !id;
  useDocumentTitle(isNew ? 'Admin: new product' : 'Admin: edit product');
  const navigate = useNavigate();
  const { toast } = useToast();
  const { currencySymbol } = useShopConfig();

  const cats = useAsync((s) => adminService.categories(s), []);
  const product = useAsync(async (s) => (id ? adminService.product(id, s) : null), [id]);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [original, setOriginal] = useState<Record<string, number>>({});
  const [revision, setRevision] = useState(0);
  /** What the form looked like when it was loaded or last saved, to know whether anything would be lost by leaving. */
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(isNew ? formSnapshot(EMPTY) : null);
  const [conflict, setConflict] = useState<string | null>(null);
  const tracker = useRef(new UploadTracker());
  const leaving = useRef(false); // set once a save succeeded: from then on the form may close without a warning
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [customSize, setCustomSize] = useState('');
  const [customColor, setCustomColor] = useState({ name: '', hex: '#ff5a1f' });
  const fileInput = useRef<HTMLInputElement>(null);
  const [bulk, setBulk] = useState<{ operation: BulkOperation; amount: string; error: string; note: string }>({ operation: 'increase', amount: '', error: '', note: '' });

  useEffect(() => {
    const p = product.data;
    if (!p) return;
    const loaded: FormState = {
      name: p.name, description: p.description, sizeGuide: p.sizeGuide ?? '', price: String(p.price), salePrice: p.salePrice != null ? String(p.salePrice) : '', category: p.categoryId ?? '', gender: p.gender,
      sizes: p.sizes, colors: p.colors, stock: Object.fromEntries(Object.entries(p.stock ?? {}).map(([k, v]) => [k, String(v)])), images: p.images, isFeatured: !!p.isFeatured, isActive: p.isActive !== false,
      multiColour: p.colors.length > 0,
    };
    setForm(loaded);
    setOriginal(p.stock ?? {});
    setRevision(p.revision ?? 0);
    setSavedSnapshot(formSnapshot(loaded));
    setConflict(null);
    tracker.current.markSaved(p.images); // the saved product's images are protected: they are never discarded by this form
  }, [product.data]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  // The stock columns: one per colour, or a single colourless column (colour null, never a made-up name) when the product has no colours.
  const columns: (string | null)[] = form.multiColour ? form.colors.map((c) => c.name) : [null];
  // Whether the saved product had colours (the switch is checked against what the server holds, not what is on screen).
  const loadedColoured = (product.data?.colors.length ?? 0) > 0;
  const setMultiColour = (on: boolean) => {
    set('multiColour', on);
    setErrors((prev) => { const next = { ...prev }; delete next.colors; return next; });
  };

  // ---- leaving with unsaved changes -------------------------------------------------------------------------------------------
  const dirty = hasUnsavedChanges(formSnapshot(form), savedSnapshot);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  // In-app navigation (links, Cancel and the browser's Back button) asks first. Refresh and tab close use the browser's own prompt.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(LEAVE_MESSAGE)) blocker.proceed(); else blocker.reset();
  }, [blocker]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault(); ev.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // ---- uploads: nothing this form uploaded may be left behind unused -----------------------------------------------------------
  const discard = (urls: string[]) => { for (const url of urls) void adminService.discardUpload(url).catch(() => { /* best effort: the server also refuses to delete a file anything uses */ }); };
  // Closing the form (Cancel, navigation, leaving the page inside the app) without saving: discard what was uploaded here and not saved.
  useEffect(() => () => discard(tracker.current.orphans()), []);
  const removeImage = (url: string) => {
    set('images', form.images.filter((u) => u !== url));
    const gone = tracker.current.removed(url); // only an image uploaded in THIS session and not part of the saved product
    if (gone) discard([gone]);
  };
  // The product being edited, so its thumbnails follow the same photo rules as the storefront. New products have no slug yet.
  const slug = product.data?.slug;
  const toggleSize = (s: string) => set('sizes', form.sizes.includes(s) ? form.sizes.filter((x) => x !== s) : [...form.sizes, s]);
  const toggleColor = (c: ColorOption) => set('colors', form.colors.some((x) => x.name === c.name) ? form.colors.filter((x) => x.name !== c.name) : [...form.colors, c]);
  const addSize = () => {
    const s = customSize.trim();
    if (!s) return;
    if (s.length > 12) return toast('Sizes can be at most 12 characters', 'error');
    if (!form.sizes.includes(s)) set('sizes', [...form.sizes, s]);
    setCustomSize('');
  };
  const addColor = () => {
    const name = customColor.name.trim();
    if (!name) return toast('Give the colour a name', 'error');
    if (!form.colors.some((c) => c.name.toLowerCase() === name.toLowerCase())) set('colors', [...form.colors, { name, hex: customColor.hex }]);
    setCustomColor({ name: '', hex: customColor.hex });
  };

  // Bulk stock update changes the form state only. Nothing is sent to the server: saving still goes through save() and validate().
  const applyBulk = () => {
    const colorNames = columns;
    const result = applyBulkStock(bulk.operation, bulk.amount, form.sizes, colorNames, form.stock, variantKey);
    if (!result.ok) {
      setBulk((b) => ({ ...b, error: result.error, note: '' }));
      // Increase/Decrease refused because of invalid (non-empty) cells: highlight just those, with the same per-cell error saving uses
      if (result.field === 'cells') setErrors((prev) => ({ ...prev, ...result.cellErrors }));
      return;
    }
    setForm((f) => ({ ...f, stock: result.stock }));
    setErrors((prev) => { // every cell on the form now holds a valid number, so their stock errors are cleared
      const next = { ...prev };
      for (const s of form.sizes) for (const n of colorNames) delete next[stockFieldKey(variantKey(s, n))];
      return next;
    });
    setBulk((b) => ({ ...b, error: '', note: `Applied to ${form.sizes.length * colorNames.length} stock cells. Click "${isNew ? 'Create product' : 'Save changes'}" to keep them.` }));
  };

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    let count = form.images.length;
    for (const file of Array.from(files)) {
      if (count >= MAX_IMAGES) { toast(`A product can have at most ${MAX_IMAGES} images`, 'error'); break; }
      count += 1; setUploading((n) => n + 1);
      try { const { url } = await adminService.uploadImage(file); tracker.current.uploaded(url); setForm((f) => ({ ...f, images: [...f.images, url] })); setErrors((e) => ({ ...e, images: '' })); }
      catch (err) { count -= 1; toast(`${file.name}: ${(err as Error).message}`, 'error'); }
      finally { setUploading((n) => n - 1); }
    }
    if (fileInput.current) fileInput.current.value = '';
  };

  const validate = () => {
    const e: Record<string, string> = {};
    const price = Number(form.price); const sale = form.salePrice.trim() === '' ? null : Number(form.salePrice);
    if (form.name.trim().length < 2) e.name = 'Name must be at least 2 characters';
    if (form.description.trim().length < 10) e.description = 'Description must be at least 10 characters';
    if (form.price.trim() === '' || Number.isNaN(price) || price < 0) e.price = 'Enter a valid price';
    if (sale !== null && (Number.isNaN(sale) || sale < 0 || sale >= price)) e.salePrice = 'Sale price must be lower than the regular price';
    if (!form.category) e.category = 'Choose a category';
    if (!form.sizes.length) e.sizes = 'Choose at least one size';
    if (form.multiColour && !form.colors.length) e.colors = 'Add at least one colour, or answer No if this product has no colour options';
    if (!isNew) {
      // A switch between "with colours" and "without" is refused while stock would be lost or moved (see colourSwitchProblem).
      const switchMessage = colourSwitchProblem({ wasColoured: loadedColoured, nowColoured: form.multiColour, original, stock: form.stock, parse: parseStock });
      if (switchMessage) e.colors = switchMessage;
    }
    if (!form.images.length) e.images = 'Add at least one image';
    Object.assign(e, validateStock(form.sizes, columns, form.stock, variantKey));
    return e;
  };

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length) { toast('Please fix the highlighted fields', 'error'); return; }
    setBusy(true);
    // validate() has already guaranteed that every stock value is a valid non-negative integer, so nothing is coerced here
    const stockOf = (s: string, c: string | null) => parseStock(form.stock[variantKey(s, c)]);
    const base: Omit<ProductInput, 'salePrice' | 'variants'> = {
      name: form.name.trim(), description: form.description.trim(), sizeGuide: form.sizeGuide.trim(), price: Number(form.price), images: form.images, category: form.category,
      gender: form.gender, sizes: form.sizes, colors: form.multiColour ? form.colors : [], isFeatured: form.isFeatured, isActive: form.isActive,
    };
    try {
      if (isNew) {
        // One row per size and column: a colour, or null for a product without colour options. No colour name is ever invented.
        const variants = form.sizes.flatMap((size) => columns.map((c) => ({ size, color: c, stock: stockOf(size, c) })));
        const created = await adminService.createProduct({ ...base, salePrice: form.salePrice.trim() === '' ? undefined : Number(form.salePrice), variants });
        discard(tracker.current.afterSave(created.images ?? form.images));
        toast('Product created');
      } else {
        // ONE atomic request: the details and the stock edits are saved together or not at all. The server checks that nobody else saved
        // the details first (expectedRevision) and that every edited stock cell still holds the value that was shown (expectedStock).
        const stockChanges = buildStockChanges(form.sizes, columns, form.stock, original, variantKey, parseStock);
        const saved = await adminService.updateProduct(id!, { ...base, salePrice: form.salePrice.trim() === '' ? null : Number(form.salePrice), expectedRevision: revision, ...(stockChanges.length && { stockChanges }) });
        discard(tracker.current.afterSave(saved.images ?? form.images));
        toast('Product saved');
      }
      leaving.current = true; // saved: leaving now loses nothing
      navigate('/admin/products');
    } catch (err) {
      const failure = classifySaveError(err);
      if (failure.kind === 'stock-conflict') {
        // Somebody bought (or restocked) while this form was open, so NOTHING was saved. The form is NOT reset: everything typed stays. Only
        // the stock baselines (the "original" numbers saving compares against) are refreshed to the real current values.
        let next = refreshBaseline(original, failure.rows, variantKey);
        if (!failure.rows.length && id) { try { next = baselineFrom((await adminService.product(id)).stock ?? {}); } catch { /* keep the old baseline */ } }
        setOriginal(next);
        setErrors((prev) => ({ ...prev, ...Object.fromEntries(failure.rows.map((r) => [stockFieldKey(variantKey(r.size, r.color)), `Stock is now ${r.current}. Check your number, then save again.`])) }));
        toast(`${failure.message}`, 'error');
      } else if (failure.kind === 'product-conflict') {
        setConflict(failure.message); // changed by someone else: never overwritten silently, and never auto-reloaded over the admin's edits
        toast(failure.message, 'error');
      } else if (failure.kind === 'remove-with-stock') {
        setErrors((prev) => ({ ...prev, sizes: failure.rows.length ? `${failure.message} (${failure.rows.map((r) => `${r.size} / ${r.color}: ${r.current}`).join(', ')})` : failure.message }));
        toast(failure.message, 'error');
      } else if (failure.kind === 'fields') {
        setErrors(failure.fields);
        toast(failure.message, 'error');
      } else toast(failure.message, 'error');
    } finally { setBusy(false); }
  };

  if (!isNew && product.loading) return <div className="space-y-4">{[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse bg-white" />)}</div>;
  if (!isNew && product.error) return <ErrorState error={product.error} onRetry={product.reload} title="We could not load this product" />;
  if (!isNew && !product.data) return <p className="py-20 text-center text-neutral-500">Product not found. <Link to="/admin/products" className="font-semibold text-brand underline">Back to products</Link></p>;

  // What the store would show instead of the first saved photo (an approved photo or the product's placeholder). Empty when the store shows that photo itself.
  const storeCover = slug && form.images[0] && productImage(slug, form.images[0]).src !== form.images[0] ? productImage(slug, form.images[0]).src : null;

  return (
    <form onSubmit={save} noValidate className="max-w-5xl space-y-5">
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="max-w-prose">{conflict}</p>
          <button type="button" className="btn btn-outline !px-5 !py-2" onClick={() => { setConflict(null); product.reload(); }}>Load the latest version (discards my changes)</button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/admin/products" className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-neutral-600 hover:text-brand"><ArrowLeft size={16} /> Products</Link>
          <h1 className="text-5xl font-extrabold">{isNew ? 'New product' : 'Edit product'}</h1>
        </div>
        {!isNew && product.data && product.data.isActive !== false && <Link to={`/product/${product.data.slug}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-sm font-semibold text-neutral-600 hover:text-brand">View in store <ExternalLink size={15} /></Link>}
      </div>

      <Section title="Details">
        <div className="space-y-4">
          <Field label="Name" value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} maxLength={120} />
          <Field multiline label="Description" value={form.description} onChange={(e) => set('description', e.target.value)} error={errors.description} rows={4} maxLength={2000} />
          <Field multiline label="Size guide (optional)" value={form.sizeGuide} onChange={(e) => set('sizeGuide', e.target.value)} error={errors.sizeGuide} rows={4} maxLength={2000} hint="Plain text, one line per size, e.g. M: chest 96-100 cm. Shown to shoppers under the product." />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Price (${currencySymbol})`} type="number" min="0" step="0.01" inputMode="decimal" value={form.price} onChange={(e) => set('price', e.target.value)} error={errors.price} />
            <Field label={`Sale price (${currencySymbol}, optional)`} type="number" min="0" step="0.01" inputMode="decimal" value={form.salePrice} onChange={(e) => set('salePrice', e.target.value)} error={errors.salePrice} hint="Leave empty for no sale." />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="category" className="mb-1.5 block text-sm font-semibold">Category</label>
              <select id="category" className={`input ${errors.category ? '!border-red-500' : ''}`} value={form.category} onChange={(e) => set('category', e.target.value)} aria-invalid={!!errors.category}>
                <option value="">Choose a category...</option>
                {(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive === false ? ' (hidden)' : ''}</option>)}
              </select>
              {errors.category && <p role="alert" className="mt-1 text-sm text-red-600">{errors.category}</p>}
            </div>
            <div>
              <label htmlFor="gender" className="mb-1.5 block text-sm font-semibold">Gender</label>
              <select id="gender" className="input" value={form.gender} onChange={(e) => set('gender', e.target.value as Gender)}>
                <option value="men">Men</option><option value="women">Women</option><option value="unisex">Unisex</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-8 gap-y-3 pt-1">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#FF5A1F]" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Visible in the store</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#FF5A1F]" checked={form.isFeatured} onChange={(e) => set('isFeatured', e.target.checked)} /> Feature in Best Sellers</label>
          </div>
        </div>
      </Section>

      <Section title="Images" hint={`Up to ${MAX_IMAGES} photos (JPEG, PNG or WebP, max 5 MB each). The first image is the cover.`}>
        {storeCover && (
          <p data-store-image-note className="mb-3 border-l-4 border-brand bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
            The store is not showing the photos below. It shows {isPlaceholderSrc(storeCover) ? "this product's VORTEX placeholder" : 'this product\'s approved photo'} because the saved photo
            has not been approved for this product. Your saved photos are kept; a photo you upload here is shown in the store.
          </p>
        )}
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {form.images.map((url, i) => (
            <div key={url} className="group relative aspect-[4/5] bg-neutral-100">
              {/* The editor shows the file that was actually uploaded (an admin must see what they added); the storefront rules of productImage() only supply the fallback. */}
              <Img src={url} fallbackSrc={productImage(slug, url).src} alt={`Product image ${i + 1}`} className="h-full w-full object-cover" />
              {i === 0 && <span className="absolute left-1.5 top-1.5 bg-brand px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Cover</span>}
              <button type="button" aria-label={`Remove image ${i + 1}`} onClick={() => removeImage(url)} className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center bg-neutral-950/80 text-white hover:bg-red-600"><X size={14} /></button>
              {i > 0 && <button type="button" aria-label={`Make image ${i + 1} the cover`} onClick={() => set('images', [url, ...form.images.filter((u) => u !== url)])} className="absolute bottom-1.5 left-1.5 flex h-7 items-center gap-1 bg-white/90 px-2 text-[11px] font-semibold hover:bg-white"><Star size={12} /> Cover</button>}
            </div>
          ))}
          {Array.from({ length: uploading }).map((_, i) => <div key={`u${i}`} className="flex aspect-[4/5] animate-pulse items-center justify-center bg-neutral-100 text-xs text-neutral-400">Uploading...</div>)}
          {form.images.length + uploading < MAX_IMAGES && (
            <label className="flex aspect-[4/5] cursor-pointer flex-col items-center justify-center gap-1 border-2 border-dashed border-neutral-300 text-sm text-neutral-500 transition-colors focus-within:border-brand hover:border-brand hover:text-brand">
              <ImagePlus size={26} /> Add images
              <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => onFiles(e.target.files)} aria-label="Upload product images" />
            </label>
          )}
        </div>
        {errors.images && <p role="alert" className="mt-2 text-sm text-red-600">{errors.images}</p>}
      </Section>

      <Section title="Sizes & colours">
        <h3 className="mb-2 text-sm font-semibold">Sizes</h3>
        <div className="flex flex-wrap gap-2">
          {[...ALL_SIZES, ...form.sizes.filter((s) => !ALL_SIZES.includes(s))].map((s) => <button type="button" key={s} aria-pressed={form.sizes.includes(s)} onClick={() => toggleSize(s)} className={chip(form.sizes.includes(s))}>{s}</button>)}
        </div>
        <div className="mt-3 flex max-w-xs gap-2"><input className="input" placeholder="Custom size" aria-label="Custom size" value={customSize} maxLength={12} onChange={(e) => setCustomSize(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSize(); } }} /><button type="button" className="btn btn-outline !px-4 !py-2.5" onClick={addSize}>Add</button></div>
        {errors.sizes && <p role="alert" className="mt-2 text-sm text-red-600">{errors.sizes}</p>}

        <h3 className="mb-2 mt-6 text-sm font-semibold">Does this product have multiple colours?</h3>
        <div role="radiogroup" aria-label="Does this product have multiple colours?" className="flex gap-2">
          <button type="button" role="radio" aria-checked={form.multiColour} onClick={() => setMultiColour(true)} className={chip(form.multiColour)}>Yes</button>
          <button type="button" role="radio" aria-checked={!form.multiColour} onClick={() => setMultiColour(false)} className={chip(!form.multiColour)}>No</button>
        </div>
        {!form.multiColour && <p className="mt-2 text-sm text-neutral-500">Sold without colour options: each size has one stock count. No colour is recorded.</p>}
        {form.multiColour && (<>
        <h4 className="mb-2 mt-6 text-sm font-semibold">Colours</h4>
        <div className="flex flex-wrap gap-2">
          {[...FILTER_COLORS, ...form.colors.filter((c) => !FILTER_COLORS.some((p) => p.name === c.name))].map((c) => {
            const on = form.colors.some((x) => x.name === c.name);
            return <button type="button" key={c.name} aria-pressed={on} onClick={() => toggleColor(c)} className={`flex items-center gap-2 ${chip(on)}`}><span className="h-4 w-4 rounded-full border border-black/20" style={{ background: c.hex }} />{c.name}</button>;
          })}
        </div>
        <div className="mt-3 flex max-w-sm items-center gap-2">
          <input className="input" placeholder="Custom colour name" aria-label="Custom colour name" value={customColor.name} maxLength={30} onChange={(e) => setCustomColor({ ...customColor, name: e.target.value })} />
          <input type="color" aria-label="Custom colour value" value={customColor.hex} onChange={(e) => setCustomColor({ ...customColor, hex: e.target.value })} className="h-11 w-12 shrink-0 cursor-pointer border border-neutral-300 bg-white p-1" />
          <button type="button" className="btn btn-outline !px-4 !py-2.5" onClick={addColor}>Add</button>
        </div>
        </>)}
        {errors.colors && <p role="alert" className="mt-2 text-sm text-red-600">{errors.colors}</p>}
      </Section>

      <Section title="Stock" hint="Units available for every size and colour. Customers cannot order more than this.">
        {form.sizes.length > 0 && columns.length > 0 && (
          <div role="group" aria-labelledby="bulk-stock-title" className="mb-5 border border-neutral-200 bg-neutral-50 p-4">
            <h3 id="bulk-stock-title" className="text-sm font-semibold uppercase tracking-wider">Bulk stock update</h3>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start">
              <select aria-label="Bulk stock operation" className="input sm:!w-44" value={bulk.operation} onChange={(e) => setBulk({ ...bulk, operation: e.target.value as BulkOperation, error: '', note: '' })}>
                <option value="increase">Increase by</option>
                <option value="decrease">Decrease by</option>
                <option value="set">Set all to</option>
              </select>
              {/* Text (not type="number"), like the stock cells, so what was really typed is validated: "010", "2.5", "-1", "abc". Enter applies; it never submits the form. */}
              <input type="text" inputMode="numeric" autoComplete="off" placeholder="Amount" aria-label="Bulk stock amount" aria-invalid={!!bulk.error} aria-describedby={bulk.error ? 'bulk-stock-error' : undefined}
                className={`input sm:!w-32 ${bulk.error ? '!border-red-500' : ''}`} value={bulk.amount}
                onChange={(e) => setBulk({ ...bulk, amount: e.target.value, error: '', note: '' })}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyBulk(); } }} />
              <button type="button" className="btn btn-outline !px-6 !py-2.5" onClick={applyBulk}>Apply</button>
            </div>
            <p className="mt-2 text-xs text-neutral-500">Applies to every size and colour. Nothing is saved until you save the product.</p>
            {bulk.error && <p id="bulk-stock-error" role="alert" className="mt-2 text-sm text-red-600">{bulk.error}</p>}
            {bulk.note && !bulk.error && <p role="status" className="mt-2 text-sm text-neutral-700">{bulk.note}</p>}
          </div>
        )}
        {!form.sizes.length || !columns.length ? <p className="text-sm text-neutral-500">Choose at least one size{form.multiColour ? ' and one colour' : ''} to set stock.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-sm">
              <thead><tr><th className="py-2 pr-4 text-left font-semibold">Size</th>{columns.map((c) => c === null
                ? <th key="stock" className="px-2 py-2 text-left font-semibold">Stock</th>
                : <th key={c} className="px-2 py-2 text-left font-semibold"><span className="mr-1.5 inline-block h-3 w-3 rounded-full border border-black/20 align-middle" style={{ background: form.colors.find((x) => x.name === c)?.hex }} />{c}</th>)}</tr></thead>
              <tbody>
                {form.sizes.map((s) => (
                  <tr key={s} className="border-t border-neutral-200">
                    <th scope="row" className="py-2 pr-4 text-left font-semibold">{s}</th>
                    {columns.map((c) => {
                      const key = variantKey(s, c), errKey = stockFieldKey(key), err = errors[errKey], errId = `stock-err-${errKey.replace(/[^A-Za-z0-9_-]/g, '_')}`;
                      // Text (not type="number") so the characters that were really typed are validated, e.g. "020", "2.5", "-5", "abc".
                      const onStock = (value: string) => {
                        setForm((f) => ({ ...f, stock: { ...f.stock, [key]: value } }));
                        setErrors((prev) => {
                          const message = stockError(value);
                          if (message) return { ...prev, [errKey]: message };
                          if (!(errKey in prev)) return prev;
                          const next = { ...prev }; delete next[errKey]; return next;
                        });
                      };
                      return (
                        <td key={c ?? 'stock'} className="p-1.5 align-top">
                          <input type="text" inputMode="numeric" autoComplete="off" aria-label={c ? `Stock for ${s} ${c}` : `Stock for ${s}`} aria-invalid={!!err} aria-describedby={err ? errId : undefined}
                            className={`input !w-24 !px-3 !py-2 ${err ? '!border-red-500' : ''}`} value={form.stock[key] ?? ''} placeholder="0" onChange={(e) => onStock(e.target.value)} />
                          {err && <p id={errId} role="alert" className="mt-1 max-w-[11rem] whitespace-normal text-xs text-red-600">{err}</p>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="sticky bottom-0 -mx-4 flex gap-3 border-t border-neutral-200 bg-neutral-100/95 px-4 py-4 backdrop-blur sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
        <button className="btn btn-primary !px-8 !py-3" disabled={busy || uploading > 0}>{busy ? 'Saving...' : isNew ? 'Create product' : 'Save changes'}</button>
        <Link to="/admin/products" className="btn btn-outline !px-6 !py-3">Cancel</Link>
      </div>
    </form>
  );
}
