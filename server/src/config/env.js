import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { parseSettings, publicHttpsProblem } from './settings.js';
import { withStoreDetails } from './storeDetails.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// VORTEX_SKIP_DOTENV=1 (set by the test runner) ignores server/.env, so a developer's real SMTP or shipping settings can never change a test result.
if (process.env.VORTEX_SKIP_DOTENV !== '1') dotenv.config({ path: path.join(root, '.env') });

const env = process.env;
const isProd = env.NODE_ENV === 'production';

const missing = ['MONGO_URI', 'JWT_SECRET'].filter((k) => !env[k]);
if (missing.length) {
  console.error(`\nMissing required environment variable(s): ${missing.join(', ')}\nCopy server/.env.example to server/.env and fill them in.\n`);
  process.exit(1);
}
if (env.JWT_SECRET.length < 32 || /change-this/i.test(env.JWT_SECRET)) {
  const msg = 'JWT_SECRET must be a random string of at least 32 characters.';
  if (isProd) { console.error(`\n${msg}\n`); process.exit(1); }
  console.warn(`[config] Warning: ${msg} (allowed in development only)`);
}

// The owner's public store details fill whatever server/.env leaves empty (see storeDetails.js). Tests skip them along with server/.env.
const { settings, errors, warnings } = parseSettings(env.VORTEX_SKIP_DOTENV === '1' ? env : withStoreDetails(env));
if (errors.length) {
  console.error(`\nInvalid configuration:\n${errors.map((e) => `  - ${e}`).join('\n')}\nFix server/.env (see server/.env.example) and start again.\n`);
  process.exit(1);
}
for (const w of warnings) console.warn(`[config] Warning: ${w}`);

const num = (v, fallback) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : fallback);

const sameSiteNone = (env.COOKIE_SAMESITE || '').toLowerCase() === 'none';
if (sameSiteNone && !isProd) console.warn('[config] COOKIE_SAMESITE=none needs HTTPS (Secure cookies); it will only work in production.');

// Without NODE_ENV=production cookies are not Secure, error responses include stack traces and weak secrets are tolerated.
const looksHosted = /^mongodb\+srv:/.test(env.MONGO_URI) || (env.CLIENT_URL || '').split(',').some((u) => /^https:\/\/(?!localhost|127\.)/i.test(u.trim()));
if (!isProd && looksHosted && env.NODE_ENV !== 'test') console.warn('[config] Warning: this looks like a hosted setup (Atlas URI or https CLIENT_URL) but NODE_ENV is not "production". Set NODE_ENV=production on the server.');

