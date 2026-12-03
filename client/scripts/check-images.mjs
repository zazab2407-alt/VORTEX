// Checks that every local image the app refers to really exists in client/public.   npm run check:images
//
// References are collected from two places:
//   1. Quoted "/images/..." paths written in client/src, client/index.html and server/src.
//   2. Paths that are built by code (gallery, category images, demo product photos): the modules that build them are
//      imported and their values are read.
// External URLs, /uploads/ (files added through the admin, not part of the repository) and paths that are only known
// at runtime (template strings with ${...}) are not checked. The comparison is case sensitive, because the production
// host may be case sensitive even when this computer is not.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCANNED = ['client/src', 'client/index.html', 'server/src'];
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|css|html)$/i;
// A complete path between quotes, or inside url(...). A template string containing ${...} does not match.
const LITERAL = /(?:["'`]|url\()(\/images\/[A-Za-z0-9_\-./]+\.(?:webp|png|jpe?g|gif|svg|avif))(?=["'`)?#])/gi;

function sourceFiles(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return SOURCE_FILE.test(path) ? [path] : [];
  return readdirSync(path).flatMap((name) => (name === 'node_modules' || name.startsWith('.') ? [] : sourceFiles(join(path, name))));
}

/** Literal references: [{ path: '/images/...', source: 'client/src/x.ts:4' }] */
export function literalReferences(root) {
  return SCANNED.flatMap((entry) => sourceFiles(join(root, entry))).flatMap((file) => {
    const name = relative(root, file).replaceAll('\\', '/');
    return readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
      [...line.matchAll(LITERAL)].map((m) => ({ path: m[1], source: `${name}:${i + 1}` })));
  });
}

/** Paths that code builds. Throws when a module cannot be loaded, so a broken module never looks like "all good". */
export async function generatedReferences(root) {
  const load = (p) => import(pathToFileURL(join(root, p)).href);
  const refs = [];
  const add = (value, source) => {
    for (const path of [value].flat()) if (typeof path === 'string' && path.startsWith('/images/')) refs.push({ path, source });
  };
  const site = await load('client/src/data/images.ts');
  for (const [name, value] of Object.entries(site)) add(value, `client/src/data/images.ts (${name})`);
  const catalog = await load('server/src/seed/catalog.js');
  for (const c of catalog.CATEGORIES) add(c.image, `server/src/seed/catalog.js (category "${c.name}")`);
  for (const p of catalog.PRODUCTS) add(catalog.productImages(p), `server/src/seed/catalog.js (product "${p.name}")`);
  return refs;
}

function existsExactCase(publicDir, path) {
  let dir = publicDir;
  for (const segment of path.split('/').filter(Boolean)) {
    if (segment === '..' || !existsSync(dir) || !statSync(dir).isDirectory() || !readdirSync(dir).includes(segment)) return false;
    dir = join(dir, segment);
  }
  return statSync(dir).isFile();
}

/** References whose file is missing, one entry per path with every place that uses it. */
export function findMissing(publicDir, references) {
  const byPath = new Map();
  for (const { path, source } of references) {
    if (!byPath.has(path)) byPath.set(path, new Set());
    byPath.get(path).add(source);
  }
  const missing = [...byPath].filter(([path]) => !existsExactCase(publicDir, path)).map(([path, sources]) => ({ path, sources: [...sources] }));
  return { checked: byPath.size, missing };
}

export async function checkImages(root = REPO_ROOT) {
  const references = [...literalReferences(root), ...(await generatedReferences(root))];
  return findMissing(join(root, 'client/public'), references);
}

async function main() {
  const { checked, missing } = await checkImages();
  if (!checked) {
    console.error('No local image references were found, so nothing was verified. Check the scanned folders in this script.');
    return 1;
  }
  for (const { path, sources } of missing) console.error(`MISSING  ${path}\n         used by: ${sources.join(', ')}`);
  console.log(missing.length
    ? `\n${missing.length} of ${checked} local images are missing from client/public.`
    : `All ${checked} local image references exist in client/public.`);
  return missing.length ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    console.error(`Image check could not run: ${err.message}\nBoth client/ and server/ (with its dependencies installed) are needed.`);
    process.exitCode = 1;
  });
}
