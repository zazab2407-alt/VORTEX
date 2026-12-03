/** Email verification helpers. Pure functions (no browser or Vite APIs) so Node can test them. */

/** The `code` the API puts in a 403 login answer when the password was right but the email address is not confirmed yet. Must match server/src/controllers/authController.js. */
export const EMAIL_NOT_VERIFIED_CODE = 'EMAIL_NOT_VERIFIED';
/** How long the emailed link works. Must match VERIFY_TOKEN_HOURS on the server. */
export const VERIFY_LINK_HOURS = 24;

/** True when a failed login says "confirm your email first" (so the page can offer a new link). */
export const needsEmailConfirmation = (status: number, fieldErrors?: { field: string; message: string }[]): boolean =>
  status === 403 && Boolean(fieldErrors?.some((e) => e.field === 'code' && e.message === EMAIL_NOT_VERIFIED_CODE));

/**
 * The token from a link like /verify-email#token=abc. It is in the fragment, which browsers never send to a server, so it stays out
 * of access logs. Returns '' when missing; anything that is not a plausible token is treated as missing.
 */
export function tokenFromHash(hash: string): string {
  if (hash.startsWith('?')) return ''; // a query string is not a fragment (URLSearchParams would silently drop the '?')
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
  return /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : '';
}

/** Shown after "send a new link". The same for every address, exactly like the server's answer. */
export const RESEND_NOTICE = 'If an account is waiting to be confirmed for that address, we have sent it a new link. Check your inbox and spam folder.';
