// Preloaded into EVERY test process (node --import). Makes the suite independent of the machine it runs on:
//  - server/.env is never read (see VORTEX_SKIP_DOTENV in src/config/env.js);
//  - mail, contact and limiter settings that may exist in the developer's shell are removed, so every test starts from the
//    documented defaults. A test that needs one of them sets it itself.
process.env.VORTEX_SKIP_DOTENV = '1';
for (const k of ['NODE_ENV', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'CONTACT_TO', 'API_RATE_LIMIT', 'TRUST_PROXY']) delete process.env[k];

// Database URIs inherited from the developer's shell never reach a test or a test process. A database test derives its own isolated
// database through testUri() in tests/helpers.mjs, which reads MONGO_TEST_URI and only ever yields vortex_test_<name>. Everything else is
// neutralised here: the backup and restore URIs are removed, and MONGO_URI (which env.js requires) is pointed at an address that nothing
// listens on, so a test that forgets to set its own database fails to connect instead of reaching a real one. MONGO_TEST_URI is kept on
// purpose: scripts/test-with-replica.mjs sets it, and testUri() refuses any database name other than vortex_test.
const UNREACHABLE_MONGO_URI = 'mongodb://127.0.0.1:1/unused';
delete process.env.BACKUP_MONGO_URI;
delete process.env.RESTORE_MONGO_URI;
process.env.MONGO_URI = UNREACHABLE_MONGO_URI;
// Uploads (admin photos AND the order-picture copies made at checkout) never go to a real folder from a test. Whatever UPLOADS_DIR or
// CATALOG_IMAGES_DIR the developer's shell has is ignored; each test process gets its own temporary uploads folder, removed when it exits.
// A test that needs a specific folder sets UPLOADS_DIR itself before the app loads (as the upload and order-picture tests do).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
delete process.env.CATALOG_IMAGES_DIR;
delete process.env.UPLOADS_DIR;
const testUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-test-uploads-'));
process.env.UPLOADS_DIR = testUploads;
process.on('exit', () => { try { fs.rmSync(testUploads, { recursive: true, force: true }); } catch { /* left in the temp folder */ } });