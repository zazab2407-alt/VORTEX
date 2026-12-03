import type { CartItem } from '../types';

// Pure helpers that check what was read back from localStorage before the app trusts it.
// No React, DOM or import.meta here, so the plain Node test runner can import this file (tests/storageShape.test.mjs).
// Nothing in this file mutates its input, generates keys, fills in defaults or coerces types: a value is kept as it was saved, or dropped.

/** The only part of the Web Storage API that reading needs. Tests pass a fake. */
export interface StorageReader {
  getItem(key: string): string | null;
}

/**
 * Reads and parses a saved value. Returns `initial` when the key is missing or empty, when the JSON is invalid,
 * or when storage throws. A value that parses but has the wrong shape is passed to `sanitize` instead of being trusted.
 */
export function readStored<T>(storage: StorageReader, key: string, initial: T, sanitize?: (value: unknown) => T): T {
  try {
    const raw = storage.getItem(key);
    if (!raw) return initial;
    const parsed: unknown = JSON.parse(raw);
    return sanitize ? sanitize(parsed) : (parsed as T);
  } catch {
    return initial;
  }
}

/** A saved list of product ids (the wishlist). Anything that is not an array becomes []; non-string entries are dropped. Order is kept. */
export function sanitizeIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const STRING_FIELDS = ['key', 'productId', 'slug', 'name', 'size', 'color'] as const;
const NUMBER_FIELDS = ['unitPrice', 'maxStock'] as const;

/**
 * True when `value` is a cart line the app can safely render and send to the server.
 * Checked against the CartItem type: every field is required except `image`, which may be absent.
 * `image` is `p.images[0]` when a line is added, so a product without images is saved without it (JSON drops undefined);
 * `Img` already shows the VORTEX fallback for a missing source. An image that is present must be a string.
 * Cart keys are not recomputed or compared with productId/size/color.
 */
export function isCartItem(value: unknown): value is CartItem {
  if (!isRecord(value)) return false;
  if (!STRING_FIELDS.every((f) => isText(value[f]))) return false;
  if (!NUMBER_FIELDS.every((f) => isFiniteNumber(value[f]))) return false;
  if (!Number.isInteger(value.quantity) || (value.quantity as number) < 1) return false;
  return value.image === undefined || isText(value.image);
}

/** A saved cart. Anything that is not an array becomes []; lines that fail isCartItem are dropped. Valid lines are returned as they were saved, in order. */
export function sanitizeCartItems(value: unknown): CartItem[] {
  return Array.isArray(value) ? value.filter(isCartItem) : [];
}

/** A saved coupon code: a non-blank string is kept as it was saved, anything else becomes null. */
export function sanitizeCoupon(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}
