# Review findings and their status (updated 2026-12-21)

## Size Finder: open before customers use it (added 2026-12-29)

1. **No approved size charts.** The owner must supply real ones; none are invented or seeded.
2. **Fit shifts are temporary** (slim -0.35, regular 0, relaxed +0.5, oversized +1.0 of the chart's step): owner's approval needed. See README.
3. **Verification incomplete.** Run and read the totals: `server` `npm run test:replica`; `client` `npm test`, `npx tsc -b`, `npm run build`, `npm run check:images`; `git diff --check`; the browser script `client/e2e/sizefinder.e2e.mjs`. `server/tests/sizeRateLimit.test.mjs` has never been run.
4. An interrupted server run (2026-12-28, log `%TEMP%\sf-server.log`) printed one failure and no totals: `not ok 3 - no enumeration: an unknown email gets the same throttled response as a real one`. Cause not investigated.
5. Not tried on a real phone or tablet (browser emulation only).
6. Chart validation does not check that sizes are entered smallest to largest, or that values are realistic. Two admins editing one chart: the last save wins (by code reading, not tested).
7. `server/.env` on this machine did not pass the start-up checks on 2026-12-27 (local `CLIENT_URL`, `MONGO_URI` naming the playground database). It was not changed.

## Fixed and tested

### 1. Coupon codes could be guessed through the cart quote (was Medium) - FIXED

`POST /api/cart/quote` had only the global limiter (about 2,400 guesses per hour per IP), and its answer confirms or refuses a code.

- `couponGuessLimiter` (`server/src/middleware/rateLimiter.js`): 20 REFUSED codes per 15 minutes per IP. Only requests that carry a code are looked at;
  only a code the quote refuses counts, so a valid code kept in the cart is never counted however often the cart is re-priced.
- Over the limit the answer is NOT a 429 (the storefront prices the cart on every change, and a 429 would take the total away). The cart is priced
  without the coupon and `coupon` is reported as `{ valid: false, error: 'Too many coupon codes were tried ...' }` (`cartController.quote`).
  Trade-off: while an address is paused, even a real code is not applied on the cart page; the checkout (`POST /orders`) validates the code itself
  and is not affected. The pause ends with the 15-minute window.
- Tests: `couponGuessLimiter.test.mjs` (8, no database; includes window expiry, per-IP isolation, non-string codes, off in the test environment) and
  `couponGuessQuote.test.mjs` (7, real route and real controller on a throwaway database). The unit test was mutation-checked: it fails when the
  refused-code counting is disabled and passes again when restored.
- IMPLEMENTED 2026-12-23 and VERIFIED 2026-12-27 (full server suite 1652 of 1652, 0 failed, 0 cancelled, 0 skipped). Original note: not yet verified by a passing full run (the terminal tool became unavailable right after the last edits; the full run before the final test
  edits was 1588 of 1591, the failures being the two `coupons.admin.test.mjs` assertions that are updated below, and `orderMailMultiItem.test.mjs`, which belongs to another
  session). Every refused code now answers "This coupon code can't be applied to this order" (`COUPON_REFUSED_MESSAGE` in `services/pricing.js`), at the quote and at
  checkout alike; the real reason and the coupon id sit under the Symbol `REFUSAL_REASON` (invisible to JSON) and `noteCouponRefusal` logs `{ coupon: <id>, reason }`
  for codes that EXIST only. Tests changed to match: `checkout.test.mjs` (the four refusal kinds are identical on the wire; the reason is kept for the operator; the minimum is
  not revealed), `coupons.admin.test.mjs` (three checkout assertions), `couponGuessQuote.test.mjs`. Left as they were on purpose: `Coupon.check` and its test in
  `phase3.test.mjs` (internal, still specific), and the redemption-time refusals in `orderService` / `checkoutRaces.test.mjs` (they happen only after a quote the same shopper
  already saw succeed, so they reveal nothing about unknown codes). RE-RUN DONE: the full suite passes.
- (history) decision taken by the owner on 2026-12-21: do not reveal the validity of a code to an attacker, keep the details internally:
  "This coupon code is not valid" (no such code) versus the reason from `Coupon.check` (expired, minimum not met, used up) tells a guesser that a code EXISTS.
  Planned change, NOT yet applied (it touches `services/pricing.js`, which another session is editing, and existing tests assert the current texts):
  in `buildQuote` return ONE message for every refusal (for example "This coupon code can't be applied to this order") and keep the real reason in a
  Symbol-keyed property on `coupon` (`coupon[REFUSAL_REASON]`: JSON.stringify ignores symbol keys, so it never reaches the client) for the server log and tests.
  `placeOrder` uses the same `buildQuote`, so checkout answers the same way. Before changing it, find every test that asserts a coupon text:
  `Select-String -Path server\tests\*.mjs -Pattern 'not valid|expired|Minimum|used up|usage limit|no longer'` and the client code that shows `coupon.error`.
  Cost to accept: a shopper with an expired code or a basket under the minimum is no longer told why.

### 2. An open admin live stream stayed authorised after logout, demotion or deactivation (was Medium-Low) - FIXED

- `adminSessionIsValid(token)` (`server/src/middleware/auth.js`) repeats the decisions `authenticate` + `requireRole('admin')` make: token valid and unexpired,
  user exists and active, token version current, token not revoked, role admin. It throws when the database or revocation store is unreachable.
- `services/adminEvents.js`: each stream opened with `{ token, validate }` (wired in `routes/adminRoutes.js`) is asked again on every 25 s heartbeat and ended
  with a `session-ended` event when invalid. An outage is NOT treated as a logout (the stream stays, asked again next time). Rounds never overlap.
  `closeStreamsForToken` is called by `logout`, so a logout ends its own streams at once. A stream opened without a session (the bus used on its own,
  or Express's `next` passed by mistake) is never re-checked, so the existing behaviour is unchanged.
- Tests: `adminEventsSession.test.mjs` (14, no database) and `adminEventsRevocation.test.mjs` (8, real app: logout, demotion, deactivation, password change by
  token version, reconnect refused, other sessions unaffected, no customer details in events, nothing left behind). The existing event and shutdown tests still pass.

## Reviewed and found sound

- Production start-up refuses `localhost`, plain http, placeholder domains, demo coupons, test database names and a missing `MAIL_FROM` with SMTP (exercised by running the config with each bad value).
- Orders: prices, discounts and totals come only from the database; idempotency claim, transactions, atomic stock reservation and restore-once on cancel exist and are covered by race tests.
- Routing: everything under `/api/admin` is behind `requireAdmin`; product writes use `requireAdmin`; the wishlist and "my orders" need a login and have no user id in their URLs; guest tracking needs the order number AND the email and only matches guest orders.
- Sessions: the user is re-loaded on every request; token version and logout revocation are checked; the JWT algorithm is pinned (no `alg: none`); the cookie is `httpOnly`, with `secure` and `sameSite` from config.
- CSRF: every state-changing request needs `X-Requested-With: vortex-web`, and a browser `Origin`, when present, must pass the same policy CORS uses (`csrfGuard`, `originPolicy`, `originAgreement` tests).
- Uploads: memory storage, 5 MB, one file, no extra fields; the image is decoded and re-encoded before anything is written.

## Not reviewed yet

A real backup-then-restore run on a `vortex_test_*` database made by this review (the existing `backupRestore.test.mjs` already does one in the suite), and
everything in the feature list (Wishlist is already implemented and routed; the rest has not been started).

## Reviewed 2026-12-23 (by reading and pattern search; nothing needed changing)

- XSS: the client has no `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `javascript:` or `target="_blank"` without `rel`; the only `href`/`src` built from data are the photo-credit ledger, the store's own contact
  config and images (`<img src>` does not run script). No `location` redirects, no CSV export. The server builds no HTML and runs no commands. E-mail text is escaped (`esc`), covered by tests.
- Uploads (`services/imageService.js`): the file's real content decides (must decode as JPEG, PNG or WebP; SVG, GIF and animated images are refused), 40 megapixel cap, re-encoded to WebP (strips metadata and
  any hidden payload), random name, created with `wx`, partial file removed on failure.
- Backup and restore scripts: the protected databases are refused before the backup is read or any connection is made; `--force-drop` only for `vortex_test_*`; SHA-256 and AES-GCM checked before the first
  write; counts compared afterwards. Gap that was open: uploaded pictures are NOT in a database backup. New, read-only: `scripts/check-upload-references.mjs` (service `services/uploadReferences.js`, test
  `uploadReferences.test.mjs`, 6 tests, passing in the 2026-12-27 full run) lists referenced pictures missing from the uploads folder after a restore.
- SPA security headers: the API has a strict CSP; the storefront has NO header file in the repository (no `vercel.json`, `_headers`). `SECURITY_HARDENING.md` gives a CSP and says it was never tried in a real browser.
  It must be set where the storefront is hosted (launch blocker, depends on the host and the API origin for `connect-src`).
- Build note: `npm run build` asks `https://vortex-client-1v29.vercel.app/api/products` for the sitemap and gets 404, so `sitemap.xml` has no product pages. Set `SITEMAP_API_URL` to the real API at launch.

## Review of the rate limiter for several server instances (2026-12-21, by reading; no change needed)

Another session already built `MongoRateLimitStore` (`middleware/mongoRateLimitStore.js`, default store in production, `RATE_LIMIT_STORE`): one atomic upsert per hit, so
two instances cannot lose a hit; counters survive restarts; `decrement` and `resetKey` exist (so `skipSuccessfulRequests` limiters such as the coupon-guess one work
unchanged); a database outage degrades to per-instance counting with one warning a minute; the two high-volume limiters (all `/api`, all `/uploads`) stay per instance
on purpose. `TRUST_PROXY` is a number of proxies (default 1 in production, 0 otherwise), never `true`. The coupon-guess limiter is built with the same `make()`, so it is
shared across instances in production.
Risks that remain: (1) limiter names are `limiter-<creation order>`, so adding a limiter in the middle of the file renumbers the ones after it; during a rolling deploy two
versions would briefly share a counter under different meanings (short-lived, low impact; explicit names would remove it). (2) `TRUST_PROXY=1` is right for one proxy; behind
two (CDN plus load balancer) the owner must set 2, otherwise every visitor looks like the proxy's address and shares one limit. (3) The admin live stream (`adminEvents.js`) is
in memory per instance: with several instances an admin connected to one does not see orders placed on another. That needs a shared bus and is not built.

## Fixed during the stabilisation pass of 2026-12-21

`client/src/pages/ProductDetail.tsx`: the mobile "Add to cart" bar still read `stock === 0` (a variable the stock-privacy change had removed) at lines 285-286; it now uses
`available === false`, like the main button. `tsc -b` passes after it. (The client tests were not re-run after this edit: the terminal tool became unavailable in that turn.)

## Broken by ANOTHER session's work in progress (not touched, not fixed here)

At the last full run (1563 server tests) one file failed to load: `server/tests/serializers.test.mjs` imports `PUBLIC_STOCK_CAP`, which `server/src/utils/serializers.js`
no longer exports (that file is modified in the working copy: public product JSON now sends `inStock` instead of `stock`/`totalStock`). The client is mid-change too:
`client/src/pages/ProductDetail.tsx` still reads `stock` (two TypeScript errors, and the client tests fail on it). Whoever owns the stock-privacy change should finish it
(update the serializer test, the client, and anything else that reads `stock`) and re-run server and client tests before this is committed.

## Verification run of 2026-12-27 (this machine, isolated temporary mongod on 27018, concurrency 2)

- Server: 1652 tests, 1652 pass, 0 fail, 0 cancelled, 0 skipped. Client: tsc -b exit 0, 1117 of 1117 tests pass, build exit 0. git diff --check clean on source, tests, scripts, handoff and CHANGELOG (the only reports come from tracked node_modules).
- Two defects in uploadReferences.test.mjs (mine) were found by that run and fixed: raw inserts into categories need a unique 
ame AND slug, and the fake hashes must be hex characters ([a-f0-9]), as the service requires.
- Earlier failures that belonged to other sessions' unfinished work (serializers.test.mjs, orderMailMultiItem.test.mjs) pass now.
- Not run: a browser, real SMTP, any deployment. sitemap.xml still has no product pages until SITEMAP_API_URL points at the real API.
