# Pending fixes found by code review (2026-12-21)

Both items below were found by READING the code. Neither was reproduced by running anything, and no source file was changed for them,
because the session that found them could no longer run commands (tests, build) on this computer. Implement each one together with
its tests in a session that can run `npm run test:replica`, and do not mark it done before the tests pass.

## 1. Coupon codes can be guessed through the cart quote (Medium)

**Where:** `server/src/routes/cartRoutes.js` (`POST /api/cart/quote`) and `server/src/services/pricing.js` (`buildQuote`).

**Evidence:** the route has no limiter of its own, only the global one (`API_RATE_LIMIT`, default 600 requests per 15 minutes per IP).
`buildQuote` answers every code with `coupon: { code, valid, error }`, so a guess is confirmed or refused in the response. The messages also
differ: "This coupon code is not valid" (no such code) versus the reason from `Coupon.check` (expired, minimum not met, used up), and the
second kind confirms that the code exists. Codes are short (`VORTEX10`, `WELCOME15`, `WELCOME`). Placing an order with a code is already
limited (`writeLimiter`, 30 per hour), so the quote is the weak spot. About 2,400 guesses per hour per IP are possible today.

**Why not a plain status-based limiter:** a rejected code returns HTTP 200, so `skipSuccessfulRequests` alone cannot count it. And a 429
would break the cart: the storefront sends the applied code with every re-quote, so a blocked IP would lose its cart totals.

**Proposed fix (keeps pricing working, pauses only the coupon check):**

```js
// server/src/middleware/rateLimiter.js  (express-rate-limit 7.5.1 supports requestWasSuccessful and a handler that calls next)
export const COUPON_GUESS_WINDOW_MS = 15 * 60 * 1000;
export const COUPON_GUESS_LIMIT = 20; // REJECTED codes per window per IP
export const createCouponGuessLimiter = ({ windowMs = COUPON_GUESS_WINDOW_MS, limit = COUPON_GUESS_LIMIT } = {}) => rateLimit({
  windowMs, limit, standardHeaders: true, legacyHeaders: false,
  skip: (req) => config.env === 'test' || typeof req.body?.couponCode !== 'string' || !req.body.couponCode.trim(),
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => !res.locals.couponRejected,
  handler: (req, _res, next) => { req.couponThrottled = true; next(); },
});
export const couponGuessLimiter = createCouponGuessLimiter();

// cartRoutes.js: router.post('/quote', couponGuessLimiter, blockAdminShopping, quoteBody, validate, ctrl.quote);

// cartController.js quote():
//   const q = await buildQuote({ items, couponCode: req.couponThrottled ? undefined : couponCode });
//   if (req.couponThrottled && typeof couponCode === 'string' && couponCode.trim())
//     q.coupon = { code: couponCode.trim().toUpperCase(), valid: false, error: 'Too many coupon codes were tried. Please wait a few minutes and try again.' };
//   else if (q.coupon && !q.coupon.valid) res.locals.couponRejected = true;
```

**Tests to add** (follow how the existing limiter tests exercise `createOtpVerifyLimiter` and friends, because `make()` skips the limit in
the test environment): 20 rejected codes from one IP are answered normally; the 21st is answered with the cart priced and
`coupon.valid === false` with the throttle message (never a 429, never prices missing); valid codes do not count; requests without a code
are never throttled; a different IP is unaffected; the throttle also applies when the code exists but is expired. Check the storefront still
shows the cart total when the coupon message is the throttle one.

**Residual risk after the fix:** the "exists but expired" message still reveals that a code exists. Making all rejections use one message would
remove that, but changes what shoppers are told ("expired" is useful), so it is a decision for the store owner.

## 2. An open admin live stream stays authorised after logout, demotion or deactivation (Medium-Low)

**Where:** `server/src/services/adminEvents.js` (`streamOrderEvents`), behind `requireAdmin` in `adminRoutes.js`.

**Evidence:** `authenticate` re-checks the user on every request (active, token version, revocation), but a stream is authenticated once, when
it opens. `adminEvents.js` keeps only the response objects, with no user, token or expiry. After the admin logs out in another tab, is
demoted, is deactivated, or changes the password, the already-open stream keeps receiving `order.created` events until the browser closes it.
No test covers this (`adminOrderEvents.test.mjs` covers the connect-time checks, replay, shutdown is in `shutdownStreams.test.mjs`).
What an event carries is limited (order number, total, item count, time, guest flag; no customer details, covered by tests), which is why
the severity is not higher.

**Proposed fix:** keep `{ userId, token, tokenVersion }` per stream (taken from `req.user` and the cookie at connect time). On each heartbeat
tick (25 s), re-run the same checks `authenticate` makes (user exists and is active and still `admin`, `tokenVersion` unchanged, `isRevoked(token)`
false) and end the stream when any fails. Also export `closeStreamsForToken(token)` and call it from the logout controller so a logout ends its
own stream at once. A failed check because the store is unreachable must not end streams.

**Tests to add:** logout ends that session's stream; demoting the admin, deactivating the account and changing the password each end the
stream within one heartbeat (use a short heartbeat in tests); a second admin's stream is unaffected; an unreachable revocation store keeps
streams open; no timer or listener is left after the last stream ends.

## Reviewed and found sound (by reading; the existing tests for these pass in the last full run)

- Production start-up refuses `localhost`, plain http, placeholder domains, demo coupons, test database names and a missing `MAIL_FROM` with SMTP (also exercised by running the config with each bad value).
- Orders: prices, discounts and totals come only from the database; the idempotency claim, transactions, atomic stock reservation and restore-once on cancel are in place and covered by race tests.
- Routing: everything under `/api/admin` is behind `requireAdmin`; product writes use `requireAdmin`; the wishlist and "my orders" need a login, and the wishlist has no user id in its URLs; guest tracking needs the order number AND the email and only matches guest orders.
- Sessions: the user is re-loaded on every request; token version and logout revocation are checked.
- Uploads: memory storage, 5 MB, one file, no extra fields; the image is decoded and re-encoded before anything is written.

## Not reviewed yet (still open from the review list)

CSRF and cookie flags, XSS beyond e-mail output, the upload content checks inside `imageService`, `TRUST_PROXY` behaviour, backup and restore
scripts on `vortex_test_*` databases, and everything from the feature list (Wishlist is already implemented and routed, the rest has not been started).
