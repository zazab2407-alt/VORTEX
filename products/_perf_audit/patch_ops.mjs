// Applies small edits ON TOP OF the current files (other sessions are editing them): every replacement must match exactly once or nothing is written.
import { readFileSync, writeFileSync } from 'node:fs';
const root = 'F:/vortex/server/src/';
function patch(file, list) {
  let t = readFileSync(root + file, 'utf8');
  const crlf = t.includes('\r\n'); if (crlf) t = t.replace(/\r\n/g, '\n');
  for (const [a, b] of list) {
    const n = t.split(a).length - 1;
    if (n !== 1) throw new Error(`${file}: expected exactly one match, found ${n}: ${a.slice(0, 70)}`);
    t = t.replace(a, () => b);
  }
  if (crlf) t = t.replace(/\n/g, '\r\n');
  writeFileSync(root + file, t);
  console.log('patched', file);
}

patch('config/env.js', [[
  "  port: num(env.PORT, 5000),\n",
  `  port: num(env.PORT, 5000),
  // How long an idle keep-alive connection stays open (KEEP_ALIVE_TIMEOUT_MS, 5 000 to 600 000 ms). Load balancers (Render, Railway, nginx, AWS ALB) reuse an
  // idle connection for up to about 60 s; with Node's default of 5 s the server closes it first and the proxy answers the next request with 502.
  // Keep it ABOVE the proxy's idle timeout.
  keepAliveTimeoutMs: (() => { const n = Number(env.KEEP_ALIVE_TIMEOUT_MS); return Number.isInteger(n) && n >= 5_000 && n <= 600_000 ? n : 65_000; })(),
  // Where the sensitive rate limits (login, registration, codes, password reset, orders, contact, order lookup) keep their counters.
  // "mongo": in the database, shared by every API instance and surviving restarts. "memory": inside this process only.
  // Default: mongo in production, memory otherwise. RATE_LIMIT_STORE=memory is for a single instance that must not write counters to the database.
  rateLimitStore: ['mongo', 'memory'].includes((env.RATE_LIMIT_STORE || '').toLowerCase()) ? env.RATE_LIMIT_STORE.toLowerCase() : (isProd ? 'mongo' : 'memory'),
`]]);

patch('index.js', [[
  "  const server = app.listen(config.port, () => console.log(`[api] VORTEX API listening on http://localhost:${config.port} (${config.env})`));\n",
  `  const server = app.listen(config.port, () => console.log(\`[api] VORTEX API listening on port \${config.port} (\${config.env})\`));
  // Keep idle connections open longer than a load balancer does (see keepAliveTimeoutMs in config/env.js); headersTimeout must exceed it.
  server.keepAliveTimeout = config.keepAliveTimeoutMs;
  server.headersTimeout = config.keepAliveTimeoutMs + 1_000;
`]]);

patch('middleware/rateLimiter.js', [
  ["import { config } from '../config/env.js';\n",
   "import { config } from '../config/env.js';\nimport { MongoRateLimitStore } from './mongoRateLimitStore.js';\n"],
  [`const make = (windowMs, limit, message, extra = {}) =>
  rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test', message: { success: false, message }, ...extra });`,
   `// Every limiter made here gets its own counter namespace ("limiter-<n>", the order of creation: identical on every instance running the same code).
// With RATE_LIMIT_STORE=mongo (the production default) the counters live in the database and are shared by all instances; see mongoRateLimitStore.js.
// \`distributed: false\` keeps the two high-volume limiters (every /api request, every /uploads image) in memory: counting those in the database would
// add a write to each page view, and a per-instance count is acceptable for a limit that only stops floods.
let limiterSeq = 0;
const make = (windowMs, limit, message, { distributed = true, ...extra } = {}) => {
  const seq = limiterSeq++;
  const store = distributed && config.rateLimitStore === 'mongo' ? new MongoRateLimitStore({ name: \`limiter-\${seq}\` }) : undefined;
  return rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test', message: { success: false, message }, ...(store ? { store } : {}), ...extra });
};`],
  ["export const createApiLimiter = ({ limit = config.apiRateLimit } = {}) => make(15 * 60 * 1000, limit, 'Too many requests. Please try again in a few minutes.');",
   "// The health check is never counted: a platform probes it every few seconds from one address, and visitors' traffic must not make it answer 429 (which restarts the service).\nexport const createApiLimiter = ({ limit = config.apiRateLimit } = {}) =>\n  make(15 * 60 * 1000, limit, 'Too many requests. Please try again in a few minutes.', { distributed: false, skip: (req) => config.env === 'test' || req.path === '/health' });"],
  ["make(60 * 1000, limit, 'Too many image requests. Please slow down and try again in a minute.');",
   "make(60 * 1000, limit, 'Too many image requests. Please slow down and try again in a minute.', { distributed: false });"],
]);
