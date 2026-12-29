import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Ruler, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { sizeFinderService, type ChartData, type Recommendation } from '../services/sizeFinder';
import {
  CONFIDENCE_LABEL, FITS, MEASUREMENTS, convertEntries, deleteSaved, entriesFromMetric, fieldError, loadSaved, metricValues, requestMeasurements, saveFit, stepsFor, storageKey,
  type Entries, type Fit, type MeasurementKey, type Step, type Units,
} from '../utils/sizeFinder';
import SizeChartTable from './SizeChartTable';

interface Props {
  productId: string; chart: ChartData; color: string | null; userId?: string | null;
  onSelect: (size: string) => void; onClose: () => void;
}

/** Where on a simple figure each measurement is taken (our own drawing). */
const LINES: Partial<Record<MeasurementKey, [number, number, number, number]>> = {
  neck: [34, 24, 46, 24], shoulder: [20, 32, 60, 32], chest: [24, 44, 56, 44], bust: [24, 44, 56, 44], waist: [28, 60, 52, 60], hip: [25, 72, 55, 72], inseam: [40, 78, 40, 128], height: [72, 6, 72, 132],
};
function Figure({ measure }: { measure: MeasurementKey }) {
  const l = LINES[measure];
  if (!l) return null;
  return (
    <svg viewBox="0 0 80 138" className="h-24 w-14 shrink-0" aria-hidden="true">
      <g fill="none" stroke="#a3a3a3" strokeWidth="2">
        <circle cx="40" cy="13" r="8" />
        <path d="M34 25 L20 32 L14 66 M46 25 L60 32 L66 66 M24 36 L28 60 L25 74 L28 132 M56 36 L52 60 L55 74 L52 132 M40 80 L36 132 M40 80 L44 132" />
      </g>
      <line x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} stroke="#FF5A1F" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

const HEADINGS: Record<Step, string> = { intro: 'Find Your Perfect Fit', basics: 'Basic information', body: 'Your measurements', fit: 'How do you like it to fit?', result: 'Your recommendation' };

export default function SizeFinder({ productId, chart, color, userId, onSelect, onClose }: Props) {
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useDialogFocus(true, panel, onClose);

  const keys = chart.measurements.map((m) => m.key);
  const steps = stepsFor(keys);
  const saveKey = storageKey(userId);
  const [saved] = useState(() => loadSaved(saveKey));
  const [units, setUnits] = useState<Units>(saved?.units ?? { length: chart.unit, weight: 'kg' });
  const [entries, setEntries] = useState<Entries>(() => (saved ? entriesFromMetric(saved.values, saved.units) : {}));
  const [fit, setFit] = useState<Fit>(saved && chart.fits.includes(saved.fit) ? saved.fit : 'regular');
  const [remember, setRemember] = useState(Boolean(saved));
  const [hasSaved, setHasSaved] = useState(Boolean(saved));
  const [step, setStep] = useState<Step>('intro');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<Recommendation | null>(null);
  const [showChart, setShowChart] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  // Each new step is announced and Tab continues from its top. The first one keeps the focus the dialog gave it.
  const moved = useRef(false);
  useEffect(() => { if (moved.current) heading.current?.focus(); moved.current = true; }, [step]);

  const stepKeys = (s: Step) => keys.filter((k) => (k === 'height' || k === 'weight') === (s === 'basics'));
  const index = steps.indexOf(step);
  const go = (s: Step) => { setFailure(null); setStep(s); };

  const changeUnits = (next: Units) => { setEntries(convertEntries(entries, units, next)); setUnits(next); setErrors({}); };

  const submit = async () => {
    setBusy(true); setFailure(null);
    request.current?.abort();
    request.current = new AbortController();
    try {
      const data = await sizeFinderService.recommend({ productId, color, fit, lengthUnit: units.length, weightUnit: units.weight, measurements: requestMeasurements(keys, entries, units) }, request.current.signal);
      if (remember && saveFit(saveKey, { values: metricValues(keys, entries, units), units, fit })) setHasSaved(true);
      setResult(data); setStep('result');
    } catch (e) {
      if (!request.current.signal.aborted) setFailure((e as Error).message);
    } finally { setBusy(false); }
  };

  const next = (e: FormEvent) => {
    e.preventDefault();
    const found = Object.fromEntries(stepKeys(step).map((k) => [k, fieldError(k, entries, units)]).filter(([, v]) => v)) as Record<string, string>;
    setErrors(found);
    if (Object.keys(found).length) return;
    if (step === 'fit') void submit(); else go(steps[index + 1]);
  };

  const forget = () => { deleteSaved(saveKey); setHasSaved(false); setRemember(false); setEntries({}); };

  const input = (id: keyof Entries, label: string, suffix: string, described: string, invalid: boolean) => (
    <span className="flex items-center gap-2">
      <input id={`sf-${id}`} inputMode="decimal" autoComplete="off" aria-label={label} aria-describedby={described} aria-invalid={invalid}
        className={`input !text-base ${invalid ? '!border-red-500' : ''}`} value={entries[id] ?? ''} onChange={(e) => { setEntries({ ...entries, [id]: e.target.value }); setErrors(({ [id === 'heightFt' || id === 'heightIn' ? 'height' : id]: _fixed, ...rest }) => rest); }} />
      <span className="w-8 text-sm text-neutral-500">{suffix}</span>
    </span>
  );

  const field = (key: MeasurementKey) => {
    const m = MEASUREMENTS[key];
    const meta = chart.measurements.find((x) => x.key === key)!;
    const id = `sf-help-${key}`;
    const error = errors[key];
    const suffix = key === 'weight' ? units.weight : units.length;
    return (
      <fieldset key={key} className="border-b border-neutral-200 pb-4">
        <legend className="mb-1 font-semibold">{m.label} <span className="text-xs font-normal text-neutral-500">{meta.required ? '(key measurement)' : '(optional)'}</span></legend>
        <div className="flex gap-3">
          {step === 'body' && <Figure measure={key} />}
          <div className="min-w-0 flex-1">
            <p id={id} className="mb-2 text-xs text-neutral-500">{meta.instructions || m.how}</p>
            {key === 'height' && units.length === 'in'
              ? <div className="grid grid-cols-2 gap-3">{input('heightFt', 'Height, feet', 'ft', id, !!error)}{input('heightIn', 'Height, inches', 'in', id, !!error)}</div>
              : input(key, `${m.label} in ${suffix}`, suffix, id, !!error)}
            {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
          </div>
        </div>
      </fieldset>
    );
  };

  const toggle = <T extends string>(label: string, value: T, options: [T, string][], set: (v: T) => void) => (
    <div role="group" aria-label={label} className="flex border border-neutral-300">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => value !== v && set(v)}
          className={`h-11 min-w-16 px-3 text-sm font-semibold ${value === v ? 'bg-neutral-950 text-white' : 'hover:bg-neutral-100'}`}>{text}</button>
      ))}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="sf-title">
      <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={onClose} />
      <aside ref={panel} className="absolute inset-y-0 right-0 flex w-full max-w-md animate-slide-left flex-col bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <p className="flex items-center gap-2 font-display text-xl font-bold uppercase tracking-wide"><Ruler size={20} className="text-brand" /> Size Finder</p>
          <button onClick={onClose} aria-label="Close size finder" className="flex h-11 w-11 items-center justify-center"><X size={24} /></button>
        </header>
        <div className="h-1 bg-neutral-200" aria-hidden="true"><div className="h-full bg-brand transition-all" style={{ width: `${(index / (steps.length - 1)) * 100}%` }} /></div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          <h2 id="sf-title" ref={heading} tabIndex={-1} className="text-3xl font-extrabold outline-none">{HEADINGS[step]}</h2>

          {step === 'intro' && (
            <div className="mt-3 space-y-4">
              <p className="text-neutral-700">Answer a few quick questions and we'll recommend the best size for you.</p>
              <p className="bg-neutral-100 p-3 text-sm text-neutral-600">Your measurements are used only to recommend a size. We don't store them on our servers; you can choose to remember them on this device.</p>
              <button type="button" className="btn btn-primary w-full" onClick={() => go(steps[1])}>Get Started</button>
              {hasSaved && <button type="button" className="w-full py-2 text-sm underline" onClick={forget}>Delete my saved measurements</button>}
            </div>
          )}

          {(step === 'basics' || step === 'body' || step === 'fit') && (
            <form onSubmit={next} noValidate className="mt-4 space-y-4">
              {step !== 'fit' && (
                <div className="flex flex-wrap gap-3">
                  {toggle('Length unit', units.length, [['cm', 'cm'], ['in', 'ft / in']], (length) => changeUnits({ ...units, length }))}
                  {step === 'basics' && keys.includes('weight') && toggle('Weight unit', units.weight, [['kg', 'kg'], ['lb', 'lb']], (weight) => changeUnits({ ...units, weight }))}
                </div>
              )}
              {step !== 'fit' && stepKeys(step).map(field)}
              {step === 'fit' && (
                <>
                  <fieldset className="space-y-2">
                    <legend className="sr-only">Fit preference</legend>
                    {chart.fits.map((f) => (
                      <label key={f} className={`flex cursor-pointer items-center gap-3 border p-3 ${fit === f ? 'border-brand bg-brand/5' : 'border-neutral-300'}`}>
                        <input type="radio" name="sf-fit" className="h-5 w-5 accent-[#FF5A1F]" checked={fit === f} onChange={() => setFit(f)} />
                        <span><span className="block font-semibold">{FITS[f].label}</span><span className="text-xs text-neutral-500">{FITS[f].hint}</span></span>
                      </label>
                    ))}
                  </fieldset>
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[#FF5A1F]" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                    <span>Remember my measurements on this device (anyone using this browser while you are signed out or in can see them here).</span>
                  </label>
                </>
              )}
              {failure && <p role="alert" className="bg-red-50 p-3 text-sm text-red-700">{failure}</p>}
              <div className="flex gap-3">
                <button type="button" className="btn btn-outline !px-4" onClick={() => go(steps[index - 1])} aria-label="Back"><ArrowLeft size={18} /></button>
                <button type="submit" className="btn btn-primary flex-1" disabled={busy}>{busy ? 'Finding your best fit...' : step === 'fit' ? 'Get my size' : 'Continue'}</button>
              </div>
              <p className="sr-only" role="status">{busy ? 'Finding your best fit...' : ''}</p>
            </form>
          )}

          {step === 'result' && result && (
            <div className="mt-4 space-y-4">
              {result.status === 'recommended' ? (
                <>
                  <div className="border-2 border-brand p-5 text-center">
                    <p className="text-sm uppercase tracking-wider text-neutral-500">Your Recommended Size</p>
                    <p className="font-display text-6xl font-extrabold">{result.size}</p>
                    <p className="mt-1 inline-block bg-neutral-950 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white">{CONFIDENCE_LABEL[result.confidence]}</p>
                    <p className={`mt-3 text-sm font-semibold ${result.available ? 'text-green-700' : 'text-red-600'}`}>{result.available ? (color ? `In stock in ${color}` : 'In stock') : (color ? `Out of stock in ${color}` : 'Out of stock')}</p>
                  </div>
                  <p>{result.reason}</p>
                  {result.fitNote && <p className="text-sm text-neutral-600">{result.fitNote}</p>}
                  <ul className="text-sm">
                    {result.matched?.map((m) => (
                      <li key={m.key} className="flex justify-between border-b border-neutral-200 py-1.5">
                        <span>{MEASUREMENTS[m.key].label}</span>
                        <span className="text-neutral-600">{m.position === 'within' ? 'Within this size' : m.position === 'below' ? 'Below this size\'s range' : 'Above this size\'s range'}</span>
                      </li>
                    ))}
                  </ul>
                  {result.missing.length > 0 && <p className="text-sm text-amber-700">Add your {result.missing.map((k) => MEASUREMENTS[k].label.toLowerCase()).join(', ')} for a more reliable result.</p>}
                  {result.fitNotes && <p className="whitespace-pre-line bg-neutral-100 p-3 text-sm">{result.fitNotes}</p>}
                  {result.alternative && (
                    <div className="border border-neutral-300 p-3 text-sm">
                      <p>{result.alternative.reason}</p>
                      <button type="button" className="mt-2 py-2 font-semibold text-brand underline" onClick={() => { onSelect(result.alternative!.size); onClose(); }}>Select size {result.alternative.size}</button>
                    </div>
                  )}
                  {result.available && <button type="button" className="btn btn-primary w-full" onClick={() => { onSelect(result.size!); onClose(); }}>Select size {result.size}</button>}
                </>
              ) : (
                <p role="alert" className="bg-amber-50 p-4 text-amber-900">{result.reason}</p>
              )}
              <div className="grid gap-2">
                <button type="button" className="btn btn-outline w-full" onClick={() => go('body')}>Edit measurements</button>
                <button type="button" className="py-2 text-sm underline" onClick={onClose}>Choose my size myself</button>
                {hasSaved && <button type="button" className="py-2 text-sm underline" onClick={forget}>Delete my saved measurements</button>}
              </div>
            </div>
          )}

          <div className="mt-6 border-t border-neutral-200 pt-3">
            <button type="button" aria-expanded={showChart || (step === 'result' && result?.status !== 'recommended')} className="py-2 text-sm font-semibold underline" onClick={() => setShowChart((v) => !v)}>
              {showChart ? 'Hide size chart' : 'View size chart'}
            </button>
            {(showChart || (step === 'result' && result?.status !== 'recommended')) && <SizeChartTable chart={chart} />}
          </div>
        </div>
      </aside>
    </div>
  );
}
