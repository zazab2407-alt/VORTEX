import { Router } from 'express';
import validate from '../middleware/validate.js';
import * as ctrl from '../controllers/cartController.js';
import { quoteBody } from '../validators/orderValidators.js';
import { blockAdminShopping } from '../middleware/shopperGuard.js';
import { couponGuessLimiter } from '../middleware/rateLimiter.js';

const router = Router();
router.get('/config', ctrl.shopConfig);
router.post('/quote', couponGuessLimiter, blockAdminShopping, quoteBody, validate, ctrl.quote); // admins cannot shop; guessing coupon codes is limited
export default router;
