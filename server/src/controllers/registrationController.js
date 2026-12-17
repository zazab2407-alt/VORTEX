/**
 * Steps 2 and 3 of registration with an emailed 6-digit code (step 1, `register`, is in authController.js). Rules:
 *  - a correct code CREATES the account and signs nobody in: the customer logs in afterwards with the password they chose;
 *  - every failure (no sign-up, wrong code, expired, used, too many guesses) gets the identical answer, so the response cannot be
 *    used to find out which addresses have a sign-up waiting;
 *  - "send me a new code" answers the same for every address and answers BEFORE looking anything up, so neither the text nor the
 *    timing says whether the address has a sign-up;
 *  - the code is never logged or returned. Nothing here logs request bodies or the code.
 */
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { isEmailConfigured, sendRegistrationOtpEmail } from '../services/mailer.js';
import { issueResendCode, OTP_RESEND_SECONDS, OTP_TTL_MINUTES, verifyRegistration } from '../services/registrationOtp.js';

export const OTP_INVALID_CODE = 'OTP_INVALID';
export const OTP_INVALID = 'That code is not correct, or it has expired or was already used. Check the code or ask for a new one.';
export const OTP_VERIFIED = 'Your email address is verified and your account is ready. You can now log in.';
export const RESEND_ACCEPTED = 'If a sign-up is waiting for that address, we have sent it a new code. The old code no longer works. Check your inbox and spam folder.';
export const RESEND_UNAVAILABLE = 'Email verification is not available right now. Please use the Contact page.';

export const verifyRegistrationCode = asyncHandler(async (req, res) => {
  const email = req.body.email.trim().toLowerCase();
  const result = await verifyRegistration({ email, code: req.body.otp });
  if (!result.ok) throw new ApiError(400, OTP_INVALID, [{ field: 'code', message: OTP_INVALID_CODE }]);
  res.status(201).json({ success: true, message: OTP_VERIFIED, data: { email } }); // no cookie, no user object: verifying is not logging in
});

export const resendRegistrationCode = asyncHandler(async (req, res) => {
  // The same for every address, so it reveals nothing. Answered directly: production hides the text of thrown 5xx errors.
  if (!isEmailConfigured()) return res.status(503).json({ success: false, message: RESEND_UNAVAILABLE });
  const email = req.body.email.trim().toLowerCase();
  res.status(202).json({ success: true, message: RESEND_ACCEPTED, data: { email, resendInSeconds: OTP_RESEND_SECONDS, expiresInSeconds: OTP_TTL_MINUTES * 60 } });
  sendNewCode(email).catch((err) => console.error(`[auth] registration resend step failed (${err.name})`));
});

async function sendNewCode(email) {
  const issued = await issueResendCode(email);
  if (!issued) return;
  const result = await sendRegistrationOtpEmail({ email, name: issued.pending.name }, issued.code, { minutes: OTP_TTL_MINUTES });
  if (!result.sent) await issued.undo();
}
