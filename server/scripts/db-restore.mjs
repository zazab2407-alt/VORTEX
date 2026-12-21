#!/usr/bin/env node
/**
 * VORTEX database restore. NON-DESTRUCTIVE BY DESIGN: it never deletes, replaces or overwrites existing data.
 *
 *   cd server
 *   $env:RESTORE_MONGO_URI = "<connection string of the EMPTY target database>"
 *   $env:BACKUP_ENCRYPTION_KEY = "<the key used for the backup>"      # only if the backup is encrypted
 *   node scripts/db-restore.mjs --from <backup folder> --allow-new-database
 *
 * Rules enforced before anything is written:
 *   1. The protected databases "vortex" and "vortex_playground" (any letter case, also percent-encoded) are NEVER accepted, with or
 *      without --allow-new-database or --force-drop. The name is checked before the backup is read or any connection is made.
 *      Otherwise the target must be a throwaway database (vortex_test_*) OR you must pass --allow-new-database. Either way EVERY
 *      existing collection in the target database is checked (not only the ones named in the backup's manifest), and the restore
 *      stops if any of them holds documents.
 *   2. There is no overwrite mode, except --force-drop, which is accepted ONLY for vortex_test_* databases and then drops whichever
 *      existing collections hold data before restoring.
 *   3. Every file is checked against the SHA-256 in manifest.json (and, when encrypted, the AES-GCM tag) before the first write,
 *      so a damaged or tampered backup is rejected up front.
 *   4. After restoring, the document count of every collection is compared with the manifest; any difference exits non-zero.
 *
 * Disaster recovery therefore means: restore into a NEW empty database, check the result, then point MONGO_URI at it.
 * The old database is never touched by this script. The connection string comes from the environment only and is never printed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { databaseNameFromUri, isProtectedDatabase, isTestDatabase } from '../src/seed/databaseGuard.js';
import { describeError } from '../src/utils/describeError.js';

const { EJSON } = mongoose.mongo.BSON;
if (process.env.VORTEX_SKIP_DOTENV !== '1') dotenv.config();
const CONNECT_TIMEOUT_MS = Number(process.env.BACKUP_CONNECT_TIMEOUT_MS) > 0 ? Number(process.env.BACKUP_CONNECT_TIMEOUT_MS) : 8000;

const flag = (name) => process.argv.includes(name);
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const fail = (msg) => { console.error(`[restore] ${msg}`); process.exit(1); };
const BATCH = 500;

function decode(buf, manifest, key) {
  let data = buf;
  if (manifest.encrypted) {
    if (!key) fail('This backup is encrypted. Set BACKUP_ENCRYPTION_KEY to the key that was used to create it.');
    if (buf.length < 28) fail('An encrypted backup file is too short: the backup is damaged.');
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
      decipher.setAuthTag(buf.subarray(buf.length - 16));
      data = Buffer.concat([decipher.update(buf.subarray(12, buf.length - 16)), decipher.final()]);
    } catch { fail('Decryption failed: wrong BACKUP_ENCRYPTION_KEY, or the backup was modified.'); }
  }
  return zlib.gunzipSync(data).toString('utf8');
}

async function main() {
  const uri = process.env.RESTORE_MONGO_URI;
  const from = arg('--from');
  if (!uri) fail('Set RESTORE_MONGO_URI (the target database) in the environment. MONGO_URI is deliberately NOT used, so a restore can never hit the live database by accident.');
  if (!from) fail('Pass --from <backup folder>.');

  const dbName = databaseNameFromUri(uri);
  if (!dbName) fail('RESTORE_MONGO_URI must name a database, for example mongodb://host:27017/vortex_restored');
  // Checked BEFORE the backup is read and BEFORE any connection: the live database and the playground are never restore targets,
  // with or without --allow-new-database or --force-drop.
  if (isProtectedDatabase(dbName)) fail(`"${dbName}" is a protected database and can never be a restore target, with or without --allow-new-database or --force-drop. Nothing was changed.`);
  const throwaway = isTestDatabase(dbName);
  if (!throwaway && !flag('--allow-new-database')) fail(`"${dbName}" is not a throwaway database. Restore into a NEW empty database named vortex_test_<name> or pass --allow-new-database (every collection in it must be empty).`);
  if (flag('--force-drop') && !throwaway) fail('--force-drop is only accepted for vortex_test_* databases.');

  const dir = path.resolve(from);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) fail('manifest.json not found in the backup folder.');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.format !== 1) fail(`Unsupported backup format: ${manifest.format}`);
  const keyHex = process.env.BACKUP_ENCRYPTION_KEY;
  if (keyHex && !/^[0-9a-f]{64}$/i.test(keyHex)) fail('BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters.');
  const key = keyHex ? Buffer.from(keyHex, 'hex') : null;

  // 3. verify everything BEFORE connecting or writing anything
  const decoded = new Map();
  for (const c of manifest.collections) {
    const file = path.join(dir, path.basename(c.file)); // basename: a manifest can never point outside the backup folder
    if (!fs.existsSync(file)) fail(`Backup file missing: ${c.file}`);
    const buf = fs.readFileSync(file);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== c.sha256) fail(`Checksum mismatch for ${c.file}: the backup is damaged or was modified.`);
    const text = decode(buf, manifest, key);
    const docs = text.split('\n').filter(Boolean);
    if (docs.length !== c.count) fail(`${c.file} holds ${docs.length} documents but the manifest says ${c.count}.`);
    decoded.set(c.name, docs);
  }
  console.log(`[restore] backup of "${manifest.database}" from ${manifest.createdAt} verified (${manifest.collections.length} collections, checksums OK).`);

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS }).asPromise();
  try {
    if (conn.name !== dbName) fail('Connected database name does not match the one in RESTORE_MONGO_URI.');
    // 1/2. EVERY collection already in the target is checked, not only the ones named in the manifest: data that is not part of
    // this backup must not end up mixed into a restored database either.
    const existing = (await conn.db.listCollections({}, { nameOnly: true }).toArray()).filter((c) => c.type !== 'view' && !c.name.startsWith('system.')).map((c) => c.name);
    for (const name of existing) {
      const n = await conn.db.collection(name).countDocuments({}, { limit: 1 });
      if (n === 0) continue;
      if (flag('--force-drop') && throwaway) await conn.db.collection(name).drop();
      else fail(`Target collection "${name}" already contains data. Nothing was changed. Restore into an empty database instead.`);
    }

    let total = 0;
    for (const c of manifest.collections) {
      const coll = conn.db.collection(c.name);
      const docs = decoded.get(c.name);
      for (let i = 0; i < docs.length; i += BATCH) await coll.insertMany(docs.slice(i, i + BATCH).map((l) => EJSON.parse(l, { relaxed: false })), { ordered: true });
      for (const spec of c.indexes ?? []) {
        if (spec.name === '_id_') continue;
        const { key: idxKey, ...options } = spec;
        await coll.createIndex(idxKey, options);
      }
      const restored = await coll.countDocuments();
      if (restored !== c.count) fail(`Count mismatch in "${c.name}": restored ${restored}, expected ${c.count}.`);
      total += restored;
      console.log(`[restore]   ${c.name}: ${restored} documents, ${(c.indexes ?? []).length} indexes`);
    }
    console.log(`[restore] done: ${total} documents restored into "${dbName}" and every count matches the manifest.`);
  } finally {
    await conn.close();
  }
}

main().catch((e) => {
  // The real cause is printed (name, code, message and the errors that caused it) with every connection string, password and key redacted.
  console.error(`[restore] failed: ${describeError(e, [process.env.RESTORE_MONGO_URI, process.env.MONGO_URI, process.env.BACKUP_ENCRYPTION_KEY])}`);
  process.exit(1);
});
