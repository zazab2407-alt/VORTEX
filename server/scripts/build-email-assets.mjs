/**
 * Builds the images that EMAILS use, from files that already belong to the site. Run by hand when the source photo changes:
 *   node scripts/build-email-assets.mjs
 *
 * Why not use the site files directly: Outlook for Windows cannot show WebP, and the site hero is 280 KB. Email gets a 1200x720
 * progressive JPEG (shown at 600x360, so it stays sharp on high-density phones).
 *
 * Source: client/public/images/site/hero.webp (CC0, Andrea Piacquadio; see handoff/IMAGE_LICENSES.md). CC0 needs no credit.
 * Output: client/public/images/email/hero.jpg, served by the site at /images/email/hero.jpg.
 */
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = join(root, 'client/public/images/site/hero.webp');
const outDir = join(root, 'client/public/images/email');
mkdirSync(outDir, { recursive: true });

const target = join(outDir, 'hero.jpg');
await sharp(source).resize(1200, 720, { fit: 'cover', position: 'centre' }).jpeg({ quality: 80, mozjpeg: true, progressive: true }).toFile(target);
const meta = await sharp(target).metadata();
console.log(`hero.jpg: ${meta.width}x${meta.height}, ${Math.round(statSync(target).size / 1024)} KB`);
