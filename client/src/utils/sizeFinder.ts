/** Pure helpers of the Size Finder: units, field checks, steps and the optional on-device memory. The recommendation itself is made by the server. */
export type MeasurementKey = 'chest' | 'bust' | 'waist' | 'hip' | 'shoulder' | 'neck' | 'inseam' | 'height' | 'weight';
export type LengthUnit = 'cm' | 'in';
export type WeightUnit = 'kg' | 'lb';
export type Fit = 'slim' | 'regular' | 'relaxed' | 'oversized';
export type Step = 'intro' | 'basics' | 'body' | 'fit' | 'result';

export const CM_PER_INCH = 2.54;
export const KG_PER_LB = 0.45359237;

export const MEASUREMENTS: Record<MeasurementKey, { label: string; how: string }> = {
  chest: { label: 'Chest', how: 'Wrap the tape around the fullest part of your chest, under your arms, keeping it level.' },
  bust: { label: 'Bust', how: 'Measure around the fullest part of your bust, keeping the tape level.' },
  waist: { label: 'Waist', how: 'Measure around your natural waist, the narrowest part above your navel. Do not pull tight.' },
  hip: { label: 'Hip', how: 'Stand with feet together and measure around the fullest part of your hips.' },
  shoulder: { label: 'Shoulder width', how: 'Measure across your back from one shoulder edge to the other.' },
  neck: { label: 'Neck', how: 'Measure around the base of your neck, leaving room for one finger.' },
  inseam: { label: 'Inseam', how: 'Measure from the top of your inner thigh down to your ankle bone.' },
  height: { label: 'Height', how: 'Stand straight without shoes.' },
  weight: { label: 'Weight', how: 'Your current weight.' },
};

export const FITS: Record<Fit, { label: string; hint: string }> = {
  slim: { label: 'Slim Fit', hint: 'Close to the body' },
  regular: { label: 'Regular Fit', hint: 'True to size' },
  relaxed: { label: 'Relaxed Fit', hint: 'A little extra room' },
  oversized: { label: 'Oversized Fit', hint: 'Loose and roomy' },
};

/** The same plausible ranges the server enforces (cm, weight in kg). The server check is the one that counts. */
export const LIMITS: Record<MeasurementKey, [number, number]> = {
  chest: [40, 200], bust: [40, 200], waist: [35, 200], hip: [40, 210], shoulder: [20, 80], neck: [20, 70], inseam: [30, 120], height: [90, 250], weight: [25, 300],
};

/** What the person typed. Height in inches is entered as feet + inches. */
export type Entries = Partial<Record<MeasurementKey | 'heightFt' | 'heightIn', string>>;
export interface Units { length: LengthUnit; weight: WeightUnit }

const round1 = (n: number) => String(Math.round(n * 10) / 10);
const parse = (s: string | undefined) => (s === undefined || s.trim() === '' ? undefined : Number(s.trim().replace(',', '.')));

/** The typed value in cm / kg; undefined when empty, NaN when it is not a number. */
export function metricValue(key: MeasurementKey, entries: Entries, units: Units): number | undefined {
  if (key === 'height' && units.length === 'in') {
    const ft = parse(entries.heightFt); const inch = parse(entries.heightIn);
    if (ft === undefined && inch === undefined) return undefined;
    return ((ft ?? 0) * 12 + (inch ?? 0)) * CM_PER_INCH;
  }
  const n = parse(entries[key]);
  if (n === undefined) return undefined;
  if (key === 'weight') return units.weight === 'lb' ? n * KG_PER_LB : n;
  return units.length === 'in' ? n * CM_PER_INCH : n;
}

export function fieldError(key: MeasurementKey, entries: Entries, units: Units): string | null {
  const v = metricValue(key, entries, units);
  if (v === undefined) return null; // every field is optional here; the server says when there is not enough
  const [lo, hi] = LIMITS[key];
  if (!Number.isFinite(v)) return 'Enter a number';
  return v < lo - 0.05 || v > hi + 0.05 ? `Check your ${MEASUREMENTS[key].label.toLowerCase()}: that looks wrong for the unit you chose` : null;
}

