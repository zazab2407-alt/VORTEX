import { body, param, query } from 'express-validator';
import { COLLECTIONS, MAX_LIMIT, RANDOM, SEED_PATTERN, SORTS } from '../utils/productQuery.js';
import { GENDERS } from '../models/Product.js';
import { OBJECT_ID, isObjectId } from '../utils/objectId.js';
import { IMAGE_URL_MESSAGE, imageUrlCheck } from './imageUrl.js';

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export const productListQuery = [
  query('page').optional().isInt({ min: 1, max: 100000 }).withMessage('page must be a positive whole number').toInt(),
  query('limit').optional().isInt({ min: 1, max: MAX_LIMIT }).withMessage(`limit must be between 1 and ${MAX_LIMIT}`).toInt(),
  query('sort').optional().isIn([...Object.keys(SORTS), RANDOM]).withMessage(`sort must be one of: ${[...Object.keys(SORTS), RANDOM].join(', ')}`),
  query('seed').optional().matches(SEED_PATTERN).withMessage('seed must be 8 to 40 letters, digits, _ or -'),
  query('collection').optional().isIn(COLLECTIONS).withMessage(`collection must be one of: ${COLLECTIONS.join(', ')}`),
  query('gender').optional().isIn(GENDERS).withMessage(`gender must be one of: ${GENDERS.join(', ')}`),
  query('minPrice').optional().isFloat({ min: 0 }).withMessage('minPrice must be a number of 0 or more').toFloat(),
  query('maxPrice').optional().isFloat({ min: 0 }).withMessage('maxPrice must be a number of 0 or more').toFloat()
    .custom((v, { req }) => req.query.minPrice === undefined || v >= req.query.minPrice).withMessage('maxPrice must not be lower than minPrice'),
  query('q').optional().isString().trim().isLength({ max: 80 }).withMessage('Search text is too long (max 80 characters)'),
  query('category').optional().isString().trim().isLength({ max: 60 }).withMessage('Invalid category'),
  query('size').optional().isString().trim().isLength({ max: 12 }).withMessage('Invalid size'),
  query('color').optional().isString().trim().isLength({ max: 30 }).withMessage('Invalid colour'),
  query('ids').optional()
    .customSanitizer((v) => String(v).split(',').map((s) => s.trim()).filter(Boolean))
    .custom((arr) => arr.length <= MAX_LIMIT && arr.every(isObjectId)).withMessage(`ids must be up to ${MAX_LIMIT} valid product ids`),
];

export const idOrSlugParam = [param('idOrSlug').isString().trim().isLength({ min: 1, max: 140 }).withMessage('Invalid product identifier')];
export const idParam = [param('id').matches(OBJECT_ID).withMessage('Invalid id')];
export const relatedQuery = [query('limit').optional().isInt({ min: 1, max: 12 }).withMessage('limit must be between 1 and 12').toInt()];

/** Compares trimmed, lower-cased values, so ' M', 'M' and 'm' are the same size. */
const norm = (v) => String(v ?? '').trim().toLowerCase();
const unique = (label) => (arr) => new Set(arr.map(norm)).size === arr.length || Promise.reject(new Error(`${label} must not contain duplicates`));
const trimStrings = (arr) => (Array.isArray(arr) ? arr.map((s) => (typeof s === 'string' ? s.trim() : s)) : arr);

