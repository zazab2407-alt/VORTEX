// Routes the three storage touch points through the storage interface. Every replacement must match exactly once (other sessions edit these files).
import { readFileSync, writeFileSync } from 'node:fs';
const root = 'F:/vortex/server/src/';
function patch(file, list) {
  let t = readFileSync(root + file, 'utf8');
  const crlf = t.includes('\r\n'); if (crlf) t = t.replace(/\r\n/g, '\n');
  for (const [a, b] of list) {
    const n = t.split(a).length - 1;
    if (n !== 1) throw new Error(`${file}: expected exactly one match, found ${n}: ${a.slice(0, 80)}`);
    t = t.replace(a, () => b);
  }
  writeFileSync(root + file, crlf ? t.replace(/\n/g, '\r\n') : t);
  console.log('patched', file);
}

patch('services/imageService.js', [
  ["import fs from 'node:fs/promises';\nimport path from 'node:path';\nimport sharp from 'sharp';\n", "import sharp from 'sharp';\n"],
  ["import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';\n", "import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';\nimport { getStorage } from './storage/index.js';\nimport { readCatalogPhoto } from './catalogImages.js';\n"],
  ["const DIR = path.join(config.uploadsDir, 'products');\n", ""],
  [`  await fs.mkdir(DIR, { recursive: true });
  const name = \`\${crypto.randomBytes(16).toString('hex')}.webp\`;
  const target = path.join(DIR, name);
  try {
    await fs.writeFile(target, out.data, { flag: 'wx' });
  } catch (err) {
    // A failed or partial write must not leave a broken file behind. Never remove a file this request did not create.
    if (err.code !== 'EEXIST') await fs.unlink(target).catch((e) => { if (e.code !== 'ENOENT') console.error(\`[uploads] could not remove partial image \${name}: \${e.message}\`); });
    throw err; // a server-side failure: report it as one, after the partial file is gone
  }
  return`,
   `  // Stored through the storage interface (local disk or an S3-compatible bucket). A failed or partial write leaves nothing behind, and an existing
  // file is never replaced (create-only): the name is random, so a clash is practically impossible, but if it ever happened a new name is drawn.
  const storage = getStorage();
  let name;
  for (let attempt = 1; ; attempt += 1) {
    name = \`\${crypto.randomBytes(16).toString('hex')}.webp\`;
    const { created } = await storage.put(\`products/\${name}\`, out.data, { ifAbsent: true, contentType: 'image/webp' }); // a server-side failure throws: reported as one
    if (created) break;
    if (attempt >= 3) throw new Error('could not choose a free file name for the image');
  }
  return`],
  [`    const base = path.resolve(root);
    const source = path.resolve(base, \`.\${catalogPath}\`);
    if (!source.startsWith(base + path.sep)) return null;
    const info = await fs.lstat(source);
    if (!info.isFile() || info.size === 0 || info.size > MAX_CATALOG_PHOTO_BYTES) return null; // a symbolic link or a folder is never followed
    const bytes = await fs.readFile(source);
`,
   `    // From the website's files on this machine, or (API deployed on its own) from the website itself; see catalogImages.js. Links and folders are never followed.
    const bytes = await readCatalogPhoto(catalogPath, { root, maxBytes: MAX_CATALOG_PHOTO_BYTES });
    if (!bytes) return null;
`],
  [`    const target = path.join(DIR, name);
    await fs.mkdir(DIR, { recursive: true });
    const exists = await fs.stat(target).then((s) => s.size === bytes.length, () => false);
    if (!exists) {
      const temp = path.join(DIR, \`.\${name}.\${crypto.randomBytes(6).toString('hex')}.tmp\`); // written in full first, then moved into place in one step
      try {
        await fs.writeFile(temp, bytes, { flag: 'wx' });
        await fs.rename(temp, target);
      } catch (err) {
        await fs.unlink(temp).catch(() => {});
        if (!(await fs.stat(target).then((s) => s.size === bytes.length, () => false))) throw err; // a concurrent checkout may have created the identical file
      }
    }
    return`,
   `    const storage = getStorage();
    const key = \`products/\${name}\`;
    // Create-only: the same picture always maps to the same file, written in full or not at all. If it already exists with the same size it is reused.
    let ok = true;
    try {
      const { created } = await storage.put(key, bytes, { ifAbsent: true, contentType: 'image/webp' });
      if (!created) {
        const present = await storage.stat(key);
        if (!present || present.size !== bytes.length) await storage.put(key, bytes, { contentType: 'image/webp' }); // a damaged older copy is replaced by the exact bytes
      }
    } catch (err) {
      ok = (await storage.stat(key).then((s) => s?.size === bytes.length, () => false)); // a concurrent checkout may have created the identical file
      if (!ok) throw err;
    }
    return`],
  [`    if (requireFile && !(await fs.stat(uploadFile(url)).then((s) => s.isFile() && s.size > 0, () => false))) {`,
   `    if (requireFile && !(await getStorage().stat(uploadKey(url)).then((s) => Boolean(s) && s.size > 0, () => false))) {`],
  ["const uploadFile = (url) => path.join(config.uploadsDir, url.slice('/uploads/'.length));", "const uploadKey = (url) => url.slice('/uploads/'.length); // \"products/<32 hex>.webp\""],
  ["  await fs.unlink(uploadFile(url)).catch((e) => { if (e.code !== 'ENOENT') throw e; });", "  await getStorage().delete(uploadKey(url)); // a missing file is fine (idempotent)"],
]);

