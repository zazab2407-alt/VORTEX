/** Only used while the real highest price is unknown (loading, failed request) or the shop has no products. */
export const FALLBACK_PRICE_MAX = 150;
export const PRICE_MIN = 0;

/**
 * The price slider's range, from the highest price in the shop. A price already chosen (from a bookmarked address) is kept
 * inside the range. The step grows with the range so the slider stays usable.
 */
export function priceScale(highest: number | null | undefined, selected: (number | undefined)[] = [], lowest?: number | null) {
  const known = typeof highest === 'number' && Number.isFinite(highest) && highest > 0 ? highest : FALLBACK_PRICE_MAX;
  const top = Math.max(known, ...selected.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
  const step = top <= 500 ? 5 : top <= 2000 ? 25 : top <= 10000 ? 100 : 500;
  // The slider starts at the cheapest price the shop actually sells (from the API), so "$0" is not offered when nothing costs that little.
  // Falls back to PRICE_MIN while the real lowest price is unknown (loading, failed request, empty shop).
  const min = typeof lowest === 'number' && Number.isFinite(lowest) && lowest >= PRICE_MIN && lowest < top ? Math.floor(lowest) : PRICE_MIN;
  return { min, max: Math.ceil(top / step) * step, step };
}

export type PriceScale = ReturnType<typeof priceScale>;
