import mongoose from 'mongoose';
import { Product, Wishlist } from '../models/index.js';
import { MAX_WISHLIST_ITEMS } from '../models/Wishlist.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { hiddenCategoryIds, publicProductFilter } from '../services/visibility.js';

/**
 * Every handler here works on the CALLER'S OWN wishlist and nothing else. The owner is `req.user._id`, which the
 * authenticate middleware loaded from the login cookie. No request body, query string or URL parameter can name another
 * owner: the only client-supplied value is the product id.
 */
const ownerOf = (req) => req.user._id;
const reply = (res, ids) => res.json({ success: true, data: { ids } });
const idsOf = async (userId) => ((await Wishlist.findOne({ user: userId }).select('products').lean())?.products ?? []).map(String);

/**
 * Adds a product ONLY while the list has room, in a single atomic update: the filter "slot MAX-1 is still empty" and the
 * $addToSet are evaluated together on the one wishlist document, so concurrent requests cannot push it past the limit.
 * When the filter does not match (list full) the upsert tries to insert a second document for this user and the unique
 * index refuses it (E11000); that is the "full" signal, and the caller checks whether the product ended up saved.
 */
async function addBounded(userId, productId) {
  const hasRoom = { [`products.${MAX_WISHLIST_ITEMS - 1}`]: { $exists: false } };
  try {
    await Wishlist.updateOne({ user: userId, ...hasRoom }, { $addToSet: { products: productId } }, { upsert: true });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    // Another first save created the document a moment earlier: add to that list, still only while it has room.
    await Wishlist.updateOne({ user: userId, ...hasRoom }, { $addToSet: { products: productId } });
  }
}

/**
 * The caller's saved product ids, oldest first. Products that are not available right now (deactivated, hidden, in a hidden
 * category, or missing) are only LEFT OUT of this response. Nothing is removed from the stored list here: hiding a product
 * or a category is often temporary, so the saved entry is kept and the product reappears, in its old place, once it is
 * available again. Only the owner removing a product (DELETE) takes it out of the stored list.
 */
export const list = asyncHandler(async (req, res) => {
  const userId = ownerOf(req);
  const saved = await idsOf(userId);
  if (saved.length === 0) return reply(res, []);
  const active = await Product.find({ _id: { $in: saved }, isActive: true }).select('_id category').lean();
  const live = new Set(active.map((p) => String(p._id)));
  const hidden = new Set((await hiddenCategoryIds()).map(String));
  const concealed = new Set(active.filter((p) => hidden.has(String(p.category))).map((p) => String(p._id)));
  reply(res, saved.filter((id) => live.has(id) && !concealed.has(id)));
});

/** Saves one product for the caller. Saving a product that is already saved changes nothing (no error, no duplicate). */
export const add = asyncHandler(async (req, res) => {
  const userId = ownerOf(req);
  const { productId } = req.params;
  const product = await Product.findOne({ ...(await publicProductFilter()), _id: productId }).select('_id').lean();
  if (!product) throw ApiError.notFound('That product is not available.');
  await addBounded(userId, product._id);
  const ids = await idsOf(userId);
  if (!ids.includes(String(product._id))) throw ApiError.conflict(`Your wishlist is full (${MAX_WISHLIST_ITEMS} products). Remove one to save another.`);
  reply(res, ids);
});

/** Removes one product from the caller's own wishlist. Removing a product that is not saved changes nothing. */
export const remove = asyncHandler(async (req, res) => {
  const userId = ownerOf(req);
  await Wishlist.updateOne({ user: userId }, { $pull: { products: new mongoose.Types.ObjectId(req.params.productId) } });
  reply(res, await idsOf(userId));
});
