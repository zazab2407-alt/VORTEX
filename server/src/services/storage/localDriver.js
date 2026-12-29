import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Storage on a folder of this server (UPLOADS_DIR). The default driver, and the one the whole project used before storage became pluggable:
 * the files and their names are exactly the same (`products/<32 hex>.webp`; older files directly in the folder are still readable).
 *
 * Keys are checked against a strict pattern before they touch the filesystem, so user input can never address another path.
 * Every write goes to a temporary file first and is moved into place in one step: a crash or a full disk never leaves a half-written picture.
 */
export const READ_KEY = /^(?:products\/)?[a-f0-9]{32}\.webp$/;
export const WRITE_KEY = /^products\/[a-f0-9]{32}\.webp$/;

export function createLocalStorage(rootDir) {
  const abs = (key, re) => {
    if (typeof key !== 'string' || !re.test(key)) throw new Error('invalid storage key');
    return path.join(rootDir, ...key.split('/'));
  };
  const notFound = (e) => e.code === 'ENOENT' || e.code === 'ENOTDIR';

  return {
    name: 'local',
    root: rootDir,

    /** Stores `bytes`. With `ifAbsent` an existing file is left alone ({ created: false }); without it the file is replaced. */
    async put(key, bytes, { ifAbsent = false } = {}) {
      const target = abs(key, WRITE_KEY);
      const dir = path.dirname(target);
      await fs.mkdir(dir, { recursive: true });
      const temp = path.join(dir, `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
      try {
        await fs.writeFile(temp, bytes, { flag: 'wx' });
        if (!ifAbsent) { await fs.rename(temp, target); return { created: true }; }
        try {
          await fs.link(temp, target); // atomic "create only if it does not exist"
          await fs.unlink(temp).catch(() => {});
          return { created: true };
        } catch (e) {
          if (e.code === 'EEXIST') { await fs.unlink(temp).catch(() => {}); return { created: false }; }
          if (!['EPERM', 'ENOSYS', 'EXDEV', 'ENOTSUP', 'EOPNOTSUPP'].includes(e.code)) throw e;
          // a file system without hard links: check, then move into place (the names are random or content hashes, so a clash is not a risk)
          if (await fs.stat(target).then(() => true, () => false)) { await fs.unlink(temp).catch(() => {}); return { created: false }; }
          await fs.rename(temp, target);
          return { created: true };
        }
      } catch (err) {
        await fs.unlink(temp).catch(() => {}); // never leave a partial file behind
        throw err;
      }
    },

    async get(key) {
      try { return await fs.readFile(abs(key, READ_KEY)); } catch (e) { if (notFound(e)) return null; throw e; }
    },

    async stat(key) {
      try { const s = await fs.stat(abs(key, READ_KEY)); return s.isFile() ? { size: s.size } : null; } catch (e) { if (notFound(e)) return null; throw e; }
    },

    async delete(key) {
      await fs.unlink(abs(key, WRITE_KEY)).catch((e) => { if (!notFound(e)) throw e; });
    },
  };
}
