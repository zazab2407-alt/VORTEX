# VORTEX: production deployment guide

This guide turns the project into a live store. It is provider-neutral: no hosting company, domain, e-mail account or paid service has been
chosen, so none is assumed. It complements, and does not replace, [README.md](README.md) (setup and the variable list in `server/.env.example`)
and [SECURITY_HARDENING.md](SECURITY_HARDENING.md) (what is protected and why). Values are never written here: names only. Never put real
values in the repository, in chat, or in the website build.

Nothing here has been deployed. Items marked **owner decision** need a choice or an account only the owner can supply.

## 1. What has to run

| Part | What it is | Needs |
|---|---|---|
| Website | The built React site in `client/dist` (static files) | A static host or web server that serves `index.html` for unknown paths (single-page app), sends the cache headers in section 5, and is reached over HTTPS. |
| API | Node.js server, `server/src/index.js` (`npm start` in `server/`) | Node.js 20 or later, HTTPS in front of it, a way to keep it running and restart it, and a persistent disk for uploads (section 7). |
| Database | MongoDB | A **replica set** (a managed service such as Atlas, or your own). Standalone MongoDB works but checkout then uses compensating rollbacks instead of transactions. |
| Product photos | Files shipped with the site (`client/public/images/...`) plus photos an admin uploads | Uploads are written to `UPLOADS_DIR` on the API machine: it must be a persistent, backed-up disk. |
| E-mail | An SMTP account | Order confirmations and the contact form. Without it those messages are not sent; orders still work. |
| Domain and HTTPS | Your real domain and certificate | Required: login cookies are `Secure` in production and the server refuses placeholder or local addresses. |

The API does **not** serve the website. Both can live on one domain (a reverse proxy sends `/api` and `/uploads` to the API and everything
else to the static files; simplest and recommended) or on two domains (section 3).

## 2. Environment variables (names only)

### API (`server/`): set in the host's environment or in `server/.env` on the server. Never commit.

