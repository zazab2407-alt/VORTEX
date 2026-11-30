// Backup and restore, end to end, on THROWAWAY databases only (vortex_test_backupsrc -> vortex_test_backupdst*).
// Needs MONGO_TEST_URI (a database named vortex_test). It can never touch "vortex": the helpers refuse any other name,
// and the restore script itself refuses non-throwaway targets unless --allow-new-database is given.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setupApi, testUri } from './helpers.mjs';
import { isResettableDatabase } from '../src/seed/databaseGuard.js';

const ctx = await setupApi('backupsrc');
const skip = !ctx && 'set MONGO_TEST_URI to run database tests';
const SERVER_DIR = path.resolve(import.meta.dirname, '..');
const KEY = crypto.randomBytes(32).toString('hex');

const run = (script, args, env) => {
  const clean = { ...process.env }; for (const k of ['BACKUP_MONGO_URI', 'RESTORE_MONGO_URI', 'BACKUP_ENCRYPTION_KEY']) delete clean[k];
  const r = spawnSync(process.execPath, [path.join('scripts', script), ...args], { cwd: SERVER_DIR, env: { ...clean, ...env }, encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const backup = (outDir, env) => run('db-backup.mjs', ['--out', outDir], { BACKUP_MONGO_URI: testUri('backupsrc'), ...env });
const latest = (outDir) => path.join(outDir, fs.readdirSync(outDir).sort().at(-1));

describe('Backup and restore (verified on throwaway databases)', { skip }, () => {
  let tmp; const touched = new Set(['backupsrc']);
  before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-backup-test-')); });
  after(async () => {
    if (!ctx) return;
    for (const n of touched) { // clean up: only databases whose name passes the throwaway rule can ever be dropped here
      const uri = testUri(n); const c = await ctx.mongoose.createConnection(uri).asPromise();
      if (isResettableDatabase(c.name)) await c.dropDatabase();
      await c.close();
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    await ctx.close();
  });

  const counts = async (uri) => {
    const c = await ctx.mongoose.createConnection(uri).asPromise();
    try {
      const out = {};
      for (const { name } of await c.db.listCollections({}, { nameOnly: true }).toArray()) out[name] = await c.db.collection(name).countDocuments();
      return out;
    } finally { await c.close(); }
  };
  const canonical = async (uri, name) => {
    const c = await ctx.mongoose.createConnection(uri).asPromise();
    try { const { EJSON } = ctx.mongoose.mongo.BSON; return (await c.db.collection(name).find({}).sort({ _id: 1 }).toArray()).map((d) => EJSON.stringify(d, { relaxed: false })).join('\n'); } finally { await c.close(); }
  };

  test('encrypted backup: succeeds, manifest matches the database, nothing readable or secret in the files', async () => {
    const outDir = path.join(tmp, 'enc'); const r = backup(outDir, { BACKUP_ENCRYPTION_KEY: KEY });
    assert.equal(r.code, 0, r.out);
    const dir = latest(outDir); const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.encrypted, true);
    const live = await counts(testUri('backupsrc'));
    assert.deepEqual(Object.fromEntries(manifest.collections.map((c) => [c.name, c.count])), live);
    assert.ok(live.users >= 3 && live.products > 0, 'seeded data was captured');
    for (const f of fs.readdirSync(dir)) {
      const bytes = fs.readFileSync(path.join(dir, f));
      for (const secret of ['alice@x.test', '$2a$', '$2b$', 'mongodb://', KEY, 'test-secret-test-secret']) assert.ok(!bytes.includes(Buffer.from(secret)), `${f} must not contain ${secret}`);
    }
    assert.doesNotMatch(r.out, /mongodb(\+srv)?:\/\//, 'the connection string is never printed');
  });

  test('restore into a NEW empty database: every collection identical (same ids, dates, hashes) and indexes recreated', async () => {
    const dir = latest(path.join(tmp, 'enc')); touched.add('backupdst');
    const r = run('db-restore.mjs', ['--from', dir], { RESTORE_MONGO_URI: testUri('backupdst'), BACKUP_ENCRYPTION_KEY: KEY });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /every count matches the manifest/);
    const [src, dst] = [await counts(testUri('backupsrc')), await counts(testUri('backupdst'))];
    assert.deepEqual(dst, src);
    for (const name of Object.keys(src)) assert.equal(await canonical(testUri('backupdst'), name), await canonical(testUri('backupsrc'), name), `${name} differs after restore`);
    const c = await ctx.mongoose.createConnection(testUri('backupdst')).asPromise();
    const idx = await c.db.collection('users').indexes(); await c.close();
    assert.ok(idx.some((i) => i.key.email === 1 && i.unique), 'the unique email index was recreated');
  });

  test('the restored database actually works: a user can log in with the original password', async () => {
    const c = await ctx.mongoose.createConnection(testUri('backupdst')).asPromise();
    const alice = await c.db.collection('users').findOne({ email: 'alice@x.test' }); await c.close();
    assert.ok(await (await import('bcryptjs')).default.compare('password-12345', alice.password));
  });

  test('a restore NEVER overwrites: a second restore into the now non-empty database is refused and changes nothing', async () => {
    const before = await counts(testUri('backupdst'));
    const r = run('db-restore.mjs', ['--from', latest(path.join(tmp, 'enc'))], { RESTORE_MONGO_URI: testUri('backupdst'), BACKUP_ENCRYPTION_KEY: KEY });
    assert.notEqual(r.code, 0); assert.match(r.out, /already contains data/);
    assert.deepEqual(await counts(testUri('backupdst')), before);
  });

  test('a restore into the live database name is refused BEFORE any connection is made', async () => {
    const dir = latest(path.join(tmp, 'enc'));
    const unreachable = 'mongodb://127.0.0.1:1/vortex'; // nothing listens on port 1: proves the refusal happens without connecting
    let r = run('db-restore.mjs', ['--from', dir], { RESTORE_MONGO_URI: unreachable, BACKUP_ENCRYPTION_KEY: KEY });
    assert.notEqual(r.code, 0); assert.match(r.out, /not a throwaway database/);
    r = run('db-restore.mjs', ['--from', dir, '--allow-new-database', '--force-drop'], { RESTORE_MONGO_URI: unreachable, BACKUP_ENCRYPTION_KEY: KEY });
    assert.notEqual(r.code, 0); assert.match(r.out, /--force-drop is only accepted/);
  });

  test('MONGO_URI is never used as a restore target (a missing RESTORE_MONGO_URI is an error, not a fallback)', () => {
    const r = run('db-restore.mjs', ['--from', latest(path.join(tmp, 'enc'))], { MONGO_URI: testUri('backupdst') });
    assert.notEqual(r.code, 0); assert.match(r.out, /RESTORE_MONGO_URI/);
  });

  test('wrong encryption key and missing key are rejected up front', () => {
    const dir = latest(path.join(tmp, 'enc'));
    let r = run('db-restore.mjs', ['--from', dir], { RESTORE_MONGO_URI: testUri('backupdst2'), BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') });
    assert.notEqual(r.code, 0); assert.match(r.out, /Decryption failed/);
    r = run('db-restore.mjs', ['--from', dir], { RESTORE_MONGO_URI: testUri('backupdst2') });
    assert.notEqual(r.code, 0); assert.match(r.out, /is encrypted/);
  });

  test('a modified backup file is detected by its checksum and nothing is restored', async () => {
    const dir = path.join(tmp, 'tampered'); fs.cpSync(latest(path.join(tmp, 'enc')), dir, { recursive: true });
    const victim = path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith('users.')));
    const bytes = fs.readFileSync(victim); bytes[Math.floor(bytes.length / 2)] ^= 0xff; fs.writeFileSync(victim, bytes);
    const r = run('db-restore.mjs', ['--from', dir], { RESTORE_MONGO_URI: testUri('backupdst2'), BACKUP_ENCRYPTION_KEY: KEY });
    assert.notEqual(r.code, 0); assert.match(r.out, /Checksum mismatch/);
    assert.deepEqual(await counts(testUri('backupdst2')), {}, 'target stayed empty');
  });

  test('unencrypted backup (with a clear warning) also round-trips', async () => {
    const outDir = path.join(tmp, 'plain'); const b = backup(outDir, {});
    assert.equal(b.code, 0, b.out); assert.match(b.out, /NOT encrypted/);
    touched.add('backupdst2');
    const r = run('db-restore.mjs', ['--from', latest(outDir)], { RESTORE_MONGO_URI: testUri('backupdst2') });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(await counts(testUri('backupdst2')), await counts(testUri('backupsrc')));
  });

  test('--force-drop works only on throwaway databases (and only drops the collections being restored)', async () => {
    const r = run('db-restore.mjs', ['--from', latest(path.join(tmp, 'plain')), '--force-drop'], { RESTORE_MONGO_URI: testUri('backupdst2') });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(await counts(testUri('backupdst2')), await counts(testUri('backupsrc')));
  });

  test('backup never overwrites: the output folder is created fresh (a pre-existing folder of the same name makes it fail)', () => {
    const outDir = path.join(tmp, 'collide'); fs.mkdirSync(outDir);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    fs.mkdirSync(path.join(outDir, `vortex_test_backupsrc-${stamp}`)); fs.writeFileSync(path.join(outDir, `vortex_test_backupsrc-${stamp}`, 'keep.txt'), 'precious');
    const r = backup(outDir, {}); // same second: either the same name collides (refused) or a new folder is made; the old file must survive either way
    assert.equal(fs.readFileSync(path.join(outDir, `vortex_test_backupsrc-${stamp}`, 'keep.txt'), 'utf8'), 'precious');
    assert.ok(r.code === 0 || /failed/.test(r.out));
  });
});
