# VORTEX security hardening

What the application protects against, how to configure it for production, how to back up and restore the database, and what is
still open. Statements marked **(tested)** are covered by automated tests in `server/tests/` or `client/tests/`; anything else is
described from code review and says so.

## 1. Implemented protections

| Area | Protection | Where |
|---|---|---|
| Authentication | JWT in an `httpOnly` cookie (`vortex_token`), `Secure` in production, `SameSite=Lax` by default. Role and `isActive` are re-read from the database on every request, so demotion or deactivation takes effect immediately **(tested)**. Changing a password signs out all other sessions **(tested)**. | `utils/tokens.js`, `middleware/auth.js` |
| Authorization | Admin routes sit behind `requireAdmin`. Customers can only read or cancel their own orders; someone else's order returns the same 404 as a missing one **(tested)**. `role`, `isActive` and `tokenVersion` cannot be set through register or profile requests **(tested)**. | `routes/*`, `controllers/*` |
| CSRF | Custom header plus Origin check (section 2) **(tested)**. | `middleware/csrf.js` |
| Rate limiting | Per-IP and per-account limits (section 3) **(tested)**. | `middleware/rateLimiter.js` |
| Input handling | `$`-operator and dotted-key stripping on all request input **(tested)**; express-validator on the write endpoints reviewed (auth, products, categories, orders, contact, customers) and field whitelists on product and profile updates (code review; profile mass-assignment **tested**). | `middleware/sanitize.js`, `validators/*` |
| XSS | React escapes all rendered text; the client has no `dangerouslySetInnerHTML` or `innerHTML` (code review). The only HTML the server builds is email, and every user value is escaped there **(tested with 7 payloads)**. | `services/mailer.js` |
| Uploads | Section 4 **(tested)**. | `middleware/upload.js`, `services/imageService.js` |
| Headers | Section 5 **(tested)**. | `middleware/securityHeaders.js` |
| Errors | One error handler: a 5xx never shows its own message in any environment (database errors can name hosts and collections; the full error goes to the server log only), and a stack trace is added only when `NODE_ENV` is exactly `development`. Errors written for customers (`ApiError`, 4xx) keep their message **(tested in all three environments, `errorHandlerModes.test.mjs`)**. | `middleware/errorHandler.js` |
| Sign-up and password reset | Registration emails a 6-digit code and answers `202` with the same text for a new and an already-registered address; it fails closed (`503`, nothing stored) without working email, and an unconfirmed account cannot log in. Password reset is three steps (emailed code, then a single-use reset token, then the new password); the same answer is given for every address, and changing the password signs out every older session **(tested: `registrationEnumeration.test.mjs`, `fixes.integration.test.mjs`)**. | `controllers/authController.js`, `registrationController.js`, `passwordResetController.js` |
| Data exposure | A customer's order response never contains the internal status notes or staff names, and the public product JSON never contains exact stock above 10 or the sales counter **(tested, `serializers.test.mjs`)**. Product and category images may only be `https://` URLs, files this server stored itself, or approved `/images/` paths; `http:`, `javascript:`, `..`, encoded dots and backslashes are refused **(tested, `hardening.test.mjs`)**. | `utils/serializers.js`, `validators/imageUrl.js` |
| Backups | Section 6 **(tested on disposable databases)**. | `scripts/db-backup.mjs`, `scripts/db-restore.mjs` |

## 2. CSRF and Origin validation

Every request under `/api` that is not `GET`, `HEAD` or `OPTIONS` must:

1. carry `X-Requested-With: vortex-web` (the web app sends it automatically). A page on another site cannot add a custom header
   without a CORS preflight, and the preflight is refused for any origin not in `CLIENT_URL`. A plain `<form>` post cannot add it at all.
2. if the browser sent an `Origin` header, that origin must be in `CLIENT_URL` **or** have the same host as the request. The opaque
   origin `null` is refused. Requests with no `Origin` (curl, server to server) are only subject to rule 1.

Failures return `403`. Cookies are `SameSite=Lax` by default, which is a third layer.

**Deployment notes**

- `CLIENT_URL` must list the exact origin(s) of the website, comma separated, with scheme and no path, for example `https://shop.example.com`.
- If a reverse proxy rewrites the `Host` header and the site and API share an origin, make sure that origin is in `CLIENT_URL`.
- Behind a trusted proxy (`TRUST_PROXY` of 1 or more) an `Origin` whose host equals `X-Forwarded-Host` counts as the site itself. Without a trusted proxy that header is **ignored**, so an attacker cannot make their own origin look same-site by sending it; a list of forwarded hosts never matches **(tested, `csrfGuard.test.mjs`)**.
- `COOKIE_SAMESITE=none` (needed only when the website and API are on different sites) removes the SameSite layer. The header and Origin checks then are the only CSRF defence. Use it only over HTTPS.