export const config = Object.freeze({
  env: env.NODE_ENV || 'development',
  isProd,
  port: num(env.PORT, 5000),
  // How long an idle keep-alive connection stays open (KEEP_ALIVE_TIMEOUT_MS, 5 000 to 600 000 ms). Load balancers (Render, Railway, nginx, AWS ALB) reuse an
  // idle connection for up to about 60 s; with Node's default of 5 s the server closes it first and the proxy answers the next request with 502.
  // Keep it ABOVE the proxy's idle timeout.
  keepAliveTimeoutMs: (() => { const n = Number(env.KEEP_ALIVE_TIMEOUT_MS); return Number.isInteger(n) && n >= 5_000 && n <= 600_000 ? n : 65_000; })(),
  // Where the sensitive rate limits (login, registration, codes, password reset, orders, contact, order lookup) keep their counters.
  // "mongo": in the database, shared by every API instance and surviving restarts. "memory": inside this process only.
  // Default: mongo in production, memory otherwise. RATE_LIMIT_STORE=memory is for a single instance that must not write counters to the database.
  rateLimitStore: ['mongo', 'memory'].includes((env.RATE_LIMIT_STORE || '').toLowerCase()) ? env.RATE_LIMIT_STORE.toLowerCase() : (isProd ? 'mongo' : 'memory'),
  mongoUri: env.MONGO_URI,
  mongo: settings.mongo,
  jwt: { secret: env.JWT_SECRET, expiresIn: env.JWT_EXPIRES_IN || '7d' },
  cookie: {
    name: 'vortex_token',
    secure: isProd,
    sameSite: ['lax', 'strict', 'none'].includes((env.COOKIE_SAMESITE || '').toLowerCase()) ? env.COOKIE_SAMESITE.toLowerCase() : 'lax',
  },
  bcryptRounds: 12,
  // Number of reverse proxies in front of the API (0 = none). Decides which X-Forwarded-For entry is the real client IP, which every
  // per-IP rate limit depends on. Default: 1 in production (one host proxy), 0 otherwise. Never "true": that lets clients spoof their IP.
  trustProxy: /^\d+$/.test(env.TRUST_PROXY ?? '') ? Number(env.TRUST_PROXY) : (isProd ? 1 : 0),
  // Requests allowed per IP per 15 minutes across the whole API (API_RATE_LIMIT). A page makes several calls and offices or
  // schools share one IP, so the default leaves room; the stricter per-route limiters still protect login, orders, etc.
  apiRateLimit: (() => { const n = Number(env.API_RATE_LIMIT); return Number.isInteger(n) && n >= 50 && n <= 100000 ? n : 600; })(),
  // Requests allowed per IP per MINUTE for uploaded images served from /uploads (UPLOADS_RATE_LIMIT). Pages show many photos and
  // browsers cache them for a week, so the default is generous; it only stops a single address from hammering the file server.
  uploadsRateLimit: (() => { const n = Number(env.UPLOADS_RATE_LIMIT); return Number.isInteger(n) && n >= 30 && n <= 100000 ? n : 600; })(),
  clientUrls: (env.CLIENT_URL || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  // Public address of this API, used only for product photos an admin uploaded (they are served from /uploads by the API). Leave empty
  // when the site and the API share one domain. Email images need it when they do not: a mail client cannot load a relative path.
  publicApiUrl: (env.PUBLIC_API_URL || '').trim(),
  uploadsDir: env.UPLOADS_DIR ? path.resolve(env.UPLOADS_DIR) : path.join(root, 'uploads'), // point at a persistent disk in production
  // Folder that holds the site's static files (its /images/products/... approved photos). Checkout copies the approved photo of each ordered
  // product from here into the uploads folder, so an order keeps that exact picture. Not found = no copy is made and checkout is unaffected.
  catalogImagesDir: env.CATALOG_IMAGES_DIR ? path.resolve(env.CATALOG_IMAGES_DIR) : path.resolve(root, '../client/public'),
  // When the API is deployed WITHOUT the website's files next to it, the approved photo is fetched from the site itself instead (https GET of
  // /images/products/<file>.webp). CATALOG_IMAGES_URL sets the site address; in production it defaults to the first CLIENT_URL when that is a public https address.
  catalogImagesUrl: (() => {
    if (settings.catalogImagesUrl) return settings.catalogImagesUrl;
    const first = (env.CLIENT_URL || '').split(',')[0].trim();
    return isProd && first && !publicHttpsProblem(first) ? new URL(first).origin : '';
  })(),
  // Where uploaded product photos are kept: "local" (UPLOADS_DIR, the default), "s3", or Cloudinary. The photos keep their
  // /uploads/... addresses either way. The keys are read from the environment only and are never logged.
  storage: settings.storage,
  cloudinary: { ...settings.storage.cloudinary, enabled: Boolean(settings.storage.cloudinary.cloudName && settings.storage.cloudinary.apiKey && settings.storage.cloudinary.apiSecret) },
  smtp: {
    host: env.SMTP_HOST, port: settings.smtp.port, user: env.SMTP_USER, pass: env.SMTP_PASS,
    from: env.MAIL_FROM || 'VORTEX <no-reply@vortex.com>',
    enabled: Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS),
  },
  shipping: settings.shipping,
  store: settings.store,
  contact: settings.contact,
  returns: settings.returns,
  promoCode: settings.promoCode,
});
