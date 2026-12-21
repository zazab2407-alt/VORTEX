/** Helpers for the 6-digit registration code screen. Pure functions (no browser or Vite APIs) so Node can test them. */

/** Must match OTP_LENGTH in server/src/services/registrationOtp.js. */
export const OTP_LENGTH = 6;
/** Used until the server's answer says otherwise. Must match OTP_TTL_MINUTES / OTP_RESEND_SECONDS on the server. */
export const DEFAULT_OTP_TTL_SECONDS = 10 * 60;
export const DEFAULT_RESEND_SECONDS = 60;

/** Keeps digits only (spaces, dashes, letters and full-width digits are dropped) and at most `max` of them. */
export const digitsOnly = (text: string, max = OTP_LENGTH): string => text.replace(/\D/g, '').slice(0, max);

export const isCompleteCode = (code: string): boolean => new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code);

/**
 * The new code after the customer typed, deleted or pasted `raw` into box `index`. The code is one string of digits, so boxes can
 * never get out of step with each other. Handles: one digit, deleting, typing over a filled box (which a browser reports as two
 * characters), a pasted or auto-filled code (SMS autofill puts the whole code in the first box), and a partial paste.
 */
export function applyOtpInput(value: string, index: number, raw: string): string {
  const digits = digitsOnly(raw);
  if (!digits) return value.slice(0, index) + value.slice(index + 1);
  if (digits.length >= OTP_LENGTH) return digits.slice(0, OTP_LENGTH);
  const at = Math.min(index, value.length);
  const previous = value[at];
  if (digits.length === 1) return value.slice(0, at) + digits + value.slice(at + 1);
  if (digits.length === 2 && previous !== undefined) {
    const typed = digits[0] === previous ? digits[1] : digits[0]; // the box already held `previous`; the other character is the new one
    return value.slice(0, at) + typed + value.slice(at + 1);
  }
  return (value.slice(0, at) + digits).slice(0, OTP_LENGTH); // a partial paste fills from this box onwards
}

/** Whole seconds left until `deadlineMs`, never negative. */
export const secondsLeft = (deadlineMs: number, nowMs: number): number => Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));

/** 125 -> "2:05". */
export const formatCountdown = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export type OtpFailure = 'invalid' | 'expired' | 'network' | 'rate' | 'unavailable';

/**
 * What went wrong when verifying. The server gives ONE answer for wrong, expired, used and locked codes (so it cannot be used to find out
 * which addresses have a sign-up waiting); the page knows locally whether its own 10 minutes are up, and says "expired" then.
 */
export function classifyVerifyFailure(status: number, locallyExpired: boolean): OtpFailure {
  if (locallyExpired) return 'expired';
  if (status === 0) return 'network';
  if (status === 429) return 'rate';
  if (status >= 500) return 'unavailable';
  return 'invalid';
}

export const OTP_FAILURE_MESSAGE: Record<OtpFailure, string> = {
  invalid: 'That code or password is not correct, or the code was already used. Check the newest email, or go back, enter your details again and ask for a new code.',
  expired: 'This code has expired. Ask for a new one and use the newest email.',
  network: 'We could not reach the server. Check your connection and try again.',
  rate: 'Too many attempts. Please wait a few minutes before trying again.',
  unavailable: 'Verification is not available right now. Please try again in a moment.',
};

/** Shown after "send a new code". The same for every address, exactly like the server's answer. */
export const RESEND_NOTICE = 'If a sign-up is waiting for that address, a new code is on its way. Check your inbox and spam folder. Once it arrives, it replaces the old code.';
