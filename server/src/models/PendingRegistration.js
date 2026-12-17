import mongoose from 'mongoose';

/** How long a pending registration (and its code) may sit unused before the database removes it. */
export const PENDING_TTL_SECONDS = 60 * 60;

/**
 * A sign-up that has NOT been verified yet. It is deliberately not a User: nothing here can log in, own an order or be found by
 * the rest of the application. A User is created from it only after the emailed 6-digit code was entered correctly.
 *
 * Secrets: `passwordHash` is a bcrypt hash (the plaintext password is never stored) and `otpHash` is a keyed hash of the code
 * (the plaintext code is never stored). Neither is ever selected by default or returned by the API.
 */
const pendingRegistrationSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    otpHash: { type: String, required: true, select: false },
    /** The code stops working at this time (10 minutes after it was issued). */
    otpExpiresAt: { type: Date, required: true },
    /** Wrong guesses against the CURRENT code. Reset to 0 whenever a new code is issued. */
    attempts: { type: Number, default: 0 },
    /** A new code (resend or registering again) is refused until this time. */
    resendAvailableAt: { type: Date, required: true },
    /** The database removes the row at this time, so abandoned sign-ups never accumulate. */
    expireAt: { type: Date, required: true },
  },
  { timestamps: true }
);

pendingRegistrationSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('PendingRegistration', pendingRegistrationSchema);
