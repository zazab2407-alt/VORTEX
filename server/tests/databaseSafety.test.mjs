// Database-name safety. Pure: no connection is opened and no database is touched, so these run without MongoDB.
// They prove which names a destructive helper may ever act on. "vortex" and "vortex_playground" are asserted only as
// names; no test here connects to either.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isResettableDatabase, isTestDatabase, databaseNameFromUri, SEED_DATABASE } from '../src/seed/databaseGuard.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');

describe('which databases a reset may touch', () => {
  test('the live database "vortex" is always refused', () => {
    assert.equal(isResettableDatabase('vortex'), false);
    assert.equal(isResettableDatabase('VORTEX'), false);
  });

  test('the playground is the only non-test database allowed', () => {
    assert.equal(SEED_DATABASE, 'vortex_playground');
    assert.equal(isResettableDatabase('vortex_playground'), true);
  });

  test('test databases must be vortex_test_<suffix>', () => {
    assert.equal(isResettableDatabase('vortex_test_orders'), true);
    assert.equal(isResettableDatabase('vortex_test_run-2'), true);
    assert.equal(isResettableDatabase('vortex_test'), false, 'a bare vortex_test is refused');
    assert.equal(isResettableDatabase('vortex_test_'), false, 'an empty suffix is refused');
    assert.equal(isResettableDatabase('vortex_testing'), false);
    assert.equal(isResettableDatabase('vortex_test_orders; drop'), false, 'characters outside the pattern are refused');
  });

  test('look-alike and unknown names are refused', () => {
    for (const name of ['vortex_prod', 'vortex_backup', 'admin', 'test', 'vortex-test-x', 'xvortex_test_a', '', undefined, null]) {
      assert.equal(isResettableDatabase(name), false, String(name));
    }
  });

  test('isTestDatabase is only true for vortex_test_<suffix>', () => {
    assert.equal(isTestDatabase('vortex_test_a'), true);
    assert.equal(isTestDatabase('vortex_playground'), false);
    assert.equal(isTestDatabase('vortex'), false);
  });
});

describe('reading the database name from a connection string', () => {
  test('returns only the database path, never credentials or host', () => {
    assert.equal(databaseNameFromUri('mongodb+srv://user:secret@cluster0.example.net/vortex_test_a?retryWrites=true'), 'vortex_test_a');
    assert.equal(databaseNameFromUri('mongodb://127.0.0.1:27017/vortex'), 'vortex');
  });

  test('a URI without a database name yields an empty name (refused by every guard)', () => {
    assert.equal(databaseNameFromUri('mongodb://127.0.0.1:27017'), '');
    assert.equal(isResettableDatabase(databaseNameFromUri('mongodb://127.0.0.1:27017')), false);
  });
});

describe('the seed runs its guard before any delete', () => {
  const src = fs.readFileSync(path.join(serverDir, 'src/seed/seed.js'), 'utf8');
  test('isResettableDatabase is checked before the first deleteMany', () => {
    const guard = src.indexOf('isResettableDatabase(dbName)');
    const firstDelete = src.indexOf('.deleteMany(');
    assert.ok(guard > -1, 'guard present');
    assert.ok(firstDelete > guard, 'every deleteMany comes after the guard');
  });

  test('the CLI checks the database name before connecting, and again after', () => {
    assert.match(src, /const dbName = databaseNameFromUri\(config\.mongoUri\);\s*if \(dbName !== SEED_DATABASE\)/);
    assert.match(src, /mongoose\.connection\.name !== SEED_DATABASE/);
  });
});

describe('the restore script never targets the live database', () => {
  const src = fs.readFileSync(path.join(serverDir, 'scripts/db-restore.mjs'), 'utf8');
  test('it reads RESTORE_MONGO_URI only, never MONGO_URI for the target', () => {
    assert.match(src, /process\.env\.RESTORE_MONGO_URI/);
    assert.doesNotMatch(src, /createConnection\(process\.env\.MONGO_URI/);
  });

  test('--force-drop is refused for any database that is not throwaway', () => {
    assert.match(src, /flag\('--force-drop'\) && !throwaway/);
  });

  test('checksums are verified before the first connection or write', () => {
    const checksum = src.indexOf('createHash(\'sha256\')');
    const connect = src.indexOf('mongoose.createConnection(uri');
    assert.ok(checksum > -1 && connect > checksum, 'checksum check comes before connecting');
  });
});

describe('outbox retention never deletes unfinished jobs', () => {
  const src = fs.readFileSync(path.join(serverDir, 'src/services/emailOutbox.js'), 'utf8');
  test('the retention filter only matches sent and failed', () => {
    assert.match(src, /status: \{ \$in: \['sent', 'failed'\] \}/);
    assert.doesNotMatch(src, /deleteMany\(\{\s*status: \{ \$in: \[[^\]]*'pending'/);
    assert.doesNotMatch(src, /deleteMany\(\{\s*status: \{ \$in: \[[^\]]*'processing'/);
  });
});
