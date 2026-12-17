// The same phone rule the server enforces (server/src/validators/phone.js): the server checks again, this gives instant feedback.
// 7 to 15 digits; only digits, plain spaces, "-", ".", "(", ")" and ONE leading "+"; brackets balanced and not nested; not one repeated digit;
// no run of 3 or more separators.
const ALLOWED = /^\+?[0-9() \-.]+$/;

export function isValidPhone(value: unknown): boolean {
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