| Name | Required in production? | Purpose |
|---|---|---|
| `NODE_ENV` | **Yes** (`production`) | Enables `Secure` cookies, HSTS, hidden error details and the production checks. |
| `MONGO_URI` | **Yes** | MongoDB connection string. The database must not be named like a demo or test database. Must not contain `timeoutMS`. |
| `JWT_SECRET` | **Yes** | At least 32 random characters, unique to production. The server refuses a short or placeholder value. |
| `CLIENT_URL` | **Yes** | Exact public `https://` address(es) of the website, comma separated: the CORS and CSRF allow-list and the base for links in e-mails. Placeholder, local and private addresses are refused. |
| `PORT` | No (default 5000) | Port the API listens on. |
| `TRUST_PROXY` | **Check it** | Number of reverse proxies in front of the API (default 1 in production). Decides which address the rate limits see. **If the API is reachable directly, with no proxy, set `0`** (see section 5). Never `true`. |
| `COOKIE_SAMESITE` | No (default `lax`) | `lax` when site and API share a domain; `none` only for two domains (HTTPS mandatory). |
| `JWT_EXPIRES_IN` | No (default `7d`) | Login lifetime. |
| `PUBLIC_API_URL` | Only if the API is on another domain | Public `https://` address of the API, used for uploaded photo links in e-mails. |
| `UPLOADS_DIR` | **Yes on a real host** with local storage | Folder for admin-uploaded photos: point it at a persistent disk. |
| `STORAGE_DRIVER` | No (default `local`) | Where uploaded photos are kept: `local` (`UPLOADS_DIR`) or `s3` (any S3-compatible bucket, e.g. Cloudflare R2). Section 7. |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | **Yes with `s3`** | Bucket address and keys. The endpoint must be `https://` in production and must not contain credentials. |
| `S3_REGION`, `S3_PREFIX`, `S3_FORCE_PATH_STYLE` | No | Region (default `auto`, which suits R2; AWS needs the real region), an optional folder inside the bucket, and path-style addressing (default on; `false` for virtual-hosted style). |
| `CATALOG_IMAGES_URL` | Only if the API runs without the website's files | Website address the API fetches approved catalogue photos from when copying them into an order. In production it defaults to the first public `https` address in `CLIENT_URL`. |
| `CATALOG_IMAGES_DIR` | No | Folder holding the website's static files (default: the sibling `client/public`). |
| `RATE_LIMIT_STORE` | No (`mongo` in production) | `mongo`: sensitive rate-limit counters are kept in the database, shared by all instances and surviving restarts. `memory`: per process. |
| `KEEP_ALIVE_TIMEOUT_MS` | No (default 65000) | Idle keep-alive time (5000 to 600000). Keep it above your load balancer's idle timeout, otherwise it can answer 502. |
| `API_RATE_LIMIT`, `UPLOADS_RATE_LIMIT` | No | Per-IP request limits (defaults 600 per 15 minutes and 600 per minute). |
| `MONGO_MAX_POOL_SIZE`, `MONGO_TRANSACTIONS` | No | Connection pool size; transactions `auto` (default) or `off`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | For e-mail | Outgoing mail account; host, user and password are all needed to enable e-mail. |
| `MAIL_FROM` | **Yes if SMTP is set** | The "from" address. Placeholder domains are refused. |
| `CONTACT_TO` | For the contact form | Where contact messages are delivered (needs SMTP). |
| `STORE_NAME`, `STORE_EMAIL`, `STORE_PHONE`, `STORE_ADDRESS` | Recommended | Public business details on the site and in e-mails. Demo values are refused; the server warns while they are empty. |
| `RETURN_WINDOW_DAYS`, `SHIPPING_FLAT_RATE`, `FREE_SHIPPING_THRESHOLD` | Recommended | Return and shipping policy (see `handoff/LAUNCH_POLICY_BLOCKERS.md`). |
| `CURRENCY`, `CURRENCY_LOCALE` | No (default `USD`, `en-US`) | Store currency and number format. |
| `PROMO_CODE` | No | Your own coupon code. The demo coupons are refused in production. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | No: **unused** | The configuration still reads them, but no code uses Cloudinary. Photos go to the storage chosen by `STORAGE_DRIVER`. Do not rely on them (the comment about them in `.env.example` is out of date). |
| `BACKUP_MONGO_URI`, `RESTORE_MONGO_URI`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_CONNECT_TIMEOUT_MS` | Backup scripts only | Used by `npm run db:backup` and `db:restore` (`server/scripts`). |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` | Only when creating the first admin | Read once by `npm run create-admin`; remove afterwards. |
| `ALLOW_LOCAL_REHEARSAL` | **Never on a live server** | Lets a production start be rehearsed on your own computer with a local database; refused if the database is hosted. |
| `VORTEX_SKIP_DOTENV` | Tests only | Makes the test runner ignore `server/.env`. |

### Website (`client/`): read at **build time** and compiled into public files, so never put a secret here.

| Name | Required? | Purpose |
|---|---|---|
| `VITE_SITE_URL` | Recommended | Public address of the site (`https://...`): canonical links and the generated `sitemap.xml`. |
| `VITE_API_URL` | Only if the API is on another domain | Full API address including `/api`. Leave empty when a reverse proxy serves `/api` on the same domain (the default `/api` is then right). |

Unsafe or development-only defaults to know about: without `NODE_ENV=production` cookies are not `Secure`, error responses include stack traces
and a weak `JWT_SECRET` only warns; `.env.example` names the database `vortex`, which must be changed before any seeding; the seed script and the
demo catalogue are for development only.

## 3. Same domain or two domains

**One domain (recommended).** `https://shop.<your domain>` serves the static files and also proxies `/api` and `/uploads` to the API. Leave
`VITE_API_URL` empty, set `CLIENT_URL` to that one address, keep `COOKIE_SAMESITE=lax`, leave `PUBLIC_API_URL` empty.

**Two domains.** Website `https://shop.<domain>`, API `https://api.<domain>`. Build with `VITE_API_URL=https://api.<domain>/api`, set `CLIENT_URL` to the
website origin, `PUBLIC_API_URL` to the API origin and `COOKIE_SAMESITE=none` (HTTPS mandatory). The browser sends the login cookie across domains
only because the server answers with the exact allowed origin plus credentials: never loosen this to `*`.

## 4. Build and start

