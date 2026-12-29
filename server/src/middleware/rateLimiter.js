import rateLimit from 'express-rate-limit';
import { config } from '../config/env.js';
import { MongoRateLimitStore } from './mongoRateLimitStore.js';

// Every limiter made here gets its own counter namespace ("limiter-<n>", the order of creation: identical on every instance running the same code).
// With RATE_LIMIT_STORE=mongo (the production default) the counters live in the database and are shared by all instances; see mongoRateLimitStore.js.
// `distributed: false` keeps the two high-volume limiters (every /api request, every /uploads image) in memory: counting those in the database would
// add a write to each page view, and a per-instance count is acceptable for a limit that only stops floods.
let limiterSeq = 0;
const make = (windowMs, limit, message, { distributed = true, ...extra } = {}) => {
  const seq = limiterSeq++;
  const store = distributed && config.rateLimitStore === 'mongo' ? new MongoRateLimitStore({ name: `limiter-${seq}` }) : undefined;
  return rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test', message: { success: false, message }, ...(store ? { store } : {}), ...extra });
};

/** Applied to every /api request. The limit comes from API_RATE_LIMIT (default 600 per 15 minutes per IP). */
// The health check is never counted: a platform probes it every few seconds from one address, and visitors' traffic must not make it answer 429 (which restarts the service).
export const isHealthCheck = (req) => req.path === '/health'; // mounted under /api, so the path seen by the limiter is "/health"
export const createApiLimiter = ({ limit = config.apiRateLimit } = {}) =>
  make(15 * 60 * 1000, limit, 'Too many requests. Please try again in a few minutes.', { distributed: false, skip: (req) => config.env === 'test' || isHealthCheck(req) });
export const apiLimiter = createApiLimiter();

/** Uploaded product photos served from /uploads (the API limiter does not cover them: they are not under /api). Per IP, per MINUTE. */
export const createUploadsLimiter = ({ limit = config.uploadsRateLimit } = {}) => make(60 * 1000, limit, 'Too many image requests. Please slow down and try again in a minute.', { distributed: false });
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
/** Guest order lookups and cancellations. EVERY attempt counts, successful or not: a guest who knows an order number and email
 *  must not be able to probe pairs, or repeatedly read or cancel an order, without limit. 30 lookups per 15 minutes per IP leaves room
 *  for normal status checks. */
export const trackLimiter = make(15 * 60 * 1000, 30, 'Too many lookups. Please try again in 15 minutes.');
/** Guest cancellation: a tighter budget than lookup, since it changes an order. */
export const guestCancelLimiter = make(15 * 60 * 1000, 5, 'Too many cancellation attempts. Please try again in 15 minutes.');
/** Order placement and contact/newsletter style writes. */
export const writeLimiter = make(60 * 60 * 1000, 30, 'Too many submissions. Please try again later.');
/** Contact form: 5 messages per hour per IP. */
export const contactLimiter = make(60 * 60 * 1000, 5, 'You have sent several messages already. Please try again in an hour.');

/**
 * Guessing coupon codes through the cart quote: 20 REJECTED codes per 15 minutes per IP. Only a request that carries a code is looked at,
 * and only a code the quote REFUSES counts (the controller sets res.locals.couponRejected), so a shopper who keeps a valid code in the cart
 * is never counted, however often the cart is re-priced.
 *
 * Unlike the limiters above, going over the limit is NOT answered with 429: the storefront prices the cart on every change, and a 429 would
 * take the cart total away. The request carries on with req.couponThrottled = true, the cart is priced WITHOUT the coupon, and the answer
 * says the code check is paused (see cartController.quote). Placing an order with a code is limited separately by writeLimiter.
 */
export const COUPON_GUESS_WINDOW_MS = 15 * 60 * 1000;
export const COUPON_GUESS_LIMIT = 20;
const asksForCoupon = (req) => typeof req.body?.couponCode === 'string' && req.body.couponCode.trim() !== '';
export const createCouponGuessLimiter = ({ windowMs = COUPON_GUESS_WINDOW_MS, limit = COUPON_GUESS_LIMIT } = {}) =>
  make(windowMs, limit, 'Too many coupon codes were tried. Please wait a few minutes and try again.', {
    skipSuccessfulRequests: true,
    skip: (req) => config.env === 'test' || !asksForCoupon(req),
    requestWasSuccessful: (_req, res) => !res.locals.couponRejected,
    handler: (req, _res, next) => { req.couponThrottled = true; next(); },
  });
export const couponGuessLimiter = createCouponGuessLimiter();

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
/** Size recommendations: 60 per 15 minutes per IP, using the shared Mongo counter in production. */
export const sizeLimiter = make(15 * 60 * 1000, 60, 'Too many size requests. Please try again in a few minutes.');
