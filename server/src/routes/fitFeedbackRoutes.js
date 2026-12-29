import { Router } from 'express';
import validate from '../middleware/validate.js';
import { optionalAuth } from '../middleware/auth.js';
import { feedbackLimiter } from '../middleware/rateLimiter.js';
import * as ctrl from '../controllers/fitFeedbackController.js';
import { feedbackBody, orderProof, withdrawBody } from '../validators/fitValidators.js';

const router = Router();
// POST everywhere: the proof of purchase (order number and email) must not end up in a URL or an access log.
router.post('/items', feedbackLimiter, optionalAuth, orderProof, validate, ctrl.items);
router.post('/', feedbackLimiter, optionalAuth, feedbackBody, validate, ctrl.submit);
router.post('/withdraw', feedbackLimiter, optionalAuth, withdrawBody, validate, ctrl.withdraw);

export default router;
