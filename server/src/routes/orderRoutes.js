import { Router } from 'express';
import validate from '../middleware/validate.js';
import { authenticate, optionalAuth } from '../middleware/auth.js';
import { trackLimiter, guestCancelLimiter, writeLimiter } from '../middleware/rateLimiter.js';
import { blockAdminShopping } from '../middleware/shopperGuard.js';
import * as ctrl from '../controllers/orderController.js';
import { createOrderBody, lookupBody, orderNumberParam } from '../validators/orderValidators.js';

const router = Router();

// writeLimiter FIRST: the per-IP budget is spent before any database work (optionalAuth loads the user), so a flood of order
// attempts cannot be used to hammer the database through the auth step.
router.post('/', writeLimiter, optionalAuth, blockAdminShopping, createOrderBody, validate, ctrl.create); // guests and customers only
router.get('/mine', authenticate, ctrl.mine);
router.post('/lookup', trackLimiter, lookupBody, validate, ctrl.lookup); // guest tracking (every attempt counts)
router.post('/lookup/cancel', guestCancelLimiter, lookupBody, validate, ctrl.cancelLookup);
router.get('/:orderNumber', authenticate, orderNumberParam, validate, ctrl.getMine);
router.post('/:orderNumber/cancel', authenticate, orderNumberParam, validate, ctrl.cancelMine);

export default router;
