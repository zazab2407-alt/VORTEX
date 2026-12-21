// Protected databases ("vortex", "vortex_playground") are never a restore or write target. Pure and database-free: every run points at
// 127.0.0.1:1 (nothing listens there), so a refusal that happened AFTER a connection attempt would show up as a connection error.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkWritableTestTarget, isProtectedDatabase } from '../src/seed/databaseGuard.js';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNREACHABLE = 'mongodb://127.0.0.1:1';
/** A folder that is never created: the restore must refuse on the NAME, before it looks for any backup file. */
const MISSING_BACKUP = path.join(os.tmpdir(), `vortex-no-such-backup-${process.pid}`);
const CONNECTION_ERROR = /ECONNREFUSED|Server selection timed out|MongoServerSelectionError|MongoNetworkError/;

const run = (script, args, env = {}) => {
  const clean = { ...process.env };
  for (const k of ['BACKUP_MONGO_URI', 'RESTORE_MONGO_URI', 'MONGO_URI', 'BACKUP_ENCRYPTION_KEY']) delete clean[k];
  const r = spawnSync(process.execPath, [path.join('scripts', script), ...args], {
    cwd: serverDir, encoding: 'utf8', timeout: 60000,
    env: { ...clean, VORTEX_SKIP_DOTENV: '1', BACKUP_CONNECT_TIMEOUT_MS: '600', ...env },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

const PROTECTED = ['vortex', 'VORTEX', 'Vortex', 'vortex_playground', 'VORTEX_PLAYGROUND', 'Vortex_Playground', 'vort%65x', 'vort%65x_playground', 'vortex%20'];
const FLAG_SETS = [[], ['--allow-new-database'], ['--force-drop'], ['--allow-new-database', '--force-drop']];

describe('protected database names (pure)', () => {
  test('the live database and the playground are protected in every letter case and when percent-encoded', () => {
    for (const name of PROTECTED) assert.equal(isProtectedDatabase(name), true, name);
  });

  test('ordinary and test names are not protected', () => {
    for (const name of ['vortex_test_restore', 'vortex_restored', 'vortexx', 'myvortex', 'vortex_test', '', undefined, null, 42]) {
      assert.equal(isProtectedDatabase(name), false, String(name));
    }
  });

  test('a write target must be vortex_test_<name> and never protected', () => {
    assert.equal(checkWritableTestTarget('vortex_test_sync').ok, true);
    for (const name of ['vortex', 'VORTEX', 'vortex_playground', 'vort%65x', 'other', 'vortex_test', '', undefined]) {
      const r = checkWritableTestTarget(name);
      assert.equal(r.ok, false, String(name));
      assert.equal(typeof r.reason, 'string');
    }
  });
});

describe('db-restore refuses protected targets before reading the backup or connecting', () => {
  for (const name of PROTECTED) {
    for (const flags of FLAG_SETS) {
      test(`${name} with ${flags.join(' ') || 'no flag'} is refused`, () => {
        const r = run('db-restore.mjs', ['--from', MISSING_BACKUP, ...flags], { RESTORE_MONGO_URI: `${UNREACHABLE}/${name}` });
        assert.notEqual(r.code, 0, r.out);
        assert.match(r.out, /is a protected database/);
        assert.doesNotMatch(r.out, CONNECTION_ERROR, 'no connection was attempted');
        assert.doesNotMatch(r.out, /manifest\.json not found/, 'refused before the backup was read');
      });
    }
  }

  test('a legitimate test target passes the name check (it then stops on the missing backup, not on the name)', () => {
    const r = run('db-restore.mjs', ['--from', MISSING_BACKUP], { RESTORE_MONGO_URI: `${UNREACHABLE}/vortex_test_restorecheck` });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.out, /protected database/);
    assert.match(r.out, /manifest\.json not found/);
  });

  test('an explicitly allowed new database passes the name check with --allow-new-database', () => {
    const r = run('db-restore.mjs', ['--from', MISSING_BACKUP, '--allow-new-database'], { RESTORE_MONGO_URI: `${UNREACHABLE}/vortex_restored_copy` });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.out, /protected database/);
    assert.match(r.out, /manifest\.json not found/);
  });
});
