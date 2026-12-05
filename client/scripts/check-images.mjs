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
  const { productFallbackSrc } = await load('client/src/utils/productFallback.ts');
  for (const p of catalog.PRODUCTS) {
    const fallback = productFallbackSrc(catalog.slugOf(p.name));
    if (!fallback) throw new Error(`No fallback path can be built for product "${p.name}" (slug "${catalog.slugOf(p.name)}")`);
    add(fallback, `client/src/utils/productFallback.ts (fallback for "${p.name}")`);
  }
  return refs;
}

/**
 * Every product must have exactly one fallback image: present, a real WebP file, and nothing in the folder
 * that belongs to no product. Returns a list of problems (empty when all is well).
 */
export async function checkFallbacks(root = REPO_ROOT) {
  const catalog = await import(pathToFileURL(join(root, 'server/src/seed/catalog.js')).href);
  const { productFallbackSrc } = await import(pathToFileURL(join(root, 'client/src/utils/productFallback.ts')).href);
  const dir = join(root, 'client/public/images/products/fallback');
  const problems = [];
  const expected = new Set();
  for (const p of catalog.PRODUCTS) {
    const slug = catalog.slugOf(p.name);
    const file = `${slug}.webp`;
    if (expected.has(file)) problems.push(`Two products share the fallback "${file}"`);
    expected.add(file);
    if (productFallbackSrc(slug) !== `/images/products/fallback/${file}`) problems.push(`Fallback path for "${p.name}" is not /images/products/fallback/${file}`);
    const path = join(dir, file);
    if (!existsSync(path)) { problems.push(`Missing fallback for "${p.name}": ${file}`); continue; }
    const bytes = readFileSync(path);
    const isWebp = bytes.length > 1024 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!isWebp) problems.push(`Fallback for "${p.name}" (${file}) is not a valid WebP file`);
  }
  const present = existsSync(dir) ? readdirSync(dir) : [];
  for (const name of present) if (!expected.has(name)) problems.push(`Fallback "${name}" belongs to no product`);
  return { expected: expected.size, problems };
}

/**
 * Every entry of VERIFIED_PHOTOS (client/src/utils/productImage.ts) must be backed by: a catalogue slug, the exact path
 * /images/products/demo/<slug>.webp (the only product path the server's LOCAL_IMAGE validator accepts), a real WebP file,
 * and a source + licence record in server/src/seed/demoImages.json. Returns { count, problems }.
 */
export async function checkVerifiedPhotos(root = REPO_ROOT, photos = undefined) {
  const { loadTsx } = await import('../tests/helpers/loadTsx.mjs');
  const { VERIFIED_PHOTOS } = loadTsx('utils/productImage.ts');
  const catalog = await import(pathToFileURL(join(root, 'server/src/seed/catalog.js')).href);
  const slugs = new Set(catalog.PRODUCTS.map((p) => catalog.slugOf(p.name)));
  const ledger = JSON.parse(readFileSync(join(root, 'server/src/seed/demoImages.json'), 'utf8')).records ?? [];
  const problems = [];
  const entries = Object.entries(photos ?? VERIFIED_PHOTOS);
  for (const [slug, path] of entries) {
    if (!slugs.has(slug)) problems.push(`Verified photo for "${slug}": no such product in the catalogue`);
    if (path !== `/images/products/demo/${slug}.webp`) problems.push(`Verified photo for "${slug}" must be /images/products/demo/${slug}.webp, not ${path}`);
    const file = join(root, 'client/public', path);
    if (!existsSync(file)) problems.push(`Verified photo for "${slug}": file ${path} does not exist`);
    else {
      const bytes = readFileSync(file);
      if (!(bytes.length > 1024 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')) problems.push(`Verified photo for "${slug}" is not a valid WebP file`);
    }
    const record = ledger.find((r) => r.file === path);
    if (!record) problems.push(`Verified photo for "${slug}": no licence record for ${path} in server/src/seed/demoImages.json`);
    else for (const field of ['sourcePage', 'licence', 'artist']) if (!String(record[field] ?? '').trim()) problems.push(`Licence record for ${path} has no "${field}"`);
  }
  return { count: entries.length, problems };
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
  const fallbacks = await checkFallbacks();
  for (const problem of fallbacks.problems) console.error(`FALLBACK ${problem}`);
  const verified = await checkVerifiedPhotos();
  for (const problem of verified.problems) console.error(`VERIFIED ${problem}`);
  const bad = missing.length + fallbacks.problems.length + verified.problems.length;
  console.log(bad
    ? `\n${missing.length} of ${checked} local images are missing from client/public, ${fallbacks.problems.length} fallback problem(s), ${verified.problems.length} verified-photo problem(s).`
    : `All ${checked} local image references exist in client/public, all ${fallbacks.expected} product fallbacks are valid, ${verified.count} verified photo(s) fully documented.`);
  return bad ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    console.error(`Image check could not run: ${err.message}\nBoth client/ and server/ (with its dependencies installed) are needed.`);
    process.exitCode = 1;
  });
}
