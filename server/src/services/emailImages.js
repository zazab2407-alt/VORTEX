import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config/env.js';
import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';

/**
 * Product pictures for e-mail, as JPEG.
 *
 * Two ways to get a picture in front of a customer, in the order the e-mail uses them:
 *
 *  1. EMBEDDED (inlineImagesFor). The small JPEG travels inside the message itself (a `cid:` attachment), so it shows in Gmail and every
 *     other client with NO public address, no proxy, no rate limit and nothing to fetch. This is the only way pictures can appear while
 *     the store has no public https address (local development, a store not yet deployed) yet real mail is being sent.
 *  2. LINKED (emailJpegPath + the /uploads/email/<hash>.jpg route). Used when a picture could not be embedded.
 *
 * The site stores every upload as WebP, which not every mail client shows (Outlook for Windows does not), so both ways use a JPEG made
 * from the stored file. The stored file is never changed or replaced and nothing is written to disk.
 *
 * The thumbnail in the e-mail is 72x90 CSS pixels; the copy is exactly twice that (144x180, 4:5) so it stays sharp on phones, and a
 * client that ignores `object-fit` still shows the right proportions.
 */
export const EMAIL_IMAGE_WIDTH = 144;
export const EMAIL_IMAGE_HEIGHT = 180;
/** Most pictures one e-mail embeds (the e-mail lists at most 30 lines) and the most bytes they may add together. */
export const MAX_INLINE_IMAGES = 30;
export const MAX_INLINE_BYTES = 2 * 1024 * 1024;

const SOURCE_RE = /^\/uploads\/(?:products\/)?([a-f0-9]{32})\.webp$/;
const NAME_RE = /^([a-f0-9]{32})\.jpg$/;
/** A photo or placeholder card of the site itself: a .webp under /images/products/ (never anything else, never a path with "..").  */
const CATALOG_SOURCE_RE = /^\/images\/products\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.webp$/i;
const MAX_INPUT_PIXELS = 40_000_000;
const MAX_CATALOG_BYTES = 10 * 1024 * 1024;

/** `/uploads/products/<32 hex>.webp` (or the older `/uploads/<32 hex>.webp`) -> `/uploads/email/<32 hex>.jpg`; null for anything else. */
export function emailJpegPath(storedPath) {
  const m = SOURCE_RE.exec(typeof storedPath === 'string' ? storedPath : '');
  return m ? `/uploads/email/${m[1]}.jpg` : null;
}

/** The thumbnail JPEG from image bytes, or null when they cannot be decoded. `contain` shows a whole placeholder card on the page colour. */
async function toEmailJpeg(bytes, fit = 'cover') {
  try {
    return await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: EMAIL_IMAGE_WIDTH, height: EMAIL_IMAGE_HEIGHT, fit, background: '#F4F4F4' })
      .flatten({ background: '#ffffff' }) // JPEG has no transparency
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch { return null; }
}

/**
 * The JPEG bytes for `/uploads/email/<name>`, or null when the name is not exactly `<32 hex>.jpg`, the stored photo does not exist,
 * or it cannot be decoded. The name is matched against a strict pattern, so user input never reaches the filesystem path.
 */
export async function renderEmailJpeg(name, uploadsDir = config.uploadsDir) {
  const m = NAME_RE.exec(typeof name === 'string' ? name : '');
  if (!m) return null;
  for (const rel of [path.join('products', `${m[1]}.webp`), `${m[1]}.webp`]) {
    let bytes;
    try { bytes = await fs.readFile(path.join(uploadsDir, rel)); } catch { continue; }
    return toEmailJpeg(bytes);
  }
  return null;
}

/** A site photo or placeholder card (a .webp inside the site's products image folder) read from the site's static folder, or null. A link or folder is never followed. */
async function readCatalogPhoto(stored, root) {
  if (typeof stored !== 'string' || stored.includes('..') || !CATALOG_SOURCE_RE.test(stored)) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${stored}`);
  if (!file.startsWith(base + path.sep)) return null;
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.size === 0 || info.size > MAX_CATALOG_BYTES) return null;
    return await fs.readFile(file);
  } catch { return null; }
}

/**
 * Pictures to EMBED in an order e-mail. For every distinct picture the e-mail will show (the same choice the template makes, see
 * emailImageFor) it reads the file from this server, makes the thumbnail JPEG and returns it as an inline attachment.
 *   map          stored picture path -> content id; the template writes `src="cid:<id>"` for those pictures;
 *   attachments  what to hand to the mail transport (`cid` + inline).
 * A picture that cannot be read or decoded is simply left out of both, and the template falls back to a public link or a styled tile.
 * Never throws.
 */
export async function inlineImagesFor(items, { uploadsDir = config.uploadsDir, catalogDir = config.catalogImagesDir } = {}) {
  const map = new Map();
  const attachments = [];
  try {
    const stored = [...new Set((Array.isArray(items) ? items : []).slice(0, MAX_INLINE_IMAGES)
      .map((i) => emailImageFor(i?.slug, i?.image)).filter((s) => typeof s === 'string' && s))];
    let total = 0;
    for (const s of stored) {
      let jpeg = null;
      const up = SOURCE_RE.exec(s);
      if (up && UPLOADED_PHOTO.test(s)) jpeg = await renderEmailJpeg(`${up[1]}.jpg`, uploadsDir);
      else {
        const bytes = await readCatalogPhoto(s, catalogDir);
        if (bytes) jpeg = await toEmailJpeg(bytes, s.includes('/images/products/placeholders/') ? 'contain' : 'cover');
      }
      if (!jpeg || total + jpeg.length > MAX_INLINE_BYTES) continue;
      total += jpeg.length;
      const cid = `${crypto.createHash('sha1').update(s).digest('hex').slice(0, 20)}@mail.vortex`;
      map.set(s, cid);
      attachments.push({ filename: `item-${attachments.length + 1}.jpg`, content: jpeg, contentType: 'image/jpeg', cid, contentDisposition: 'inline' });
    }
  } catch { /* an e-mail without pictures is better than no e-mail */ }
  return { map, attachments };
}

/** Express handler for GET /uploads/email/:name. Public and read-only; an unknown or unreadable photo is a plain 404. */
export async function emailImageHandler(req, res) {
  const jpeg = await renderEmailJpeg(req.params.name);
  if (!jpeg) return res.status(404).type('text/plain').send('Not found');
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800, immutable', 'Content-Length': String(jpeg.length) });
  return res.status(200).end(jpeg);
}