/** `partial` = PATCH-style update: every field optional, but whatever is sent must be valid. */
export function productBody({ partial = false } = {}) {
  const f = (chain) => (partial ? chain.optional() : chain.exists({ checkNull: true }).withMessage('This field is required'));
  return [
    f(body('name')).bail().isString().trim().isLength({ min: 2, max: 120 }).withMessage('Name must be 2 to 120 characters'),
    f(body('description')).bail().isString().trim().isLength({ min: 10, max: 2000 }).withMessage('Description must be 10 to 2000 characters'),
    body('sizeGuide').optional({ values: 'null' }).isString().trim().isLength({ max: 2000 }).withMessage('Size guide must be at most 2000 characters'),
    f(body('price')).bail().isFloat({ gt: 0, max: 100000 }).withMessage('Price must be greater than 0 and at most 100000').toFloat(),
    body('salePrice').optional({ values: 'null' }).isFloat({ gt: 0, max: 100000 }).withMessage('Sale price must be greater than 0 and at most 100000').toFloat(),
    f(body('images')).bail().isArray({ min: 1, max: 10 }).withMessage('Provide 1 to 10 images'),
    body('images.*').optional().isString().trim().custom(imageUrlCheck).withMessage(IMAGE_URL_MESSAGE),
    f(body('category')).bail().matches(OBJECT_ID).withMessage('category must be a valid category id'),
    f(body('gender')).bail().isIn(GENDERS).withMessage(`Gender must be one of: ${GENDERS.join(', ')}`),
    f(body('sizes')).customSanitizer(trimStrings).bail().isArray({ min: 1, max: 12 }).withMessage('Provide 1 to 12 sizes').bail().custom(unique('sizes')),
    body('sizes.*').optional().isString().trim().isLength({ min: 1, max: 12 }).withMessage('Each size must be 1 to 12 characters')
      .not().contains('|').withMessage('A size cannot contain the | character'),
    // An empty list is valid: the product has no colour options (no colour is invented for it).
    f(body('colors')).bail().isArray({ max: 20 }).withMessage('Provide up to 20 colours. Leave the list empty for a product without colour options.')
      .bail().custom((arr) => new Set(arr.map((c) => norm(c?.name))).size === arr.length).withMessage('Colour names must be unique (upper and lower case count as the same)'),
    body('colors.*.name').optional().isString().trim().isLength({ min: 1, max: 30 }).withMessage('Each colour needs a name')
      .not().contains('|').withMessage('A colour name cannot contain the | character'),
    body('colors.*.hex').optional().matches(HEX).withMessage('Colour hex must look like #FF5A1F'),
    body('variants').optional().isArray({ max: 300 }).withMessage('variants must be a list'),
    body('variants.*.size').optional().isString().trim().notEmpty().withMessage('Each variant needs a size'),
    body('variants.*.color').optional().isString().trim().notEmpty().withMessage('Each variant needs a colour'),
    body('variants.*.stock').optional().isInt({ min: 0, max: 100000 }).withMessage('Stock must be a whole number of 0 or more').toInt(),
    body('isFeatured').optional().isBoolean().withMessage('isFeatured must be true or false').toBoolean(),
    body('isActive').optional().isBoolean().withMessage('isActive must be true or false').toBoolean(),
    // Only read by updates: the details revision the form started from, and stock edits to apply in the SAME atomic write.
    body('expectedRevision').optional().isInt({ min: 0 }).withMessage('expectedRevision must be a whole number of 0 or more').toInt(),
    body('stockChanges').optional().isArray({ max: 240 }).withMessage('stockChanges must be a list'),
    body('stockChanges.*.size').optional().isString().trim().notEmpty().withMessage('size is required'),
    body('stockChanges.*.color').optional({ values: 'null' }).isString().trim().notEmpty().withMessage('colour must be a name, or null for a product without colours'),
    body('stockChanges.*.stock').optional().isInt({ min: 0, max: 100000 }).withMessage('Stock must be a whole number of 0 or more').toInt(),
    body('stockChanges.*.expectedStock').optional().isInt({ min: 0 }).withMessage('expectedStock (the stock you saw before editing) is required').toInt(),
  ];
}

/** One row ({ size, color, stock, expectedStock }) or several ({ changes: [...] }); both are handled as a list. */
const asChangeList = (req, _res, next) => {
  if (req.body?.changes === undefined) {
    const { size, color, stock, expectedStock } = req.body ?? {};
    req.body = { changes: [{ size, color, stock, expectedStock }] };
  }
  next();
};
export const stockBody = [
  asChangeList,
  body('changes').isArray({ min: 1, max: 240 }).withMessage('changes must be a list of stock changes'),
  body('changes.*.size').isString().trim().notEmpty().withMessage('size is required'),
  body('changes.*.color').optional({ values: 'null' }).isString().trim().notEmpty().withMessage('colour must be a name, or null for a product without colours'),
  body('changes.*.stock').isInt({ min: 0, max: 100000 }).withMessage('Stock must be a whole number of 0 or more').toInt(),
  body('changes.*.expectedStock').isInt({ min: 0 }).withMessage('expectedStock (the stock you saw before editing) is required').toInt(),
];
