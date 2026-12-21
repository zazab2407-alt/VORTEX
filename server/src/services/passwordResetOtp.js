/**
 * Password reset by emailed 6-digit code. Mirrors the registration code (services/registrationOtp.js) with the same guarantees:
 *  - the code comes from crypto.randomInt; only a keyed HMAC of it is stored, with a domain of its own, so a registration code
 *    can never verify as a reset code; it expires after RESET_OTP_TTL_MINUTES and works once;
 *  - five wrong attempts per code, enforced ATOMICALLY (the counter is incremented only while it is below the limit), so
 *    parallel guesses cannot exceed it;
 *  - a new code replaces the old one at once, and clears any reset token issued from the old code;
 *  - a correct code is exchanged for a single-use reset token. The password changes only when that token is consumed, so
 *    the password is never changed by a code alone;
 *  - the account is never created here: every write matches an EXISTING, active, verified-or-legacy account.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { User } from '../models/index.js';
import { config } from '../config/env.js';

export const RESET_OTP_LENGTH = 6;
export const RESET_OTP_TTL_MINUTES = 10;
export const RESET_OTP_RESEND_SECONDS = 60;
export const RESET_OTP_MAX_ATTEMPTS = 5;
/** How long a correct code stays exchangeable for the reset token. */
export const RESET_TOKEN_MINUTES = 10;

const DUMMY_HASH = '0'.repeat(64); // compared against when there is no code, so a miss costs the same as a wrong code
const newCode = () => String(randomInt(0, 10 ** RESET_OTP_LENGTH)).padStart(RESET_OTP_LENGTH, '0');
export const hashResetOtp = (email, code) => createHmac('sha256', config.jwt.secret).update(`password-reset-otp\0${email}\0${code}`).digest('hex');
export const hashResetToken = (token) => createHash('sha256').update(token).digest('hex');
const sameHash = (a, b) => {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Starts (or restarts) a reset for an existing, active account. Returns { user, code, undo } or null when there is no such
 * account or a code was issued less than RESET_OTP_RESEND_SECONDS ago. `undo` lets the caller release the cooldown when the
 * email could not be sent (the old code is already replaced by then, so nothing else can be restored).
 */
export async function issuePasswordResetCode(email) {
  const now = new Date();
  const code = newCode();
  const hashed = hashResetOtp(email, code);
  const user = await User.findOneAndUpdate(
    {
      email,
      isActive: true,
      emailVerified: { $ne: false }, // an address that never confirmed its sign-up cannot be used to reset (it cannot log in either)
      $or: [{ passwordResetResendAvailableAt: null }, { passwordResetResendAvailableAt: { $lte: now } }],
    },
    {
      $set: {
        passwordResetOtpHash: hashed,
        passwordResetOtpExpiresAt: new Date(now.getTime() + RESET_OTP_TTL_MINUTES * 60_000),
        passwordResetAttempts: 0,
        passwordResetResendAvailableAt: new Date(now.getTime() + RESET_OTP_RESEND_SECONDS * 1000),
      },
      $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 }, // a token issued from an older code dies with it
    },
    { returnDocument: 'before' }, // the account as it was BEFORE this code: if the code cannot be delivered, undo() puts the previous code back
  ).select('+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetAttempts +passwordResetResendAvailableAt');
  if (!user) return null;
  const previousHash = user.passwordResetOtpHash;
  const undo = () => User.updateOne(
    { _id: user._id, passwordResetOtpHash: hashed }, // only while this code is still the current one
    previousHash
      ? { $set: { passwordResetOtpHash: previousHash, passwordResetOtpExpiresAt: user.passwordResetOtpExpiresAt, passwordResetAttempts: user.passwordResetAttempts ?? 0, passwordResetResendAvailableAt: new Date() } }
      : { $unset: { passwordResetOtpExpiresAt: 1, passwordResetAttempts: 1 }, $set: { passwordResetResendAvailableAt: new Date() } }
  );
  return { user, code, undo };
}

/**
 * Checks a code. On success the code is used up and a single-use reset token is returned instead. Every wrong code, and every
 * unknown or inactive address, gets the same { ok: false }.
 */
export async function verifyPasswordResetCode(email, code) {
  const now = new Date();
  // Counted before the comparison, and only while below the limit: the increment itself is the check
  const row = await User.findOneAndUpdate(
    {
      email,
      isActive: true,
      emailVerified: { $ne: false },
      passwordResetOtpExpiresAt: { $gt: now },
      passwordResetAttempts: { $lt: RESET_OTP_MAX_ATTEMPTS },
    },
    { $inc: { passwordResetAttempts: 1 } },
    { returnDocument: 'after' }
  ).select('+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetAttempts');
  const computed = hashResetOtp(email, code);
  const codeOk = Boolean(row) && sameHash(row.passwordResetOtpHash ?? DUMMY_HASH, computed);
  if (!codeOk) return { ok: false };
  const token = randomBytes(32).toString('base64url');
  // Used up in the same write that issues the token, and only for the code we just checked (a newer code makes this match nothing)
  const used = await User.findOneAndUpdate(
    { _id: row._id, passwordResetOtpHash: row.passwordResetOtpHash, passwordResetOtpExpiresAt: { $gt: now } },
    {
      $unset: { passwordResetOtpHash: 1, passwordResetOtpExpiresAt: 1, passwordResetAttempts: 1 },
      $set: { passwordResetTokenHash: hashResetToken(token), passwordResetExpires: new Date(now.getTime() + RESET_TOKEN_MINUTES * 60_000) },
    },
    { returnDocument: 'after' }
  );
  if (!used) return { ok: false };
  return { ok: true, resetToken: token };
}

/**
 * Spends a reset token and sets the new password. Returns the updated user, or null when the token is unknown, used, expired or
 * the account is not usable. The token is removed in the same atomic write that finds it, so two requests can never both use it.
 * Saving the user hashes the password (the existing account rule) and bumps tokenVersion, which signs out every older session.
 */
export async function consumeResetToken(token, password) {
  const now = new Date();
  const user = await User.findOneAndUpdate(
    { passwordResetTokenHash: hashResetToken(token), passwordResetExpires: { $gt: now }, isActive: true, emailVerified: { $ne: false } },
    { $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 } }
  ).select('+password');
  if (!user) return null;
  user.password = password;
  await user.save();
  return user;
}
