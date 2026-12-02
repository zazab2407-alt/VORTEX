import { body } from 'express-validator';
import { IMAGE_URL_MESSAGE, imageUrlCheck } from './imageUrl.js';


export function categoryBody({ partial = false } = {}) {
  const name = body('name');
  return [
    (partial ? name.optional() : name.exists({ checkNull: true }).withMessage('Category name is required')).bail()
      .isString().trim().isLength({ min: 2, max: 60 }).withMessage('Name must be 2 to 60 characters'),
    body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Description is too long (max 500)'),
    body('image').optional({ values: 'falsy' }).isString().trim().custom(imageUrlCheck).withMessage(IMAGE_URL_MESSAGE),
    body('isActive').optional().isBoolean().withMessage('isActive must be true or false').toBoolean(),
  ];
}
