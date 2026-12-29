# VORTEX

VORTEX is a sportswear e-commerce store: a React storefront and admin area, backed by an Express API and MongoDB.
Payments are **Cash on Delivery only**. There are no online payments.

> **Status:** not deployed. See `handoff/CURRENT_STATE.md` for the latest test results and open items, and
> `handoff/LAUNCH_POLICY_BLOCKERS.md` before going live. Older reports are kept in `docs/archive/` and are out of date.

## Technology

| Part | Stack |
|---|---|
| Client (`client/`) | React 18, TypeScript, Vite 5, Tailwind CSS 3, react-router-dom 7, lucide-react |
| Server (`server/`) | Node.js (ES modules), Express 4, MongoDB with Mongoose 8, express-validator, helmet, express-rate-limit, multer + sharp (uploads re-encoded to WebP), nodemailer, cloudinary (optional config) |
| Auth | JWT in an httpOnly cookie `vortex_token`; passwords hashed with bcryptjs (12 rounds); `tokenVersion` invalidates old sessions after a password change |

## Folder structure

```
client/                 React storefront and admin (Vite)
  src/App.tsx, src/main.tsx
  src/components  context  data  hooks  pages  pages/admin  services  types  utils
  scripts/              check-images, sync-fallback-status, sync-image-credits
  tests/*.test.mjs      client automated tests (npm test)
server/                 Express API
  src/index.js, src/app.js
  src/config  controllers  middleware  models  routes  seed  services  utils  validators
  scripts/              database backup/restore, image and email asset tools, replica-set test runner
  tests/*.test.mjs      automated tests (plus helpers.mjs)
CHANGELOG.md            changes by date
handoff/                current state, launch blockers, image licences
docs/archive/           older reports and plans (historical)
```

## Requirements

- Node.js: the client needs `^22.18.0` or `>=23.6.0`, the server `>=20.9` (running the server tests needs 21 or newer). `.nvmrc` pins 22.18.0. npm 10 or newer. These are declared in each `package.json` under `engines`.
- MongoDB. A local standalone instance is enough for most work. Transaction tests need a **replica set** (see below).
- Windows PowerShell commands are shown below. Other shells work with the equivalent commands.
- **Why `client/package.json` has an `overrides` entry for `esbuild`:** Vite 5 depends on `esbuild ^0.21`, which has a published advisory (a development server could answer requests from any website; fixed in 0.25.0). The project stays on Vite 5, so `overrides` pins `esbuild ^0.25.0`. This is checked: the lockfile resolves `esbuild 0.25.12`, `npm ls --all` reports no invalid or missing packages, and the production build and client tests run with it. Remove the override only together with a planned Vite upgrade.

## Server setup

```powershell
cd server
npm install
Copy-Item .env.example .env      # then edit .env on your own machine; never commit it
npm run dev                      # API with file watching
# or
npm start
```

Edit `.env` locally. `server/.env.example` lists every variable with a placeholder value and a comment. Required values include
`JWT_SECRET` (at least 32 characters) and `MONGO_URI`. Never paste real values into documentation, chat, or commits.

**Important:** the example file sets `MONGO_URI` to the database `vortex`. Change it to a development database before you seed
(see "Seeding the demo catalogue" below). The seed will refuse to run against `vortex`.

### Environment variables (names only)

The full, commented list is in `server/.env.example`. Variables used by the store settings include:

- Store: `STORE_NAME`, `CURRENCY` (default `USD`), `CURRENCY_LOCALE`, `SHIPPING_FLAT_RATE`, `FREE_SHIPPING_THRESHOLD`, `PROMO_CODE`
- Public contact: `STORE_EMAIL`, `STORE_PHONE`, `STORE_ADDRESS`, `RETURN_WINDOW_DAYS`
- Contact form: `CONTACT_TO` (also requires working SMTP settings)
- Database: `MONGO_URI`, `MONGO_TRANSACTIONS` (`auto` or `off`), `MONGO_MAX_POOL_SIZE`
- Auth and cookies: `JWT_SECRET`, `COOKIE_SAMESITE`, `CLIENT_URL`
- Email: `SMTP_*` variables and `MAIL_FROM`
- Images: `UPLOADS_DIR`; optional `CLOUDINARY_*`
- Rate limits and proxy: `API_RATE_LIMIT` (requests per IP per 15 minutes for `/api`, default 600, accepted 50 to 100000), `UPLOADS_RATE_LIMIT` (requests per IP per minute for `/uploads`, default 600, accepted 30 to 100000), `TRUST_PROXY` (number of reverse proxies). Invalid values fall back to the default.
- Backup and restore: `BACKUP_MONGO_URI`, `RESTORE_MONGO_URI`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_CONNECT_TIMEOUT_MS` (see `SECURITY_HARDENING.md`)
- Client build: `VITE_SITE_URL` (the public address; without it no `sitemap.xml` is written), `SITEMAP_API_URL` (optional: where the build reads the public product list), `VITE_API_URL` (only if the API is not reached through the proxy)

The store's public contact details can also live in `server/store.local.json` (ignored by git), using the same names as the variables. It only fills values that are not set in `.env` or the environment. A hosting service will not have this file, so set the variables there.

With `NODE_ENV=production` the server also refuses placeholder domains, the demo coupons `VORTEX10` and `WELCOME15`, fictional demo contact values, and the demo or test databases.

Public addresses in production must be `https://` on a public host. `CLIENT_URL` (required, comma-separated allowed) and the optional
`PUBLIC_API_URL` are refused when they point to localhost, 127.x, 0.0.0.0, a private network (10.x, 172.16–31.x, 192.168.x,
169.254.x, IPv6 fc/fd/fe80), a single-label or `.local/.internal/.lan` name, plain `http://`, or contain a username and password.

`ALLOW_LOCAL_REHEARSAL=1` exists only to rehearse a production start on your own computer. It is honoured ONLY when `MONGO_URI`
points to `127.0.0.1` or `localhost`; with a hosted database it is refused with an error. Even then it relaxes only the local-address
rule (to a warning). It never allows `http://` on a public host, placeholder domains or demo values.
Never set it on a live server.

If an invalid store setting is present, the server refuses to start and prints a message that names the setting.
If SMTP or `CONTACT_TO` is missing, order confirmation emails are not sent and the contact form tells visitors that it is unavailable.

## Client setup

```powershell
cd client
npm install
npm run dev                      # http://localhost:5173 (Vite proxies /api to the server)
```

The client reads store settings from `GET /api/cart/config`. It needs no secrets. The client reads an optional `VITE_API_URL` variable, which is only needed when the API is not reached through the Vite proxy. Check `client/.env.example` for the exact name before creating a local `.env`.

## Database

### Local standalone MongoDB

Use this for normal development. Transactions are not available, so checkout and cancellation use the compensating-rollback path.

```powershell
mkdir .\data\vortex-dev -Force
mongod --dbpath .\data\vortex-dev --port 27017      # any empty folder works; keep it outside the project or git-ignored
```

### Local replica set (for transaction support)

The server uses MongoDB transactions automatically when it connects to a replica set. Set up a single-node replica set once:

```powershell
mkdir .\data\rs0 -Force
mongod --replSet rs0 --dbpath .\data\rs0 --port 27018 --bind_ip 127.0.0.1
# in a second window, once:
mongosh --port 27018 --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27018'}]})"
```

Then use a URI such as `mongodb://127.0.0.1:27018/<your-development-database>?replicaSet=rs0` in your local `.env`. Choose your own database name; never use the name of a live database.

### Hosted MongoDB (Atlas)

Use a connection string from your own Atlas project. Keep it only in your local `.env`. Hosted clusters support transactions.

### Seeding the demo catalogue

The demo catalogue contains **8 categories and 40 products**:

- Tops, Bottoms, Hoodies & Jackets, Sports Bras, Accessories (original 5)
- Swimwear, Running Essentials, Yoga & Studio (added)

