// Adds storage / catalogue-image settings on top of the current files (other sessions edit them): every replacement must match exactly once.
import { readFileSync, writeFileSync } from 'node:fs';
const root = 'F:/vortex/server/src/config/';
function patch(file, list) {
  let t = readFileSync(root + file, 'utf8');
  const crlf = t.includes('\r\n'); if (crlf) t = t.replace(/\r\n/g, '\n');
  for (const [a, b] of list) {
    const n = t.split(a).length - 1;
    if (n !== 1) throw new Error(`${file}: expected exactly one match, found ${n}: ${a.slice(0, 80)}`);
    t = t.replace(a, () => b);
  }
  if (crlf) t = t.replace(/\n/g, '\r\n');
  writeFileSync(root + file, t);
  console.log('patched', file);
}

patch('settings.js', [
  // 1. parse + validate (inside parseSettings, right before the final return)
  ["  return { settings, errors, warnings };",
`  // Where uploaded product photos are kept. "local" = UPLOADS_DIR on this server's disk (default); "s3" = any S3-compatible bucket.
  const driver = (str('STORAGE_DRIVER') || 'local').toLowerCase();
  const s3 = { endpoint: str('S3_ENDPOINT').replace(/\\/+$/, ''), region: str('S3_REGION') || 'auto', bucket: str('S3_BUCKET'), accessKeyId: str('S3_ACCESS_KEY_ID'), secretAccessKey: str('S3_SECRET_ACCESS_KEY'), prefix: str('S3_PREFIX').replace(/^\\/+|\\/+$/g, ''), forcePathStyle: str('S3_FORCE_PATH_STYLE').toLowerCase() !== 'false' };
  settings.storage = { driver, s3 };
  if (!['local', 's3'].includes(driver)) errors.push(\`STORAGE_DRIVER must be "local" or "s3" (got "\${driver}")\`);
  if (driver === 's3') {
    const missing = [['S3_ENDPOINT', s3.endpoint], ['S3_BUCKET', s3.bucket], ['S3_ACCESS_KEY_ID', s3.accessKeyId], ['S3_SECRET_ACCESS_KEY', s3.secretAccessKey]].filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) errors.push(\`STORAGE_DRIVER=s3 needs \${missing.join(', ')}\`);
    if (s3.endpoint) {
      let url = null;
      try { url = new URL(s3.endpoint); } catch { errors.push('S3_ENDPOINT must be a full address like https://s3.example.com'); }
      if (url && !/^https?:$/.test(url.protocol)) errors.push('S3_ENDPOINT must start with https://');
      else if (url && url.protocol === 'http:' && env.NODE_ENV === 'production' && !LOCAL_HOST.test(url.hostname)) errors.push('S3_ENDPOINT must use https:// in production (the access keys are sent with every request)');
      if (url && (url.username || url.password)) errors.push('S3_ENDPOINT must not contain a user name or password: use S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
    }
  }
  // Photos copied into an order at checkout come from the website's own files. When the API runs without them (deployed on its own) it can fetch them from the site.
  const explicitCatalogUrl = str('CATALOG_IMAGES_URL').replace(/\\/+$/, '');
  if (explicitCatalogUrl) {
    let url = null;
    try { url = new URL(explicitCatalogUrl); } catch { errors.push('CATALOG_IMAGES_URL must be a full address like https://shop.example.com'); }
    if (url && !/^https?:$/.test(url.protocol)) errors.push('CATALOG_IMAGES_URL must start with https:// (or http:// for local work)');
    else if (url && url.protocol === 'http:' && env.NODE_ENV === 'production' && !LOCAL_HOST.test(url.hostname)) errors.push('CATALOG_IMAGES_URL must use https:// in production');
  }
  settings.catalogImagesUrl = explicitCatalogUrl;

  return { settings, errors, warnings };`],
  // 2. a warning for the local driver in production (inside the production checks): placed next to the business-details warning
  ["  if (unset.length) warnings.push(`Business details not set yet: ${unset.join(', ')} (see handoff/LAUNCH_POLICY_BLOCKERS.md)`);",
`  if (unset.length) warnings.push(\`Business details not set yet: \${unset.join(', ')} (see handoff/LAUNCH_POLICY_BLOCKERS.md)\`);
  if ((str('STORAGE_DRIVER') || 'local').toLowerCase() === 'local') warnings.push('Uploaded product photos are stored on this server\\'s disk (UPLOADS_DIR). On a host whose disk is erased when the service restarts or is redeployed they are lost: attach a persistent disk, or set STORAGE_DRIVER=s3.');`],
]);
