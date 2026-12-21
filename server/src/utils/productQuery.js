import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';

/** Default browsing order: a random order that is fixed for one browsing session by its seed (see randomPageStages). */
export const RANDOM = 'random';
/** A seed is a short token the storefront generates per page load. Anything else is refused by the validator. */
export const SEED_PATTERN = /^[A-Za-z0-9_-]{8,40}$/;
/** A fresh seed, for a request that did not send one (the storefront always sends one). */
export const randomSeed = () => randomBytes(12).toString('base64url');

/**
 * Pipeline that returns ONE page of product ids in a random order fixed by `seed`. Each product gets a hash of seed + _id
 * ($toHashedIndexKey, the same hash MongoDB uses for hashed indexes: deterministic for a given seed and data). Only ids and the
 * hash are sorted, never whole documents, so the collection is not loaded into memory. Same seed = same order on every page.
 */
export function randomPageStages(filter, seed, paging) {
  return [
    { $match: filter },
    { $project: { _id: 1, k: { $toHashedIndexKey: { $concat: [seed, '|', { $toString: '$_id' }] } } } },
    { $sort: { k: 1, _id: 1 } },
    { $skip: paging.skip },
    { $limit: paging.limit },
  ];
}

export const DEFAULT_LIMIT = 12;
export const MAX_LIMIT = 50;
export const NEW_ARRIVAL_DAYS = 30;

export const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  best: { sold: -1, _id: 1 },
  'price-asc': { effectivePrice: 1, _id: 1 },
  'price-desc': { effectivePrice: -1, _id: 1 },
}; // _id is always the tie-breaker so pages never repeat or skip items

export const COLLECTIONS = ['new', 'best', 'sale'];
export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Matches the term at the start of any word ("hood" finds "Hoodie", "tee" does not find "steel"). Unicode-aware: Arabic, Cyrillic, accented letters and digits of any script count as word characters. */
export const wordStartRegex = (term) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(term)}`, 'iu');

export function parsePaging(q = {}) {
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(q.limit, 10) || DEFAULT_LIMIT));
  return { page, limit, skip: (page - 1) * limit };
}

export function pageMeta({ page, limit }, total) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), hasNext: page * limit < total, hasPrev: page > 1 };
}

/** `extra` carries things that need a database lookup first: { categoryId, searchCategoryIds, hiddenCategoryIds }. */
export function buildFilter(q = {}, extra = {}) {
  const and = extra.includeInactive
    ? [{ deletedAt: q.deleted === 'true' ? { $ne: null } : null }] // admin: live products by default, deleted ones with ?deleted=true
    : [{ isActive: true, deletedAt: null }];

  if (!extra.includeInactive && extra.hiddenCategoryIds?.length) and.push({ category: { $nin: extra.hiddenCategoryIds } });
  // Gender is an EXACT match: men's listings show Men products only, women's show Women only, and Unisex products appear only under Unisex.
  // (Unisex products used to be matched into men's and women's listings as well, so they appeared in the wrong sections.)
  if (q.gender) and.push({ gender: q.gender });
  if (extra.categoryId) and.push({ category: extra.categoryId });
  if (q.size) and.push({ sizes: q.size });
  if (q.color) and.push({ 'colors.name': q.color });
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    const range = {};
    if (q.minPrice !== undefined) range.$gte = q.minPrice;
    if (q.maxPrice !== undefined) range.$lte = q.maxPrice;
    and.push({ effectivePrice: range });
  }
  if (q.collection === 'new') and.push({ createdAt: { $gte: new Date(Date.now() - NEW_ARRIVAL_DAYS * 864e5) } });
  if (q.collection === 'best') and.push({ isFeatured: true });
  if (q.collection === 'sale') and.push({ salePrice: { $exists: true, $ne: null } });
  if (q.ids?.length) and.push({ _id: { $in: q.ids.map((id) => new mongoose.Types.ObjectId(String(id))) } }); // cast here: aggregate() does not cast strings the way find() does

  const term = typeof q.q === 'string' ? q.q.trim() : '';
  if (term) {
    const rx = wordStartRegex(term);
    const or = [{ name: rx }, { description: rx }];
    if (extra.searchCategoryIds?.length) or.push({ category: { $in: extra.searchCategoryIds } });
    and.push({ $or: or });
  }
  if (and.length === 0) return {};
  return and.length === 1 ? and[0] : { $and: and };
}
