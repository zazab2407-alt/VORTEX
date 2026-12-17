# Changelog

Entries before 2026-11-28 are in `docs/archive/CHANGELOG.md`. The full history is in `git log`.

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
