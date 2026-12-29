import { config } from '../../config/env.js';
import { createLocalStorage } from './localDriver.js';
import { createS3Storage } from './s3Driver.js';
import { createCloudinaryStorage } from './cloudinaryDriver.js';

/**
 * The one place the rest of the server asks "where are uploaded photos kept?". Everything else (saving, e-mail copies, order snapshots,
 * deleting, serving /uploads) goes through this interface: put / get / stat / delete on keys such as `products/<32 hex>.webp`.
 * Switching storage is therefore a configuration change (STORAGE_DRIVER), not a code change.
 */
let current;

export function getStorage() {
  if (!current) {
    if (config.storage.driver === 's3') current = createS3Storage(config.storage.s3);
    else if (config.storage.driver === 'cloudinary') current = createCloudinaryStorage(config.cloudinary, { fallback: createLocalStorage(config.uploadsDir) });
    else current = createLocalStorage(config.uploadsDir);
  }
  return current;
}

/** Storage for `dir`, or the configured storage when `dir` is the configured uploads folder (what callers pass by default). */
export function storageFor(dir) {
  return !dir || dir === config.uploadsDir ? getStorage() : createLocalStorage(dir);
}

/** Tests only: replace / reset the shared storage. */
export function setStorageForTests(driver) { current = driver; }
export function resetStorage() { current = undefined; }
