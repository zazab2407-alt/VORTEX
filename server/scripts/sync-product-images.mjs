// Syncs product primary images in MongoDB with client/public/images/products/demo/<slug>.webp.
// That is the only product path the server's LOCAL_IMAGE validator (src/seed/imagePaths.js) accepts, so admin edits keep working.
//
// PREPARED ONLY. Not run. Dry run by default: prints what would change and writes nothing.
//   node scripts/sync-product-images.mjs
// Apply only after explicit approval:
//   node scripts/sync-product-images.mjs --apply
//
// Only products whose <slug>.webp exists are touched, and only images[0] is replaced.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { config } from '../src/config/env.js';
import Product from '../src/models/Product.js';
import { PRODUCTS, slugOf } from '../src/seed/catalog.js';

const APPLY = process.argv.includes('--apply');
const PHOTO_DIR = fileURLToPath(new URL('../../client/public/images/products/demo/', import.meta.url));

const plan = PRODUCTS
  .map((p) => slugOf(p.name))
  .filter((slug) => existsSync(join(PHOTO_DIR, `${slug}.webp`)))
  .map((slug) => ({ slug, src: `/images/products/demo/${slug}.webp` }));

console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: ${plan.length} product(s) have a new primary image file.`);
for (const item of plan) console.log(`  ${item.slug} -> ${item.src}`);

if (!APPLY) {
  console.log('Nothing written. Re-run with --apply after approval.');
  process.exit(0);
}

await mongoose.connect(config.mongoUri);
let updated = 0, missing = 0;
for (const item of plan) {
  const doc = await Product.findOne({ slug: item.slug });
  if (!doc) { missing++; console.warn(`  not in database: ${item.slug}`); continue; }
  doc.images = [item.src, ...doc.images.slice(1)];
  await doc.save();
  updated++;
}
console.log(`Updated ${updated} product(s). Not in database: ${missing}.`);
await mongoose.disconnect();
