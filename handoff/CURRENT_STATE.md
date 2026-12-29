# Current state (2026-12-15)

## Git
Branch `project-sync/full-project`; last commit `bffd725`, 37 commits ahead of `main`, 0 behind (see `handoff/BRANCH_COMPARISON.md`).
Later work is in the working tree, not committed. Nothing has been staged, committed, pushed or merged by this review.
Update 2026-12-25: HEAD was `551b157` (commits made by another session after `bffd725`); nothing was staged.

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
- Browser testing is partial (see the 2026-12-25 section): the mobile checkout fix needs re-testing, and admin pages were not exercised in a browser.

## Not yet reviewed
- Admin Dashboard sections, Account and Authentication pages, Storefront listing and product detail pages, and Search/Filters are not audited in depth in this round. Only the cart, checkout and storage-sync code was reviewed earlier.

## 40-issue checklist work (second implementation session): what changed and the evidence
Figures below are **per-suite runs measured by that session**, each run when the change was made. They are not a full-suite total and
they do not replace the numbers above. Nothing was staged, committed or pushed by that session.

- **Server.** Atomic product edit with revision and stock guards, and safe removal of sizes or colours (`productAtomicUpdate`, `products.api`, `softDelete`, `checkoutRaces`: 80 pass). Order claim takeover and background email (`orderClaims`, `checkout`, `fixes.integration`: 75 pass). Upload discard endpoint and its authorization (`uploadDiscard`, `authGuard`: 33 pass). `/uploads` limiter, `csrfGuard` with `x-forwarded-host`, real `/orders/mine` limits (37 pass). Public catalogue visibility and error-handler modes (`publicCatalogue`, `errorHandlerModes`: 14 pass). Hardening, serializers, phone rule, backup and restore (12, 26, 6, 20 pass).
- **Client.** Logout confirmed by the server (20), wishlist waits for the session check, toasts (12), no reset secret in any URL (the code-based reset flow replaced the page that read it from the address bar; `/reset-password` redirects to `/forgot-password`), drawer free-shipping from the server quote (14), checkout idempotency key (12), shop URL parameters and filter drawer (20), option pickers and account switcher (30), site metadata and favicon (11), image checker (8), no `[PLACEHOLDER` in shipped content (6), dead code removed (112 with routing), product form (32), cart tabs and account isolation (23), one Place order button and double-submit protection (32), sitemap with products (33).
- **Sitemap:** product pages come from the public catalogue API at build time (`SITEMAP_API_URL`, or the `VITE_SITE_URL` address); on any failure the sitemap has the fixed pages only and the build warns.
- **Archived, not deleted:** ten older handoff and plan documents moved to `docs/archive/` (they describe earlier states and contain machine paths). The empty root `package-lock.json` stub was removed. `handoff/IMAGE_LICENSES.md` was not touched by this session.

### Final verification, first pass (each line is one run, dated by the time of its saved output)
These were measured by the second session after the colourless-products change was completed. `tsc` has no errors: the earlier "5 errors in Cart.tsx" note is obsolete.
- 2026-12-20 23:09, server `npm test` with `MONGO_TEST_URI` on an isolated replica set (`vortex_test_*` only): **1509 tests, 1509 pass, 0 fail, 0 skipped**.
- 2026-12-20 23:12, server `npm run test:replica` (its own temporary replica set): **1509 tests, 1509 pass, 0 fail, 0 skipped**.
- 2026-12-21 05:31, client `npx tsc -b`: exit 0; `npm run build`: exit 0; `npm test`: **1101 tests, 1101 pass, 0 fail, 0 skipped**; `npm run check:images`: exit 0 (130 references, 40 placeholders valid, 22 approved photos documented).
- The working tree has changed since those runs (other session). A later run, if any, is listed in the section below; the numbers of different runs are never added together.
- `git diff --check`: no whitespace errors in project files. Tracked build and dependency output: `server/node_modules` (3507 files, commit `84dea80`) and `client/dist` (428 files) are under Git; rebuilding changes `client/dist`. Nothing was removed or untracked by this session; handling them needs its own safe, separate change.
- The build's sitemap step made one read-only request to the configured `VITE_SITE_URL` address; it answered 404, so the sitemap fell back to the fixed pages and the build printed the warning.

### Browser verification (2026-12-25, Playwright 1.66.1 driving the installed Chrome, installed outside the repository)
Stack: API on the throwaway database `vortex_test_browser`, and a separate client build (outside the repository, `client/dist` not used) served through a local proxy.
- Smoke, 8 pages at 1280x800 and 390x844: no horizontal overflow, no console errors or warnings, no failed or 4xx/5xx requests; `/favicon.ico` 200 `image/x-icon`; an old `/reset-password#token=...` link ends on `/forgot-password` with no token in the address. The test build's sitemap had 47 URLs, 40 of them products.
- Cart sync between two tabs, guest-cart merge on login, isolation between two accounts after logout: passed at both widths.
- Logout answered with 503: error shown, user stays signed in, no success message (14 of 14 checks, after fixing a mistake in the test script).
- Checkout: one Place order button; empty form sends nothing; double click plus 6 forced submits sent one request and created one order; stock set to 0 just before ordering created no order and disabled the button. Size picker arrow/Home/End keys, filter drawer focus, Tab trap, Escape, focus return and closing above `lg`, hostile shop URL parameters: passed.
- **Defect found (mobile checkout):** form fields could sit under the fixed bar (at 360x640 the notes field was completely hidden while tabbing), and the end of the page (footer links) stayed under the bar at 390x844 and 360x640. **A fix is in `client/src/pages/Checkout.tsx` (scroll padding and body padding equal to the bar height) but it was NOT verified**: command execution stopped before `tsc`, the tests or the browser could be run again.
- Not executed: the admin product form's unsaved-changes prompt (link, Back button, reload) in a real browser. It has unit and wiring tests only.

## Local use
- `server/.env`: settings and secrets. `server/store.local.json`: store contact details.
- Contact-form messages need SMTP.
