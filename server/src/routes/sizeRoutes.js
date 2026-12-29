import { Router } from 'express';
import validate from '../middleware/validate.js';
import { sizeLimiter } from '../middleware/rateLimiter.js';
import { recommend } from '../controllers/sizeChartController.js';
import { recommendationBody } from '../validators/sizeChartValidators.js';

const router = Router();
router.post('/', sizeLimiter, recommendationBody, validate, recommend);
export default router;
