import { Router } from 'express';
import validate from '../middleware/validate.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import * as ctrl from '../controllers/wishlistController.js';
import { productIdParam } from '../validators/wishlistValidators.js';

const router = Router();

// Private to each customer. Every route needs a valid login (401 otherwise) and a customer account (admins do not shop, 403).
// There is no user id anywhere in these URLs: the list that is read or changed is always the signed-in customer's own.
router.use(authenticate, requireRole('customer'));
router.get('/', ctrl.list);
router.put('/:productId', productIdParam, validate, ctrl.add);
router.delete('/:productId', productIdParam, validate, ctrl.remove);

export default router;
