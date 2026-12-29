import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createCloudinaryStorage } from '../src/services/storage/cloudinaryDriver.js';
import { createLocalStorage, WRITE_KEY } from '../src/services/storage/localDriver.js';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(serverRoot, '.env') });
const uploadDir = process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : path.join(serverRoot, 'uploads');
const apply = process.argv.includes('--apply');

async function main() {
  const productsDir = path.join(uploadDir, 'products');
  const names = await fs.readdir(productsDir, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = [];
  for (const entry of names) {
    const key = `products/${entry.name}`;
    if (entry.isFile() && WRITE_KEY.test(key)) {
      const stat = await fs.stat(path.join(productsDir, entry.name));
      if (stat.size > 0) files.push({ key, size: stat.size });
    }
  }

  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  console.log(`[uploads] ${apply ? 'Migration requested' : 'Dry run'}: ${files.length} local product images (${(bytes / 1024 / 1024).toFixed(2)} MiB).`);
  if (!apply) {
    console.log('[uploads] No network requests or writes were made. Run with --apply only after Cloudinary credentials are configured.');
    return;
  }

  const credentials = {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  };
  const local = createLocalStorage(uploadDir);
  const remote = createCloudinaryStorage(credentials);
  let uploaded = 0;
  let alreadyPresent = 0;
  for (const file of files) {
    const existing = await remote.stat(file.key);
    if (existing) {
      if (existing.size !== file.size) throw new Error(`Cloudinary already contains ${file.key} with a different size; no existing asset was overwritten.`);
      alreadyPresent += 1;
      continue;
    }
    const body = await local.get(file.key);
    if (!body || body.length !== file.size) throw new Error(`Local upload changed during migration: ${file.key}`);
    const result = await remote.put(file.key, body, { ifAbsent: true });
    if (result.created) uploaded += 1;
    else alreadyPresent += 1;
  }
  console.log(`[uploads] Complete: uploaded=${uploaded}, already_present=${alreadyPresent}. Local files were retained.`);
}

main().catch((error) => {
  console.error(`[uploads] Migration stopped: ${error.message}`);
  process.exitCode = 1;
});