## 3. Rate limits and `TRUST_PROXY`

| Limiter | Applies to | Budget | Counts |
|---|---|---|---|
| `apiLimiter` | every `/api` request | `API_RATE_LIMIT`, default 600 / 15 min / IP (accepted 50 to 100000) | all requests |
| `uploadsLimiter` | uploaded images under `/uploads` | `UPLOADS_RATE_LIMIT`, default 600 / min / IP (accepted 30 to 100000) | all requests, including missing files |
| `authLimiter` | login, register, change password | 10 / 15 min / IP | failures only |
| `loginAccountLimiter` | login | 30 / 15 min / email | failures only |
| `registerLimiter` | register | 20 / hour / IP | every attempt |
| `otpVerifyLimiter` | entering a registration code, entering a reset code | 10 / 15 min / IP | failures only |
| `otpResendLimiter` | asking for a new registration code | 10 / hour / IP | all requests |
| `forgotPasswordLimiter` | asking for a password reset code | 5 / hour / IP | all requests |
| `resetRequestEmailLimiter` | asking for a password reset code | 5 / hour / address | all requests |
| `resetVerifyEmailLimiter` | entering a password reset code | 10 / 15 min / address | failures only |
| `resetPasswordLimiter` | setting the new password with the reset token | 10 / 15 min / IP | failures only |
| `trackLimiter` | guest order lookup and cancel | 10 / 15 min / IP | failures only |
| `writeLimiter` | placing an order | 30 / hour / IP | all requests |
| `contactLimiter` | contact form | 5 / hour / IP | all requests |

The per-address limiters use the normalised email whether or not an account exists, so they reveal nothing about it. On top of the limiters,
the database limits wrong guesses per code (registration: 5 wrong guesses per code) and one code per address per 60 seconds. On order
placement `writeLimiter` runs **before** the step that loads the user, so a flood is refused before any database work **(tested, `hardening.test.mjs`)**.

- All limits reset by themselves when the window ends; there is no permanent lockout. Unknown and real emails are throttled identically, so responses never reveal whether an account exists **(tested)**.
- Every limiter answers `429` with JSON `{ "success": false, "message": ... }` plus `Retry-After` and standard `RateLimit-*` headers **(tested)**. The web app shows that message, with its own "Too many requests" title.
- `/uploads` images are outside `/api`, so they have their own limiter, placed before the static file handler **(tested on the real app, `uploadsRateLimit.test.mjs`)**.
- The limiters are switched off only when `NODE_ENV=test`.

**`TRUST_PROXY`** is the number of reverse proxies between the internet and the server (default: 1 in production, 0 otherwise).
Too low behind a proxy: every visitor appears to have the proxy's IP and they share one budget. Too high: visitors can fake their IP.
Never set it to `true`. Check your host's documentation for the hop count.

**Known limit:** counters live in memory. They reset when the server restarts and are not shared between instances, so running N
instances multiplies every budget by N. A shared store (for example Redis) is needed before scaling out; it was not added because it
needs infrastructure you have not chosen.

## 4. Upload security

Applies to `POST /api/admin/uploads` and `DELETE /api/admin/uploads` (admin only). The delete removes an image that nothing uses (for example one uploaded in a product form that was then cancelled): it accepts only files this server stored (`/uploads/products/<32 hex>.webp`), and a file that any product or category still uses is never deleted **(tested, `uploadDiscard.test.mjs`)**.

- Memory storage, 1 file, 5 MB, no extra form fields; nothing is written to disk before validation **(tested)**.
- The **content** decides, never the name or declared type: it must decode as JPEG, PNG or WebP. Anything else, including SVG, GIF, HTML, PHP, executables, truncated and corrupted images, is refused with `400` and no internal paths **(tested)**.
- Images over 40 million pixels are refused before decoding (decompression-bomb guard) **(tested)**.
- Every accepted image is re-encoded to WebP, resized to at most 1600 x 2000, which removes metadata (EXIF/GPS) and any payload appended to the file **(tested)**.
- The stored name is 32 random hex characters plus `.webp`, written with exclusive create. Client filenames, including `../` paths, never reach the filesystem **(tested)**.
- Files are served as static images only (`/uploads`, no directory listing, `nosniff`, rate limited as in section 3).
- SVG uploads are intentionally **not** supported, because SVG can carry scripts.

