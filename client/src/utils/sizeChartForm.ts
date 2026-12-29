/** The admin size chart form as data, so its conversion and checks can be tested without a browser. The server validates again. */
import type { AdminSizeChart, SizeChartInput } from '../services/sizeFinder';
import { MEASUREMENTS, type Fit, type LengthUnit, type MeasurementKey } from './sizeFinder';

export interface ChartDraft {
  id?: string; name: string; brand: string; sizeSystem: string; target: 'men' | 'women' | 'unisex'; unit: LengthUnit; category: string; products: string[];
  measurements: Partial<Record<MeasurementKey, { required: boolean; instructions: string } | undefined>>;
  sizes: { label: string; ranges: Partial<Record<MeasurementKey, { min: string; max: string }>> }[];
  fits: Fit[]; fitNotes: string; isActive: boolean;
}

export const EMPTY_DRAFT: ChartDraft = {
  name: '', brand: '', sizeSystem: '', target: 'unisex', unit: 'cm', category: '', products: [], measurements: {},
  sizes: [{ label: '', ranges: {} }], fits: ['slim', 'regular', 'relaxed', 'oversized'], fitNotes: '', isActive: false,
};

const keysOf = (d: ChartDraft) => (Object.keys(MEASUREMENTS) as MeasurementKey[]).filter((k) => d.measurements[k]);
const num = (s: string | undefined) => (s === undefined || s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')));

export function draftFrom(c: AdminSizeChart): ChartDraft {
  return {
    id: c.id, name: c.name, brand: c.brand, sizeSystem: c.sizeSystem, target: c.target, unit: c.unit, category: c.category ?? '', products: c.products,
    measurements: Object.fromEntries(c.measurements.map((m) => [m.key, { required: m.required, instructions: m.instructions }])),
    sizes: c.sizes.map((s) => ({ label: s.label, ranges: Object.fromEntries(Object.entries(s.ranges).map(([k, r]) => [k, { min: String(r!.min), max: String(r!.max) }])) })),
    fits: c.fits, fitNotes: c.fitNotes, isActive: c.isActive,
  };
}

export function draftToInput(d: ChartDraft): SizeChartInput {
  const keys = keysOf(d);
  return {
    name: d.name.trim(), brand: d.brand.trim(), sizeSystem: d.sizeSystem.trim(), target: d.target, unit: d.unit, category: d.category || null, products: d.products,
    measurements: keys.map((key) => ({ key, required: d.measurements[key]!.required, instructions: d.measurements[key]!.instructions.trim() })),
    sizes: d.sizes.map((s) => ({ label: s.label.trim(), ranges: Object.fromEntries(keys.map((k) => [k, { min: num(s.ranges[k]?.min), max: num(s.ranges[k]?.max) }])) })),
    fits: d.fits, fitNotes: d.fitNotes.trim(), isActive: d.isActive,
  };
}

/** The first problem found, or null. */
export function draftProblems(d: ChartDraft): string | null {
  const input = draftToInput(d);
  if (input.name.length < 2) return 'Give the chart a name';
  if (!input.measurements.some((m) => m.key !== 'height' && m.key !== 'weight')) return 'Choose at least one body measurement, such as chest or waist';
  if (!input.sizes.length) return 'Add at least one size';
  const seen = new Set<string>();
  for (const s of input.sizes) {
    if (!s.label) return 'Every size needs a label';
    if (seen.has(s.label.toLowerCase())) return `Size ${s.label} is listed twice`;
    seen.add(s.label.toLowerCase());
    for (const m of input.measurements) {
      const r = s.ranges[m.key]!;
      const name = MEASUREMENTS[m.key].label.toLowerCase();
      if (!(r.min > 0) || !(r.max > 0)) return `Size ${s.label}: enter the minimum and maximum ${name}`;
      if (r.min > r.max) return `Size ${s.label}: the minimum ${name} is greater than the maximum`;
    }
  }
  return null;
}
