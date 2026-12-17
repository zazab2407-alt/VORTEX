import { Product, Category } from '../models/index.js';
import { hiddenCategoryIds } from './visibility.js';
import { buildFilter, escapeRegex, pageMeta, parsePaging, RANDOM, randomPageStages, randomSeed, SEED_PATTERN, SORTS, wordStartRegex } from '../utils/productQuery.js';

const POPULATE = { path: 'category', select: 'name slug' };

/** A category may be given by slug or by (case-insensitive) name. */
export async function resolveCategory(value) {
  if (!value) return null;
  return Category.findOne({ $or: [{ slug: String(value).toLowerCase() }, { name: new RegExp(`^${escapeRegex(String(value))}$`, 'i') }] }).select('_id');
}

export async function listProducts(q, { includeInactive = false } = {}) {
  const paging = parsePaging(q);
  const extra = { includeInactive };
  if (!includeInactive) extra.hiddenCategoryIds = await hiddenCategoryIds();

  if (q.category) {
    const cat = await resolveCategory(q.category);
    if (!cat) return { items: [], meta: pageMeta(paging, 0) }; // unknown category = nothing matches
    extra.categoryId = cat._id;
  }
  const term = typeof q.q === 'string' ? q.q.trim() : '';
  if (term) {
    const cats = await Category.find({ name: wordStartRegex(term) }).select('_id');
    extra.searchCategoryIds = cats.map((c) => c._id);
  }

  const filter = buildFilter(q, extra);
  // Random only on the storefront. Admin lists (includeInactive) keep their fixed newest-first order, and so does any explicit sort.
  const randomised = !includeInactive && (!q.sort || q.sort === RANDOM);
  if (randomised) {
    // Random default. One page of ids in the order fixed by the seed, then the documents for those ids in that same order.
    // Same seed = same order on every page; a new visit sends a new seed and gets a new order.
    const seed = typeof q.seed === 'string' && SEED_PATTERN.test(q.seed) ? q.seed : randomSeed();
    const [picked, total] = await Promise.all([
      Product.aggregate(randomPageStages(filter, seed, paging)).allowDiskUse(true),
      Product.countDocuments(filter),
    ]);
    const docs = picked.length ? await Product.find({ _id: { $in: picked.map((p) => p._id) } }).populate(POPULATE).lean() : [];
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    // A product deleted or hidden between the two reads is dropped from this page; the page is never padded with a duplicate.
    return { items: picked.map((p) => byId.get(String(p._id))).filter(Boolean), meta: pageMeta(paging, total) };
  }
  const [items, total] = await Promise.all([
    Product.find(filter).populate(POPULATE).sort(SORTS[q.sort] ?? SORTS.newest).skip(paging.skip).limit(paging.limit).lean(),
    Product.countDocuments(filter),
  ]);
  return { items, meta: pageMeta(paging, total) };
}

export const productPopulate = POPULATE;
