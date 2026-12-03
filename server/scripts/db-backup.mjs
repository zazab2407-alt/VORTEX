#!/usr/bin/env node
/**
 * VORTEX database backup. READ-ONLY: it only reads from the source database and only writes new files.
 *
 *   cd server
 *   $env:BACKUP_MONGO_URI = "<connection string of the database to back up>"   # or MONGO_URI from server/.env
 *   $env:BACKUP_ENCRYPTION_KEY = "<64 hex characters>"                         # strongly recommended, see docs
 *   node scripts/db-backup.mjs [--out <folder>]
 *
 * The connection string is read ONLY from the environment (never from arguments, so it is not left in shell history or in the
 * process list) and is never printed. Output: <out>/<database>-<UTC timestamp>/ containing one gzip-compressed NDJSON file per
 * collection (MongoDB Extended JSON, so ObjectIds and Dates survive exactly), the index definitions, and manifest.json with a
 * SHA-256 checksum and document count per collection. An existing backup folder is never overwritten or deleted.
 *
 * A backup contains customer personal data (names, emails, phones, addresses, orders) and password hashes. Treat it as sensitive:
 * encrypt it (BACKUP_ENCRYPTION_KEY), store it outside the web root and outside Git, and restrict who can read it.
 * It does NOT contain .env, JWT_SECRET, SMTP or Cloudinary credentials. Uploaded product images live on disk (UPLOADS_DIR), not in
 * MongoDB, so back up that folder separately.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { describeError } from '../src/utils/describeError.js';

const { EJSON } = mongoose.mongo.BSON;
if (process.env.VORTEX_SKIP_DOTENV !== '1') dotenv.config(); // fills in MONGO_URI from server/.env when it is not already set; nothing is printed
const CONNECT_TIMEOUT_MS = Number(process.env.BACKUP_CONNECT_TIMEOUT_MS) > 0 ? Number(process.env.BACKUP_CONNECT_TIMEOUT_MS) : 8000;

const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const fail = (msg) => { console.error(`[backup] ${msg}`); process.exit(1); };

const parseKey = (hex) => {
  if (!hex) return null;
  if (!/^[0-9a-f]{64}$/i.test(hex)) fail('BACKUP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  return Buffer.from(hex, 'hex');
};

/** AES-256-GCM: output = 12-byte IV + ciphertext + 16-byte authentication tag. Any change to the file is detected on restore. */
function encryptStream(key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let started = false;
  return new Transform({
    transform(chunk, _enc, cb) { const out = cipher.update(chunk); cb(null, started ? out : (started = true, Buffer.concat([iv, out]))); },
    flush(cb) { const last = cipher.final(); cb(null, Buffer.concat([started ? Buffer.alloc(0) : iv, last, cipher.getAuthTag()])); },
  });
}

function hashStream() {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const t = new Transform({ transform(chunk, _e, cb) { hash.update(chunk); bytes += chunk.length; cb(null, chunk); } });
  t.result = () => ({ sha256: hash.digest('hex'), bytes });
  return t;
}

async function main() {
  const uri = process.env.BACKUP_MONGO_URI || process.env.MONGO_URI;
  if (!uri) fail('Set BACKUP_MONGO_URI (or MONGO_URI) in the environment.');
  const key = parseKey(process.env.BACKUP_ENCRYPTION_KEY);
  if (!key) console.warn('[backup] WARNING: BACKUP_ENCRYPTION_KEY is not set, so this backup is NOT encrypted. It contains customer data and password hashes.');

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS }).asPromise();
  try {
    const dbName = conn.name;
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const outRoot = path.resolve(arg('--out') || path.join(process.cwd(), 'backups'));
    const dir = path.join(outRoot, `${dbName}-${stamp}`);
    fs.mkdirSync(outRoot, { recursive: true });
    fs.mkdirSync(dir); // throws if it already exists: an existing backup is never overwritten
    console.log(`[backup] database "${dbName}" -> ${dir} (${key ? 'encrypted' : 'NOT encrypted'})`);

    const collections = [];
    const infos = (await conn.db.listCollections({}, { nameOnly: false }).toArray()).filter((c) => c.type === 'collection' && !c.name.startsWith('system.'));
    for (const info of infos) {
      const coll = conn.db.collection(info.name);
      const file = `${info.name}.ndjson.gz${key ? '.enc' : ''}`;
      const hasher = hashStream();
      let count = 0;
      async function* lines() { for await (const doc of coll.find({}, { sort: { _id: 1 } })) { count += 1; yield `${EJSON.stringify(doc, { relaxed: false })}\n`; } }
      const stages = [Readable.from(lines()), zlib.createGzip(), ...(key ? [encryptStream(key)] : []), hasher, fs.createWriteStream(path.join(dir, file), { flags: 'wx' })];
      await pipeline(...stages);
      const { sha256, bytes } = hasher.result();
      const indexes = (await coll.indexes()).map(({ v, ns, ...spec }) => spec);
      collections.push({ name: info.name, count, file, bytes, sha256, indexes });
      console.log(`[backup]   ${info.name}: ${count} documents`);
    }
    const manifest = { format: 1, tool: 'vortex-db-backup', database: dbName, createdAt: new Date().toISOString(), encrypted: Boolean(key), collections };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
    console.log(`[backup] done: ${collections.length} collections, ${collections.reduce((s, c) => s + c.count, 0)} documents. Folder: ${dir}`);
  } finally {
    await conn.close();
  }
}

main().catch((e) => {
  // The real cause is printed (name, code, message and the errors that caused it) with every connection string, password and key redacted.
  console.error(`[backup] failed: ${describeError(e, [process.env.BACKUP_MONGO_URI, process.env.MONGO_URI, process.env.BACKUP_ENCRYPTION_KEY])}`);
  process.exit(1);
});
