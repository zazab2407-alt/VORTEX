import { body } from 'express-validator';
import { OBJECT_ID } from '../utils/objectId.js';
import { FIT_PREFERENCES, LENGTH_UNITS, MEASUREMENT_KEYS, WEIGHT_UNITS } from '../services/sizeRecommendationService.js';
import { GENDERS } from '../models/Product.js';

const isText = (v) => typeof v === 'string';
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Types and sizes of the admin input. The chart's own rules (ranges, duplicates, min <= max) are in the model. */
export function sizeChartBody({ partial = false } = {}) {
  const f = (chain) => (partial ? chain.optional() : chain.exists({ checkNull: true }).withMessage('This field is required'));
  const text = (name, max) => body(name).optional().custom(isText).bail().isLength({ max }).withMessage(`${name} is too long (max ${max} characters)`);
  return [
    f(body('name')).bail().custom(isText).withMessage('Name is required').bail().trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2 to 80 characters'),
    f(body('target')).bail().isIn(GENDERS).withMessage(`Target must be one of: ${GENDERS.join(', ')}`),
    f(body('unit')).bail().isIn(LENGTH_UNITS).withMessage('Unit must be cm or in'),
    body('category').optional({ values: 'null' }).custom((v) => isText(v) && OBJECT_ID.test(v)).withMessage('Invalid category'),
    body('products').optional().isArray({ max: 200 }).withMessage('Link at most 200 products'),
    body('products.*').custom((v) => isText(v) && OBJECT_ID.test(v)).withMessage('Invalid product id'),
    text('brand', 60), text('sizeSystem', 30), text('fitNotes', 600),
    f(body('measurements')).bail().isArray({ min: 1, max: MEASUREMENT_KEYS.length }).withMessage('Add at least one measurement'),
    body('measurements.*.key').isIn(MEASUREMENT_KEYS).withMessage('Unknown measurement'),
    body('measurements.*.required').optional().isBoolean({ strict: true }).withMessage('required must be true or false'),
    body('measurements.*.instructions').optional().custom((v) => isText(v) && v.length <= 300).withMessage('Instructions are too long (max 300 characters)'),
    f(body('sizes')).bail().isArray({ min: 1, max: 24 }).withMessage('Add 1 to 24 sizes'),
    body('sizes.*.label').custom((v) => isText(v) && v.trim().length >= 1 && v.trim().length <= 12).withMessage('Each size needs a label of 1 to 12 characters'),
    body('sizes.*.ranges').custom(isPlainObject).withMessage('Each size needs its measurement ranges'),
    body('fits').optional().isArray({ min: 1, max: FIT_PREFERENCES.length }).withMessage('Choose the fits this product offers'),
    body('fits.*').isIn(FIT_PREFERENCES).withMessage('Unknown fit'),
    body('isActive').optional().isBoolean({ strict: true }).withMessage('isActive must be true or false'),
  ];
}

export const recommendationBody = [
  body('productId').custom((v) => isText(v) && OBJECT_ID.test(v)).withMessage('Invalid product'),
  body('color').optional({ values: 'null' }).custom((v) => isText(v) && v.length <= 30).withMessage('Invalid colour'),
  body('fit').optional().isIn(FIT_PREFERENCES).withMessage('Unknown fit'),
  body('lengthUnit').isIn(LENGTH_UNITS).withMessage('Length unit must be cm or in'),
  body('weightUnit').optional().isIn(WEIGHT_UNITS).withMessage('Weight unit must be kg or lb'),
  body('measurements').custom(isPlainObject).withMessage('Enter your measurements'),
];
