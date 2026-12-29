import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Which uploaded pictures does the database refer to, and are those files on disk?
 *
 * A database backup does NOT contain the uploaded pictures (they live in UPLOADS_DIR, see db-backup.mjs), so after a restore, or after moving the
 * uploads folder, products, categories and order history can point at files that are no longer there. This answers that. READ-ONLY: it only reads
 * documents and file information, and changes nothing.
 *
 * It works on the raw collections, so products that were soft-deleted and orders of every status are included: they still show their pictures.
 * Only addresses that look exactly like this server's own uploads count as references; remote addresses and the site's own catalogue pictures
 * are somebody else's files, not uploads.
 */
export const UPLOAD_ADDRESS = /^\/uploads\/products\/[a-f0-9]{32}\.webp$/;
export const COLLECTIONS = { products: 'products', categories: 'categories', orders: 'orders' };

/** @returns {Promise<Map<string, Set<string>>>} upload address -> where it is used ("product:<slug>", "category:<id>", "order:<number>") */
export async function collectUploadReferences(db) {
  const refs = new Map();
  const add = (url, where) => {
    if (typeof url !== 'string' || !UPLOAD_ADDRESS.test(url)) return;
    if (!refs.has(url)) refs.set(url, new Set());
    refs.get(url).add(where);
  };
  for await (const p of db.collection(COLLECTIONS.products).find({}, { projection: { slug: 1, images: 1 } })) for (const u of Array.isArray(p.images) ? p.images : []) add(u, `product:${p.slug ?? p._id}`);
  for await (const c of db.collection(COLLECTIONS.categories).find({}, { projection: { image: 1 } })) add(c.image, `category:${c._id}`);
  for await (const o of db.collection(COLLECTIONS.orders).find({}, { projection: { orderNumber: 1, items: 1 } })) for (const i of Array.isArray(o.items) ? o.items : []) add(i?.image, `order:${o.orderNumber ?? o._id}`);
  return refs;
}

/** A real, non-empty file counts as present. A missing file, a folder, a link to somewhere else or an empty file does not. */
async function present(file) {
  try { const s = await fs.lstat(file); return s.isFile() && s.size > 0; } catch { return false; }
}

/**
 * @param db         a MongoDB database handle (mongoose.connection.db)
 * @param uploadsDir the folder that holds `products/<name>.webp` (UPLOADS_DIR)
 * @returns { referenced, missing: [{ url, usedBy: [first 5 places], usedByCount }] }
 */
export async function findMissingUploads(db, uploadsDir) {
  const refs = await collectUploadReferences(db);
  const missing = [];
  for (const [url, where] of refs) {
    if (!(await present(path.join(uploadsDir, 'products', path.basename(url))))) missing.push({ url, usedBy: [...where].slice(0, 5), usedByCount: where.size });
  }
  return { referenced: refs.size, missing };
}
