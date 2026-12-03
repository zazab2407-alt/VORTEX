/**
 * One place that decides which browser origins may call the API. CORS and the CSRF guard both use it, so they can never disagree.
 *
 * - Production: only the exact origins listed in CLIENT_URL. Nothing else, ever.
 * - Development (NODE_ENV is not "production"): in addition, any http(s) origin on localhost or 127.0.0.1 with any port.
 *   Vite picks the next free port when 5173 is busy (5174, 5175, ...), so the frontend's port is not known in advance.
 *   Local development only: never enabled in production, and never a wildcard.
 */
const LOCAL_DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i;

/** Normalises a header or config value to "scheme://host[:port]", or null when it is not a usable web origin. */
export function normalizeOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export const isLocalDevOrigin = (origin) => LOCAL_DEV_ORIGIN.test(origin ?? '');

/** Returns { isAllowed(origin) } for the given client URLs and environment. */
export function createOriginPolicy({ clientUrls = [], isProd = false } = {}) {
  const exact = new Set(clientUrls.map(normalizeOrigin).filter(Boolean));
  return {
    allowsLocalDev: !isProd,
    isAllowed(origin) {
      const n = normalizeOrigin(origin);
      if (!n) return false;
      if (exact.has(n)) return true;
      return !isProd && isLocalDevOrigin(n);
    },
  };
}
