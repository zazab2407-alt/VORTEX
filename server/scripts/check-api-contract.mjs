// Integration check (read-only): every API path the storefront and admin clients call must exist as a route on the server.
// Builds each server route's full path from the real mounts (app.js: /api; routes/index.js: /auth, /admin, ...), then compares
// with the paths in client/src/services/*.ts (which are relative to /api). Prints mismatches. Writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const read = (p) => fs.readFileSync(p, 'utf8');

// 1. Client paths (relative to /api). ${...} parts become :id.
const clientPaths = new Set();
for (const f of fs.readdirSync(path.join(root, 'client/src/services')).filter((x) => x.endsWith('.ts'))) {
  for (const line of read(path.join(root, 'client/src/services', f)).split('\n')) {
    // Not endpoints: the base URL constant and string tests such as path.startsWith('/auth/').
    if (/startsWith\(|const BASE\s*=/.test(line)) continue;
    for (const m of line.matchAll(/[`'"](\/[a-z][a-z0-9/_${}.-]*)[`'"]/gi)) {
      clientPaths.add(m[1].replace(/\$\{[^}]*\}/g, ':id').replace(/\/+$/, '') || '/');
    }
  }
}

// 2. Server mounts: routes/index.js maps a URL prefix to a router variable; each variable is imported from a file.
const index = read(path.join(root, 'server/src/routes/index.js'));
const importFile = Object.fromEntries([...index.matchAll(/import\s+(\w+)\s+from\s+'\.\/([\w.]+)'/g)].map((m) => [m[1], m[2]]));
const mounts = [...index.matchAll(/router\.use\(\s*'(\/[a-z-]+)'\s*,\s*(\w+)\s*\)/g)].map((m) => ({ prefix: m[1], file: importFile[m[2]] }));

// 3. Server routes: full path = /api + mount prefix + route path.
const serverRoutes = [];
for (const { prefix, file } of mounts) {
  if (!file) continue;
  for (const m of read(path.join(root, 'server/src/routes', file)).matchAll(/router\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]*)['"`]/g)) {
    serverRoutes.push(`${prefix}${m[2] === '/' ? '' : m[2]}`.replace(/\/+$/, '') || prefix);
  }
}
const toRegex = (p) => new RegExp('^' + p.replace(/\//g, '\\/').replace(/:[a-zA-Z]+/g, '[^/]+') + '/?$');
const matches = (client) => serverRoutes.some((r) => toRegex(r).test(client) || toRegex(client).test(r));

const missing = [...clientPaths].sort().filter((p) => !matches(p));
console.log(`client API paths: ${clientPaths.size}; server routes (under /api): ${serverRoutes.length}; mounts: ${mounts.map((m) => m.prefix).join(' ')}`);
for (const m of missing) console.log(`NO SERVER ROUTE FOR: /api${m}`);
if (missing.length) process.exitCode = 1;
else console.log('every client API path has a matching server route');
