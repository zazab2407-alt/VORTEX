/**
 * What a shopper may see and buy: a product that is active AND whose category is not hidden. Used by every public read and
 * by pricing (cart and checkout). Admin pages do not use it.
 */
import { Category } from '../models/index.js';

export async function hiddenCategoryIds() {
  return (await Category.find({ isActive: false }).select('_id').lean()).map((c) => c._id);
}

export const visibleFilter = (hidden) => ({ isActive: true, deletedAt: null, ...(hidden.length && { category: { $nin: hidden } }) });

export const publicProductFilter = async () => visibleFilter(await hiddenCategoryIds());
