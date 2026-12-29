// Size / colour picking on the product page: what stays selected when availability changes, and the keyboard model of the two
// radio groups. Pure functions, so they are tested in Node.

export interface Selection { size: string | null; color: string | null }
/** Is this size/colour (null colour = a product without colours) available to buy now? Yes/no only: the count is never public. */
export type StockOf = (size: string, color: string | null) => boolean;
export interface Picked extends Selection { notice: string | null }

/**
 * The customer picked a colour. A size that is not sold in that colour cannot stay selected (it would be an impossible combination),
 * so it is cleared and the customer is told why.
 */
export function chooseColor(sel: Selection, color: string, stockOf: StockOf): Picked {
  if (sel.size && !stockOf(sel.size, color)) return { size: null, color, notice: `Size ${sel.size} is not available in ${color}. Please choose another size.` };
  return { size: sel.size, color, notice: null };
}

/** Same rule the other way round: picking a size clears a colour that is not available in it. */
export function chooseSize(sel: Selection, size: string, stockOf: StockOf): Picked {
  if (sel.color && !stockOf(size, sel.color)) return { size, color: null, notice: `${sel.color} is not available in size ${size}. Please choose another colour.` };
  return { size, color: sel.color, notice: null };
}

/**
 * The product data changed under the customer (stock refreshed, product edited). Anything selected that no longer exists, or a
 * pair that is now out of stock, is cleared, so "Add to cart" can never be offered for something that cannot be bought.
 */
export function reconcile(sel: Selection, stockOf: StockOf, sizes: readonly string[], colors: readonly string[]): Picked {
  let { size, color } = sel;
  const colourless = colors.length === 0; // a product without colour options: its stock rows have colour null
  let notice: string | null = null;
  if (size && !sizes.includes(size)) { notice = `Size ${size} is no longer offered. Please choose a size.`; size = null; }
  if (color && !colors.includes(color)) { notice = `${color} is no longer offered. Please choose a colour.`; color = null; }
  if (size && (colourless || color) && !stockOf(size, colourless ? null : color)) {
    notice = colourless ? `${size} is no longer available. Please choose again.` : `${size} / ${color} is no longer available. Please choose again.`;
    size = null; color = null;
  }
  return { size, color, notice };
}

/** True when `reconcile` changed something. */
export const changed = (a: Selection, b: Selection): boolean => a.size !== b.size || a.color !== b.color;

// ---- radio group keyboard model (WAI-ARIA radio group): arrows move AND select, Home/End jump, disabled options are skipped, it wraps.

/**
 * The value the key should select next, or null when the key is not a radio-group key (or nothing can be selected).
 * `from` is the value that has focus now (null if unknown).
 */
export function nextRadioValue(values: readonly string[], enabled: readonly boolean[], from: string | null, key: string): string | null {
  const usable = values.map((_, i) => i).filter((i) => enabled[i]);
  if (usable.length === 0) return null;
  const at = from === null ? -1 : values.indexOf(from);
  if (key === 'Home') return values[usable[0]];
  if (key === 'End') return values[usable[usable.length - 1]];
  const forward = key === 'ArrowRight' || key === 'ArrowDown';
  const backward = key === 'ArrowLeft' || key === 'ArrowUp';
  if (!forward && !backward) return null;
  if (forward) return values[usable.find((i) => i > at) ?? usable[0]];
  return values[[...usable].reverse().find((i) => i < at) ?? usable[usable.length - 1]];
}

/**
 * Roving tabindex: exactly ONE radio of a group is in the Tab order. The selected one if it is still enabled, otherwise the first
 * enabled one. (Tab enters the group once; arrows move inside it.) Returns null when no option is enabled.
 */
export function rovingTabStop(values: readonly string[], enabled: readonly boolean[], selected: string | null): string | null {
  const sel = selected === null ? -1 : values.indexOf(selected);
  if (sel >= 0 && enabled[sel]) return values[sel];
  const first = enabled.findIndex(Boolean);
  return first >= 0 ? values[first] : null;
}
