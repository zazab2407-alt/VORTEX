/**
 * Password reset by email. Rules:
 *  - the answer to "send me a link" is the same whether or not the address has an account, and is sent BEFORE looking the
 *    account up, so its timing says nothing either;
 *  - the token is 32 random bytes; the database holds only its SHA-256 hash; it expires and works once;
 *  - a successful reset signs out every existing session (the password change bumps tokenVersion);
 *  - the token and the link are never logged or returned by the API.
 */
import { createHash, randomBytes } from 'node:crypto';
import { User } from '../models/index.js';
import { config } from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isEmailConfigured, sendPasswordReset } from '../services/mailer.js';
import { clearAuthCookie } from '../utils/tokens.js';

export const RESET_TOKEN_MINUTES = 30;
/** One account receives at most one link in this period, however many addresses ask. */
export const RESET_RESEND_SECONDS = 120;
export const RESET_REQUESTED = 'If an account exists for that address, we have sent it a link to reset the password. Check your inbox and spam folder.';
export const RESET_UNAVAILABLE = 'Password reset by email is not available right now. Please use the Contact page.';
export const RESET_INVALID = 'This reset link is not valid or has expired. Please ask for a new one.';

export const hashResetToken = (token) => createHash('sha256').update(token).digest('hex');

/** Creates and emails a link, if the address belongs to an active account that was not sent one just now. */
export async function issueResetLink(email) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const lifetime = RESET_TOKEN_MINUTES * 60_000;
  const resendCutoff = new Date(now + lifetime - RESET_RESEND_SECONDS * 1000);
  const user = await User.findOneAndUpdate(
    { email: email.trim().toLowerCase(), isActive: true, $or: [{ passwordResetExpires: null }, { passwordResetExpires: { $lte: resendCutoff } }] },
    { passwordResetTokenHash: hashResetToken(token), passwordResetExpires: new Date(now + lifetime) },
    { new: true }
  );
  if (!user) return;
  // In the URL fragment, which browsers never send to a server, so the token does not appear in access logs
  await sendPasswordReset(user, `${config.clientUrls[0].replace(/\/+$/, '')}/reset-password#token=${token}`, { minutes: RESET_TOKEN_MINUTES });
}

export const forgotPassword = asyncHandler(async (req, res) => {
  // The same for every address, so it reveals nothing. Answered directly: production hides the text of thrown 5xx errors.
  if (!isEmailConfigured()) return res.status(503).json({ success: false, message: RESET_UNAVAILABLE });
  res.json({ success: true, message: RESET_REQUESTED });
  issueResetLink(req.body.email).catch((err) => console.error(`[auth] password reset email step failed (${err.name})`));
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  // Looking the token up and removing it is one operation: two requests can never both use it
  const user = await User.findOneAndUpdate(
    { passwordResetTokenHash: hashResetToken(token), passwordResetExpires: { $gt: new Date() }, isActive: true },
    { $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 } }
  ).select('+password');
  if (!user) throw ApiError.badRequest(RESET_INVALID);
  user.password = password;
  await user.save(); // hashes it and bumps tokenVersion: every session that existed before is now signed out
  clearAuthCookie(res); // no automatic sign-in; the customer logs in with the new password
  res.json({ success: true, message: 'Your password has been changed. Please log in.' });
});
