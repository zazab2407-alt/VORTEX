// Product form: what to send, how to read a failed save, and when the form counts as "unsaved". Pure functions (no React), so Node tests them.

export interface StockRow { size: string; color: string | null; stock: number; expectedStock: number }
export interface ConflictRow { size: string; color: string | null; current: number }

/**
 * Only the stock cells the admin actually changed, each with the value that was shown when the form opened (`expectedStock`).
 * The server applies them only if every row still holds that value, so an edit can never overwrite sales made meanwhile.
 * `stockText` holds what was typed; validation has already guaranteed every cell is a valid non-negative whole number.
 */
export function buildStockChanges(
  sizes: readonly string[], colorNames: readonly (string | null)[], stockText: Record<string, string>, original: Record<string, number>,
  keyOf: (size: string, color: string | null) => string, parse: (text: string) => number,
): StockRow[] {
  const rows: StockRow[] = [];
  for (const size of sizes) for (const color of colorNames) {
    const key = keyOf(size, color);
    const stock = parse(stockText[key] ?? ''); const expectedStock = original[key] ?? 0;
    if (stock !== expectedStock) rows.push({ size, color, stock, expectedStock });
  }
  return rows;
}

type RawFieldError = { field?: string; message?: string; size?: string; color?: string | null; current?: number };
type ApiLikeError = { status?: number; message?: string; fieldErrors?: RawFieldError[] };

export type SaveFailure =
  | { kind: 'stock-conflict'; message: string; rows: ConflictRow[] }      // somebody bought (or an admin restocked) while the form was open
  | { kind: 'product-conflict'; message: string }                         // another admin saved the product's details first
  | { kind: 'remove-with-stock'; message: string; rows: ConflictRow[] }   // a size/colour with stock was un-ticked
  | { kind: 'fields'; message: string; fields: Record<string, string> }   // validation problems the server found, by form field
  | { kind: 'other'; message: string };

const rowsOf = (errors: RawFieldError[] | undefined): ConflictRow[] =>
  (errors ?? []).filter((e) => typeof e.size === 'string' && (typeof e.color === 'string' || e.color === null) && typeof e.current === 'number')
    .map((e) => ({ size: e.size as string, color: (e.color ?? null) as string | null, current: e.current as number }));

/** Reads a failed save. Anything that is a 409 about stock or the product itself must NOT reset the form: see ProductForm. */
export function classifySaveError(err: unknown): SaveFailure {
  const e = (typeof err === 'object' && err !== null ? err : {}) as ApiLikeError;
  const message = typeof e.message === 'string' && e.message ? e.message : 'The product could not be saved.';
  const errors = e.fieldErrors;
  if (e.status === 409) {
    if (errors?.some((x) => x.field === 'revision')) return { kind: 'product-conflict', message };
    if (errors?.some((x) => x.field === 'stock')) return { kind: 'stock-conflict', message, rows: rowsOf(errors) };
    if (errors?.some((x) => x.field === 'variants')) return { kind: 'remove-with-stock', message, rows: rowsOf(errors) };
    return { kind: 'stock-conflict', message, rows: [] }; // a 409 without details is still a conflict, never a reason to wipe the form
  }
  if (errors?.length) return { kind: 'fields', message, fields: Object.fromEntries(errors.filter((x) => x.field).map((x) => [String(x.field).split('.')[0], x.message ?? ''])) };
  return { kind: 'other', message };
}

/**
 * After a stock conflict: the new "original" numbers. ONLY the rows the server reported are refreshed (to their real current
 * value); every other row keeps its baseline. The typed values in the form are never touched by this.
 */
export function refreshBaseline(original: Record<string, number>, rows: readonly ConflictRow[], keyOf: (size: string, color: string | null) => string): Record<string, number> {
  const next = { ...original };
  for (const r of rows) next[keyOf(r.size, r.color)] = r.current;
  return next;
}

/** Same baseline, but from a freshly loaded product's stock map (used when the 409 listed no rows). */
export const baselineFrom = (stock: Record<string, number>): Record<string, number> => ({ ...stock });

/** A stable text form of everything the admin can edit, for "has anything changed?". Order of sizes/colours/images matters (the first image is the cover). */
export function formSnapshot(f: {
  name: string; description: string; sizeGuide: string; price: string; salePrice: string; category: string; gender: string;
  sizes: readonly string[]; colors: readonly { name: string; hex: string }[]; stock: Record<string, string>; images: readonly string[]; isFeatured: boolean; isActive: boolean;
  multiColour?: boolean;
}): string {
  const stock = Object.fromEntries(Object.entries(f.stock).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, String(v).trim()]));
  return JSON.stringify([f.name.trim(), f.description.trim(), f.sizeGuide.trim(), f.price.trim(), f.salePrice.trim(), f.category, f.gender, f.sizes, f.colors.map((c) => [c.name, c.hex]), stock, f.images, f.isFeatured, f.isActive, f.multiColour ?? true]);
}

/** True when there is something to lose: the form differs from what was loaded or last saved. */
export const hasUnsavedChanges = (current: string, saved: string | null): boolean => saved !== null && current !== saved;

export const LEAVE_MESSAGE = 'You have unsaved changes to this product. If you leave now they will be lost.';

/**
 * Client-side check of a colour-mode switch (a product with colours becoming one without, or the reverse), so the admin sees the
 * reason before saving. The server enforces the same rule atomically and never merges stock. Returns the message, or null when allowed.
 * Only a variant that holds stock blocks the switch. "Reserved" stock is not kept apart in this store: stock already sold is
 * simply no longer in the count, so a zero count is the only proof that nothing is held. `original` is the stock the form loaded with.
 */
export function colourSwitchProblem(opts: {
  wasColoured: boolean; nowColoured: boolean; original: Record<string, number>; stock: Record<string, string>;
  parse: (text: string) => number;
}): string | null {
  if (opts.wasColoured === opts.nowColoured) return null;
  // Switching to no colours affects the coloured rows; switching to colours affects the colourless rows.
  const affected = (key: string) => (opts.wasColoured ? !key.endsWith('|') : key.endsWith('|'));
  const keys = new Set([...Object.keys(opts.original), ...Object.keys(opts.stock)].filter(affected));
  for (const key of keys) {
    const typed = opts.stock[key];
    const typedStock = typed !== undefined && /^(0|[1-9][0-9]*)$/.test(typed) ? opts.parse(typed) : 0;
    const stored = opts.original[key] ?? 0;
    const holding = Math.max(stored, typedStock);
    if (holding > 0) {
      const [size, colour] = key.split('|');
      const label = colour ? `${size} / ${colour}` : size;
      return opts.wasColoured
        ? `Colours cannot be removed while ${label} has ${holding} in stock. Set its stock to 0 and save first, then remove the colours.`
        : `Colours cannot be added while ${label} (no colour) has ${holding} in stock. Set its stock to 0 and save first, then add colours.`;
    }
  }
  return null;
}