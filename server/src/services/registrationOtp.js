/**
 * Registration with a 6-digit emailed code. Rules:
 *  - NOTHING that can log in exists until the code has been entered correctly. Registering only writes a PendingRegistration
 *    (name, bcrypt password hash, keyed hash of the code, counters). The User is created by `verifyRegistration`, after the code matched;
 *  - registration never signs anyone in; the customer logs in afterwards with the password they chose;
 *  - the code comes from crypto.randomInt (uniform, cryptographically secure), lasts OTP_TTL_MINUTES, works once, and only a keyed
 *    HMAC of it is stored (plain SHA-256 of a 6-digit number could be reversed in a millisecond; the key is the server's secret);
 *  - a code allows OTP_MAX_ATTEMPTS wrong guesses. The counter is incremented by the same database operation that looks the row up, so
 *    parallel guesses cannot exceed it. Issuing a new code resets the counter and invalidates every earlier code (the row is overwritten);
 *  - a new code (resend, or registering again) is refused until OTP_RESEND_SECONDS have passed since the last one. The check is part of the
 *    update that issues the code, so concurrent requests cannot both send one;
 *  - the answer to "create an account" is the same whether or not the address already has an account, and so is the work done before it
 *    (one bcrypt hash and one email in each case), so neither the response nor its timing says whether the address is known;
 *  - using a code is one atomic delete, so two requests can never both succeed with it; the unique indexes on PendingRegistration.email and
 *    User.email stop duplicate rows and duplicate accounts when registrations or verifications race;
 *  - the code is never logged and never returned by the API: it exists in memory here and inside the email only.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { PendingRegistration, User } from '../models/index.js';
import { config } from '../config/env.js';

export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;
export const OTP_RESEND_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;
/** An abandoned sign-up is removed by the database this long after its last code was issued. */
export const PENDING_TTL_MS = 60 * 60 * 1000;

export const clientLink = (path) => `${config.clientUrls[0].replace(/\/+$/, '')}${path}`;

const newCode = () => String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
/** Keyed hash, bound to the address, so a copied hash cannot be replayed on another row. */
export const hashOtp = (email, code) => createHmac('sha256', config.jwt.secret).update(`registration-otp\0${email}\0${code}`).digest('hex');
const sameHash = (a, b) => { const x = Buffer.from(a, 'hex'); const y = Buffer.from(b, 'hex'); return x.length === y.length && timingSafeEqual(x, y); };
const isDuplicate = (err) => err?.code === 11000 || err?.writeErrors?.some?.((w) => w?.err?.code === 11000) === true;

/** Matches an account that has not been emailed in the last OTP_RESEND_SECONDS (or never). */
const notEmailedSince = (cutoff) => ({ $or: [{ registrationEmailSentAt: null }, { registrationEmailSentAt: { $lte: cutoff } }] });

const freshCode = (email, now) => {
  const code = newCode();
  return {
    code,
    fields: {
      otpHash: hashOtp(email, code),
      otpExpiresAt: new Date(now + OTP_TTL_MINUTES * 60_000),
      attempts: 0,
      resendAvailableAt: new Date(now + OTP_RESEND_SECONDS * 1000),
      expireAt: new Date(now + PENDING_TTL_MS),
    },
  };
};

/**
 * Decides what a registration request means and records it. Returns one of:
 *  - { kind: 'verify', pending, code, undo }  a code was issued for this address: email it; `undo()` removes the sign-up again;
 *  - { kind: 'exists', user, undo }           the address already has an account: email a notice; `undo()` re-opens the resend window;
 *  - { kind: 'cooldown' }                     this address was emailed moments ago: send nothing.
 * `email` must already be trimmed and lower-case.
 */
export async function startRegistration({ name, email, password }) {
  const now = Date.now();
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds); // the one bcrypt run of EVERY path

  // `emailVerified: false` is an unconfirmed account left over from the retired link flow: it does not count as an account
  if (await User.exists({ email, emailVerified: { $ne: false } })) {
    const sentAt = new Date(now);
    const confirmed = await User.findOneAndUpdate(
      { email, emailVerified: { $ne: false }, ...notEmailedSince(new Date(now - OTP_RESEND_SECONDS * 1000)) },
      { $set: { registrationEmailSentAt: sentAt } },
      { new: true }
    );
    if (!confirmed) return { kind: 'cooldown' };
    return { kind: 'exists', user: confirmed, undo: () => User.updateOne({ _id: confirmed._id, registrationEmailSentAt: sentAt }, { $unset: { registrationEmailSentAt: 1 } }) };
  }

  const { code, fields } = freshCode(email, now);
  const set = { name, passwordHash, ...fields };
  const undo = () => PendingRegistration.deleteOne({ email, otpHash: fields.otpHash });

  // Registering again after the cooldown replaces the old sign-up (and so its code); within the cooldown it changes nothing
  let pending = await PendingRegistration.findOneAndUpdate({ email, resendAvailableAt: { $lte: new Date(now) } }, { $set: set }, { new: true });
  if (!pending) {
    try { pending = await PendingRegistration.create({ email, ...set }); }
    catch (err) {
      if (!isDuplicate(err)) throw err; // a row exists and its cooldown is running (or a parallel request just made it): that one sent the email
      return { kind: 'cooldown' };
    }
  }
  return { kind: 'verify', pending, code, undo };
}

/**
 * "Send me a new code". Only a sign-up that is waiting and past its cooldown gets one; the old code stops working at once.
 * Returns null for every other address, which the caller must treat exactly like success.
 */
export async function issueResendCode(email) {
  const now = Date.now();
  const { code, fields } = freshCode(email, now);
  const pending = await PendingRegistration.findOneAndUpdate({ email, resendAvailableAt: { $lte: new Date(now) } }, { $set: fields }, { new: true });
  if (!pending) return null;
  // Not delivered: let the customer ask again straight away instead of waiting out the cooldown (the unsent code is useless to anyone)
  return { pending, code, undo: () => PendingRegistration.updateOne({ email, otpHash: fields.otpHash }, { $set: { resendAvailableAt: new Date() } }) };
}

/**
 * Checks a code. Returns { ok: true, user } and the account now exists, or { ok: false } for EVERY failure (no sign-up, wrong code,
 * expired, too many guesses, already used): the caller cannot tell the cases apart and neither can an attacker.
 */
export async function verifyRegistration({ email, code }) {
  // Counting the guess and finding the row are ONE operation: parallel guesses cannot exceed OTP_MAX_ATTEMPTS
  const row = await PendingRegistration.findOneAndUpdate(
    { email, otpExpiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { new: true }
  ).select('+otpHash');
  if (!row) return { ok: false };
  if (!sameHash(row.otpHash, hashOtp(email, code))) return { ok: false };

  // Single use: whoever deletes the row owns the code. A parallel request with the same code gets null here.
  const used = await PendingRegistration.findOneAndDelete({ _id: row._id, otpHash: row.otpHash, otpExpiresAt: { $gt: new Date() } }).select('+passwordHash');
  if (!used) return { ok: false };

  try {
    await User.deleteOne({ email, emailVerified: false }); // an unconfirmed account from the retired link flow must not block the address
    // insertMany validates and applies defaults like create() but runs no save hooks, so the ALREADY-hashed password is not hashed again
    const [user] = await User.insertMany([{ name: used.name, email, password: used.passwordHash, emailVerified: true }]);
    return { ok: true, user };
  } catch (err) {
    if (isDuplicate(err)) return { ok: false }; // the address got an account in the meantime: never a second one
    throw err;
  }
}