It uses placeholder prices, descriptions and demo images (see `handoff/IMAGE_LICENSES.md`). The demo coupons `VORTEX10` and `WELCOME15` are also created.

**Warning:** `npm run seed` deletes **all** products, categories, reviews, demo reviewer accounts and the demo coupons in the database
that `MONGO_URI` names, then recreates the demo catalogue. Customers, admins and orders are not deleted, but orders keep their own
copy of product details.

**Database guard:** `npm run seed` runs only when `MONGO_URI` names exactly the database `vortex_playground`. The reset function it calls (`seedCatalog` in `server/src/seed/seed.js`) also accepts a test database named `vortex_test_<name>`, where `<name>` is one or more letters, digits, `_` or `-`. The tests use that path with `MONGO_TEST_URI`. Any other name is refused, including `vortex`, and `vortex_test` on its own.

- It checks the name before connecting and refuses if the name differs.
- It checks the name again after connecting, before anything is deleted, and disconnects if the name differs.
- There is no flag or environment variable that bypasses the guard. `--force` affects only the production check.
- When it refuses, nothing is changed. The message names the database it found, but never prints the URI, because the URI contains the password.
- The guard checks only the name. It cannot tell a playground server from a real server that happens to hold a database with the same name, so keep real data out of any server running `vortex_playground`.

#### Seeding safely

The seed refuses to run unless the database name passes the guard in `server/src/seed/databaseGuard.js`. That file is the single place that defines which
name is accepted for seeding (today exactly one fixed demo-database name; see `handoff/OWNER_DECISIONS.md`, item 22). This README deliberately does not
repeat that name as an instruction: read it from the guard, and point the seed ONLY at a database that holds nothing you want to keep.

Set `MONGO_URI` in the same PowerShell window immediately before running the seed:

```powershell
cd server
$env:MONGO_URI = "mongodb://127.0.0.1:27017/<the-seed-database-name-from-databaseGuard.js>"
npm run seed
```

Why this works: `server/src/config/env.js` loads `server/.env` with dotenv, and dotenv does not overwrite a variable that is
already set in the shell. The value you set in the window therefore takes priority over the value in `.env` for that session only,
and the guard checks that value. Close the window afterwards, or set the variable back to the value you normally use.

Rules for seeding:

- Use only the database name the guard accepts. `npm run seed` refuses every other name, including a live database name and `vortex_test_<name>`.
- Always set `$env:MONGO_URI` first, so the guard checks the value you intend to use.

#### Admin accounts

Create the admin account against the same database. Set `MONGO_URI` in the window first, as above:

```powershell
cd server
$env:MONGO_URI = "mongodb://127.0.0.1:27017/<the-same-database-name-you-seeded>"
npm run create-admin -- --email <your-email> --name "<your name>"
npm run create-admin -- --email <your-email> --reset-password
```

`create-admin` has no database-name guard. It uses the same `MONGO_URI` as the seed, so setting the variable first matters.
The seed does not delete admin or customer accounts, so an admin created before seeding stays in place.
Log in at `/login` with that account after starting the server and client.

## Tests

Server tests (use a **throwaway** database name that contains `test`):

```powershell
cd server
$env:MONGO_TEST_URI = "mongodb://127.0.0.1:27017/vortex_test"
npm test
```

Transaction tests run only against a replica set; on a standalone server they are skipped:

```powershell
$env:MONGO_TEST_URI = "mongodb://127.0.0.1:27018/vortex_test?replicaSet=rs0"
node --test tests/transactions.test.mjs
```

Seed tests check the demo catalogue counts (8 categories, 40 products, 7 best sellers, 8 on sale, 9 new arrivals). They use `MONGO_TEST_URI` and never the `vortex` database. The seed database-guard tests (`tests/seedGuard.test.mjs`) need no database.

Client checks:

```powershell
cd client
npx tsc -b
npm run build
npm test                         # client suite (Node's built-in test runner, no browser)
npm run check:images             # works offline; checks that every local image exists (see below)
```

