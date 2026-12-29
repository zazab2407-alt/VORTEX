# Changelog

Entries before 2026-11-28 are in `docs/archive/CHANGELOG.md`. The full history is in `git log`.

## 2026-12-29 (not committed yet)

- Size Finder: a rule-based size recommendation on the product page, with admin-managed size charts (`/admin/size-charts`). No chart is seeded; fit shifts are temporary defaults awaiting the owner's approval. See README, "Size Finder".
- New endpoints: `GET /api/products/:idOrSlug/size-chart`, `POST /api/size-recommendations` (60 per 15 minutes per IP), `/api/admin/size-charts`.
- Partial verification only (2026-12-27): 29 of 29 new server tests, 12 of 12 new client tests (before a later small fix in `SizeFinder.tsx`), 9 of 9 browser checks after it (desktop and mobile emulation). `tests/sizeRateLimit.test.mjs` has NOT been run. The full suites, build, image check and `git diff --check` have no confirmed result with these changes.

## 2026-12-27 (not committed yet)

- Verified by a full run on this machine: server 1652 of 1652, client 1117 of 1117, build and type-check pass. The 2026-12-23 coupon-message change and the upload-reference check are covered by it.

## 2026-12-23 (not committed yet)

- Every refused coupon code now gets the same answer, "This coupon code can't be applied to this order", at the cart quote and at checkout, so the answer no longer tells anyone trying codes which ones exist (it used to say "expired", "no longer active", "usage limit" or the minimum order for codes that exist). The real reason stays on the server and is logged by coupon id for codes that exist. Shoppers with an expired code or a basket under the minimum are no longer told why.
- `server/scripts/check-upload-references.mjs`: read-only check that every uploaded picture the database refers to (products, categories, orders) is on disk. A database backup does not contain the pictures, so run it after a restore.
- `client/src/pages/ProductDetail.tsx`: the mobile "Add to cart" bar now uses `available === false` (it still read the removed `stock`).

## 2026-12-21 (not committed yet)

- Guessing coupon codes through the cart quote is limited: 20 refused codes per 15 minutes per IP. A valid code kept in the cart is never counted. Over the limit the cart is still priced, without the coupon, and the answer says the code check is paused (no 429, so the cart total never disappears). Placing an order with a code is unchanged.
- The admin live order stream now ends when its session stops being valid: a logout ends its own streams at once, and a heartbeat check ends the stream of an admin who was demoted, deactivated, changed the password or whose token expired. A database outage is not treated as a logout.

## 2026-12-20 (not committed yet)

- Order confirmation emails now carry their product pictures INSIDE the message (inline `cid:` JPEG attachments, 144x180, made from the stored files; `server/src/services/emailImages.js`). Before, a store without a public https address (for example `CLIENT_URL=http://localhost:5173`) that sent real mail through SMTP sent an e-mail with no picture at all, because a mail provider can never fetch `localhost`. Embedded pictures need no public address, proxy or rate limit. The stored originals are never changed and nothing is written to disk. A picture that cannot be read falls back to a public link when the store has a public address, otherwise to the styled tile.
- Uploaded photos are also served as JPEG copies at `/uploads/email/<hash>.jpg` (used as the fallback link, because not every mail client shows WebP).
- `server/scripts/send-test-order-email.mjs --to <your own address>` sends one sample order e-mail through the store's real SMTP settings so the result can be checked in a real inbox.
- `server/scripts/check-email-image-urls.mjs` fetches real image addresses copied from an e-mail and reports status, content type and file type. It does not prove how Gmail shows the message; only a real send does.
- Fixed `client/tests/codeSplitting.test.mjs` (literal `\n` text inside a comment swallowed the code after it, so the file failed to load).

## 2026-12-15 (not committed yet)

- Store contact details are read from `server/store.local.json` (ignored by git).
- Returns and delivery terms published; privacy page explains data use and the customer's choices.
- Track Order tells signed-in customers to look in My Account.
- Default development promo code is now `WELCOME`.
- Order confirmation emails are queued in a database outbox and retried (`handoff/EMAIL_OUTBOX.md`).
- The cart stays in step between browser tabs.
- Registration now verifies the email address with a 6-digit code (10 minutes, 5 guesses, new code after 60 seconds) instead of an emailed link. The account is created only after the code is entered; until then only a pending sign-up exists. The old link endpoints and page are removed.

## 2026-12-12 to 2026-12-14

- Photo credits page, product photo caption and email credit line for CC BY images.
- Production refuses demo and test configuration values.
- Node and npm requirements declared.
- Reviewed product photos and owner-supplied AI images, with their licence records.
- Unisex shop filter, all categories on the home page, new-arrivals window, filter scroll fixes.

## 2026-12-02 to 2026-12-05

- Cash-on-delivery payment ledger, idempotent checkout and admin refunds.
- Per-account cart, wishlist stored with the account, email verification.
- Product image system: reviewed fallbacks, verified-photo registry and licence ledger.

## 2026-11-28 to 2026-11-30

- Security hardening, storefront improvements, admin stock tools.