```powershell
# Website: set the VITE_* values first (section 2), then
cd client
npm ci
npm run build          # output: client/dist (publish the contents of this folder)

# API
cd server
npm ci --omit=dev
$env:NODE_ENV = "production"   # plus the variables in section 2, from your host's secret store
npm start                      # node src/index.js
```

`GET /api/health` answers `200` with `"db":"connected"` when the API and the database are up: point your host's health check at it. On
`SIGTERM`/`SIGINT` the API stops accepting requests, finishes those in progress and closes the database connection before exiting.

## 5. Static host: SPA fallback, cache headers, compression

The site is a single-page app. Whatever serves `client/dist` must:

1. Return `index.html` (status 200) for any path that is not an existing file (`/shop`, `/product/...`, `/admin/...`), otherwise a refresh or shared link shows the host's 404.
2. Never cache `index.html` (`Cache-Control: no-cache`): it names the new files after each release.
3. Cache everything under `/assets/` for a year, immutable (file names contain a content hash): `Cache-Control: public, max-age=31536000, immutable`.
4. Cache `/images/` and fonts for a long but finite time (for example 30 days): their names are not hashed.
5. Compress text files (HTML, JS, CSS, JSON, SVG) with gzip or brotli.
6. Send the security headers in [SECURITY_HARDENING.md](SECURITY_HARDENING.md) section 5 (HSTS, `X-Content-Type-Options`, frame and referrer policies, CSP).

An illustration for nginx (not a chosen provider; adapt names and paths):

```nginx
server {
  listen 443 ssl http2;
  server_name shop.<your-domain>;                 # certificate directives omitted
  root /var/www/vortex/client-dist;
  gzip on; gzip_types text/css application/javascript application/json image/svg+xml;

  location /assets/  { add_header Cache-Control "public, max-age=31536000, immutable"; try_files $uri =404; }
  location /images/  { add_header Cache-Control "public, max-age=2592000"; try_files $uri =404; }
  location /api/     { proxy_pass http://127.0.0.1:5000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header X-Forwarded-Proto $scheme; }
  location /uploads/ { proxy_pass http://127.0.0.1:5000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; }
  location /         { add_header Cache-Control "no-cache"; try_files $uri /index.html; }
}
```

With one proxy in front of the API, `TRUST_PROXY=1` (the production default) is right; with two (for example a CDN plus nginx) use `2`; **with none, use `0`**.
This matters: in a test with no proxy and `TRUST_PROXY=1`, a caller who changes the `X-Forwarded-For` header on every request was never limited (0 of 16 refused); with `0` the login limit held (6 of 16 refused).
The API must only be reachable through the proxy when the value is 1 or more. The API already
compresses public catalogue responses (`/api/products`, `/api/categories`, settings) and never compresses account, order, admin, contact or wishlist responses.

## 6. Database

Use a managed or self-run **replica set**. Create a dedicated database user with rights on the store's database only, allow only your API host's address,
and keep the connection string in the host's secret store. Take regular backups (`npm run db:backup`, `server/scripts/db-backup.mjs`) and test a restore.
Indexes are created from the model definitions when the API connects: do a first start against the empty production database before launch and check `/api/health`.

The server uses Mongoose 9 (Node.js **20.19 or later**). Run `npm audit` in `server/` and `client/` before every release.

## 7. Product photos

* Photos shipped with the site (`client/public/images/products/...`) are part of `client/dist`; they only need the cache rules above.
* Photos an admin uploads are addressed as `/uploads/products/<name>.webp` whatever stores them, so switching storage changes no database record, order or e-mail.
  * `STORAGE_DRIVER=local` (default): files in `UPLOADS_DIR`. That disk must survive restarts and deployments and be backed up. A host with an ephemeral file system loses uploads.
  * `STORAGE_DRIVER=s3`: a **private** S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, MinIO). The API reads each picture from the bucket and serves it at the same address,
    with one week of browser caching (put a CDN in front of `/uploads` for heavy traffic). The key needs read, write and delete rights (on AWS S3 also "list bucket", otherwise a missing picture is reported as an error).
    Turn on versioning in the provider as your undo and backup. It has been tested against a simulated bucket only: try an upload and a view on your real provider before launch.