Some fixes need a real database to be tested. `server/tests/fixes.integration.test.mjs` covers hidden categories, order history
pages, stock edit conflicts, password reset and logout. It owns ONE disposable database, `vortex_test_fixes` (derived from
`MONGO_TEST_URI`). It refuses to run against any other name and drops only that test database at the end. It never uses
`vortex` or `vortex_playground`:

```powershell
cd server
$env:MONGO_TEST_URI = 'mongodb://127.0.0.1:27017/vortex_test'
node --test tests/fixes.integration.test.mjs
Remove-Item Env:MONGO_TEST_URI
```

How the server tests are set up (`server/tests/setup/`):

- `MONGO_TEST_URI` is the only database variable. Every database suite derives its own database from it, named `vortex_test_<suite>`, and refuses any other name. `PLAYGROUND_TEST_URI` is no longer used.
- `npm test` runs `tests/setup/preflight.mjs` first: without `MONGO_TEST_URI` it prints a loud banner saying the database suites will be skipped, and with `REQUIRE_DB_TESTS=1` it refuses to run at all (use that in CI).
- Every test process starts from `tests/setup/hermetic.mjs`: `server/.env` is never read (`VORTEX_SKIP_DOTENV=1`) and mail and rate-limit settings from your shell are removed, so a developer's SMTP or other local settings cannot change a result.

**Database tests are skipped without `MONGO_TEST_URI`.** `npm test` prints that warning and reports those suites as skipped, so
a run without it does NOT cover the database. Measured result at the time of writing: **1509 server tests, all passing, none skipped**, both for `npm test`
with `MONGO_TEST_URI` pointing at a replica set and for `npm run test:replica`. Against a standalone server the transaction tests are skipped. Read the real count from your own run.

Running `npm run test:replica` while port 27018 is busy: set a free port first, for example `$env:REPLICA_TEST_PORT='27119'`.

`npm run check:images` collects the `/images/...` paths written in `client/src`, `client/index.html` and `server/src`, plus the
ones built by code (gallery, category and demo product photos), and checks that each file exists in `client/public` with the
same upper and lower case. External URLs and admin uploads are not checked. It exits with a non-zero code if a file is missing.

Test results must be read from the actual output on your machine. `handoff/CURRENT_STATE.md` records the latest results.

`npm run test:replica` (in `server`) starts its own temporary replica set and runs the whole server suite against it.

## Admin area

Log in at `/login` with an admin account. Admins are redirected to `/admin`. The admin area has Dashboard, Orders, Products,
Categories, Coupons and Customers screens.

## Size Finder

A rule-based size recommendation on the product page ("Find My Size"). **It is not AI and makes no accuracy claim.** No size chart is
shipped or seeded: until an admin enters an approved chart, the button is not offered for that product.

### Creating and linking a chart (Admin, Size charts)

1. **Add size chart**: name, target (men, women, unisex), unit (cm or in). Brand, size system and fit notes are optional.
2. Choose the measurements (chest, bust, waist, hip, shoulder, neck, inseam, height, weight). Mark the deciding ones as **Key**. At least one body measurement is required.
3. Enter the sizes **from smallest to largest** (the order is used, and is not checked), with a minimum and maximum for every measurement. Size labels must match the product's sizes. Lengths are in the chart's unit; weight is always kilograms.
4. Link the chart to products, or to a category (with its target). A product's own chart wins over the category chart for its gender, which wins over the unisex one. A product has at most one chart, and a category and target have at most one active chart.
5. Choose the fits offered (Regular is required) and switch **Active** on. A linked chart cannot be deleted: remove its links or switch it off.

The server refuses duplicate sizes, a minimum above the maximum, non-numbers, values of 0 or less or above 500, unknown units, empty charts and broken links. It does **not** judge whether the numbers are realistic for a garment: check them against the manufacturer's chart.

### How a size is chosen (`server/src/services/sizeRecommendationService.js`)

The engine is pure (no database, no logging). Each size is scored by how far the customer's values are from its ranges, measured in the chart's own step between sizes. Weights: chest, bust, waist, hip 1; shoulder, neck, inseam 0.7; height 0.35; weight 0.25. Height and weight alone never give a recommendation.

