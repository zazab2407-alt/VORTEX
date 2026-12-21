// Regression tests for tests/setup/hermetic.mjs: a database URI inherited from the developer's shell must never reach test execution.
// Pure: child processes run only the preload and print their environment. No connection is opened.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNREACHABLE = 'mongodb://127.0.0.1:1/unused';
const HOSTILE = {
  MONGO_URI: 'mongodb://127.0.0.1:27017/vortex',
  BACKUP_MONGO_URI: 'mongodb://127.0.0.1:27017/vortex',
  RESTORE_MONGO_URI: 'mongodb://127.0.0.1:27017/vortex_playground',
  MONGO_TEST_URI: 'mongodb://127.0.0.1:27019/vortex_test',
};

/** Runs `code` in a child that has the hermetic preload, with the given inherited environment. Returns the child's env snapshot. */
const childEnv = (inherited, code = 'console.log(JSON.stringify(process.env))') => {
  const clean = { ...process.env };
  for (const k of ['MONGO_URI', 'BACKUP_MONGO_URI', 'RESTORE_MONGO_URI', 'MONGO_TEST_URI', 'PLAYGROUND_TEST_URI']) delete clean[k];
  const r = spawnSync(process.execPath, ['--import', './tests/setup/hermetic.mjs', '-e', code], {
    cwd: serverDir, encoding: 'utf8', timeout: 60000, env: { ...clean, ...inherited },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

describe('hermetic preload: inherited database URIs cannot reach test execution', () => {
  test('an inherited MONGO_URI pointing at the live or playground database is replaced by the unreachable address', () => {
    const env = JSON.parse(childEnv(HOSTILE));
    assert.equal(env.MONGO_URI, UNREACHABLE);
    assert.doesNotMatch(env.MONGO_URI, /\/vortex(_playground)?($|\?)/);
  });

  test('inherited BACKUP_MONGO_URI and RESTORE_MONGO_URI are removed', () => {
    const env = JSON.parse(childEnv(HOSTILE));
    assert.equal('BACKUP_MONGO_URI' in env, false);
    assert.equal('RESTORE_MONGO_URI' in env, false);
  });

  test('MONGO_TEST_URI is preserved, so the replica runner and testUri() keep working', () => {
    const env = JSON.parse(childEnv(HOSTILE));
    assert.equal(env.MONGO_TEST_URI, HOSTILE.MONGO_TEST_URI);
    assert.equal(env.VORTEX_SKIP_DOTENV, '1');
  });

  test('a test still reaches only an isolated vortex_test_<name> database through testUri()', () => {
    const out = childEnv(HOSTILE, "import('./tests/helpers.mjs').then((m) => console.log(JSON.stringify({ uri: m.testUri('hermeticcheck') })))");
    assert.equal(JSON.parse(out).uri, 'mongodb://127.0.0.1:27019/vortex_test_hermeticcheck');
  });

  test('without MONGO_TEST_URI, testUri() yields no database (database tests skip)', () => {
    const env = { ...HOSTILE }; delete env.MONGO_TEST_URI;
    const out = childEnv(env, "import('./tests/helpers.mjs').then((m) => console.log(JSON.stringify({ uri: m.testUri('hermeticcheck') })))");
    assert.equal(JSON.parse(out).uri, null);
  });

  test('a base database other than vortex_test is still refused by testUri(), even when inherited', () => {
    const env = { ...HOSTILE, MONGO_TEST_URI: 'mongodb://127.0.0.1:27019/vortex_playground' };
    const r = spawnSync(process.execPath, ['--import', './tests/setup/hermetic.mjs', '-e', "import('./tests/helpers.mjs').then((m) => m.testUri('x'))"], {
      cwd: serverDir, encoding: 'utf8', timeout: 60000, env: { ...process.env, ...env },
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /must name the database "vortex_test"/);
  });
});

/** Every test file that assigns process.env.MONGO_URI must assign either the testUri() result or the unreachable placeholder. */
const ALLOWED_RHS = [
  /^uri\s*\|\|\s*'mongodb:\/\/127\.0\.0\.1:1\/unused'$/,  // uri || unreachable placeholder (setupApi-style files)
  /^uri$/,                                                 // the value testUri() produced (tests/helpers.mjs)
  /^'mongodb:\/\/127\.0\.0\.1:1\/unused'$/,                // a fixed unreachable placeholder
  /^'mongodb:\/\/127\.0\.0\.1:1\/[a-z_]+'$/,               // a fixed unreachable placeholder with a name (nothing listens on port 1)
];

describe('database tests: every MONGO_URI assignment is guarded or unreachable', () => {
  test('no test file assigns MONGO_URI from anything other than testUri() or an unreachable placeholder', () => {
    const dir = path.join(serverDir, 'tests');
    const offenders = [];
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.mjs'))) {
      const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
      lines.forEach((line, i) => {
        const m = /process\.env\.MONGO_URI\s*(?:\?\?=|=(?!=))\s*(.+)$/.exec(line.trim());
        if (!m) return;
        // The statement ends at the first semicolon; anything after it is a comment. (Cutting at "//" would also cut "mongodb://".)
        const expression = m[1].split(';')[0].trim();
        if (!ALLOWED_RHS.some((re) => re.test(expression))) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    assert.deepEqual(offenders, [], 'these assignments could bring a non-test database into the test process');
  });
});
