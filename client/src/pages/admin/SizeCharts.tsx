import { useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { adminService } from '../../services/admin';
import { adminSizeCharts, type AdminSizeChart, type SizeChartInput } from '../../services/sizeFinder';
import { useAsync } from '../../hooks/useAsync';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useToast } from '../../context/ToastContext';
import { ApiClientError } from '../../services/http';
import { FITS, MEASUREMENTS, type Fit, type LengthUnit, type MeasurementKey } from '../../utils/sizeFinder';
import { EMPTY_DRAFT, draftFrom, draftToInput, draftProblems, type ChartDraft } from '../../utils/sizeChartForm';
import SizeChartTable from '../../components/SizeChartTable';
import ConfirmDialog from '../../components/ConfirmDialog';
import ErrorState from '../../components/ErrorState';
import Field from '../../components/Field';

const KEYS = Object.keys(MEASUREMENTS) as MeasurementKey[];
const check = 'h-4 w-4 accent-[#FF5A1F]';

/** Search products and add them to the chart. The server refuses products whose sizes do not match. */
function ProductPicker({ chosen, names, onChange }: { chosen: string[]; names: Map<string, string>; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const { data, loading, error } = useAsync((s) => adminService.products({ q: q.trim(), limit: 8 }, s), [q]);
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">Linked products (a product uses its own chart before its category's chart)</legend>
      <ul className="mb-2 flex flex-wrap gap-2">
        {chosen.map((id) => (
          <li key={id} className="flex items-center gap-1 bg-neutral-100 px-2 py-1 text-sm">{names.get(id) ?? id}
            <button type="button" aria-label={`Unlink ${names.get(id) ?? id}`} onClick={() => onChange(chosen.filter((x) => x !== id))}><X size={14} /></button></li>
        ))}
      </ul>
      <Field label="Search products to link" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-1 max-h-48 overflow-y-auto">
        {error && <li className="text-sm text-red-600">Products could not be loaded.</li>}
        {loading && <li className="text-sm text-neutral-500">Searching...</li>}
        {data?.items.filter((p) => !chosen.includes(p.id)).map((p) => (
          <li key={p.id}><button type="button" className="w-full py-1.5 text-left text-sm hover:text-brand" onClick={() => { names.set(p.id, p.name); onChange([...chosen, p.id]); }}>+ {p.name} <span className="text-neutral-400">({p.sizes.join(', ')})</span></button></li>
        ))}
      </ul>
    </fieldset>
  );
}

