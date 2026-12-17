/** Validation for the Stock inputs of the admin product form. Pure functions, no imports, so they can be unit-tested directly. */

export const STOCK_ERROR = 'Please enter a valid number (0 or greater).';

/** Exactly "0" or a whole number without leading zeros. No sign, decimal point, exponent, spaces or letters. */
const STOCK_PATTERN = /^(0|[1-9][0-9]*)$/;

/** Returns the error message for one stock value, or null when it is valid. An empty or missing value is invalid. */
export const stockError = (raw: string | undefined | null): string | null =>
  typeof raw === 'string' && STOCK_PATTERN.test(raw) && Number.isSafeInteger(Number(raw)) ? null : STOCK_ERROR;

/** Key under which the error of one size/colour stock input is kept in the form's error map. */
export const stockFieldKey = (variantKey: string): string => `stock:${variantKey}`;

/**
 * Checks the stock input of every size/colour combination that is currently on the form.
 * Returns an error map keyed by stockFieldKey(variantKey); an empty object means every value is valid.
 */
export function validateStock(
  sizes: string[],
  colorNames: readonly (string | null)[],
  stock: Record<string, string>,
  variantKey: (size: string, color: string | null) => string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const size of sizes) {
    for (const color of colorNames) {
      const key = variantKey(size, color);
      const message = stockError(stock[key]);
      if (message) errors[stockFieldKey(key)] = message;
    }
  }
  return errors;
}

/** Converts a value that already passed stockError() to a number. Never call it on unvalidated input. */
export const parseStock = (raw: string): number => Number(raw);


/* ---- Bulk stock update (admin product form). Changes the form state only; nothing here talks to the server. ---- */

export type BulkOperation = 'increase' | 'decrease' | 'set';

export const BULK_AMOUNT_ZERO_ERROR = 'Enter an amount greater than 0.';
export const BULK_CELLS_ERROR = 'Some stock cells contain invalid values. Fix them first, or use "Set all to".';
export const BULK_TOO_LARGE_ERROR = 'That would make a stock value too large.';

/** Error message for the bulk amount, or null when it is valid. Same rules as one stock cell; Increase/Decrease also need more than 0. */
export const bulkAmountError = (raw: string | undefined | null, operation: BulkOperation): string | null => {
  const message = stockError(raw);
  if (message) return message;
  return operation !== 'set' && Number(raw) === 0 ? BULK_AMOUNT_ZERO_ERROR : null;
};

/**
 * On failure, `field` says what the message is about: the amount input, or the existing stock cells.
 * For 'cells', `cellErrors` holds the per-cell error (same key and message as validateStock) of each non-empty invalid cell.
 */
export type BulkResult =
  | { ok: true; stock: Record<string, string> }
  | { ok: false; error: string; field: 'amount' }
  | { ok: false; error: string; field: 'cells'; cellErrors: Record<string, string> };

/** A cell that shows nothing: an empty string, or no entry at all (a new product's cells start without one). Only these count as 0 in a bulk calculation. */
const isEmptyCell = (raw: string | undefined): boolean => raw === undefined || raw === '';

/**
 * Applies one bulk operation to every size/colour cell that is on the form and returns a NEW stock map (the input is never changed).
 * All or nothing: if anything is invalid, nothing changes and the reason is returned.
 * - The amount is validated with the same helper as a single stock cell (no empty value, sign, decimal, letters or leading zero).
 * - Increase/Decrease treat an EMPTY cell as 0 for the calculation only (empty + 10 = 10, empty - 10 = 0). Any other invalid cell
 *   (letters, decimals, negatives, leading zeros, spaces...) is never treated as 0: it blocks the whole operation. "Set all to"
 *   replaces every cell, so it is also the way to repair cells.
 * - Every processed cell ends up holding an explicit valid number, empty ones included.
 * - Decrease stops at 0. Values stay within the safe-integer range that stockError() accepts.
 * - Cells of sizes/colours that are no longer on the form are left exactly as they are.
 * This only prepares form values. Saving still checks every cell with validateStock(), so an empty cell the bulk update did not touch still blocks it.
 */
export function applyBulkStock(
  operation: BulkOperation,
  rawAmount: string,
  sizes: string[],
  colorNames: readonly (string | null)[],
  stock: Record<string, string>,
  variantKey: (size: string, color: string | null) => string,
): BulkResult {
  const amountMessage = bulkAmountError(rawAmount, operation);
  if (amountMessage) return { ok: false, error: amountMessage, field: 'amount' };
  const amount = parseStock(rawAmount);

  if (operation !== 'set') {
    const cellErrors: Record<string, string> = {};
    for (const size of sizes) {
      for (const color of colorNames) {
        const key = variantKey(size, color);
        const message = isEmptyCell(stock[key]) ? null : stockError(stock[key]);
        if (message) cellErrors[stockFieldKey(key)] = message;
      }
    }
    if (Object.keys(cellErrors).length) return { ok: false, error: BULK_CELLS_ERROR, field: 'cells', cellErrors };
  }

  const next = { ...stock };
  for (const size of sizes) {
    for (const color of colorNames) {
      const key = variantKey(size, color);
      const current = isEmptyCell(stock[key]) ? 0 : parseStock(stock[key]);
      const value = operation === 'set' ? amount : operation === 'increase' ? current + amount : Math.max(0, current - amount);
      if (!Number.isSafeInteger(value)) return { ok: false, error: BULK_TOO_LARGE_ERROR, field: 'amount' };
      next[key] = String(value);
    }
  }
  return { ok: true, stock: next };
}
