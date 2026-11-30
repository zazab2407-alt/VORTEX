import mongoose from 'mongoose';

/**
 * Sessions that were logged out before their JWT expired. Only a SHA-256 hash of the token is stored, never the token itself.
 * `expiresAt` is the token's own expiry, and the TTL index deletes each record at that moment, so the collection only ever
 * holds tokens that are still valid. It cannot grow without bound.
 */
const revokedTokenSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true, match: /^[a-f0-9]{64}$/ },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    revokedAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

export default mongoose.model('RevokedToken', revokedTokenSchema);
