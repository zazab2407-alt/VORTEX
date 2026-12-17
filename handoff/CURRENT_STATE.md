# Current state (2026-12-15)

## Git
Branch `project-sync/full-project`; last commit `bffd725`, 37 commits ahead of `main`, 0 behind (see `handoff/BRANCH_COMPARISON.md`).
Later work is in the working tree, not committed. Nothing has been staged, committed, pushed or merged by this review.

## Test results (working tree, measured on 2026-12-15)
- Server, `npm run test:replica` (own temporary replica set, `REPLICA_TEST_PORT=27119`): **1148 pass, 0 fail, 0 skipped** (final run of this round).
- Server, `npm test` without `MONGO_TEST_URI`: exit 0, but every database suite is skipped by design. It does not cover the database.
- Client, `npm test`: exit 0 (945 pass in the previous full run; the client code was not changed in this round).
- Client TypeScript (`npx tsc -b`): exit 0. Production build (`npm run build`): exit 0.
- `npm run check:images`: all 130 local image references exist; 22 approved photos documented; 0 real photos waiting for review.
- `git diff --check`: exit 0 (only a CRLF warning on `.gitignore`).

Two tests in `client/tests/cartTabs.test.mjs` were corrected on 2026-12-15 with the owner's approval. One saved a guest cart before signing in and expected it not to be merged, although merging is the approved policy. The other expected invalid product ids to be gone after a static render; they are removed by an effect, so the test now checks that the code that does it is present.

## Changes in the latest round
- **Email Outbox, lease check (real defect, fixed):** a worker whose lease had expired could still send the confirmation after another worker had taken the job over (duplicate email). `processJob` now confirms it still owns the lease before sending. Proven by `server/tests/emailOutboxLateSettle.test.mjs`, which failed with 2 sends before the fix and passes after it.
- **`ALLOW_LOCAL_REHEARSAL` hardened:** honoured only when `MONGO_URI` points to `127.0.0.1` or `localhost`; refused with an error otherwise. Proven by `server/tests/rehearsalGuard.test.mjs`.
- **Production public URLs:** `CLIENT_URL` and `PUBLIC_API_URL` are refused when local, private, plain HTTP or carrying credentials (`server/tests/productionUrls.test.mjs`).
- **Documentation:** the README instructed running `fixes.integration.test.mjs` against `vortex_playground` with the wrong variable name. Corrected to `MONGO_TEST_URI` and the disposable `vortex_test_fixes` database.
- **API contract check:** `server/scripts/check-api-contract.mjs` (also run as `server/tests/apiContract.test.mjs`) compares the 40 API paths the client calls with the server routes built from the real mounts (`/api` + router prefixes). Result: every path has a matching route. It checks that a route exists and its method, not the response contents.
- **Email preview:** `server/scripts/email-preview.mjs` renders a multi-product fictional order into `handoff/email-preview/`. Checked: 4 https images, escaped HTML, brand colour present, plain text complete, about 24 KB.

## Open before launch
- Domain, hosting and a real database; copy `server/uploads`; set the store details as environment variables.
- Lawyer review of the returns and privacy wording.
- Image licences and the listed watch: the owner's statements are not verified. See `handoff/OWNER_DECISIONS.md` (items 10–15).
- A duplicate image report is in `handoff/DUPLICATE_IMAGE_REPORT.md`; nothing was deleted.
- Real SMTP send and inbox rendering (Gmail, Outlook, mobile) are not verified.
- Browser testing of the storefront and admin pages is not done.

## Not yet reviewed
- Admin Dashboard sections, Account and Authentication pages, Storefront listing and product detail pages, and Search/Filters are not audited in depth in this round. Only the cart, checkout and storage-sync code was reviewed earlier.

## Local use
- `server/.env`: settings and secrets. `server/store.local.json`: store contact details.
- Contact-form messages need SMTP.
