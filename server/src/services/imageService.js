import crypto from 'node:crypto';
import sharp from 'sharp';
import { config } from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import { runInTransaction } from '../utils/transaction.js';
import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';
import { getStorage } from './storage/index.js';
import { readCatalogPhoto } from './catalogImages.js';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const MAX_INPUT_PIXELS = 40_000_000; // refuses decompression bombs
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

  // Stored through the storage interface (local disk or an S3-compatible bucket). A failed or partial write leaves nothing behind, and an existing
  // file is never replaced (create-only): the name is random, so a clash is practically impossible, but if it ever happened a new name is drawn.
  const storage = getStorage();
  let name;
  for (let attempt = 1; ; attempt += 1) {
    name = `${crypto.randomBytes(16).toString('hex')}.webp`;
    const { created } = await storage.put(`products/${name}`, out.data, { ifAbsent: true, contentType: 'image/webp' }); // a server-side failure throws: reported as one
    if (created) break;
    if (attempt >= 3) throw new Error('could not choose a free file name for the image');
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
    // From the website's files on this machine, or (API deployed on its own) from the website itself; see catalogImages.js. Links and folders are never followed.
    const bytes = await readCatalogPhoto(catalogPath, { root, maxBytes: MAX_CATALOG_PHOTO_BYTES });
    if (!bytes) return null;
    const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata();
    if (meta.format !== 'webp' || (meta.pages ?? 1) > 1) return null;
    const name = `${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.webp`;
    const storage = getStorage();
    const key = `products/${name}`;
    // Create-only: the same picture always maps to the same file, written in full or not at all. If it already exists with the same size it is reused.
    let ok = true;
    try {
      const { created } = await storage.put(key, bytes, { ifAbsent: true, contentType: 'image/webp' });
      if (!created) {
        const present = await storage.stat(key);
        if (!present || present.size !== bytes.length) await storage.put(key, bytes, { contentType: 'image/webp' }); // a damaged older copy is replaced by the exact bytes
      }
    } catch (err) {
      ok = (await storage.stat(key).then((s) => s?.size === bytes.length, () => false)); // a concurrent checkout may have created the identical file
      if (!ok) throw err;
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
/**
 * Every place that refers to a picture: products, categories and order lines. Read inside `session` when one is given.
 */
export async function isUploadInUse(url, session = null) {
  const { Product, Category, Order } = await import('../models/index.js');
  return Boolean(
    await Product.exists({ images: url }).session(session)
    || await Category.exists({ image: url }).session(session)
    || await Order.exists({ 'items.image': url }).session(session)
  );
}

const CLAIM_RETRIES = 5;
/**
 * Writes the picture's record (creating it on first use). A WRITE, not a read: two transactions that both write the same record
 * conflict in MongoDB, so exactly one of them commits and the other is retried against the committed state. Two first uses of the
 * same new picture can also race on the unique index (E11000); that case is retried here.
 */
async function touchRecord(url, session) {
  const { Upload } = await import('../models/index.js');
  for (let attempt = 1; ; attempt += 1) {
    try {
      await Upload.updateOne({ url }, { $setOnInsert: { url, state: 'ready' }, $set: { touchedAt: new Date() } }, { upsert: true, session: session ?? undefined });
      return;
    } catch (err) {
      if (err?.code !== 11000 || attempt >= CLAIM_RETRIES) throw err;
    }
  }
}

/**
 * Attaches uploaded pictures to a product, a category or an order. Call it INSIDE the transaction that writes the reference (pass its
 * session); on a standalone server (no transactions, development only) it runs without one. A picture that is being deleted is refused,
 * and the whole write is rolled back with it, so a reference to a removed file can never be committed.
 */
export async function claimUploads(session, urls, { requireFile = false } = {}) {
  const list = [...new Set((urls ?? []).filter((u) => typeof u === 'string' && URL_RE.test(u)))];
  const { Upload } = await import('../models/index.js');
  for (const url of list) {
    await touchRecord(url, session);
    const rec = await Upload.findOne({ url }).session(session ?? null).lean();
    if (rec && rec.state !== 'ready') { // being removed, or removed for good
      throw ApiError.conflict('That picture was just removed. Please upload it again.', [{ field: 'images', message: 'This picture was removed; upload it again', url }]);
    }
    // An order's picture is copied just before the order is written, so a copy removed in that gap must not be referenced.
    if (requireFile && !(await getStorage().stat(uploadKey(url)).then((s) => Boolean(s) && s.size > 0, () => false))) {
      throw ApiError.conflict('That picture is no longer available. Please upload it again.', [{ field: 'images', message: 'This picture file is missing; upload it again', url }]);
    }
  }
}

const uploadKey = (url) => url.slice('/uploads/'.length); // "products/<32 hex>.webp"

/**
 * Phase 1 (transactional). Decides whether the picture is unused and, only then, marks it `deleting`. Nothing is removed here.
 * Returns 'marked' (the file may now be removed) or 'kept' (something refers to it: nothing changed).
 */
export async function markUploadForDeletion(url) {
  const { Upload } = await import('../models/index.js');
  return runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    await touchRecord(url, session); // the write that conflicts with any concurrent attach
    const rec = await Upload.findOne({ url }).session(session ?? null).lean();
    // Something refers to it (a product, a category or an order): the file stays. A stuck 'deleting' mark is released.
    if (await isUploadInUse(url, session)) {
      if (rec.state === 'deleting') await Upload.updateOne({ url, state: 'deleting' }, { $set: { state: 'ready' }, $unset: { deletingAt: 1 } }, opts);
      return 'kept';
    }
    if (rec.state !== 'deleting') await Upload.updateOne({ url }, { $set: { state: 'deleting', deletingAt: new Date() } }, opts);
    return 'marked';
  });
}

/** Phase 2: removes the file. Idempotent (a missing file is fine). Runs only after the 'deleting' mark has committed. */
export async function removeUploadFile(url) {
  await getStorage().delete(uploadKey(url)); // a missing file is fine (idempotent)
}

/**
 * Phase 3: the picture is gone for good. The record is KEPT as 'removed' rather than deleted: a reference to this address can then
 * never be attached again, even after the removal has fully finished (otherwise a late attach would recreate the record and point at a
 * missing file). Only a 'deleting' record moves on; anything else is left as it is.
 */
export async function forgetUploadRecord(url) {
  const { Upload } = await import('../models/index.js');
  await Upload.updateOne({ url, state: 'deleting' }, { $set: { state: 'removed' }, $unset: { deletingAt: 1 } });
}

/**
 * Deletes an uploaded file once nothing refers to it any more. Idempotent and safe to repeat: after a crash at any point the next call
 * (or completePendingUploadDeletions at startup) finishes the job. Anything that is not one of our files is ignored.
 */
export async function deleteUploadIfUnused(url) {
  if (!URL_RE.test(url ?? '')) return;
  if ((await markUploadForDeletion(url)) === 'kept') return;
  await removeUploadFile(url);
  await forgetUploadRecord(url);
}

/** Finishes removals that a crash interrupted (records still marked 'deleting'). Called at startup; returns how many it completed. */
export async function completePendingUploadDeletions() {
  const { Upload } = await import('../models/index.js');
  const pending = await Upload.find({ state: 'deleting' }).select('url').lean();
  let done = 0;
  for (const { url } of pending) {
    try { await deleteUploadIfUnused(url); done += 1; } catch (err) { console.error(`[uploads] could not finish removing ${url}: ${err.message}`); }
  }
  return done;
}
