import bcrypt from 'bcryptjs';
import { User } from '../models/index.js';
import { authenticate } from '../middleware/auth.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { clearAuthCookie, setAuthCookie } from '../utils/tokens.js';
import { bcryptCandidate } from '../utils/passwordBytes.js';
import { config } from '../config/env.js';
import { revokeToken } from '../utils/sessionRevocation.js';
import { closeStreamsForToken } from '../services/adminEvents.js';
import { serializeUser } from '../utils/serializers.js';
import { isEmailConfigured, sendAccountExistsEmail, sendRegistrationOtpEmail } from '../services/mailer.js';
import { clientLink, OTP_LENGTH, OTP_RESEND_SECONDS, OTP_TTL_MINUTES, startRegistration } from '../services/registrationOtp.js';

// Compared against when the email is unknown, so "no such user" and "wrong password" take the same time
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', 12);
const BAD_LOGIN = 'Invalid email or password';
export const EMAIL_NOT_VERIFIED = 'This account was never confirmed. Please sign up again with this email address: we will send you a 6-digit code to finish creating it.';
export const EMAIL_NOT_VERIFIED_CODE = 'EMAIL_NOT_VERIFIED';
/** Identical for a new address and an existing one, so the response does not say which it was. */
export const REGISTRATION_ACCEPTED = `Almost done. We have emailed a ${OTP_LENGTH}-digit code to that address. If it can be used for a new account, enter the code to finish; it expires in ${OTP_TTL_MINUTES} minutes. Check your spam folder too.`;
/** Identical for every address, and for "email is not set up" and "email could not be sent": nothing was created, so nothing can log in. */
export const REGISTRATION_UNAVAILABLE = 'We could not send the verification code right now, so no account was created. Please try again later or use the Contact page.';

/**
 * Step 1 of registration: validate, store a PENDING sign-up and email a 6-digit code. Nothing that can log in is created here and
 * nobody is signed in. Without a working email service nothing is stored at all (fail closed). See services/registrationOtp.js for
 * the rules that keep new and existing addresses indistinguishable, and registrationController.js for steps 2 (verify) and 3 (resend).
 */
export const register = asyncHandler(async (req, res) => {
  if (!isEmailConfigured()) return res.status(503).json({ success: false, message: REGISTRATION_UNAVAILABLE }); // does not depend on the address
  const { name, email, password } = req.body; // role is never read from the request: everyone registers as a customer
  const address = email.trim().toLowerCase();
  const outcome = await startRegistration({ name, email: address, password });
  if (outcome.kind !== 'cooldown') {
    const result = outcome.kind === 'verify'
      ? await sendRegistrationOtpEmail({ email: address, name }, outcome.code, { minutes: OTP_TTL_MINUTES })
      : await sendAccountExistsEmail(outcome.user, { loginUrl: clientLink('/login'), resetUrl: clientLink('/forgot-password') });
    if (!result.sent) {
      await outcome.undo().catch(() => {}); // a sign-up whose code could not be delivered is removed again
      return res.status(503).json({ success: false, message: REGISTRATION_UNAVAILABLE });
    }
  }
  // No cookie, no user, no code. The same body for every address.
  res.status(202).json({ success: true, message: REGISTRATION_ACCEPTED, data: { email: address, codeLength: OTP_LENGTH, expiresInSeconds: OTP_TTL_MINUTES * 60, resendInSeconds: OTP_RESEND_SECONDS } });
});

export const login = asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email).trim().toLowerCase() }).select('+password');
  const ok = await bcrypt.compare(bcryptCandidate(req.body.password), user?.password ?? DUMMY_HASH); // never truncated: see utils/passwordBytes.js
  if (!user || !ok || !user.isActive) throw ApiError.unauthorized(BAD_LOGIN);
  // Only reached with the CORRECT password, so it tells a stranger nothing. `=== false`: accounts with no value (all older ones) pass.
  if (user.emailVerified === false) throw new ApiError(403, EMAIL_NOT_VERIFIED, [{ field: 'code', message: EMAIL_NOT_VERIFIED_CODE }]);
  setAuthCookie(res, user);
  res.json({ success: true, data: { user: serializeUser(user) } });
});

export const logout = asyncHandler(async (req, res) => {
  const token = req.cookies?.[config.cookie.name];
  clearAuthCookie(res); // the browser forgets the token whatever happens next
  if (token) await revokeToken(token); // and the server stops accepting it. A store failure is reported (503), not hidden
  closeStreamsForToken(token); // an admin's open live stream ends with the session, not at its next check
  res.json({ success: true, message: 'Logged out' });
});

/** "Is anyone logged in?" probe for the storefront: answers 200 either way, so anonymous shoppers never trigger a 401. */
export const session = (req, res, next) =>
  authenticate(req, res, (err) => {
    if (!err) return res.json({ success: true, data: { user: serializeUser(req.user) } });
    if (err.status === 401) return res.json({ success: true, data: { user: null } });
    next(err);
  });

export const me = (req, res) => res.json({ success: true, data: { user: serializeUser(req.user) } });

export const updateMe = asyncHandler(async (req, res) => {
  for (const k of ['name', 'phone', 'address', 'city']) if (req.body[k] !== undefined) req.user[k] = req.body[k]; // email, role, isActive can never be changed here
  await req.user.save();
  res.json({ success: true, data: { user: serializeUser(req.user) } });
});

export const changePassword = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+password');
  if (!(await bcrypt.compare(bcryptCandidate(req.body.currentPassword), user.password))) throw ApiError.badRequest('Your current password is incorrect', [{ field: 'currentPassword', message: 'Your current password is incorrect' }]);
  user.password = req.body.newPassword;
  await user.save(); // hashes the password and bumps tokenVersion: every other session is now signed out
  setAuthCookie(res, user); // this device stays signed in
  res.json({ success: true, message: 'Password updated' });
});
