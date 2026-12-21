// Runs the whole server test suite against a TEMPORARY single-node replica set (needed by the transaction tests).
// Starts its own mongod on a separate port with its own data folder, initiates rs0, runs the tests, then stops that mongod and
// deletes its folder. It never touches the developer's MongoDB service, and it refuses to run if the port is already in use.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const MONGOD = process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';
const PORT = Number(process.env.REPLICA_TEST_PORT || 27018);
const dbpath = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-rs-'));

const portFree = () => new Promise((resolve) => {
  const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true))).listen(PORT, '127.0.0.1');
});
if (!(await portFree())) { console.error(`port ${PORT} is already in use; set REPLICA_TEST_PORT`); process.exit(2); }
if (!fs.existsSync(MONGOD)) { console.error(`mongod not found at ${MONGOD}; set MONGOD_PATH`); process.exit(2); }

const mongod = spawn(MONGOD, ['--replSet', 'rs0', '--port', String(PORT), '--bind_ip', '127.0.0.1', '--dbpath', dbpath, '--quiet'], { stdio: 'ignore', windowsHide: true });
const stop = () => { try { mongod.kill(); } catch { /* already stopped */ } };
process.on('exit', stop);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ready = false;
for (let i = 0; i < 60 && !ready; i++) {
  await sleep(500);
  try {
    const c = await mongoose.createConnection(`mongodb://127.0.0.1:${PORT}/?directConnection=true`, { serverSelectionTimeoutMS: 1000 }).asPromise();
    try { await c.db.admin().command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${PORT}` }] } }); } catch (e) { if (!/already initialized/i.test(e.message)) throw e; }
    for (let j = 0; j < 40 && !ready; j++) {
      const hello = await c.db.admin().command({ hello: 1 });
      if (hello.isWritablePrimary) ready = true; else await sleep(500);
    }
    await c.close();
  } catch { /* mongod still starting */ }
}
if (!ready) { stop(); console.error('replica set did not become primary'); process.exit(1); }

const env = { ...process.env, MONGO_TEST_URI: `mongodb://127.0.0.1:${PORT}/vortex_test?replicaSet=rs0` };
// Each test FILE runs in its own process. Node's default is about one per CPU core, which on a machine with little free memory exhausts
// it (the previous run died that way). A small fixed number keeps memory use bounded; override with REPLICA_TEST_CONCURRENCY if needed.
const CONCURRENCY = Math.max(1, Math.min(16, Number(process.env.REPLICA_TEST_CONCURRENCY) || 3));
const code = await new Promise((resolve) => {
  const t = spawn(process.execPath, ['--import', './tests/setup/hermetic.mjs', '--test', `--test-concurrency=${CONCURRENCY}`, '--test-reporter=tap', 'tests/**/*.test.mjs'], { cwd: serverDir, env, stdio: 'inherit' });
  t.on('exit', (c) => resolve(c ?? 1));
});
stop();
await sleep(1500);
try { fs.rmSync(dbpath, { recursive: true, force: true }); } catch { /* files still locked; left in temp */ }
process.exit(code);
