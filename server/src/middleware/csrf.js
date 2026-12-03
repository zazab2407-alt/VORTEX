import ApiError from '../utils/ApiError.js';
import { isLocalDevOrigin, normalizeOrigin } from '../utils/originPolicy.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const HEADER_VALUE = 'vortex-web';

/**
 * CSRF defence in depth on top of SameSite cookies. Every state-changing request (anything but GET/HEAD/OPTIONS) must:
 *  1. carry the custom header `X-Requested-With: vortex-web`. A cross-site page can only add a custom header after a CORS
 *     preflight, which the origin allow-list refuses; a plain <form> post or <img>/<a> request can never add it; and
 *  2. if the browser sent an `Origin` header (it always does for cross-site POST/PUT/PATCH/DELETE), that origin must be
 *     the site itself (same host as the request), one of the allowed client origins (CLIENT_URL), or, only when
 *     `allowLocalDev` is set (development), a localhost origin on any port. The literal origin "null" is rejected.
 * Requests with no Origin header at all (curl, server-to-server) are still subject to rule 1 and are not browser-driven
 * CSRF: a browser attaches the login cookie only to requests it also labels with an Origin.
 */
export function createCsrfGuard({ allowedOrigins = [], allowLocalDev = false, isOriginAllowed } = {}) {
  const allowed = new Set(allowedOrigins.map(normalizeOrigin).filter(Boolean));
  // The shared origin policy (same function CORS uses) when supplied; otherwise the equivalent list-based rule.
  const originAllowed = isOriginAllowed ?? ((origin) => allowed.has(origin) || (allowLocalDev && isLocalDevOrigin(origin)));

  return function csrfGuard(req, _res, next) {
    if (SAFE.has(req.method)) return next();
    if (req.get('x-requested-with') !== HEADER_VALUE) return next(ApiError.forbidden('Missing required request header'));

    const rawOrigin = req.get('origin');
    if (rawOrigin !== undefined) {
      const origin = normalizeOrigin(rawOrigin);
      if (!origin) return next(ApiError.forbidden('Request origin is not allowed'));
      const host = new URL(origin).host;
      const sameSite = host === req.get('host') || (req.app?.get('trust proxy') && host === req.get('x-forwarded-host'));
      if (!originAllowed(origin) && !sameSite) return next(ApiError.forbidden('Request origin is not allowed'));
    }
    next();
  };
}

/** Header-only variant kept for backwards compatibility (no origin list). The app itself uses createCsrfGuard(). */
export default createCsrfGuard();
