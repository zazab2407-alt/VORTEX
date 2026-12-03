/**
 * One phone rule for checkout and profile. Deliberately international (shops ship to many countries) but not loose:
 *  - only digits, spaces, "-", ".", "(", ")" and a single "+" which must be the very first character;
 *  - 7 to 15 digits in total (E.164 allows at most 15);
 *  - brackets must be balanced and are not nested;
 *  - not a run of one repeated digit ("0000000"), and no run of 3 or more separators in a row ("1-- --2").
 */
const ALLOWED = /^\+?[0-9() \-.]+$/; // plain spaces only: tabs and line breaks are not part of a phone number

export function isValidPhone(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (v.length < 7 || v.length > 30 || !ALLOWED.test(v)) return false;
  const digits = v.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  if (/[\s\-.()]{3,}/.test(v.replace(/^\+/, ''))) return false;
  let depth = 0;
  for (const ch of v) {
    if (ch === '(') { depth += 1; if (depth > 1) return false; } else if (ch === ')') { depth -= 1; if (depth < 0) return false; }
  }
  return depth === 0;
}

export const PHONE_MESSAGE = 'Please enter a valid phone number (7 to 15 digits, for example +20 100 123 4567)';
