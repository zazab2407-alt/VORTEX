import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/server/src/config/env.js';
let t = readFileSync(F, 'utf8');
const crlf = t.includes('\r\n'); if (crlf) t = t.replace(/\r\n/g, '\n');
const rep = (a, b) => { const n = t.split(a).length - 1; if (n !== 1) throw new Error(`expected one match, found ${n}: ${a.slice(0, 70)}`); t = t.replace(a, () => b); };
rep("import { parseSettings } from './settings.js';", "import { parseSettings, publicHttpsProblem } from './settings.js';");
rep("  catalogImagesDir: env.CATALOG_IMAGES_DIR ? path.resolve(env.CATALOG_IMAGES_DIR) : path.resolve(root, '../client/public'),\n",
`  catalogImagesDir: env.CATALOG_IMAGES_DIR ? path.resolve(env.CATALOG_IMAGES_DIR) : path.resolve(root, '../client/public'),
  // When the API is deployed WITHOUT the website's files next to it, the approved photo is fetched from the site itself instead (https GET of
  // /images/products/<file>.webp). CATALOG_IMAGES_URL sets the site address; in production it defaults to the first CLIENT_URL when that is a public https address.
  catalogImagesUrl: (() => {
    if (settings.catalogImagesUrl) return settings.catalogImagesUrl;
    const first = (env.CLIENT_URL || '').split(',')[0].trim();
    return isProd && first && !publicHttpsProblem(first) ? new URL(first).origin : '';
  })(),
  // Where uploaded product photos are kept: "local" (UPLOADS_DIR, the default) or "s3" (any S3-compatible bucket). The photos keep their
  // /uploads/... addresses either way. The keys are read from the environment only and are never logged.
  storage: settings.storage,
`);
writeFileSync(F, crlf ? t.replace(/\n/g, '\r\n') : t);
console.log('env.js patched');
