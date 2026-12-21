import rateLimit from 'express-rate-limit';
import { config } from '../config/env.js';

const make = (windowMs, limit, message, extra = {}) =>
  rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test', message: { success: false, message }, ...extra });

/** Applied to every /api request. The limit comes from API_RATE_LIMIT (default 600 per 15 minutes per IP). */
export const createApiLimiter = ({ limit = config.apiRateLimit } = {}) => make(15 * 60 * 1000, limit, 'Too many requests. Please try again in a few minutes.');
export const apiLimiter = createApiLimiter();

/** Uploaded product photos served from /uploads (the API limiter does not cover them: they are not under /api). Per IP, per MINUTE. */
export const createUploadsLimiter = ({ limit = config.uploadsRateLimit } = {}) => make(60 * 1000, limit, 'Too many image requests. Please slow down and try again in a minute.');
export const uploadsLimiter = createUploadsLimiter();
/** Login, register and password change: 10 FAILED attempts per 15 minutes per IP (successful ones are not counted). */
export const authLimiter = make(15 * 60 * 1000, 10, 'Too many attempts. Please try again in 15 minutes.', { skipSuccessfulRequests: true });
/**
 * Account creation: EVERY registration attempt counts, successful or not. authLimiter above only counts failures, so before this
 * limiter an attacker could create unlimited accounts (each one costs a bcrypt hash) from one address. 20 per hour per IP leaves
 * room for a household, school or office behind one address while stopping automated sign-up floods.
 */
export const REGISTER_WINDOW_MS = 60 * 60 * 1000;
export const REGISTER_LIMIT = 20;
export const createRegisterLimiter = ({ windowMs = REGISTER_WINDOW_MS, limit = REGISTER_LIMIT } = {}) =>
  make(windowMs, limit, 'Too many accounts were created from this network. Please try again later.');
export const registerLimiter = createRegisterLimiter();
/** Password reset requests: every request counts (each one may send an email). */
export const forgotPasswordLimiter = make(60 * 60 * 1000, 5, 'Too many password reset requests. Please try again in an hour.');
/** Using a reset link: 10 FAILED attempts per 15 minutes per IP. */
export const resetPasswordLimiter = make(15 * 60 * 1000, 10, 'Too many attempts. Please try again in 15 minutes.', { skipSuccessfulRequests: true });
/**
 * Entering the emailed registration code: 10 FAILED attempts per 15 minutes per IP (successful ones are not counted). This is on top of
 * the per-code limit in the database (5 wrong guesses per code), which also holds when the guesses come from many addresses.
 */
export const OTP_VERIFY_WINDOW_MS = 15 * 60 * 1000;
export const OTP_VERIFY_LIMIT = 10;
export const createOtpVerifyLimiter = ({ windowMs = OTP_VERIFY_WINDOW_MS, limit = OTP_VERIFY_LIMIT } = {}) =>
  make(windowMs, limit, 'Too many attempts. Please try again in 15 minutes.', { skipSuccessfulRequests: true });
export const otpVerifyLimiter = createOtpVerifyLimiter();
/** Asking for a new code: every request counts (each may send an email). One address is also limited to one code per 60 seconds in the database. */
export const OTP_RESEND_WINDOW_MS = 60 * 60 * 1000;
export const OTP_RESEND_LIMIT = 10;
export const createOtpResendLimiter = ({ windowMs = OTP_RESEND_WINDOW_MS, limit = OTP_RESEND_LIMIT } = {}) =>
  make(windowMs, limit, 'Too many code requests. Please try again in an hour.');
export const otpResendLimiter = createOtpResendLimiter();
/** Guest order lookups: 10 FAILED lookups per 15 minutes per IP, so order numbers cannot be guessed. */
export const trackLimiter = make(15 * 60 * 1000, 10, 'Too many lookups. Please try again in 15 minutes.', { skipSuccessfulRequests: true });
/** Order placement and contact/newsletter style writes. */
export const writeLimiter = make(60 * 60 * 1000, 30, 'Too many submissions. Please try again later.');
/** Contact form: 5 messages per hour per IP. */
export const contactLimiter = make(60 * 60 * 1000, 5, 'You have sent several messages already. Please try again in an hour.');

/**
 * Per-ACCOUNT login throttle (approved design): 30 FAILED attempts per email within a fixed 15-minute window. It applies
 * to every email address the same way, existing or not, so the response reveals nothing about whether an account exists.
 * There is no permanent lockout: the window simply expires. Successful logins are not counted. The per-IP limiter above
 * still applies on top of this.
 */
export const ACCOUNT_LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const ACCOUNT_LOGIN_LIMIT = 30;
/** Key: the normalised email when one is supplied, otherwise the client IP (so malformed requests cannot share one bucket). */
const accountKey = (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return email ? `account:${email}` : `ip:${req.ip}`;
};
export const createAccountLoginLimiter = ({ windowMs = ACCOUNT_LOGIN_WINDOW_MS, limit = ACCOUNT_LOGIN_LIMIT } = {}) =>
  make(windowMs, limit, 'Too many attempts. Please try again in 15 minutes.', { skipSuccessfulRequests: true, keyGenerator: accountKey });
export const loginAccountLimiter = createAccountLoginLimiter();

/**
 * Password reset by code, per ADDRESS (the normalised email, whether or not an account exists, so the answer cannot reveal it).
 * Asking for codes: 5 per address per hour, on top of the per-IP limit above. Checking codes: 10 FAILED checks per address per 15 minutes.
 */
const emailKey = (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return email ? `reset:${email}` : `ip:${req.ip}`;
};
export const RESET_REQUEST_EMAIL_LIMIT = 5;
export const createResetRequestEmailLimiter = ({ windowMs = 60 * 60 * 1000, limit = RESET_REQUEST_EMAIL_LIMIT } = {}) =>
  make(windowMs, limit, 'Too many code requests for this address. Please try again in an hour.', { keyGenerator: emailKey });
export const resetRequestEmailLimiter = createResetRequestEmailLimiter();
export const createResetVerifyEmailLimiter = ({ windowMs = 15 * 60 * 1000, limit = 10 } = {}) =>
  make(windowMs, limit, 'Too many attempts. Please try again in 15 minutes.', { skipSuccessfulRequests: true, keyGenerator: emailKey });
export const resetVerifyEmailLimiter = createResetVerifyEmailLimiter();
