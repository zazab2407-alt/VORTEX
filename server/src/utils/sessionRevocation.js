import crypto from 'node:crypto';
import { RevokedToken } from '../models/index.js';
import ApiError from './ApiError.js';
import { verifyToken } from './tokens.js';

/** Returned when the revocation store cannot answer. The caller cannot know whether the token was revoked, so it must refuse. */
const storeUnavailable = () => new ApiError(503, 'We could not verify your session right now. Please try again in a moment.');

/** SHA-256 of the raw JWT. The database never holds the token, so a leaked collection cannot be replayed. */
export const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/**
 * True when this token was logged out. Only records that have not expired count. A store error throws 503 (fail closed):
 * an unavailable store never turns into "not revoked".
 */
export async function isRevoked(token) {
  try {
    return Boolean(await RevokedToken.exists({ tokenHash: tokenHash(token), expiresAt: { $gt: new Date() } }));
  } catch (err) {
    console.error('[session] revocation check failed:', err.name); // the error name only: never the token
    throw storeUnavailable();
  }
}

/**
 * Revokes a token until its own expiry, which is when its record is deleted. Returns false when there is nothing to
 * revoke: malformed, tampered or already expired tokens are dead already. Throws 503 when the record cannot be written,
 * so the caller can tell the user the sign-out did not complete on the server.
 */
export async function revokeToken(token) {
  let payload;
  try { payload = verifyToken(token); } catch { return false; }
  if (!payload.exp) return false; // every token this app issues has an expiry; without one there is no record lifetime to use
  const expiresAt = new Date(payload.exp * 1000);
  if (expiresAt <= new Date()) return false;
  try {
    await RevokedToken.updateOne({ tokenHash: tokenHash(token) }, { $setOnInsert: { expiresAt } }, { upsert: true });
  } catch (err) {
    if (err.code === 11000) return true; // a concurrent logout with the same token has already recorded it
    console.error('[session] revocation write failed:', err.name);
    throw storeUnavailable();
  }
  return true;
}