Production: set `UPLOADS_DIR` to a persistent disk and back that folder up separately (section 6).

## 5. Security headers and HSTS

Sent by the API on every response:

- `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`. The API never serves pages, so this is the strictest policy.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- `Permissions-Policy` disabling camera, microphone, geolocation, payment, USB and similar.
- `Cross-Origin-Resource-Policy: cross-origin`, so the website can show `/uploads` images.
- `Strict-Transport-Security: max-age=15552000` (180 days) **only when `NODE_ENV=production`**. Never in development, because it would make browsers refuse `http://localhost`. `includeSubDomains` and `preload` are off on purpose; enable them only after confirming every subdomain serves HTTPS.

**The React site is a separate static site and needs its own headers** where it is hosted. This API policy does not apply to it.
The client loads nothing from other hosts (fonts are self-hosted), so a strict policy is possible. A reasonable starting point, **not yet tested in a browser**:

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' <API origin if on another domain>; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
```

`img-src https:` is there because admins can enter external image URLs for products and categories. Also set `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin` and the same HSTS value on the site host.

## 6. Backup and restore

Scripts: `server/scripts/db-backup.mjs` and `server/scripts/db-restore.mjs` (npm: `db:backup`, `db:restore`). They use only the
MongoDB driver already in the project.

### Prerequisites

- Node and network access to the MongoDB server.
- A database user that can **read** the source (backup) and **write to a new, empty database** (restore).
- Environment variables (values are never printed and never passed as command-line arguments):

| Variable | Used by | Purpose |
|---|---|---|
| `BACKUP_MONGO_URI` (falls back to `MONGO_URI`) | backup | database to back up (read-only) |
| `RESTORE_MONGO_URI` | restore | the **empty target** database. `MONGO_URI` is deliberately never used for restores. |
| `BACKUP_ENCRYPTION_KEY` | both | 64 hex characters (32 bytes). Strongly recommended. |
| `BACKUP_CONNECT_TIMEOUT_MS` | both | how long to wait for the database before giving up (default 8000) |

Create a key once and store it **separately from the backups** (password manager or secret store). Without it an encrypted backup cannot be restored:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Back up

```powershell
cd server
$env:BACKUP_ENCRYPTION_KEY = "<64 hex characters>"
npm run db:backup -- --out D:\secure\vortex-backups
```

Creates `D:\secure\vortex-backups\<database>-<UTC time>\` with one compressed, encrypted file per collection plus `manifest.json`
(document counts and SHA-256 checksums). It only reads the database and never overwrites or deletes an existing backup folder.
Without `--out` it writes to `server/backups/`, which is ignored by Git. **Prefer a location outside the project.**
Uploaded product images are not in MongoDB: copy the `UPLOADS_DIR` folder as well.

### Restore (disaster recovery)

A restore never overwrites or deletes anything. Restore into a **new, empty** database, check it, then switch the app to it.

```powershell
cd server
$env:RESTORE_MONGO_URI = "<connection string of a NEW empty database, e.g. .../vortex_restored>"
$env:BACKUP_ENCRYPTION_KEY = "<the key used for the backup>"
npm run db:restore -- --from D:\secure\vortex-backups\<backup folder> --allow-new-database
```

Then verify counts and spot-check orders and logins, update `MONGO_URI` in the server's environment to the new database, and restart the server.

### Built-in safeguards

- Every file's checksum (and encryption tag) is verified **before anything is written**; a damaged or modified backup is rejected.
- A target that already contains data in **any** collection (not only the ones in the backup) is refused, with nothing changed.
- A target that is not a throwaway database (`vortex_playground`, `vortex_test_*`) needs `--allow-new-database`.
- `--force-drop` exists only for throwaway databases (it drops whichever existing collections hold data, then restores) and is refused for any other name.
- After restoring, every collection's count is compared with the manifest; a mismatch exits non-zero.
- When a script fails it prints the **real cause** (error name, code and message, and the errors that caused it), with every connection string, password, user name and key replaced by `<redacted>` **(tested, `describeError.test.mjs`, `backupRestore.test.mjs`)**.

### What was verified

On disposable databases only, **(tested, `backupRestore.test.mjs`, 14 tests)**: encrypted and unencrypted round trips with identical documents
(ids, dates, password hashes), recreated indexes, a working login on the restored copy, refusal to overwrite (including a guaranteed output-folder collision), refusal to restore into a database that holds unrelated data, refusal to target a live name,
wrong or missing key, tampered file, readable failure causes without leaking credentials, and no connection string or secret inside backup files or output.
**Not verified:** a backup or restore of the real `vortex` database has never been run, so disaster recovery for production
is not yet proven. Do a full dry run on a copy before relying on it.

### Recommendations and limits

- Retention (suggestion): 7 daily, 4 weekly, 12 monthly, with a second copy off the server. Rehearse a restore at least monthly.
- A backup contains customer personal data and password hashes. Keep it encrypted, outside the web root and outside Git, readable only by the people who need it.
- It does **not** contain `.env`, `JWT_SECRET`, SMTP or Cloudinary credentials. Keep those in a secret manager. (The old handoff archive described in `docs/archive/BACKUP_INFO.txt` did include `.env`; do not share or store such archives.)
- Collections are read one after another, not as a single snapshot. A shopper ordering during a backup can leave stock and orders slightly out of step. Run it at a quiet time, or use Atlas continuous backup or snapshots where available (preferred for production).
- Restore reads each collection file fully into memory; very large collections need a machine with enough RAM.

## 7. Production deployment requirements

- `NODE_ENV=production` (enables `Secure` cookies, HSTS, hidden errors). Serve everything over HTTPS.
- `JWT_SECRET`: at least 32 random characters, unique to production, never committed.
- `CLIENT_URL`: exact website origin(s). `COOKIE_SAMESITE`: `lax` if site and API share a domain.
- `TRUST_PROXY`: correct proxy count for your host (section 3).
- `UPLOADS_DIR` on persistent storage; include it in backups.
- MongoDB as a replica set (for example Atlas) so checkout and cancellation are atomic transactions. On a standalone server the app falls back to compensating rollbacks.
- Set security headers on the static host for the React site (section 5).
- Never run the Vite dev server (`npm run dev`) on a public host; deploy the built `client/dist`.
- SMTP settings if you want order and contact emails; without them those features report that email is unavailable.

## 8. Known limitations and open items

- **Vite dev-server advisories (client, dev only).** `npm audit` reports one open finding: `vite <=6.4.3` (several moderate issues and a Windows `launch-editor` issue rated high). The project stays on Vite 5.4.21, the last 5.x release, which has no patched version; the only npm fix is Vite 8, a breaking upgrade that was deliberately not taken. These affect the **development server only**, not the built site. Mitigation: use `npm run dev` only on your own machine, bound to localhost (the default), and do not browse untrusted sites while it runs. The separate esbuild advisory was fixed by pinning `esbuild ^0.25.0` (`overrides` in `client/package.json`).
- Rate-limit counters are per instance and in memory (section 3).
- Anyone who knows a customer's email can trigger up to 30 failed logins and temporarily block that email for 15 minutes (no permanent lockout).
- Password reset is by emailed code (section 1): a correct code gives a single-use reset token, and the password changes only with that token, which signs out every older session. There is no two-factor sign-in yet.
- Registration and password reset are only as private as the mailbox: anyone who can read the address's email can finish them. Registration answers identically for new and existing addresses, but an existing account's owner is told by email that someone tried to register with it.
- If logout cannot record the token revocation the server answers 503 and the website now shows that error and keeps the user signed in; it no longer pretends the user was logged out **(tested, `client/tests/logout.test.mjs`)**.
- Guest order lookup relies on the order number plus email, protected by a failure limiter.
- `server/package-lock.json` and `client/package-lock.json` are authoritative. The empty root `package-lock.json` stub has been removed.
- The browser's Back button and in-app links are guarded against losing unsaved product edits (the app uses a data router for this). Closing the tab or refreshing uses the browser's own prompt. If a tab is closed while images uploaded in the product form are not yet saved, those files stay on disk unused (the server never deletes a file that anything uses, and cancelling or leaving the form normally removes them).
- Run `npm audit` with dev dependencies included: if `NODE_ENV=production` is set in your shell, npm silently skips dev dependencies and reports nothing for them. Use `$env:NODE_ENV=$null` first, or `npm audit --include=dev`.
- Not verified: the suggested client CSP in a real browser, and anything that depends on your actual hosting (proxy hop count, `Host` rewriting, HTTPS termination).
