/** Only used while the real highest price is unknown (loading, failed request) or the shop has no products. */
export const FALLBACK_PRICE_MAX = 150;
export const PRICE_MIN = 0;

/**
 * The price slider's range, from the highest price in the shop. A price already chosen (from a bookmarked address) is kept
 * inside the range. The step grows with the range so the slider stays usable.
 */
export function priceScale(highest: number | null | undefined, selected: (number | undefined)[] = []) {
  const known = typeof highest === 'number' && Number.isFinite(highest) && highest > 0 ? highest : FALLBACK_PRICE_MAX;
  const top = Math.max(known, ...selected.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
  const step = top <= 500 ? 5 : top <= 2000 ? 25 : top <= 10000 ? 100 : 500;
  return { min: PRICE_MIN, max: Math.ceil(top / step) * step, step };
}

export type PriceScale = ReturnType<typeof priceScale>;
