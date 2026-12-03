/**
 * Confirming an email address, and asking for a new link. Rules (see services/emailVerification.js for the token rules):
 *  - using a link signs nobody in: the customer logs in afterwards with the password they chose;
 *  - "send me a new link" answers the same for every address, and answers BEFORE looking the account up, so neither the text nor
 *    the timing says whether the address has an account;
 *  - every failure says the same thing, and the token is never logged or returned.
 */
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { isEmailConfigured } from '../services/mailer.js';
import { confirmEmail, issueVerificationLink } from '../services/emailVerification.js';

export const VERIFY_INVALID = 'This verification link is not valid or has expired. Please ask for a new one.';
export const VERIFY_DONE = 'Your email address is confirmed. You can now log in.';
export const RESEND_ACCEPTED = 'If an account is waiting to be confirmed for that address, we have sent it a new link. Check your inbox and spam folder.';
export const RESEND_UNAVAILABLE = 'Email verification is not available right now. Please use the Contact page.';

export const verifyEmail = asyncHandler(async (req, res) => {
  const user = await confirmEmail(req.body.token);
  if (!user) throw ApiError.badRequest(VERIFY_INVALID); // unknown, expired and already-used links are indistinguishable
  res.json({ success: true, message: VERIFY_DONE }); // no cookie, no user: confirming is not logging in
});

export const resendVerification = asyncHandler(async (req, res) => {
  // The same for every address, so it reveals nothing. Answered directly: production hides the text of thrown 5xx errors.
  if (!isEmailConfigured()) return res.status(503).json({ success: false, message: RESEND_UNAVAILABLE });
  res.json({ success: true, message: RESEND_ACCEPTED });
  issueVerificationLink(req.body.email).catch((err) => console.error(`[auth] verification email step failed (${err.name})`));
});
