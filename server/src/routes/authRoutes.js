import { Router } from 'express';
import validate from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, forgotPasswordLimiter, loginAccountLimiter, registerLimiter, resendVerificationLimiter, resetPasswordLimiter, verifyEmailLimiter } from '../middleware/rateLimiter.js';
import * as ctrl from '../controllers/authController.js';
import * as reset from '../controllers/passwordResetController.js';
import * as verification from '../controllers/emailVerificationController.js';
import { forgotPasswordBody, loginBody, passwordBody, profileBody, registerBody, resendVerificationBody, resetPasswordBody, verifyEmailBody } from '../validators/authValidators.js';

const router = Router();

router.post('/register', authLimiter, registerLimiter, registerBody, validate, ctrl.register);
router.post('/verify-email', verifyEmailLimiter, verifyEmailBody, validate, verification.verifyEmail);
router.post('/resend-verification', resendVerificationLimiter, resendVerificationBody, validate, verification.resendVerification);
router.post('/login', authLimiter, loginAccountLimiter, loginBody, validate, ctrl.login);
router.post('/logout', ctrl.logout);
router.post('/forgot-password', forgotPasswordLimiter, forgotPasswordBody, validate, reset.forgotPassword);
router.post('/reset-password', resetPasswordLimiter, resetPasswordBody, validate, reset.resetPassword);

router.get('/session', ctrl.session);
router.get('/me', authenticate, ctrl.me);
router.patch('/me', authenticate, profileBody, validate, ctrl.updateMe);
router.put('/password', authenticate, authLimiter, passwordBody, validate, ctrl.changePassword);

export default router;
