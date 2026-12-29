import fs from 'node:fs';
import { getStorage } from './services/storage/index.js';
import { createUploadsMiddleware } from './services/storage/serve.js';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { config } from './config/env.js';
import sanitize from './middleware/sanitize.js';
import { createCsrfGuard } from './middleware/csrf.js';
import { createOriginPolicy } from './utils/originPolicy.js';
import { securityHeaders } from './middleware/securityHeaders.js';
import { apiLimiter, uploadsLimiter } from './middleware/rateLimiter.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import routes from './routes/index.js';
import { emailImageHandler } from './services/emailImages.js';

if (getStorage().name === 'local') fs.mkdirSync(config.uploadsDir, { recursive: true }); // with a bucket there is no local folder to prepare

const app = express();
app.disable('x-powered-by');
if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy); // correct client IPs behind a host's proxy (rate limiting). See TRUST_PROXY in .env.example

app.use(securityHeaders({ isProd: config.isProd })); // CSP, HSTS (production only), nosniff, frame, referrer and permissions policies
// One policy for CORS and CSRF: production = CLIENT_URL only; development also allows localhost on any port (Vite picks free ports).
const originPolicy = createOriginPolicy({ clientUrls: config.clientUrls, isProd: config.isProd });

app.use(cors({
  origin(origin, cb) {
    if (!origin || originPolicy.isAllowed(origin)) return cb(null, true); // no Origin = curl / server-to-server
    cb(null, false);
  },
  credentials: true,
  exposedHeaders: ['Retry-After'], // lets the web app (on another origin) tell a shopper how long to wait after an HTTP 429
}));
app.use(express.json({ limit: '10kb' }));
// Public catalogue JSON (products, categories, settings) is large and repetitive: gzip/brotli cuts it by roughly 80%. Responses that carry
// personal or session data (the same prefixes that are marked no-store in routes/index.js) are NEVER compressed: compressing a body that mixes
// a secret with attacker-influenced text is what the BREACH attack needs. Images and other already-compressed files are skipped by the library.
const NEVER_COMPRESS = /^\/api\/(auth|orders|admin|contact|wishlist)(\/|\?|$)/;
app.use(compression({ threshold: 1024, filter: (req, res) => !NEVER_COMPRESS.test(req.originalUrl) && compression.filter(req, res) }));
app.use(express.urlencoded({ extended: false, limit: '10kb' }));
app.use(cookieParser());
app.use(sanitize);

app.get('/uploads/email/:name', uploadsLimiter, emailImageHandler); // JPEG copies of uploaded photos for order e-mails (see services/emailImages.js)
app.use('/uploads', uploadsLimiter, createUploadsMiddleware(getStorage())); // limiter first: a flood is refused before any file is read
app.use('/api', apiLimiter, createCsrfGuard({ allowedOrigins: config.clientUrls, allowLocalDev: originPolicy.allowsLocalDev, isOriginAllowed: originPolicy.isAllowed }), routes);

app.use(notFound);
app.use(errorHandler);

export default app;
