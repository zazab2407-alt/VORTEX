import { body, query } from 'express-validator';
import { LENGTH_UNITS, WEIGHT_UNITS } from '../services/sizeRecommendationService.js';
import { CUTS, STRETCH_LEVELS, VERDICTS } from '../services/fitModel.js';
import { ORDER_NUMBER } from '../utils/orderNumber.js';

const isText = (v) => typeof v === 'string';
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export const orderProof = [
  body('orderNumber').isString().bail().trim().toUpperCase().matches(ORDER_NUMBER).withMessage('Invalid order number'),
  body('email').optional({ values: 'null' }).custom((v) => isText(v) && v.length <= 200 && /^\S+@\S+\.\S+$/.test(v.trim())).withMessage('Invalid email'),
];
const itemIndex = body('item').custom((v) => Number.isInteger(v) && v >= 0 && v < 100).withMessage('Invalid item');

export const withdrawBody = [...orderProof, itemIndex];
export const feedbackBody = [
  ...orderProof, itemIndex,
  body('verdict').isIn(VERDICTS).withMessage('Choose how it fits'),
  body('measurements').optional().custom(isPlainObject).withMessage('Invalid measurements'),
  body('consent').optional().isBoolean({ strict: true }).withMessage('consent must be true or false'),
  body('lengthUnit').optional().isIn(LENGTH_UNITS).withMessage('Length unit must be cm or in'),
  body('weightUnit').optional().isIn(WEIGHT_UNITS).withMessage('Weight unit must be kg or lb'),
];

export const feedbackQuery = [
  query('status').optional().isIn(['pending', 'approved', 'rejected']).withMessage('Unknown status'),
  query('page').optional().isInt({ min: 1, max: 10000 }).withMessage('Invalid page'),
];
export const reviewBody = [body('reviewStatus').isIn(['approved', 'rejected']).withMessage('Approve or reject')];

export const profileBody = [
  body('cut').optional({ values: 'null' }).isIn(['', ...CUTS]).withMessage('Unknown cut'),
  body('stretch').optional({ values: 'null' }).isIn(['', ...STRETCH_LEVELS]).withMessage('Unknown stretch level'),
  body('fabric').optional().custom((v) => isText(v) && v.length <= 200).withMessage('Fabric is too long'),
  body('unit').isIn(LENGTH_UNITS).withMessage('Unit must be cm or in'),
  body('source').custom((v) => isText(v) && v.trim().length >= 3 && v.length <= 200).withMessage('Say where this information comes from'),
  body('sizes').optional().isArray({ max: 24 }).withMessage('At most 24 sizes'),
  body('sizes.*.label').custom((v) => isText(v) && v.trim().length >= 1 && v.trim().length <= 12).withMessage('Each size needs a label'),
  body('sizes.*.measurements').custom(isPlainObject).withMessage('Each size needs its measurements'),
];
