import { body } from 'express-validator';
import { isPlainEmail } from '../config/settings.js';
import { PHONE_MESSAGE, isValidPhone } from './phone.js';

// bcrypt only uses the first 72 BYTES of a password, so longer ones are refused rather than silently truncated
const passwordRules = (field, label = 'Password') =>
  body(field).isString().withMessage(`${label} is required`)
    .bail().isLength({ min: 8 }).withMessage(`${label} must be at least 8 characters`)
    .bail().custom((v) => Buffer.byteLength(v, 'utf8') <= 72).withMessage(`${label} is too long (max 72 characters)`);

export const registerBody = [
  body('name').isString().withMessage('Name is required').bail().trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2 to 80 characters'),
  body('email').isString().withMessage('Email is required').bail().trim().isEmail().withMessage('Please enter a valid email address').isLength({ max: 254 }).withMessage('Email is too long')
    // The mailer refuses addresses with quotes, commas, brackets etc. Refusing them HERE (a rule about the text only) keeps "cannot be emailed" from ever depending on an account
    .bail().custom(isPlainEmail).withMessage('Please enter a valid email address'),
  passwordRules('password'),
];

export const loginBody = [
  body('email').isString().withMessage('Email is required').bail().trim().notEmpty().withMessage('Email is required'),
  body('password').isString().withMessage('Password is required').bail().notEmpty().withMessage('Password is required').isLength({ max: 200 }),
];

export const profileBody = [
  body('name').optional().isString().trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2 to 80 characters'),
  body('phone').optional({ values: 'falsy' }).isString().trim().custom(isValidPhone).withMessage(PHONE_MESSAGE),
  body('address').optional({ values: 'falsy' }).isString().trim().isLength({ max: 300 }).withMessage('Address is too long (max 300 characters)'),
  body('city').optional({ values: 'falsy' }).isString().trim().isLength({ max: 80 }).withMessage('City is too long (max 80 characters)'),
];

export const forgotPasswordBody = [
  body('email').isString().withMessage('Email is required').bail().trim().isEmail().withMessage('Please enter a valid email address').isLength({ max: 254 }).withMessage('Email is too long'),
];

export const resendRegistrationCodeBody = forgotPasswordBody;

/** Password reset step 2: the emailed code only. The password is chosen later, with the reset token this step returns. */
export const passwordResetVerifyBody = [
  body('email').isString().withMessage('Email is required').bail().trim().isEmail().withMessage('Please enter a valid email address').isLength({ max: 254 }).withMessage('Email is too long'),
  body('otp').isString().withMessage('Enter the 6-digit code').bail().matches(/^\d{6}$/).withMessage('Enter the 6-digit code'),
];

/** The code is exactly 6 digits and the password chosen at registration must come with it. Anything else is refused before the database is touched (and does not count as a guess). */
export const verifyRegistrationBody = [
  body('email').isString().withMessage('Email is required').bail().trim().isEmail().withMessage('Please enter a valid email address').isLength({ max: 254 }).withMessage('Email is too long'),
  body('otp').isString().withMessage('Enter the 6-digit code').bail().matches(/^\d{6}$/).withMessage('Enter the 6-digit code'),
  // The password chosen at registration, compared with the pending sign-up's. Only its type and size are checked here (no strength rules).
  body('password').isString().withMessage('Password is required').bail().isLength({ min: 1, max: 200 }).withMessage('Password is required'),
];

export const resetPasswordBody = [
  body('token').isString().withMessage('This reset link is not valid').bail().isLength({ min: 20, max: 200 }).withMessage('This reset link is not valid'),
  passwordRules('password'),
];

export const passwordBody = [
  body('currentPassword').isString().withMessage('Current password is required').bail().notEmpty().withMessage('Current password is required'),
  passwordRules('newPassword', 'New password'),
  body('newPassword').custom((v, { req }) => v !== req.body.currentPassword).withMessage('New password must be different from the current one'),
];
