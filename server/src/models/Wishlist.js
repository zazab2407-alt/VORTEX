import mongoose from 'mongoose';

/** Most products one customer can keep in their wishlist. */
export const MAX_WISHLIST_ITEMS = 500;

/**
 * One document per customer. `user` is ALWAYS the authenticated session user (req.user), never an id taken from a request
 * body, query string or URL, and the unique index guarantees a customer cannot end up with two lists.
 */
const wishlistSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    products: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model('Wishlist', wishlistSchema);
