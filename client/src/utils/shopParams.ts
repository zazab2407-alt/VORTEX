import type { Gender, ProductFilters, SortOption } from '../types';

// Everything the shop reads from the URL goes through here. The URL is user input (bookmarks, shared links, hand-edited,
// old links): nothing in it is trusted, and anything unusable is dropped quietly instead of reaching the API or the page title.

/** The storefront's default browsing order is random ('random'); the other values are explicit choices the customer makes. */
export const SORT_VALUES: readonly SortOption[] = ['random', 'newest', 'best', 'price-asc', 'price-desc'];
export const GENDER_VALUES: readonly Gender[] = ['men', 'women', 'unisex'];
export const COLLECTION_VALUES = ['new', 'best', 'sale'] as const;
export const SEARCH_MAX = 80;
export const MAX_PAGE = 10_000;
export const MAX_PRICE_PARAM = 1_000_000;

/** A trimmed value, or undefined when it is missing, blank, too long, or the text a broken link leaves behind ("undefined", "null", "NaN"). */
function cleanText(value: string | null, max: number): string | undefined {
  const v = value?.trim();
  if (!v || v.length > max) return undefined;
  if (/^(undefined|null|nan|\[object object\])$/i.test(v)) return undefined;
  return v;
}

/** A finite, non-negative plain decimal up to the limit, or undefined. Rejects NaN, Infinity ("1e999"), negatives, hex ("0x10"), exponents and text such as "12abc". */
function cleanNumber(value: string | null, max: number): number | undefined {
  const v = value?.trim();
  if (!v || !/^\d{1,9}(\.\d{1,4})?$/.test(v)) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
}

const oneOf = <T extends string>(allowed: readonly T[], value: string | null): T | undefined => (value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : undefined);

export function parseShopParams(params: URLSearchParams): ProductFilters {
  const minPrice = cleanNumber(params.get('minPrice'), MAX_PRICE_PARAM);
  const maxPrice = cleanNumber(params.get('maxPrice'), MAX_PRICE_PARAM);
  const rawPage = cleanNumber(params.get('page'), MAX_PAGE);
  return {
    q: cleanText(params.get('q'), SEARCH_MAX),
    category: cleanText(params.get('category'), 64),
    gender: oneOf(GENDER_VALUES, params.get('gender')),
    size: cleanText(params.get('size'), 24),
    color: cleanText(params.get('color'), 40),
    minPrice,
    maxPrice,
    collection: oneOf(COLLECTION_VALUES, params.get('collection')),
    sort: oneOf(SORT_VALUES, params.get('sort')) ?? 'random',
    page: Math.max(1, Math.floor(rawPage ?? 1)),
  };
}

const GENDER_TITLES: Record<Gender, string> = { men: "Men's Gear", women: "Women's Gear", unisex: 'Unisex Gear' };
export const COLLECTION_TITLES = { new: 'New Arrivals', best: 'Best Sellers', sale: 'Sale' } as const;

export function shopTitle(f: Pick<ProductFilters, 'collection' | 'gender' | 'q'>): string {
  if (f.collection) return COLLECTION_TITLES[f.collection];
  if (f.gender) return GENDER_TITLES[f.gender];
  if (f.q) return `Results for "${f.q}"`;
  return 'All Products';
}
