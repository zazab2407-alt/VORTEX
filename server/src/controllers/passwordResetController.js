/**
 * Password reset by emailed code, in three steps. The page walks the customer through them:
 *  1. forgot-password: a 6-digit code is emailed to the address IF it belongs to an active account. The answer is the same for
 *     every address and is sent BEFORE the account is looked up, so its text and timing say nothing about whether the account exists.
 *  2. forgot-password/verify: the code is checked. A correct code gives a single-use reset token (valid for a few minutes).
 *     A wrong, expired, used or unknown code all get the same answer.
 *  3. reset-password: the reset token and the new password. The password changes only here, and every older session is signed out.
 * Nothing here creates an account, and nothing logs or returns a code or a password.
 */
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { isEmailConfigured, sendPasswordResetOtpEmail } from '../services/mailer.js';
import { clearAuthCookie } from '../utils/tokens.js';
import {
  consumeResetToken, issuePasswordResetCode, RESET_OTP_LENGTH, RESET_OTP_RESEND_SECONDS, RESET_OTP_TTL_MINUTES, RESET_TOKEN_MINUTES, verifyPasswordResetCode,
} from '../services/passwordResetOtp.js';

export const RESET_REQUESTED = `If an account exists for that address, we have emailed a ${RESET_OTP_LENGTH}-digit code to it. Enter the code to choose a new password. Check your inbox and spam folder too.`;
export const RESET_UNAVAILABLE = 'Password reset by email is not available right now. Please use the Contact page.';
export const RESET_CODE_INVALID = 'That code is not correct, or it has expired or was already used. Check the code, or ask for a new one.';
export const RESET_CODE_ACCEPTED = 'Code accepted. Choose your new password now.';
export const RESET_INVALID = 'This reset has expired or was already used. Please start again.';
export const RESET_DONE = 'Your password has been changed. Please log in with your new password.';

/**
 * Step 1. The code is issued (and its cooldown starts) BEFORE the answer, so the browser's countdown, which starts from the answer, can
 * never end while the server still refuses a new code. The database work is one write for every address, so the answer takes the same
 * time whether or not the address has an account. Production hides the text of thrown 5xx errors.
 */
export const forgotPassword = asyncHandler(async (req, res) => {
  if (!isEmailConfigured()) return res.status(503).json({ success: false, message: RESET_UNAVAILABLE });
  const email = req.body.email.trim().toLowerCase();
  const issued = await issuePasswordResetCode(email);
  // The same body for every address
  res.json({ success: true, message: RESET_REQUESTED, data: { codeLength: RESET_OTP_LENGTH, expiresInSeconds: RESET_OTP_TTL_MINUTES * 60, resendInSeconds: RESET_OTP_RESEND_SECONDS } });
  if (issued) sendIssuedCode(issued, email).catch((err) => console.error(`[auth] password reset code step failed (${err.name})`));
});

async function sendIssuedCode(issued, email) {
  const result = await sendPasswordResetOtpEmail({ email, name: issued.user.name }, issued.code, { minutes: RESET_OTP_TTL_MINUTES });
  // Not delivered: the previous code is put back, so the customer keeps the one they already have, and the cooldown re-opens
  if (!result.sent) await issued.undo();
}

/** Step 2. */
export const verifyResetCode = asyncHandler(async (req, res) => {
  const email = req.body.email.trim().toLowerCase();
  const result = await verifyPasswordResetCode(email, req.body.otp);
  if (!result.ok) throw new ApiError(400, RESET_CODE_INVALID, [{ field: 'code', message: 'RESET_CODE_INVALID' }]);
  res.json({ success: true, message: RESET_CODE_ACCEPTED, data: { resetToken: result.resetToken, expiresInSeconds: RESET_TOKEN_MINUTES * 60 } });
});

/** Step 3. No automatic sign-in: the customer logs in with the new password. */
export const resetPassword = asyncHandler(async (req, res) => {
  const user = await consumeResetToken(req.body.token, req.body.password);
  if (!user) throw ApiError.badRequest(RESET_INVALID);
  clearAuthCookie(res);
  res.json({ success: true, message: RESET_DONE });
});
