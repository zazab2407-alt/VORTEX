import bcrypt from 'bcryptjs';
import { User } from '../models/index.js';
import { authenticate } from '../middleware/auth.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { clearAuthCookie, setAuthCookie } from '../utils/tokens.js';
import { config } from '../config/env.js';
import { revokeToken } from '../utils/sessionRevocation.js';
import { serializeUser } from '../utils/serializers.js';
import { isEmailConfigured, sendAccountExistsEmail, sendVerificationEmail } from '../services/mailer.js';
import { clientLink, registerAccount, verificationLink, VERIFY_TOKEN_HOURS } from '../services/emailVerification.js';

// Compared against when the email is unknown, so "no such user" and "wrong password" take the same time
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', 12);
const BAD_LOGIN = 'Invalid email or password';
export const EMAIL_NOT_VERIFIED = 'Please confirm your email address before logging in. Open the link we emailed you, or ask for a new one.';
export const EMAIL_NOT_VERIFIED_CODE = 'EMAIL_NOT_VERIFIED';
/** Identical for a new address and an existing one, so the response does not say which it was. */
export const REGISTRATION_ACCEPTED = 'Almost done. We have emailed that address. If it can be used for a new account, the email contains a link to confirm it; you can log in once you have opened it. Check your spam folder too.';
/** Identical for every address, and for "email is not set up" and "email could not be sent": nothing was created, so nothing can log in. */
export const REGISTRATION_UNAVAILABLE = 'We could not send the confirmation email right now, so no account was created. Please try again later or use the Contact page.';

/**
 * Registration never signs anyone in. An account made here is unconfirmed and cannot log in until the emailed link is used.
 * Without a working email service nothing is created at all (fail closed). See services/emailVerification.js for the rules that
 * keep new and existing addresses indistinguishable.
 */
export const register = asyncHandler(async (req, res) => {
  if (!isEmailConfigured()) return res.status(503).json({ success: false, message: REGISTRATION_UNAVAILABLE }); // does not depend on the address
  const { name, email, password } = req.body; // role is never read from the request: everyone registers as a customer
  const outcome = await registerAccount({ name, email: email.trim().toLowerCase(), password });
  if (outcome.kind !== 'cooldown') {
    const result = outcome.kind === 'verify'
      ? await sendVerificationEmail(outcome.user, verificationLink(outcome.token), { hours: VERIFY_TOKEN_HOURS })
      : await sendAccountExistsEmail(outcome.user, { loginUrl: clientLink('/login'), resetUrl: clientLink('/forgot-password') });
    if (!result.sent) {
      await outcome.undo().catch(() => {}); // an account that could not be told about its link is removed; it could not log in anyway
      return res.status(503).json({ success: false, message: REGISTRATION_UNAVAILABLE });
    }
  }
  res.status(202).json({ success: true, message: REGISTRATION_ACCEPTED }); // no cookie and no user
});

export const login = asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email).trim().toLowerCase() }).select('+password');
  const ok = await bcrypt.compare(req.body.password, user?.password ?? DUMMY_HASH);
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
  if (!(await bcrypt.compare(req.body.currentPassword, user.password))) throw ApiError.badRequest('Your current password is incorrect', [{ field: 'currentPassword', message: 'Your current password is incorrect' }]);
  user.password = req.body.newPassword;
  await user.save(); // hashes the password and bumps tokenVersion: every other session is now signed out
  setAuthCookie(res, user); // this device stays signed in
  res.json({ success: true, message: 'Password updated' });
});