patch('services/emailImages.js', [
  ["import fs from 'node:fs/promises';\nimport path from 'node:path';\nimport sharp from 'sharp';\n", "import sharp from 'sharp';\n"],
  ["import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';\n", "import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';\nimport { storageFor } from './storage/index.js';\nimport { readCatalogPhoto as readSitePhoto } from './catalogImages.js';\n"],
  [`  for (const rel of [path.join('products', \`\${m[1]}.webp\`), \`\${m[1]}.webp\`]) {
    let bytes;
    try { bytes = await fs.readFile(path.join(uploadsDir, rel)); } catch { continue; }
    return toEmailJpeg(bytes);
  }
  return null;`,
   `  const storage = storageFor(uploadsDir); // the configured storage (local disk or bucket); a different folder is read from disk
  for (const key of [\`products/\${m[1]}.webp\`, \`\${m[1]}.webp\`]) {
    let bytes;
    try { bytes = await storage.get(key); } catch { continue; }
    if (!bytes) continue;
    return toEmailJpeg(bytes);
  }
  return null;`],
  [`  const base = path.resolve(root);
  const file = path.resolve(base, \`.\${stored}\`);
  if (!file.startsWith(base + path.sep)) return null;
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.size === 0 || info.size > MAX_CATALOG_BYTES) return null;
    return await fs.readFile(file);
  } catch { return null; }`,
   `  try { return await readSitePhoto(stored, { root, maxBytes: MAX_CATALOG_BYTES }); } catch { return null; }`],
]);

patch('app.js', [
  ["import fs from 'node:fs';\n", "import fs from 'node:fs';\nimport { getStorage } from './services/storage/index.js';\nimport { createUploadsMiddleware } from './services/storage/serve.js';\n"],
  ["fs.mkdirSync(config.uploadsDir, { recursive: true });\n", "if (getStorage().name === 'local') fs.mkdirSync(config.uploadsDir, { recursive: true }); // with a bucket there is no local folder to prepare\n"],
  ["app.use('/uploads', uploadsLimiter, express.static(config.uploadsDir, { maxAge: '7d', index: false })); // limiter first: a flood is refused before any file is read",
   "app.use('/uploads', uploadsLimiter, createUploadsMiddleware(getStorage())); // limiter first: a flood is refused before any file is read"],
]);