export default function SizeCharts() {
  useDocumentTitle('Admin: size charts');
  const { toast } = useToast();
  const { data, loading, error, reload } = useAsync((s) => adminSizeCharts.list(s), []);
  const { data: categories } = useAsync((s) => adminService.categories(s), []);
  const [names] = useState(() => new Map<string, string>());
  const [draft, setDraft] = useState<ChartDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<AdminSizeChart | null>(null);

  const open = async (c?: AdminSizeChart) => {
    setProblem(null);
    setDraft(c ? draftFrom(c) : EMPTY_DRAFT);
    if (c?.products.length) { // show product names instead of ids
      try {
        await Promise.all(c.products.filter((id) => !names.has(id)).map(async (id) => names.set(id, (await adminService.product(id)).name)));
        setDraft((d) => (d ? { ...d } : d));
      } catch { /* the ids stay visible */ }
    }
  };
  const set = (patch: Partial<ChartDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const found = draftProblems(draft);
    if (found) return setProblem(found);
    setBusy(true); setProblem(null);
    const body: SizeChartInput = draftToInput(draft);
    try {
      if (draft.id) await adminSizeCharts.update(draft.id, body); else await adminSizeCharts.create(body);
      toast('Size chart saved'); setDraft(null); reload();
    } catch (err) {
      setProblem(err instanceof ApiClientError && err.fieldErrors?.length ? err.fieldErrors.map((f) => f.message).join('. ') : (err as Error).message);
    } finally { setBusy(false); }
  };

  const toggleActive = async (c: AdminSizeChart) => {
    try { await adminSizeCharts.update(c.id, { isActive: !c.isActive }); toast(c.isActive ? 'Chart switched off' : 'Chart switched on'); reload(); }
    catch (err) { toast((err as Error).message, 'error'); }
  };
  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    try { await adminSizeCharts.remove(toDelete.id); toast('Size chart deleted'); reload(); }
    catch (err) { toast((err as Error).message, 'error'); } finally { setBusy(false); setToDelete(null); }
  };

  const used = draft ? KEYS.filter((k) => draft.measurements[k]) : [];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-5xl font-extrabold">Size charts</h1>
        <button className="btn btn-primary !px-5 !py-3" onClick={() => void open()}><Plus size={18} /> Add size chart</button>
      </div>
      <p className="mb-4 text-sm text-neutral-600">Enter only measurements approved for the product. Size Finder recommends from these numbers and nothing else.</p>

      {draft && (
        <form onSubmit={save} noValidate className="mb-6 space-y-5 bg-white p-5" aria-label={draft.id ? 'Edit size chart' : 'New size chart'}>
          <div className="flex items-center justify-between"><h2 className="text-3xl font-extrabold">{draft.id ? 'Edit size chart' : 'New size chart'}</h2><button type="button" aria-label="Close form" onClick={() => setDraft(null)}><X size={22} /></button></div>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Chart name" value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} autoFocus />
            <Field label="Brand (optional)" value={draft.brand} onChange={(e) => set({ brand: e.target.value })} maxLength={60} />
            <Field label="Size system (optional)" value={draft.sizeSystem} onChange={(e) => set({ sizeSystem: e.target.value })} maxLength={30} placeholder="Alpha, EU, US, UK, Waist" />
            <label className="text-sm font-semibold">Target
              <select className="input mt-1.5" value={draft.target} onChange={(e) => set({ target: e.target.value as ChartDraft['target'] })}><option value="men">Men</option><option value="women">Women</option><option value="unisex">Unisex</option></select>
            </label>
            <label className="text-sm font-semibold">Unit for lengths (weight is always kg)
              <select className="input mt-1.5" value={draft.unit} onChange={(e) => set({ unit: e.target.value as LengthUnit })}><option value="cm">cm</option><option value="in">inches</option></select>
            </label>
            <label className="text-sm font-semibold">Category (optional)
              <select className="input mt-1.5" value={draft.category} onChange={(e) => set({ category: e.target.value })}>
                <option value="">Not linked to a category</option>
                {categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Measurements (mark the key ones the recommendation needs)</legend>
            {KEYS.map((key) => {
              const m = draft.measurements[key];
              const update = (value: ChartDraft['measurements'][MeasurementKey]) => set({ measurements: { ...draft.measurements, [key]: value } });
              return (
                <div key={key} className="flex flex-wrap items-center gap-3">
                  <label className="flex w-40 items-center gap-2 text-sm"><input type="checkbox" className={check} checked={!!m} onChange={(e) => update(e.target.checked ? { required: false, instructions: '' } : undefined)} /> {MEASUREMENTS[key].label}</label>
                  {m && (
                    <>
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className={check} checked={m.required} onChange={(e) => update({ ...m, required: e.target.checked })} /> Key</label>
                      <input className="input min-w-0 flex-1 !py-2" aria-label={`How to measure ${MEASUREMENTS[key].label} (optional)`} placeholder="How to measure (optional, a default text is shown)" maxLength={300} value={m.instructions} onChange={(e) => update({ ...m, instructions: e.target.value })} />
                    </>
                  )}
                </div>
              );
            })}
          </fieldset>

          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Sizes, smallest first (labels must match the product's sizes)</legend>
            <div className="space-y-2">
              {draft.sizes.map((s, i) => {
                const update = (next: ChartDraft['sizes'][number]) => set({ sizes: draft.sizes.map((x, j) => (j === i ? next : x)) });
                return (
                  <div key={i} className="flex flex-wrap items-end gap-3 border-b border-neutral-200 pb-2">
                    <label className="w-24 text-xs">Size<input className="input !py-2" value={s.label} maxLength={12} onChange={(e) => update({ ...s, label: e.target.value })} /></label>
                    {used.map((key) => (
                      <div key={key} className="flex gap-1">
                        {(['min', 'max'] as const).map((end) => (
                          <label key={end} className="w-24 text-xs">{MEASUREMENTS[key].label} {end}
                            <input className="input !py-2" inputMode="decimal" value={s.ranges[key]?.[end] ?? ''} onChange={(e) => update({ ...s, ranges: { ...s.ranges, [key]: { min: '', max: '', ...s.ranges[key], [end]: e.target.value } } })} />
                          </label>
                        ))}
                      </div>
                    ))}
                    <button type="button" aria-label={`Remove size ${s.label || i + 1}`} className="flex h-10 w-10 items-center justify-center border border-neutral-300" onClick={() => set({ sizes: draft.sizes.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
                  </div>
                );
              })}
            </div>
            <button type="button" className="btn btn-outline mt-2 !px-4 !py-2" onClick={() => set({ sizes: [...draft.sizes, { label: '', ranges: {} }] })}><Plus size={16} /> Add size</button>
          </fieldset>

          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 text-sm font-semibold">Fits offered to shoppers</legend>
            {(Object.keys(FITS) as Fit[]).map((f) => (
              <label key={f} className="flex items-center gap-2 text-sm"><input type="checkbox" className={check} checked={draft.fits.includes(f)} disabled={f === 'regular'}
                onChange={(e) => set({ fits: e.target.checked ? [...draft.fits, f] : draft.fits.filter((x) => x !== f) })} /> {FITS[f].label}</label>
            ))}
          </fieldset>
          <Field multiline label="Fit notes (optional)" value={draft.fitNotes} onChange={(e) => set({ fitNotes: e.target.value })} rows={2} maxLength={600} />
          <ProductPicker chosen={draft.products} names={names} onChange={(products) => set({ products })} />

          <div><h3 className="mb-2 text-xl font-bold">Preview</h3><SizeChartTable chart={draftToInput(draft)} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className={check} checked={draft.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Active (shoppers can use it)</label>
          {problem && <p role="alert" className="bg-red-50 p-3 text-sm text-red-700">{problem}</p>}
          <div className="flex gap-3"><button className="btn btn-dark !px-6 !py-3" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button><button type="button" className="btn btn-outline !px-6 !py-3" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      )}

      {error ? <ErrorState error={error} onRetry={reload} title="We could not load size charts" /> : (
        <div className="bg-white">
          {loading ? <p className="py-16 text-center text-neutral-500">Loading...</p> : !data?.length ? <p className="py-16 text-center text-neutral-500">No size charts yet. Size Finder stays off until you add one.</p> : (
            <ul className="divide-y divide-neutral-200">
              {data.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                  <div className="min-w-0 flex-1 basis-44"><p className="font-semibold">{c.name}</p><p className="text-xs text-neutral-500">{c.target} · {c.sizes.map((s) => s.label).join(', ')} · {c.products.length} linked {c.products.length === 1 ? 'product' : 'products'}{c.category ? ' · category linked' : ''}</p></div>
                  <button className="border border-neutral-300 px-3 py-1.5 text-xs font-semibold uppercase" onClick={() => void toggleActive(c)}>{c.isActive ? 'Active · switch off' : 'Inactive · switch on'}</button>
                  <div className="flex gap-1.5">
                    <button className="flex h-9 w-9 items-center justify-center border border-neutral-300 hover:border-neutral-950" aria-label={`Edit ${c.name}`} onClick={() => void open(c)}><Pencil size={16} /></button>
                    <button className="flex h-9 w-9 items-center justify-center border border-neutral-300 hover:border-red-600 hover:text-red-600" aria-label={`Delete ${c.name}`} onClick={() => setToDelete(c)}><Trash2 size={16} /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ConfirmDialog open={!!toDelete} title="Delete size chart?" message={`"${toDelete?.name}" will be deleted. A chart that is still linked to products or a category cannot be deleted.`} busy={busy} onConfirm={remove} onCancel={() => setToDelete(null)} />
    </div>
  );
}
