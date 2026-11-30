import { param } from 'express-validator';
import { OBJECT_ID } from '../utils/objectId.js';

/** The ONLY identifier a client may send to the wishlist API. Who owns the list always comes from the login cookie. */
export const productIdParam = [param('productId').matches(OBJECT_ID).withMessage('Invalid product id')];
