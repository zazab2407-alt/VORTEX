#!/usr/bin/env node
/**
 * Checks that every uploaded picture the database refers to is on disk. READ-ONLY: it reads documents and file information and changes nothing.
 * Run it after a restore, or after moving the uploads folder (a database backup does not contain the pictures, see db-backup.mjs).
 *
 *   cd server
 *   $env:CHECK_MONGO_URI = "<connection string of the database to check>"     # or MONGO_URI from server/.env
 *   node scripts/check-upload-references.mjs [--uploads <folder>]               # default: UPLOADS_DIR, else server/uploads
 *
 * The connection string is read only from the environment and is never printed. Exit code 0: every picture is there. 1: some are missing. 2: it
 * could not run.
 */
import path from 'node:path';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { findMissingUploads } from '../src/services/uploadReferences.js';
import { describeError } from '../src/utils/describeError.js';

if (process.env.VORTEX_SKIP_DOTENV !== '1') dotenv.config();
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const uri = process.env.CHECK_MONGO_URI || process.env.MONGO_URI;
if (!uri) { console.error('[uploads] Set CHECK_MONGO_URI (or MONGO_URI) in the environment.'); process.exit(2); }
const uploadsDir = path.resolve(arg('--uploads') || process.env.UPLOADS_DIR || path.join(process.cwd(), 'uploads'));

let conn;
try {
  conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  const { referenced, missing } = await findMissingUploads(conn.db, uploadsDir);
  console.log(`[uploads] database "${conn.name}": ${referenced} uploaded picture(s) referenced, folder ${uploadsDir}`);
  if (!missing.length) { console.log('[uploads] every referenced picture is present.'); process.exitCode = 0; }
  else {
    console.error(`[uploads] ${missing.length} referenced picture(s) are MISSING from the folder:`);
    for (const m of missing.slice(0, 50)) console.error(`  ${m.url}  used by ${m.usedBy.join(', ')}${m.usedByCount > m.usedBy.length ? ` and ${m.usedByCount - m.usedBy.length} more` : ''}`);
    if (missing.length > 50) console.error(`  ... and ${missing.length - 50} more`);
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`[uploads] failed: ${describeError(e, [process.env.CHECK_MONGO_URI, process.env.MONGO_URI])}`);
  process.exitCode = 2;
} finally {
  await conn?.close();
}
