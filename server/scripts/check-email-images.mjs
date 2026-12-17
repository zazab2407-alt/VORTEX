// Read-only check: every product image an order e-mail can link to must exist as a file under client/public.
// Prints each missing file. Exit code 1 when anything is missing. Writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTS } from '../src/seed/catalog.js';
import { emailImageFor, VERIFIED_PHOTOS, VERIFIED_EXTRA_PHOTOS, REVIEWED_BASE_SLUGS } from '../src/seed/verifiedPhotos.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '../../client/public');
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');

const slugs = [...new Set(PRODUCTS.map((p) => slugify(p.name)))];
const wanted = new Set();
for (const slug of slugs) {
  const img = emailImageFor(slug, undefined);
  if (img) wanted.add(img);
}
for (const p of Object.values(VERIFIED_PHOTOS)) wanted.add(p);
for (const list of Object.values(VERIFIED_EXTRA_PHOTOS)) list.forEach((p) => wanted.add(p));
for (const slug of REVIEWED_BASE_SLUGS) wanted.add(`/images/products/fallback/${slug}.webp`);
wanted.add('/images/email/hero.jpg');

const missing = [...wanted].filter((rel) => !fs.existsSync(path.join(publicDir, rel)));
console.log(`checked ${wanted.size} image files for ${slugs.length} products`);
for (const m of missing) console.log(`MISSING ${m}`);
if (missing.length) process.exitCode = 1;
else console.log('all email image files exist');
