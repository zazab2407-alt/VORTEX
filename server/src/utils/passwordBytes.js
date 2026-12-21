/**
 * bcrypt reads only the first 72 BYTES of a password. A longer password must never be silently truncated, because a 73-byte guess
 * would then match a 72-byte account. The rule is measured in UTF-8 bytes, not characters ("é" is 2 bytes).
 * `bcryptCandidate` is what gets compared: the password itself when it fits, otherwise '' (no stored hash is '' or matches it, since
 * every stored password is at least 8 characters). bcrypt still runs, so the timing and the generic answer do not change.
 */
export const BCRYPT_MAX_BYTES = 72;

export const fitsBcrypt = (password) => typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= BCRYPT_MAX_BYTES;

export const bcryptCandidate = (password) => (fitsBcrypt(password) ? password : '');
