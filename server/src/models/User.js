import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { config } from '../config/env.js';

export const ROLES = ['customer', 'admin'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true, minlength: [2, 'Name is too short'], maxlength: 80 },
    email: {
      type: String, required: [true, 'Email is required'], unique: true, lowercase: true, trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'],
    },
    password: { type: String, required: [true, 'Password is required'], minlength: [8, 'Password must be at least 8 characters'], select: false },
    role: { type: String, enum: { values: ROLES, message: 'Invalid role' }, default: 'customer' },
    phone: { type: String, trim: true, maxlength: 30 },
    address: { type: String, trim: true, maxlength: 300 },
    city: { type: String, trim: true, maxlength: 80 },
    isActive: { type: Boolean, default: true },
    /** Bumped on password change; tokens carry it, so every older session stops working immediately. */
    tokenVersion: { type: Number, default: 0 },
    /** Password reset: only a hash of the emailed token is stored, and only until it is used or expires. */
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    /**
     * Password reset by emailed code. Only a keyed hash of the code is stored, and only until it is used, replaced or expires. The
     * attempts counter is per code: a new code starts at 0. Resend cooldown: passwordResetResendAvailableAt.
     */
    passwordResetOtpHash: { type: String, select: false },
    passwordResetOtpExpiresAt: { type: Date, select: false },
    passwordResetAttempts: { type: Number, default: 0, select: false },
    passwordResetResendAvailableAt: { type: Date, select: false },
    /**
     * Email verification. DELIBERATELY NO DEFAULT: an account that has no value here (every account created before verification
     * existed, and accounts made by the seed and createAdmin scripts) counts as verified, so nobody is locked out and no migration
     * is needed. Only registration writes `false`, and only the emailed link writes `true`. Login is refused for `=== false`.
     */
    emailVerified: { type: Boolean },
    /** Only a SHA-256 hash of the emailed token is stored, and only until it is used or expires. */
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationExpires: { type: Date, select: false },
    /** When we last emailed this address because of a registration or a verification request. Drives the per-address resend cooldown. */
    registrationEmailSentAt: { type: Date, select: false },
  },
  { timestamps: true }
);

userSchema.pre('save', async function hashPassword() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, config.bcryptRounds);
  if (!this.isNew) {
    this.tokenVersion += 1;
    // Any outstanding reset code or reset token dies with the old password
    this.passwordResetTokenHash = undefined;
    this.passwordResetExpires = undefined;
    this.passwordResetOtpHash = undefined;
    this.passwordResetOtpExpiresAt = undefined;
    this.passwordResetAttempts = 0;
  }
});

userSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });
userSchema.index({ emailVerificationTokenHash: 1 }, { sparse: true });
/**
 * An account that never confirmed its address is removed once its link has expired, so an unconfirmed registration cannot hold an
 * email address for ever. The filter means this can never match a verified or older account (they have no `emailVerified: false`).
 */
userSchema.index({ emailVerificationExpires: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { emailVerified: false } });

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.set('toJSON', {
  transform: (_doc, ret) => { delete ret.password; delete ret.tokenVersion; delete ret.passwordResetTokenHash; delete ret.passwordResetExpires; delete ret.passwordResetOtpHash; delete ret.passwordResetOtpExpiresAt; delete ret.passwordResetAttempts; delete ret.passwordResetResendAvailableAt; delete ret.emailVerificationTokenHash; delete ret.emailVerificationExpires; delete ret.registrationEmailSentAt; delete ret.__v; return ret; },
});

export default mongoose.model('User', userSchema);
