/**
 * Registration with a 6-digit emailed code. Rules:
 *  - NOTHING that can log in exists until the code has been entered correctly. Registering only writes a PendingRegistration
 *    (name, bcrypt password hash, keyed hash of the code, counters). The User is created by `verifyRegistration`, after the code matched;
 *  - OWNERSHIP AND PASSWORD ARE BOUND TOGETHER: verifying needs the code (proves the mailbox) AND the password (proves who chose it).
 *    The code is emailed to the address owner, but the pending sign-up may have been started by SOMEONE ELSE (pre-hijacking: a stranger
 *    registers your address with a password they know, you then register it yourself during the cooldown and enter the code from the
 *    email). Because the password must match the pending one, you can only ever finish a sign-up whose password YOU typed; a stranger's
 *    password is never inherited, and the stranger cannot finish it because they never see the code;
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
/** "This address already has an account" notices: at most one per address per hour. A code for a NEW address is still limited to one per OTP_RESEND_SECONDS. */
export const ACCOUNT_NOTICE_SECONDS = 60 * 60;
export const OTP_MAX_ATTEMPTS = 5;
/** bcrypt only uses the first 72 bytes of a password. Registration refuses longer passwords (passwordRules), so this is the largest stored one. */
export const BCRYPT_MAX_BYTES = 72;
/** An abandoned sign-up is removed by the database this long after its last code was issued. */
export const PENDING_TTL_MS = 60 * 60 * 1000;

/** Compared against when there is no usable sign-up, so a wrong code, a wrong password and "no sign-up" all cost the same time. */
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', config.bcryptRounds);

export const clientLink = (path) => `${config.clientUrls[0].replace(/\/+$/, '')}${path}`;

const newCode = () => String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
/** Keyed hash, bound to the address, so a copied hash cannot be replayed on another row. */
export const hashOtp = (email, code) => createHmac('sha256', config.jwt.secret).update(`registration-otp\0${email}\0${code}`).digest('hex');
const sameHash = (a, b) => { const x = Buffer.from(a, 'hex'); const y = Buffer.from(b, 'hex'); return x.length === y.length && timingSafeEqual(x, y); };
const isDuplicate = (err) => err?.code === 11000 || err?.writeErrors?.some?.((w) => w?.err?.code === 11000) === true;

/** Matches an account that has not been emailed in the last OTP_RESEND_SECONDS (or never). */
const notEmailedSince = (cutoff) => ({ $or: [{ registrationEmailSentAt: null }, { registrationEmailSentAt: { $lte: cutoff } }] });

/** The sign-up fields as they were before a new code was issued: what is put back when that code could not be delivered. */
const restorable = (row) => ({ name: row.name, passwordHash: row.passwordHash, otpHash: row.otpHash, otpExpiresAt: row.otpExpiresAt, attempts: row.attempts, expireAt: row.expireAt });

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
      { email, emailVerified: { $ne: false }, ...notEmailedSince(new Date(now - ACCOUNT_NOTICE_SECONDS * 1000)) },
      { $set: { registrationEmailSentAt: sentAt } },
      { returnDocument: 'after' }
    );
    if (!confirmed) return { kind: 'cooldown' };
    return { kind: 'exists', user: confirmed, undo: () => User.updateOne({ _id: confirmed._id, registrationEmailSentAt: sentAt }, { $unset: { registrationEmailSentAt: 1 } }) };
  }

  const { code, fields } = freshCode(email, now);
  const set = { name, passwordHash, ...fields };

  // Registering again after the cooldown replaces the old sign-up (and so its code); within the cooldown it changes nothing. The row as it
  // was BEFORE is kept: if the new code cannot be delivered, the sign-up goes back to exactly what it was, so a code the customer already
  // holds keeps working and nothing that was valid is destroyed by a failed send.
  const before = await PendingRegistration.findOneAndUpdate({ email, resendAvailableAt: { $lte: new Date(now) } }, { $set: set }, { returnDocument: 'before' })
    .select('+passwordHash +otpHash +otpExpiresAt +attempts +expireAt +resendAvailableAt');
  if (before) {
    return { kind: 'verify', pending: { name }, code, undo: () => PendingRegistration.updateOne({ email, otpHash: fields.otpHash }, { $set: { ...restorable(before), resendAvailableAt: new Date() } }) };
  }
  let created;
  try { created = await PendingRegistration.create({ email, ...set }); }
  catch (err) {
    if (!isDuplicate(err)) throw err; // a row exists and its cooldown is running (or a parallel request just made it): that one sent the email
    return { kind: 'cooldown' };
  }
  return { kind: 'verify', pending: created, code, undo: () => PendingRegistration.deleteOne({ email, otpHash: fields.otpHash }) };
}

/**
 * "Send me a new code". Only a sign-up that is waiting and past its cooldown gets one; the old code stops working at once.
 * Returns null for every other address, which the caller must treat exactly like success.
 */
export async function issueResendCode(email) {
  const now = Date.now();
  const { code, fields } = freshCode(email, now);
  // The row as it was BEFORE this code. If the new code is not delivered, undo() puts the previous code back (still valid, with its own
  // attempt count) and only re-opens the cooldown: a failed send must never leave the customer with no working code.
  const before = await PendingRegistration.findOneAndUpdate({ email, resendAvailableAt: { $lte: new Date(now) } }, { $set: fields }, { returnDocument: 'before' })
    .select('+passwordHash +otpHash +otpExpiresAt +attempts +expireAt +resendAvailableAt');
  if (!before) return null;
  return {
    pending: { name: before.name },
    code,
    undo: () => PendingRegistration.updateOne(
      { email, otpHash: fields.otpHash }, // only while this code is still the current one
      { $set: { otpHash: before.otpHash, otpExpiresAt: before.otpExpiresAt, attempts: before.attempts, expireAt: before.expireAt, resendAvailableAt: new Date() } }
    ),
  };
}

/**
 * Checks a code AND the password the customer chose. Returns { ok: true, user } and the account now exists, or { ok: false } for EVERY
 * failure (no sign-up, wrong code, wrong password, expired, too many guesses, already used): the caller cannot tell the cases apart and
 * neither can an attacker. Every call does one bcrypt comparison whatever the outcome, so timing does not tell them apart either.
 */
export async function verifyRegistration({ email, code, password }) {
  // Counting the guess and finding the row are ONE operation: parallel guesses cannot exceed OTP_MAX_ATTEMPTS
  const row = await PendingRegistration.findOneAndUpdate(
    { email, otpExpiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' }
  ).select('+otpHash +passwordHash');
  const codeOk = Boolean(row) && sameHash(row.otpHash, hashOtp(email, code));
  // bcrypt only reads the first 72 BYTES, so a longer password would match a stored one that shares its first 72 bytes. Registration
  // never stores a password longer than 72 bytes, so an oversized candidate is compared as '' (which no stored hash matches). The
  // comparison and the attempt still happen, so the answer and the timing stay the same as for any wrong password.
  const candidate = typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= BCRYPT_MAX_BYTES ? password : '';
  const passwordOk = await bcrypt.compare(candidate, row?.passwordHash ?? DUMMY_HASH);
  if (!row || !codeOk || !passwordOk) return { ok: false };

  // Single use: whoever deletes the row owns the code. The row must still be the very one that was checked (same code AND same password
  // hash), so a sign-up replaced a moment ago can never be completed with the old proof. A parallel request gets null here.
  const used = await PendingRegistration.findOneAndDelete({ _id: row._id, otpHash: row.otpHash, passwordHash: row.passwordHash, otpExpiresAt: { $gt: new Date() } }).select('+passwordHash');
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
