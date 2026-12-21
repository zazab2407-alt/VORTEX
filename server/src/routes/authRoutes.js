import { Router } from 'express';
import validate from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, forgotPasswordLimiter, loginAccountLimiter, otpResendLimiter, otpVerifyLimiter, registerLimiter, resetPasswordLimiter, resetRequestEmailLimiter, resetVerifyEmailLimiter } from '../middleware/rateLimiter.js';
import * as ctrl from '../controllers/authController.js';
import * as reset from '../controllers/passwordResetController.js';
import * as registration from '../controllers/registrationController.js';
import { forgotPasswordBody, loginBody, passwordBody, passwordResetVerifyBody, profileBody, registerBody, resendRegistrationCodeBody, resetPasswordBody, verifyRegistrationBody } from '../validators/authValidators.js';

const router = Router();

router.post('/register', authLimiter, registerLimiter, registerBody, validate, ctrl.register);
router.post('/register/verify', otpVerifyLimiter, verifyRegistrationBody, validate, registration.verifyRegistrationCode);
router.post('/register/resend', otpResendLimiter, resendRegistrationCodeBody, validate, registration.resendRegistrationCode);
router.post('/login', authLimiter, loginAccountLimiter, loginBody, validate, ctrl.login);
router.post('/logout', ctrl.logout);
router.post('/forgot-password', forgotPasswordLimiter, resetRequestEmailLimiter, forgotPasswordBody, validate, reset.forgotPassword);
router.post('/forgot-password/verify', otpVerifyLimiter, resetVerifyEmailLimiter, passwordResetVerifyBody, validate, reset.verifyResetCode);
router.post('/reset-password', resetPasswordLimiter, resetPasswordBody, validate, reset.resetPassword);

router.get('/session', ctrl.session);
router.get('/me', authenticate, ctrl.me);
router.patch('/me', authenticate, profileBody, validate, ctrl.updateMe);
router.put('/password', authenticate, authLimiter, passwordBody, validate, ctrl.changePassword);

export default router;
