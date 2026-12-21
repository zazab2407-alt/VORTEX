// Pure database-name rules for the seed and the test helpers. This file has NO imports, so loading it cannot load
// configuration, models or a database driver, and cannot open a database connection.

/** The only non-test database that may ever be reset by the seed. Exact match, no bypass. */
export const SEED_DATABASE = 'vortex_playground';

/** Test databases are named vortex_test_<suffix>, where the suffix is one or more letters, digits, "_" or "-". */
const TEST_DATABASE = /^vortex_test_[a-z0-9_-]+$/i;

/**
 * Returns the database name from a mongodb:// or mongodb+srv:// URI, or '' when none can be read.
 * Only the path part is read, so credentials and hosts are never returned.
 * Fails closed: if a raw "/" appears in the credentials, the result will not match SEED_DATABASE.
 */
export function databaseNameFromUri(uri) {
  const match = /^mongodb(?:\+srv)?:\/\/[^/]*\/([^?]+)/.exec(String(uri ?? ''));
  return match ? match[1] : '';
}

/** True only when the URI's database name is exactly SEED_DATABASE. */
export function isSeedDatabase(uri) {
  return databaseNameFromUri(uri) === SEED_DATABASE;
}

/** True only for a test database: "vortex_test_" followed by a non-empty suffix. "vortex_test" alone is refused. */
export function isTestDatabase(name) {
  return typeof name === 'string' && TEST_DATABASE.test(name);
}

/**
 * True only for databases that a reset may touch: the playground, or a test database.
 * The original "vortex" database, anything else, and a missing name are all refused.
 */
export function isResettableDatabase(name) {
  return name === SEED_DATABASE || isTestDatabase(name);
}

/**
 * Databases that can NEVER be a restore, sync or test target, whatever flags are given. The live database and the playground are
 * refused even though the playground is resettable by the seed.
 */
export const PROTECTED_DATABASES = Object.freeze(['vortex', 'vortex_playground']);

/**
 * True when `name` is a protected database, compared case-insensitively. The name is also compared percent-decoded, because the
 * MongoDB driver decodes the database part of a connection string: "vort%65x" must be recognised as "vortex". A name that cannot
 * be decoded is compared as written. Surrounding spaces are ignored, so a near miss is refused rather than allowed.
 */
export function isProtectedDatabase(name) {
  if (typeof name !== 'string') return false;
  let decoded = name;
  try { decoded = decodeURIComponent(name); } catch { /* not valid percent-encoding: compare the raw text */ }
  return [name, decoded].some((candidate) => PROTECTED_DATABASES.includes(candidate.trim().toLowerCase()));
}

/**
 * The only check a MUTATING script may use to accept a database name: it must be a test database (vortex_test_<suffix>) and must
 * not be protected. Returns { ok: true } or { ok: false, reason } and never throws, so a caller can refuse before connecting.
 */
export function checkWritableTestTarget(name) {
  if (isProtectedDatabase(name)) return { ok: false, reason: `"${name}" is a protected database and can never be a write target` };
  if (!isTestDatabase(name)) return { ok: false, reason: `"${name || 'no database'}" is not a vortex_test_<name> database` };
  return { ok: true };
}
