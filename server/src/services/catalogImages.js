import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/env.js';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The bytes of one of the website's own picture files (an address such as `/images/products/fallback/pace-running-tights.webp`), or null.
 *
 * 1. From the website's static folder on this machine (CATALOG_IMAGES_DIR; by default the sibling `client/public`). A symbolic link or a folder
 *    is never followed, an empty or oversized file is refused, and the resolved path must stay inside that folder.
 * 2. When that file is not there (the API is deployed on its own, without the website's files), from the website itself over HTTPS:
 *    GET <CATALOG_IMAGES_URL>/images/products/... . Only the exact address is requested, on the configured origin; redirects are refused, the wait is
 *    5 seconds and the answer may not exceed the size limit. The picture is still checked as a real WebP by the caller before anything is stored.
 *
 * The caller validates `stored` against its own strict pattern first (a .webp under /images/products/, no "..").
 * Throws only on an unexpected local file-system error; callers treat any failure as "no picture".
 */
export async function readCatalogPhoto(stored, { root = config.catalogImagesDir, baseUrl = config.catalogImagesUrl, fetchImpl = fetch, maxBytes = DEFAULT_MAX_BYTES, timeoutMs = 5000 } = {}) {
  if (typeof stored !== 'string' || stored.includes('..') || !/^\/images\/products\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.webp$/.test(stored)) return null; // defence in depth: the callers check this too
  const base = path.resolve(root);
  const file = path.resolve(base, `.${stored}`);
  if (!file.startsWith(base + path.sep)) return null;

  let info = null;
  try { info = await fs.lstat(file); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
  if (info) {
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) return null;
    return fs.readFile(file);
  }

  if (!baseUrl) return null;
  const site = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const url = new URL(`.${stored}`, site);
  if (url.origin !== site.origin) return null;
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'image/webp,image/*' } });
  if (!res.ok) { await res.arrayBuffer().catch(() => {}); return null; }
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) { await res.body?.cancel().catch(() => {}); return null; }
  const bytes = Buffer.from(await res.arrayBuffer());
  return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
}
