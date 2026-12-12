// Checks that every local image the app refers to really exists in client/public.   npm run check:images
//
// Prerequisites (it reads BOTH halves of the repository, so run it from a full checkout):
//   - Node.js 22.18 or newer (the version the client requires);
//   - server/ must be present with its dependencies installed (`npm install` in server/): the script imports the seed catalogue
//     (server/src/seed/catalog.js) to learn which product and category images exist;
//   - no database, network access or environment file is needed, and nothing is written.
// It makes no assumption about how many products or images there are: it checks whatever the code references today, and only
// fails when nothing at all could be found (which means the scanned folders are wrong). Exit code 0 = all good, 1 = problems.
//
// References are collected from two places:
//   1. Quoted "/images/..." paths written in client/src, client/index.html and server/src.
//   2. Paths that are built by code (gallery, category images, demo product photos, placeholders): the modules that build them
//      are imported and their values are read.
// External URLs, /uploads/ (files added through the admin, not part of the repository) and paths that are only known
// at runtime (template strings with ${...}) are not checked. The comparison is case sensitive, because the production
// host may be case sensitive even when this computer is not.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCANNED = ['client/src', 'client/index.html', 'server/src'];
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|css|html)$/i;
// A complete path between quotes, or inside url(...). A template string containing ${...} does not match.
const LITERAL = /(?:["'`]|url\()(\/images\/[A-Za-z0-9_\-./]+\.(?:webp|png|jpe?g|gif|svg|avif))(?=["'`)?#])/gi;
const FALLBACK_DIR = 'client/public/images/products/fallback';
const PLACEHOLDER_DIR = 'client/public/images/products/placeholders';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isWebpBytes = (bytes) => bytes.length > 1024 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';

/** Width and height of a WebP file (lossy, lossless or extended), read from its header. Returns null if it cannot be read. */
export function webpSize(bytes) {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null;
  const kind = bytes.toString('ascii', 12, 16);
  if (kind === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  return null;
}
/** Every branded placeholder card is drawn at this size (client/public/images/products/placeholders). */
export const PLACEHOLDER_SIZE = { width: 1000, height: 1250 };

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

/** The review ledger: server/src/seed/fallbackLedger.json. */
export function ledgerRecords(root = REPO_ROOT) {
  return JSON.parse(readFileSync(join(root, 'server/src/seed/fallbackLedger.json'), 'utf8')).records ?? [];
}

/**
 * The reviewed state of every product's real photo in the fallback folder. A record stores the file's hash from the day it was
 * reviewed. The status is:
 *   placeholder / approved / pending / blocked  - the file matches its reviewed hash; the record's status applies
 *   unreviewed                                   - the file is new or changed and nobody has reviewed it yet
 *   missing                                      - there is no real photo for this product (the placeholder is used)
 * Only "approved" real photos are ever shown. Everything else shows the product's placeholder.
 */
export function fallbackStatuses(root = REPO_ROOT) {
  const dir = join(root, FALLBACK_DIR);
  return Object.fromEntries(ledgerRecords(root).map((r) => {
    const file = join(dir, `${r.slug}.webp`);
    let status;
    if (!existsSync(file)) status = 'missing';
    else if (sha256(readFileSync(file)) !== r.sha256) status = 'unreviewed';
    else status = r.status;
    return [r.slug, { status, recordedStatus: r.status, file: `/images/products/fallback/${r.slug}.webp` }];
  }));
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
  // Every product's placeholder is always shown when its real photo is not approved, so every placeholder is a reference.
  for (const p of catalog.PRODUCTS) add(`/images/products/placeholders/${catalog.slugOf(p.name)}.webp`, `placeholder of "${p.name}"`);
  // Real photos that are approved (only these are shown from the fallback folder).
  for (const [slug, s] of Object.entries(fallbackStatuses(root))) {
    if (s.status === 'approved') add(s.file, `client/public/images/products/fallback (approved ${slug})`);
  }
  // Every approved photo of the registry (primary and extra) is a reference too, so a missing file is reported.
  const { loadTsx } = await import('../tests/helpers/loadTsx.mjs');
  const registry = loadTsx('utils/productImage.ts');
  for (const [slug, path] of Object.entries(registry.VERIFIED_PHOTOS)) add(path, `client/src/utils/productImage.ts (verified photo of "${slug}")`);
  for (const [slug, paths] of Object.entries(registry.VERIFIED_EXTRA_PHOTOS)) add(paths, `client/src/utils/productImage.ts (extra photo of "${slug}")`);
  return refs;
}

/**
 * The placeholder set and the real-photo folder.
 *  - Every product must have a placeholder: present, a real WebP file, its hash recorded in the ledger (placeholderSha256).
 *  - Every product must have a review record in the ledger.
 *  - An approved real photo must have a source and a licence recorded.
 *  - A real photo that is new or changed is reported in `needsReview`: it is not shown until it is reviewed, and it does not fail
 *    the build, because the storefront shows the placeholder meanwhile.
 *  - Files in either folder that belong to no product are problems. Numbered copies (<slug>2.webp) are allowed in the
 *    fallback folder as placeholders the owner keeps; they are never shown as a product's photo.
 * Returns { expected, problems, needsReview, placeholders, statuses }.
 */
export async function checkFallbacks(root = REPO_ROOT) {
  const catalog = await import(pathToFileURL(join(root, 'server/src/seed/catalog.js')).href);
  const records = new Map(ledgerRecords(root).map((r) => [r.slug, r]));
  const problems = [];
  const needsReview = [];
  const expected = new Set();
  const placeholderDir = join(root, PLACEHOLDER_DIR);
  const baseDir = join(root, FALLBACK_DIR);

  for (const p of catalog.PRODUCTS) {
    const slug = catalog.slugOf(p.name);
    const file = `${slug}.webp`;
    if (expected.has(file)) problems.push(`Two products share the fallback "${file}"`);
    expected.add(file);

    const record = records.get(slug);
    if (!record) problems.push(`No fallback review record for "${p.name}" in server/src/seed/fallbackLedger.json`);

    const placeholder = join(placeholderDir, file);
    if (!existsSync(placeholder)) problems.push(`Missing placeholder for "${p.name}": ${PLACEHOLDER_DIR}/${file}`);
    else {
      const bytes = readFileSync(placeholder);
      if (!isWebpBytes(bytes)) problems.push(`Placeholder for "${p.name}" is not a valid WebP file`);
      else {
        const size = webpSize(bytes);
        if (!size || size.width !== PLACEHOLDER_SIZE.width || size.height !== PLACEHOLDER_SIZE.height) problems.push(`Placeholder for "${p.name}" is ${size ? `${size.width}x${size.height}` : 'unreadable'}, not the ${PLACEHOLDER_SIZE.width}x${PLACEHOLDER_SIZE.height} branded card: a real photo may have been copied over it`);
        if (record?.placeholderSha256 && sha256(bytes) !== record.placeholderSha256) problems.push(`Placeholder for "${p.name}" differs from its recorded version: placeholders must not be changed`);
        const realPhoto = join(baseDir, file);
        if (record && record.status !== 'placeholder' && existsSync(realPhoto) && sha256(readFileSync(realPhoto)) === sha256(bytes)) problems.push(`Placeholder for "${p.name}" is byte-identical to its real photo: the real photo was copied over the placeholder`);
      }
    }

    const base = join(baseDir, file);
    if (existsSync(base)) {
      if (!isWebpBytes(readFileSync(base))) needsReview.push(`${slug} (real photo is not a valid WebP file; the placeholder is shown)`);
    }
  }

  for (const [slug, s] of Object.entries(fallbackStatuses(root))) {
    if (s.status === 'unreviewed') needsReview.push(`${slug} (new or changed real photo: check it, then record it in server/src/seed/fallbackLedger.json)`);
    if (s.status === 'approved') {
      const r = ledgerRecords(root).find((x) => x.slug === slug);
      for (const field of ['source', 'licence']) if (!String(r?.[field] ?? '').trim()) problems.push(`Approved photo of "${slug}" has no "${field}" in server/src/seed/fallbackLedger.json`);
    }
  }

  const slugs = new Set([...expected].map((f) => f.replace(/\.webp$/, '')));
  const placeholders = [];
  for (const name of existsSync(baseDir) ? readdirSync(baseDir) : []) {
    if (expected.has(name)) continue;
    const numbered = /^(.+?)\d+\.webp$/.exec(name);
    if (numbered && slugs.has(numbered[1])) placeholders.push(name);
    else problems.push(`Fallback "${name}" belongs to no product`);
  }
  for (const name of existsSync(placeholderDir) ? readdirSync(placeholderDir) : []) {
    if (!expected.has(name)) problems.push(`Placeholder "${name}" belongs to no product`);
  }
  return { expected: expected.size, problems, needsReview, placeholders, statuses: fallbackStatuses(root) };
}

const isWebpFile = (file) => existsSync(file) && isWebpBytes(readFileSync(file));

/** Checks one approved file: it exists, is a real WebP, and has a complete licence record in demoImages.json. */
function checkApprovedFile({ root, slug, path, ledger, problems }) {
  const file = join(root, 'client/public', path);
  if (!existsSync(file)) problems.push(`Verified photo for "${slug}": file ${path} does not exist`);
  else if (!isWebpFile(file)) problems.push(`Verified photo for "${slug}" is not a valid WebP file`);
  const record = ledger.find((r) => r.file === path);
  if (!record) problems.push(`Verified photo for "${slug}": no licence record for ${path} in server/src/seed/demoImages.json`);
  else for (const field of ['sourcePage', 'licence', 'artist']) if (!String(record[field] ?? '').trim()) problems.push(`Licence record for ${path} has no "${field}"`);
}

/**
 * Every approved photo must be backed by a catalogue slug, a real WebP file and a source + licence record in
 * server/src/seed/demoImages.json.
 *  - Primary photos (VERIFIED_PHOTOS): exactly /images/products/demo/<slug>.webp (the path the server's LOCAL_IMAGE validator accepts).
 *  - Extra photos (VERIFIED_EXTRA_PHOTOS): /images/products/demo/<slug>-<descriptive-name>.webp. A numbered name such as
 *    <slug>2.webp is a placeholder and is rejected here.
 * Returns { count, problems }. `photos` / `extras` can be passed to test the rules with other data.
 */
export async function checkVerifiedPhotos(root = REPO_ROOT, photos = undefined, extras = undefined) {
  const { loadTsx } = await import('../tests/helpers/loadTsx.mjs');
  const { VERIFIED_PHOTOS, VERIFIED_EXTRA_PHOTOS } = loadTsx('utils/productImage.ts');
  const catalog = await import(pathToFileURL(join(root, 'server/src/seed/catalog.js')).href);
  const slugs = new Set(catalog.PRODUCTS.map((p) => catalog.slugOf(p.name)));
  const ledger = JSON.parse(readFileSync(join(root, 'server/src/seed/demoImages.json'), 'utf8')).records ?? [];
  const problems = [];

  const primary = Object.entries(photos ?? VERIFIED_PHOTOS);
  for (const [slug, path] of primary) {
    if (!slugs.has(slug)) problems.push(`Verified photo for "${slug}": no such product in the catalogue`);
    if (path !== `/images/products/demo/${slug}.webp`) problems.push(`Verified photo for "${slug}" must be /images/products/demo/${slug}.webp, not ${path}`);
    checkApprovedFile({ root, slug, path, ledger, problems });
  }

  const extra = Object.entries(extras ?? VERIFIED_EXTRA_PHOTOS).flatMap(([slug, paths]) => paths.map((path) => [slug, path]));
  for (const [slug, path] of extra) {
    if (!slugs.has(slug)) problems.push(`Extra photo for "${slug}": no such product in the catalogue`);
    const name = path.startsWith(`/images/products/demo/${slug}-`) && path.endsWith('.webp') ? path.slice(`/images/products/demo/${slug}-`.length, -'.webp'.length) : null;
    if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) problems.push(`Extra photo for "${slug}" must be /images/products/demo/${slug}-<descriptive-name>.webp (a name, not a number), not ${path}`);
    checkApprovedFile({ root, slug, path, ledger, problems });
  }
  return { count: primary.length + extra.length, problems };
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
  for (const item of fallbacks.needsReview) console.warn(`REVIEW   ${item}`);
  if (fallbacks.placeholders.length) console.log(`NUMBERED kept as owner placeholders, never shown as product photos: ${fallbacks.placeholders.join(', ')}`);
  console.log('Note: this check runs only when you run it (npm run check:images, npm test, npm run build); nothing watches the folder in the background.');
  const bad = missing.length + fallbacks.problems.length + verified.problems.length;
  console.log(bad
    ? `\n${missing.length} of ${checked} local images are missing from client/public, ${fallbacks.problems.length} fallback problem(s), ${verified.problems.length} verified-photo problem(s).`
    : `All ${checked} local image references exist in client/public, all ${fallbacks.expected} placeholders are valid, ${verified.count} approved photo(s) fully documented, ${fallbacks.needsReview.length} real photo(s) waiting for review (the placeholder is shown meanwhile).`);
  return bad ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    console.error(`Image check could not run: ${err.message}\nBoth client/ and server/ (with its dependencies installed) are needed.`);
    process.exitCode = 1;
  });
}
