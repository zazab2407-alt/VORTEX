// Updates PRODUCTION.md in place (exact matches only, so other people's sections are left as they are).
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/PRODUCTION.md';
let t = readFileSync(F, 'utf8');
const crlf = t.includes('\r\n'); if (crlf) t = t.replace(/\r\n/g, '\n');
const rep = (a, b) => { const n = t.split(a).length - 1; if (n !== 1) throw new Error(`expected one match, found ${n}: ${a.slice(0, 70)}`); t = t.replace(a, () => b); };

rep("| `TRUST_PROXY` | Depends on hosting | Number of reverse proxies in front of the API (default 1 in production). Decides which address the rate limits see. Never `true`. |",
    "| `TRUST_PROXY` | **Check it** | Number of reverse proxies in front of the API (default 1 in production). Decides which address the rate limits see. **If the API is reachable directly, with no proxy, set `0`** (see section 5). Never `true`. |");

rep("| `UPLOADS_DIR` | **Yes on a real host** | Folder for admin-uploaded photos: point it at a persistent disk. |",
`| \`UPLOADS_DIR\` | **Yes on a real host** with local storage | Folder for admin-uploaded photos: point it at a persistent disk. |
| \`STORAGE_DRIVER\` | No (default \`local\`) | Where uploaded photos are kept: \`local\` (\`UPLOADS_DIR\`) or \`s3\` (any S3-compatible bucket, e.g. Cloudflare R2). Section 7. |
| \`S3_ENDPOINT\`, \`S3_BUCKET\`, \`S3_ACCESS_KEY_ID\`, \`S3_SECRET_ACCESS_KEY\` | **Yes with \`s3\`** | Bucket address and keys. The endpoint must be \`https://\` in production and must not contain credentials. |
| \`S3_REGION\`, \`S3_PREFIX\`, \`S3_FORCE_PATH_STYLE\` | No | Region (default \`auto\`, which suits R2; AWS needs the real region), an optional folder inside the bucket, and path-style addressing (default on; \`false\` for virtual-hosted style). |
| \`CATALOG_IMAGES_URL\` | Only if the API runs without the website's files | Website address the API fetches approved catalogue photos from when copying them into an order. In production it defaults to the first public \`https\` address in \`CLIENT_URL\`. |
| \`CATALOG_IMAGES_DIR\` | No | Folder holding the website's static files (default: the sibling \`client/public\`). |
| \`RATE_LIMIT_STORE\` | No (\`mongo\` in production) | \`mongo\`: sensitive rate-limit counters are kept in the database, shared by all instances and surviving restarts. \`memory\`: per process. |
| \`KEEP_ALIVE_TIMEOUT_MS\` | No (default 65000) | Idle keep-alive time (5000 to 600000). Keep it above your load balancer's idle timeout, otherwise it can answer 502. |`);

rep("| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | No: **currently unused** | The configuration reads them, but no upload code in this version uses Cloudinary: photos go to `UPLOADS_DIR`. Do not rely on them. |",
    "| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | No: **unused** | The configuration still reads them, but no code uses Cloudinary. Photos go to the storage chosen by `STORAGE_DRIVER`. Do not rely on them (the comment about them in `.env.example` is out of date). |");

rep("With one proxy in front of the API, `TRUST_PROXY=1` (the production default) is right; with two (for example a CDN plus nginx) use `2`.",
    "With one proxy in front of the API, `TRUST_PROXY=1` (the production default) is right; with two (for example a CDN plus nginx) use `2`; **with none, use `0`**.\nThis matters: in a test with no proxy and `TRUST_PROXY=1`, a caller who changes the `X-Forwarded-For` header on every request was never limited (0 of 16 refused); with `0` the login limit held (6 of 16 refused).\nThe API must only be reachable through the proxy when the value is 1 or more.");

rep("Open item: `npm audit` in `server/` reports advisories in the `mongodb` driver (pulled in by `mongoose`) whose only npm fix is Mongoose 9, a breaking upgrade.\nIt was deliberately not applied (no forced upgrade). **Owner decision:** schedule that upgrade and re-run the whole server suite on a replica set.",
    "The server uses Mongoose 9 (Node.js **20.19 or later**). Run `npm audit` in `server/` and `client/` before every release.");

rep("* Photos an admin uploads are written to `UPLOADS_DIR` and served by the API at `/uploads`. That disk must survive restarts and deployments and be backed up. A host with an\n  ephemeral file system would lose uploads: attach a persistent volume, or plan an object-storage integration first (Cloudinary settings exist but no code uses them yet).",
`* Photos an admin uploads are addressed as \`/uploads/products/<name>.webp\` whatever stores them, so switching storage changes no database record, order or e-mail.
  * \`STORAGE_DRIVER=local\` (default): files in \`UPLOADS_DIR\`. That disk must survive restarts and deployments and be backed up. A host with an ephemeral file system loses uploads.
  * \`STORAGE_DRIVER=s3\`: a **private** S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, MinIO). The API reads each picture from the bucket and serves it at the same address,
    with one week of browser caching (put a CDN in front of \`/uploads\` for heavy traffic). The key needs read, write and delete rights (on AWS S3 also "list bucket", otherwise a missing picture is reported as an error).
    Turn on versioning in the provider as your undo and backup. It has been tested against a simulated bucket only: try an upload and a view on your real provider before launch.
* Moving from local to a bucket: copy the contents of \`UPLOADS_DIR\` to the bucket with the same relative names (\`products/...\`) before switching; the application does not move files itself.
* \`npm run db:backup\` covers the database only: back up \`UPLOADS_DIR\` (or rely on bucket versioning) separately.`);

rep("- [ ] Decide on the Mongoose 9 upgrade (section 6) and on persistent storage for uploads (section 7).",
    "- [ ] Choose the upload storage (section 7) and, with a bucket, test an upload and a view on the real provider.\n- [ ] Set `TRUST_PROXY` to the real number of proxies (section 5).");

writeFileSync(F, crlf ? t.replace(/\n/g, '\r\n') : t);
console.log('PRODUCTION.md updated');
