import { LOCAL_IMAGE } from '../seed/imagePaths.js';

/**
 * The ONE place that decides which image references the API accepts (products and categories both use it). Allowed:
 *   - https:// URLs (no credentials, no backslashes, no ".." or encoded dots)
 *   - /uploads/<32 hex>.webp and /uploads/products/<32 hex>.webp (files this server re-encoded itself; the second is the
 *     folder uploads are really written to)
 *   - the approved catalogue photos under /images/ (see LOCAL_IMAGE in seed/imagePaths.js)
 * Everything else is refused: http://, javascript:, data:, protocol-relative //host, "..", %2e, backslashes, control
 * characters, whitespace and anything malformed.
 */
export const UPLOAD_IMAGE = /^\/uploads\/(?:products\/)?[a-f0-9]{32}\.webp$/;
export const MAX_IMAGE_URL_LENGTH = 500;

const hasBadChars = (s) => /[\\\s\u0000-\u001f\u007f]/.test(s) || /%(?:2e|5c|00)/i.test(s) || s.includes('..');
/**
 * A host that points at a private or local machine (an IP literal, localhost, *.local, *.internal). Visitors' browsers would load
 * such an address from inside their own network, so it is refused even though the server itself never fetches image URLs.
 */
const isIpOrLocalHost = (h) => h.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h === 'localhost' || /\.(local|internal|localdomain)$/.test(h);

export function isValidImageUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_IMAGE_URL_LENGTH) return false;
  if (hasBadChars(value)) return false;
  if (value.startsWith('/')) return UPLOAD_IMAGE.test(value) || LOCAL_IMAGE.test(value);
  if (!/^https:\/\/[^/?#]/i.test(value)) return false; // also refuses "https:///x" (the URL parser would quietly "repair" it)
  let u;
  try { u = new URL(value); } catch { return false; }
  return u.protocol === 'https:' && u.hostname.includes('.') && !isIpOrLocalHost(u.hostname) && !u.username && !u.password;
}

export const IMAGE_URL_MESSAGE = 'Each image must be an https:// URL, an uploaded image (/uploads/...) or an approved /images/ path';
/** express-validator custom check: `.custom(imageUrlCheck)` */
export const imageUrlCheck = (v) => isValidImageUrl(v);
