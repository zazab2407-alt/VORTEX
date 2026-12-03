/**
 * Email verification for new accounts. Rules:
 *  - registration NEVER signs anyone in. The account cannot log in until the emailed link has been used;
 *  - the answer to "create an account" is the same whether or not the address already has one, and so is the work done before it:
 *    every path hashes the password once and sends exactly one email (a link for a new address, a notice with no secret for an
 *    existing one), so neither the response nor its timing says whether the address was known;
 *  - the token is 32 random bytes; the database holds only its SHA-256 hash; it expires and works once (the database operation that
 *    finds it also removes it, so two requests can never both use it);
 *  - an address is emailed at most once per VERIFY_RESEND_SECONDS, however many people ask;
 *  - if the email cannot be sent, the account that was just made is removed again (see `undo`), so a failed send leaves nothing behind.
 */
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { User } from '../models/index.js';
import { config } from '../config/env.js';
import { sendVerificationEmail } from './mailer.js';

export const VERIFY_TOKEN_HOURS = 24;
/** One address receives at most one registration or verification email in this period. */
export const VERIFY_RESEND_SECONDS = 120;

export const hashVerificationToken = (token) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export const clientLink = (path) => `${config.clientUrls[0].replace(/\/+$/, '')}${path}`;
/** In the URL fragment, which browsers never send to a server, so the token does not appear in access logs. */
export const verificationLink = (token) => clientLink(`/verify-email#token=${token}`);

/** Matches an account that has not been emailed in the last VERIFY_RESEND_SECONDS (or never). */
const notEmailedSince = (cutoff) => ({ $or: [{ registrationEmailSentAt: null }, { registrationEmailSentAt: { $lte: cutoff } }] });

/**
 * Decides what a registration request means and records it. Returns one of:
 *  - { kind: 'verify', user, token, undo }  a new (or still unconfirmed) account: email the link; `undo()` removes it again;
 *  - { kind: 'exists', user, undo }         a confirmed account: email a notice; `undo()` re-opens the resend window;
 *  - { kind: 'cooldown' }                   this address was emailed moments ago: send nothing.
 * `email` must already be trimmed and lower-case.
 */
export async function registerAccount({ name, email, password }) {
  const now = Date.now();
  const cutoff = new Date(now - VERIFY_RESEND_SECONDS * 1000);
  const sentAt = new Date(now);
  const token = newToken();
  const tokenHash = hashVerificationToken(token);
  const expires = new Date(now + VERIFY_TOKEN_HOURS * 3_600_000);
  // Only ever removes an account that is STILL unconfirmed and still holds THIS request's token
  const undoNew = () => User.deleteOne({ email, emailVerified: false, emailVerificationTokenHash: tokenHash });

  if (!(await User.exists({ email }))) {
    try {
      // The model hashes the password here: the one bcrypt run of this request
      const user = await User.create({ name, email, password, emailVerified: false, emailVerificationTokenHash: tokenHash, emailVerificationExpires: expires, registrationEmailSentAt: sentAt });
      return { kind: 'verify', user, token, undo: undoNew };
    } catch (err) {
      if (err?.code !== 11000) throw err; // lost a race with a simultaneous registration of the same address: treat it as existing
    }
  }

  const hashed = await bcrypt.hash(password, config.bcryptRounds); // the same single bcrypt run, so existing addresses cost the same time

  // An unconfirmed account is taken over by the newest request, and only after the cooldown: a stranger who registered someone
  // else's address first cannot keep the password they chose once the real owner registers, and cannot swap it quickly either
  const pending = await User.findOneAndUpdate(
    { email, emailVerified: false, ...notEmailedSince(cutoff) },
    { $set: { name, password: hashed, emailVerificationTokenHash: tokenHash, emailVerificationExpires: expires, registrationEmailSentAt: sentAt } },
    { new: true }
  );
  if (pending) return { kind: 'verify', user: pending, token, undo: undoNew };

  // A confirmed account (or an older one with no flag at all) is never changed; it only gets the notice
  const confirmed = await User.findOneAndUpdate(
    { email, emailVerified: { $ne: false }, ...notEmailedSince(cutoff) },
    { $set: { registrationEmailSentAt: sentAt } },
    { new: true }
  );
  if (confirmed) return { kind: 'exists', user: confirmed, undo: () => User.updateOne({ _id: confirmed._id, registrationEmailSentAt: sentAt }, { $unset: { registrationEmailSentAt: 1 } }) };

  return { kind: 'cooldown' };
}

/** Creates a fresh link for an unconfirmed account and emails it. Does nothing for any other address. Never throws for "no such account". */
export async function issueVerificationLink(email) {
  const now = Date.now();
  const sentAt = new Date(now);
  const token = newToken();
  const user = await User.findOneAndUpdate(
    { email: email.trim().toLowerCase(), emailVerified: false, isActive: true, ...notEmailedSince(new Date(now - VERIFY_RESEND_SECONDS * 1000)) },
    { $set: { emailVerificationTokenHash: hashVerificationToken(token), emailVerificationExpires: new Date(now + VERIFY_TOKEN_HOURS * 3_600_000), registrationEmailSentAt: sentAt } },
    { new: true }
  );
  if (!user) return;
  const result = await sendVerificationEmail(user, verificationLink(token), { hours: VERIFY_TOKEN_HOURS });
  // Not delivered: allow another attempt straight away instead of making the customer wait out the cooldown
  if (!result.sent) await User.updateOne({ _id: user._id, registrationEmailSentAt: sentAt }, { $unset: { registrationEmailSentAt: 1 } });
}

/** Uses a link: finding the account and marking it confirmed is ONE operation, so a token works exactly once. */
export function confirmEmail(token) {
  return User.findOneAndUpdate(
    { emailVerificationTokenHash: hashVerificationToken(token), emailVerificationExpires: { $gt: new Date() }, emailVerified: false },
    { $set: { emailVerified: true }, $unset: { emailVerificationTokenHash: 1, emailVerificationExpires: 1, registrationEmailSentAt: 1 } }
  );
}
