import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const MAX_INPUT_PIXELS = 40_000_000; // refuses decompression bombs
const DIR = path.join(config.uploadsDir, 'products');
const URL_RE = /^\/uploads\/products\/[a-f0-9]{32}\.webp$/;

/**
 * The file's real content decides, never its name or declared type: it must decode as JPEG, PNG or WebP. It is then
 * re-encoded to a resized WebP, which strips metadata (e.g. GPS) and any payload hidden in the original bytes.
 * The stored name is random, so user input never reaches the filesystem path.
 */
export async function saveProductImage(buffer) {
  const open = () => sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
  let meta;
  try { meta = await open().metadata(); } catch { throw ApiError.badRequest('That file is not a valid image'); }
  if (!ALLOWED_FORMATS.has(meta.format)) throw ApiError.badRequest('Only JPEG, PNG and WebP images are allowed');
  if ((meta.pages ?? 1) > 1) throw ApiError.badRequest('Animated images are not allowed');

  let out;
  try {
    out = await open().rotate().resize({ width: 1600, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  } catch { throw ApiError.badRequest('That image could not be processed'); }

  await fs.mkdir(DIR, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}.webp`;
  const target = path.join(DIR, name);
  try {
    await fs.writeFile(target, out.data, { flag: 'wx' });
  } catch (err) {
    // A failed or partial write must not leave a broken file behind. Never remove a file this request did not create.
    if (err.code !== 'EEXIST') await fs.unlink(target).catch((e) => { if (e.code !== 'ENOENT') console.error(`[uploads] could not remove partial image ${name}: ${e.message}`); });
    throw err; // a server-side failure: report it as one, after the partial file is gone
  }
  return { url: `/uploads/products/${name}`, width: out.info.width, height: out.info.height, size: out.info.size };
}

/** An approved catalogue photo of the site: a .webp under /images/products/, never a placeholder card. */
const CATALOG_PHOTO_RE = /^\/images\/products\/(?!placeholders\/)(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.webp$/i;
const MAX_CATALOG_PHOTO_BYTES = 10 * 1024 * 1024;

/**
 * Copies an approved catalogue photo into the uploads folder and returns the address of the COPY ("/uploads/products/<hash>.webp"), or null.
 * The copy is what makes an order's picture immutable: the name is the SHA-256 of the file's own bytes, so the same picture always maps to
 * the same file, a different picture can never overwrite it, and the file is only ever created, never changed. Because it lives in the
 * uploads folder it is served like any upload and is kept for as long as an order shows it (see isUploadInUse). The source file is read
 * as-is (the bytes are not re-encoded). Only a real, single-frame WebP regular file inside the catalogue folder is accepted.
 * Never throws: on any problem it returns null and the caller keeps the old behaviour, so checkout is never blocked by an image.
 */
export async function snapshotCatalogPhoto(catalogPath, root = config.catalogImagesDir) {
  if (typeof catalogPath !== 'string' || catalogPath.includes('..') || !CATALOG_PHOTO_RE.test(catalogPath)) return null;
  try {
    const base = path.resolve(root);
    const source = path.resolve(base, `.${catalogPath}`);
    if (!source.startsWith(base + path.sep)) return null;
    const info = await fs.lstat(source);
    if (!info.isFile() || info.size === 0 || info.size > MAX_CATALOG_PHOTO_BYTES) return null; // a symbolic link or a folder is never followed
    const bytes = await fs.readFile(source);
    const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata();
    if (meta.format !== 'webp' || (meta.pages ?? 1) > 1) return null;
    const name = `${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.webp`;
    const target = path.join(DIR, name);
    await fs.mkdir(DIR, { recursive: true });
    const exists = await fs.stat(target).then((s) => s.size === bytes.length, () => false);
    if (!exists) {
      const temp = path.join(DIR, `.${name}.${crypto.randomBytes(6).toString('hex')}.tmp`); // written in full first, then moved into place in one step
      try {
        await fs.writeFile(temp, bytes, { flag: 'wx' });
        await fs.rename(temp, target);
      } catch (err) {
        await fs.unlink(temp).catch(() => {});
        if (!(await fs.stat(target).then((s) => s.size === bytes.length, () => false))) throw err; // a concurrent checkout may have created the identical file
      }
    }
    return `/uploads/products/${name}`;
  } catch (err) {
    console.error(`[orders] could not copy a catalogue photo for an order (${err.code ?? err.name}); the order keeps the catalogue reference`);
    return null;
  }
}

/**
 * What an order line stores as its picture. It is the picture the shopper actually saw (the storefront's own rules, see emailImageFor),
 * for THIS line's own product only:
 *  - the admin's saved upload: kept as is (that file is never changed and is protected from deletion while an order shows it);
 *  - an approved catalogue photo: an immutable copy (snapshotCatalogPhoto), with `imageOrigin` remembering the source for photo credits;
 *  - a placeholder card, a remote address, or a photo that cannot be copied: the stored value is kept untouched (nothing is invented and
 *    nothing is frozen that was never a real photo), and the e-mail falls back to the product's own placeholder as before.
 * Never throws.
 */
export async function orderLineImage(line, root) {
  try {
    const shown = emailImageFor(line.slug, line.image);
    if (typeof shown !== 'string' || !shown) return { image: line.image };
    if (UPLOADED_PHOTO.test(shown)) return { image: shown };
    const copy = await snapshotCatalogPhoto(shown, root);
    return copy ? { image: copy, imageOrigin: shown } : { image: line.image };
  } catch {
    return { image: line?.image };
  }
}

/**
 * Is this upload still needed? A product, a category, OR an order that stored it still shows it (order history, the admin order
 * page, the confirmation e-mail). Orders keep their own copy of the image path, so replacing a product's photo must never break them.
 */
export async function isUploadInUse(url) {
  const { Product, Category, Order } = await import('../models/index.js');
  return Boolean(await Product.exists({ images: url }) || await Category.exists({ image: url }) || await Order.exists({ 'items.image': url }));
}

/** Deletes an uploaded file once nothing uses it any more (see isUploadInUse). Anything that is not one of our files is ignored. */
export async function deleteUploadIfUnused(url) {
  if (!URL_RE.test(url ?? '')) return;
  if (await isUploadInUse(url)) return;
  await fs.unlink(path.join(DIR, path.basename(url))).catch((e) => { if (e.code !== 'ENOENT') throw e; });
}