| Result | When |
|---|---|
| High confidence | every key measurement given, all inside the chosen size, and they agree |
| Medium | a key measurement is missing, slightly outside the range, measurements one size apart, or between two sizes |
| Low | clearly outside the chosen size, or measurements two or more sizes apart |
| Not enough data | no key body measurement |
| Out of range | beyond the chart by more than one step, or measurements too contradictory |

These thresholds are design choices that have not been validated against real fittings or returns.

### Fit preference: TEMPORARY defaults, not approved by the store owner

`FIT_SHIFT` moves chest, bust, waist and hip by a fraction of the chart's step before scoring. It is one constant for every chart; a chart can only limit which fits are offered.

| Fit | Shift | Example with a FICTIONAL 7 cm step |
|---|---|---|
| Slim | -0.35 | -2.45 cm (leans to the smaller size) |
| Regular | 0 | no change |
| Relaxed | +0.5 | +3.5 cm (can move up one size) |
| Oversized | +1.0 | +7 cm (usually one size up) |

On a product already cut oversized, "Oversized" can size up twice over: offer only the fits that suit each cut.

### Privacy and API

- Recommendation requests are not stored or logged, and the answer is `Cache-Control: no-store`. Measurements are kept only in the customer's own browser (`vortex_fit_v1:<user or guest>`), only if they tick the box, and can be deleted there.
- `GET /api/products/:idOrSlug/size-chart`: the public chart (no ids, stock or status).
- `POST /api/size-recommendations`: `{ productId, color?, fit?, lengthUnit, weightUnit?, measurements }`. Availability is yes/no only. 60 requests per IP per 15 minutes, counted in memory (per server instance).
- `/api/admin/size-charts`: list, create, read, update, delete. Admin only.

### Tests and limits

`tests/sizeRecommendation.test.mjs`, `tests/sizeCharts.api.test.mjs`, `tests/sizeRateLimit.test.mjs` (server), `client/tests/sizeFinder.test.mjs`, and the browser script `client/e2e/sizefinder.e2e.mjs` (needs Playwright outside the project and a seeded `vortex_test_*` API; see the top of the file).

Not supported: age or gender questions, per-chart fit shifts, weight ranges in pounds in the chart, learning from orders or returns. A model-based version would first need consented measurement data linked to kept and returned sizes, a privacy review, and a measured comparison against these rules.

## Known limitations

- The returns and privacy wording has not been reviewed by a lawyer.
- Image sources and licences are in `handoff/IMAGE_LICENSES.md`. CC BY credits are shown on `/credits`; regenerate them with `npm run sync:credits` after changing the ledger.
- Files uploaded in the admin area live in `server/uploads`, which git ignores. Move them with the database when you deploy.
- Demo catalogue prices, descriptions and sale prices are placeholders.
- Password reset and registration need SMTP settings; without them the pages say they are unavailable. Both use a code sent by email (no link in the email carries a secret).
- `sitemap.xml` is written at build time only when `VITE_SITE_URL` is set (no domain is ever guessed). It lists the fixed pages and every publicly visible product, read from the public catalogue API (`SITEMAP_API_URL`, or the `VITE_SITE_URL` address itself when that is not set). Inactive and deleted products are never in that API, so they are never in the sitemap. If the API cannot be read during the build, the sitemap contains the fixed pages only and the build prints a warning; it never stops the build.
- Account registration confirms the email address with a code sent by email (see the line above).
- Product reviews are not submitted by customers; no reviews are seeded.
- Only Cash on Delivery is supported.
- Dependency advisories were reviewed read-only and have not been resolved. Do not run `npm audit fix --force`; upgrades must be planned.
- Real-load concurrency and production behaviour have not been tested.

## Security notes

- Keep `.env` files, passwords, tokens and database dumps out of version control and out of shared archives.
- Use HTTPS and `NODE_ENV=production` in any hosted environment.
- Do not expose the API's error details to users: an unexpected 5xx never shows its own message in any environment, and stack traces are added only when `NODE_ENV=development`.