* Moving from local to a bucket: copy the contents of `UPLOADS_DIR` to the bucket with the same relative names (`products/...`) before switching; the application does not move files itself.
* `npm run db:backup` covers the database only: back up `UPLOADS_DIR` (or rely on bucket versioning) separately.
* Image licences and sources are tracked in `handoff/IMAGE_LICENSES.md` and `server/src/seed/demoImages.json`.

## 8. Order e-mail

Set `SMTP_*` and `MAIL_FROM` to an account you own, ideally on your own domain with SPF/DKIM set up by your mail provider so confirmations reach the inbox. Check with a real test
order. Until SMTP is configured, orders are stored and visible in the admin, and no customer e-mail is sent.

## 9. Why Vite Preview and a Cloudflare Quick Tunnel are not production

* `vite preview` (and `npm run dev`) are tools for checking a build on your own computer. They are not hardened servers: they answer `Cache-Control: no-cache` for every file, have none of your own header or SPA-fallback configuration, no process supervision, no protection against load or abuse, and the dev server has open security advisories (SECURITY_HARDENING.md section 8).
* A Cloudflare Quick Tunnel (and a Visual Studio Dev Tunnel) exposes **your computer** through a temporary random address. The address changes, the site is offline whenever the computer sleeps or the command stops, speed depends on your own connection and the extra hop, there is no uptime promise, and the production configuration refuses such placeholder or local addresses anyway. They are fine for showing a rehearsal to someone, not for customers.
* A real store needs a stable domain, a certificate, a host that stays on, a replica-set database, backups and e-mail: sections 1 to 8.

## 10. Checks done on this version (measured)

Run on a Windows development machine with a disposable local MongoDB replica set, never against a real database. The production rehearsal used `NODE_ENV=production` with
`ALLOW_LOCAL_REHEARSAL=1` (local database; a local https origin standing in for the real address).

* API started in production mode and passed: health check; HSTS; no `X-Powered-By`; `nosniff`, frame deny, no-referrer; strict API CSP; CORS allowed only for the configured origin, with credentials; preflight; login from another origin refused (403); login cookie `HttpOnly; Secure; SameSite=Lax`; login response without token or password hash; no stack traces or file paths in errors; clean JSON 404; session routes not compressed.
* Public catalogue responses are compressed (gzip) and send `Vary: Accept-Encoding`.
* Production build output contains no `localhost` address, development endpoint, tunnel address or secret (the one occurrence of the word is a constant inside the router library, used for URL parsing).

## 11. Owner checklist before announcing the store

- [ ] Choose hosting for the website, the API and the database; point the domain and enable HTTPS.
- [ ] Put the variables of section 2 in the host's secret store (never in the repository).
- [ ] Set the business details and policies (`handoff/LAUNCH_POLICY_BLOCKERS.md`).
- [ ] Configure SMTP and place a real test order; confirm the e-mail arrives.
- [ ] Create the first admin (`npm run create-admin`), then remove the `ADMIN_*` variables.
- [ ] Choose the upload storage (section 7) and, with a bucket, test an upload and a view on the real provider.
- [ ] Set `TRUST_PROXY` to the real number of proxies (section 5).
- [ ] Take and test a database backup.

## Order confirmation e-mail: delivery guarantee (decision, approved)

Order confirmation e-mails use the database outbox (server/src/services/emailOutbox.js) with **at-least-once** delivery:

- Each order gets at most one outbox job (unique dedupeKey), so the order itself never produces two jobs.
- A job is recorded as sent right after the provider accepts the message, so a restart does not send it again.
- If the SMTP call times out, the outcome is unknown. The job is retried later, so the same e-mail **may rarely arrive twice**.
- Exactly-once delivery is not guaranteed by this design. It needs an idempotency key supported by the e-mail provider (not available over plain SMTP with Brevo).

Decision: keep at-least-once. Do not drop jobs on timeout, because a lost confirmation is worse than a rare duplicate.

## Admin live order stream: single instance only

The admin dashboard's Server-Sent Events (server/src/services/adminEvents.js) keep their event buffer and client list in memory. Events reach only the admin connections of the process that saved the order.

Before running several Backend instances, a shared event bus is required (for example a database collection that every instance tails). Until then, deploy one instance for the admin live feed, or accept that dashboards on other instances refresh only on reload.