// Category visibility (Option B). Every product carries `categoryHidden`, which is true whenever its category is hidden OR missing.
// Reservation reads only that flag, in the same atomic write that takes the stock, so a checkout cannot sell a product whose
// category is hidden. The flag must always be correct, so every writer goes through this module:
//   - hide / unhide a category          -> updateCategory()
//   - create a product                  -> createProduct()
//   - move a product to another category -> touchCategory() inside the product save's transaction
//   - existing data                     -> backfillProductVisibility() at startup, before the server accepts requests
// Failure direction: when in doubt the flag says HIDDEN. Only the replica-set transaction makes the category write and the
// product writes one unit; in standalone mode the ordering below keeps every intermediate state fail-closed, but a product
// created in the same few milliseconds as a hide can still be briefly wrong (documented in the tests).
import { Category, Product } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { runInTransaction } from '../utils/transaction.js';
import { claimUploads } from './imageService.js';

/** Bumps the category's version. Two writers that both bump the same category conflict, so they cannot interleave.
 *  Only visibility writers (hide, unhide, product create, product move) do this. Checkouts never touch the category. */
export const touchCategory = (categoryId, session) =>
  Category.findOneAndUpdate({ _id: categoryId }, { $inc: { visibilityVersion: 1 } }, { returnDocument: 'after', session: session ?? undefined });

const categoryMissing = () => ApiError.badRequest('That category does not exist', [{ field: 'category', message: 'That category does not exist' }]);

/** Creates a product with the right visibility flag. The category is touched in the same transaction as the insert. */
export async function createProduct(data) {
  return runInTransaction(async (session) => {
    const cat = await touchCategory(data.category, session);
    if (!cat) throw categoryMissing();
    await claimUploads(session, data.images); // a picture being removed refuses this product, and the whole create is rolled back
    const [doc] = await Product.create([{ ...data, categoryHidden: !cat.isActive }], session ? { session } : {});
    if (!session && !cat.isActive) return doc; // (standalone) still hidden: the flag above is already correct
    if (!session) {
      // Standalone only: the category may have been hidden between the touch and the insert. Re-check and fail closed.
      const now = await Category.findById(data.category).select('isActive').lean();
      if (!now || !now.isActive) await Product.updateOne({ _id: doc._id }, { $set: { categoryHidden: true } });
    }
    return doc;
  });
}

/**
 * Hides or unhides a category (and applies any other field changes to it). Changes to the product flags happen with the
 * category write, inside one transaction when available.
 *  - Hiding: products are flagged hidden, and the category is written. In standalone mode the flags are set BEFORE the
 *    category flips (so there is never a moment when a hidden category has sellable products) and again after (catching
 *    products created in between).
 *  - Unhiding: the category becomes visible FIRST, and only then are the flags cleared. Until the flags clear, products stay
 *    unsellable, which is the safe side of the gap.
 */
export async function updateCategory(cat, changes) {
  const hiding = changes.isActive === false && cat.isActive === true;
  const unhiding = changes.isActive === true && cat.isActive === false;
  return runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    if (hiding && !session) await Product.updateMany({ category: cat._id }, { $set: { categoryHidden: true } });
    if (changes.image !== undefined) await claimUploads(session, [changes.image]); // refused picture rolls back the whole category write
    cat.set(changes);
    if (hiding || unhiding) cat.visibilityVersion = (cat.visibilityVersion ?? 0) + 1;
    await cat.save(opts);
    if (hiding || unhiding) await Product.updateMany({ category: cat._id }, { $set: { categoryHidden: hiding } }, opts);
    if (hiding && !session) await Product.updateMany({ category: cat._id }, { $set: { categoryHidden: true } });
  });
}

/**
 * One-time backfill for products saved before the flag existed. Idempotent: it only touches products without the flag, so
 * running it again changes nothing. Run at startup, before the server accepts requests.
 * Products in an active category become visible; everything else (hidden, or missing its category) becomes hidden. Until
 * this runs, a product without the flag is not sellable, because reservation requires the flag to be exactly false.
 */
export async function backfillProductVisibility() {
  const active = (await Category.find({ isActive: true }).select('_id').lean()).map((c) => c._id);
  const visible = await Product.updateMany({ categoryHidden: { $exists: false }, category: { $in: active } }, { $set: { categoryHidden: false } });
  const hidden = await Product.updateMany({ categoryHidden: { $exists: false } }, { $set: { categoryHidden: true } });
  return { visible: visible.modifiedCount, hidden: hidden.modifiedCount };
}

/**
 * Runs a product write that puts a product INTO `categoryId` (an edit that moves it). `write(hidden, session)` must save the
 * product with `categoryHidden: hidden` and return the saved product, or null when its own guards refused the write.
 * Like createProduct, the category is touched in the same transaction, so a hide of that category and this move cannot interleave.
 * Standalone: the category is re-read after the write and the flag is forced to hidden if the category was hidden meanwhile.
 */
export async function writeWithCategory(categoryId, write) {
  return runInTransaction(async (session) => {
    const cat = await touchCategory(categoryId, session);
    if (!cat) throw categoryMissing();
    const result = await write(!cat.isActive, session);
    if (!session && result && cat.isActive) {
      const now = await Category.findById(categoryId).select('isActive').lean();
      if (!now || !now.isActive) await Product.updateOne({ _id: result._id }, { $set: { categoryHidden: true } });
    }
    return result;
  });
}
