
/** Email verification helpers. Pure functions (no browser or Vite APIs) so Node can test them. The 6-digit code helpers are in registrationOtp.ts. */

/** The `code` the API puts in a 403 login answer when the password was right but the account was never confirmed (it was started before codes existed). Must match server/src/controllers/authController.js. */
export const EMAIL_NOT_VERIFIED_CODE = 'EMAIL_NOT_VERIFIED';

/** True when a failed login says "this account was never confirmed" (so the page can point to signing up again). */
export const needsEmailConfirmation = (status: number, fieldErrors?: { field: string; message: string }[]): boolean =>
  status === 403 && Boolean(fieldErrors?.some((e) => e.field === 'code' && e.message === EMAIL_NOT_VERIFIED_CODE));
