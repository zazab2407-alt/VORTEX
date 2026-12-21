// Regression tests for scripts/sync-product-images.mjs. Every run points at 127.0.0.1:1 (nothing listens there). A refused run must
// fail on the NAME before any connection; the one accepted name may attempt a connection, which fails with a connection error and
// proves the guard let it through. Nothing here reaches a real database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONNECTION_ERROR = /ECONNREFUSED|Server selection timed out|MongoServerSelectionError|MongoNetworkError|ENOTFOUND/i;

const run = (args, mongoUri) => {
  const clean = { ...process.env };
  for (const k of ['MONGO_URI', 'BACKUP_MONGO_URI', 'RESTORE_MONGO_URI']) delete clean[k];
  const r = spawnSync(process.execPath, [path.join('scripts', 'sync-product-images.mjs'), ...args], {
    cwd: serverDir, encoding: 'utf8', timeout: 90000,
    env: { ...clean, VORTEX_SKIP_DOTENV: '1', NODE_ENV: 'development', MONGO_URI: mongoUri, JWT_SECRET: 'test-secret-test-secret-test-secret-123' },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const UNREACHABLE = 'mongodb://127.0.0.1:1';

describe('sync-product-images: dry run is unchanged and never connects', () => {
  for (const name of ['vortex', 'vortex_playground', 'vortex_test_sync']) {
    test(`dry run against ${name} prints the plan, exits 0 and makes no connection`, () => {
      const r = run([], `${UNREACHABLE}/${name}`);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /DRY RUN: \d+ product\(s\) have a new primary image file/);
      assert.match(r.out, /Nothing written\. Re-run with --apply after approval\./);
      assert.doesNotMatch(r.out, /ECONNREFUSED|Server selection timed out/);
    });
  }
});

describe('sync-product-images --apply: protected databases are refused before any connection', () => {
  for (const name of ['vortex', 'VORTEX', 'Vortex', 'vortex_playground', 'VORTEX_PLAYGROUND', 'vort%65x', 'vortex%20']) {
    test(`--apply against ${name} is refused, exits 1, and never connects`, () => {
      const r = run(['--apply'], `${UNREACHABLE}/${name}`);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /refusing to apply: .*protected database/);
      assert.match(r.out, /no connection was made/);
      assert.doesNotMatch(r.out, CONNECTION_ERROR, 'the refusal happened before any connection attempt');
      assert.doesNotMatch(r.out, /Updated \d+ product/);
    });
  }

  test('--apply against a database that is not vortex_test_<name> is refused', () => {
    for (const name of ['othershop', 'vortex_test', 'vortex_restored']) {
      const r = run(['--apply'], `${UNREACHABLE}/${name}`);
      assert.equal(r.code, 1, `${name}: ${r.out}`);
      assert.match(r.out, /is not a vortex_test_<name> database/);
      assert.doesNotMatch(r.out, CONNECTION_ERROR);
    }
  });

  test('the refusal never prints the connection string or its password', () => {
    const r = run(['--apply'], 'mongodb://sync_user:Sup3rSecretPw@127.0.0.1:1/vortex');
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, /Sup3rSecretPw|sync_user|mongodb:\/\//);
  });

  test('a valid vortex_test_<name> passes the guard: the only failure is the unreachable connection', () => {
    const r = run(['--apply'], `${UNREACHABLE}/vortex_test_syncguard`);
    assert.doesNotMatch(r.out, /refusing to apply/, 'the valid name was accepted by the guard');
    assert.match(r.out, CONNECTION_ERROR, 'the script went on to connect, and the unreachable address failed');
  });
});