export function entriesFromMetric(values: Partial<Record<MeasurementKey, number>>, units: Units): Entries {
  const out: Entries = {};
  for (const [k, v] of Object.entries(values) as [MeasurementKey, number][]) {
    if (k === 'weight') out.weight = round1(units.weight === 'lb' ? v / KG_PER_LB : v);
    else if (k === 'height' && units.length === 'in') {
      const total = Math.round((v / CM_PER_INCH) * 10) / 10;
      out.heightFt = String(Math.floor(total / 12)); out.heightIn = round1(total % 12);
    } else out[k] = round1(units.length === 'in' ? v / CM_PER_INCH : v);
  }
  return out;
}

export function metricValues(keys: MeasurementKey[], entries: Entries, units: Units) {
  const out: Partial<Record<MeasurementKey, number>> = {};
  for (const k of keys) { const v = metricValue(k, entries, units); if (v !== undefined && Number.isFinite(v)) out[k] = v; }
  return out;
}

/** Switching units converts what was typed, so nothing has to be entered twice. Unreadable text is dropped. */
export const convertEntries = (entries: Entries, from: Units, to: Units): Entries =>
  entriesFromMetric(metricValues(Object.keys(MEASUREMENTS) as MeasurementKey[], entries, from), to);

/** The request body: numbers in the units the person chose (feet + inches become inches). */
export function requestMeasurements(keys: MeasurementKey[], entries: Entries, units: Units) {
  const metric = metricValues(keys, entries, units);
  return Object.fromEntries(Object.entries(metric).map(([k, v]) => [k, k === 'weight' ? (units.weight === 'lb' ? v! / KG_PER_LB : v) : units.length === 'in' ? v! / CM_PER_INCH : v]));
}

/** Only the steps this chart needs: no height/weight screen when the chart does not use them. */
export function stepsFor(keys: MeasurementKey[]): Step[] {
  const basics = keys.some((k) => k === 'height' || k === 'weight');
  return ['intro', ...(basics ? ['basics' as const] : []), 'body', 'fit', 'result'];
}

export const CONFIDENCE_LABEL: Record<string, string> = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence', insufficient: 'Insufficient data' };

// ---- Optional memory, on this device only. Nothing is saved unless the person ticks the box; the server never stores measurements.
export interface SavedFit { values: Partial<Record<MeasurementKey, number>>; units: Units; fit: Fit }
export const storageKey = (userId: string | null | undefined) => `vortex_fit_v1:${userId ?? 'guest'}`;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (given?: Store): Store | null => { try { return given ?? window.localStorage; } catch { return null; } };

export function loadSaved(key: string, given?: Store): SavedFit | null {
  try {
    const raw = JSON.parse(store(given)?.getItem(key) ?? 'null');
    if (!raw || typeof raw.values !== 'object' || !raw.values) return null;
    const values = Object.fromEntries(Object.entries(raw.values).filter(([k, v]) => k in MEASUREMENTS && typeof v === 'number' && Number.isFinite(v)));
    return { values, units: { length: raw.units?.length === 'in' ? 'in' : 'cm', weight: raw.units?.weight === 'lb' ? 'lb' : 'kg' }, fit: raw.fit in FITS ? raw.fit : 'regular' };
  } catch { return null; }
}
/** Keeps earlier measurements that this product did not ask for. */
export function saveFit(key: string, data: SavedFit, given?: Store): boolean {
  try {
    const before = loadSaved(key, given);
    store(given)!.setItem(key, JSON.stringify({ ...data, values: { ...before?.values, ...data.values } }));
    return true;
  } catch { return false; }
}
export function deleteSaved(key: string, given?: Store) { try { store(given)?.removeItem(key); } catch { /* storage blocked: nothing was saved */ } }
