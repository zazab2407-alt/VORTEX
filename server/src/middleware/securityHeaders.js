import helmet from 'helmet';

/**
 * Browser features the VORTEX API never needs. An API response is never a page, so these are belt and braces:
 * they matter if a response is ever rendered directly (for example an uploaded file opened in a tab).
 */
const PERMISSIONS_POLICY = [
  'accelerometer=()', 'autoplay=()', 'camera=()', 'display-capture=()', 'geolocation=()', 'gyroscope=()',
  'magnetometer=()', 'microphone=()', 'midi=()', 'payment=()', 'usb=()', 'interest-cohort=()',
].join(', ');

/** 180 days. includeSubDomains and preload are deliberately OFF: they are deployment decisions (see SECURITY_HARDENING.md). */
export const HSTS_MAX_AGE_SECONDS = 15552000;

/**
 * Security headers for the Express API (JSON + /uploads images). This server never returns HTML or scripts, so the CSP
 * can be the strictest possible one without affecting the React app, which is a separate static site and has its own
 * headers (see SECURITY_HARDENING.md for the policy to set where the client is hosted).
 *
 * HSTS is sent ONLY when `isProd` is true: browsers ignore it over plain http, and a stray HSTS header on localhost would
 * make the browser refuse http://localhost afterwards. In production the host must serve HTTPS (set NODE_ENV=production).
 */
export function securityHeaders({ isProd = false } = {}) {
  return [
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // the web app (another origin) must be able to show /uploads images
      referrerPolicy: { policy: 'no-referrer' },
      frameguard: { action: 'deny' },
      strictTransportSecurity: isProd ? { maxAge: HSTS_MAX_AGE_SECONDS, includeSubDomains: false } : false,
    }),
    function permissionsPolicy(_req, res, next) {
      res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
      next();
    },
  ];
}
