import { signV4, sha256Hex, EMPTY_PAYLOAD_SHA256, encodePath, amzDateOf } from './sigv4.js';
import { READ_KEY, WRITE_KEY } from './localDriver.js';

/**
 * Storage in an S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, MinIO, Wasabi...): same interface as the local
 * driver, signed requests (SigV4) sent with fetch. No SDK. The bucket is PRIVATE: browsers never talk to it; the API streams a picture from it
 * when /uploads/... is requested (see serve.js), so every picture keeps the address it always had and nothing in the database, the orders, the
 * e-mails or the website changes when the storage changes.
 *
 * Needs: S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY (S3_REGION, S3_PREFIX, S3_FORCE_PATH_STYLE optional).
 * Permissions on the bucket: read, write and delete objects. (On AWS S3 add "list bucket" too, otherwise a missing picture is answered
 * with 403 instead of 404 and is reported as a storage error.) Turn on versioning in the provider if you want undo for deletions.
 */
export class StorageError extends Error {
  constructor(message, { status } = {}) { super(message); this.name = 'StorageError'; this.status = status; }
}

export function createS3Storage({ endpoint, region = 'auto', bucket, accessKeyId, secretAccessKey, prefix = '', forcePathStyle = true, timeoutMs = 10_000, fetchImpl = fetch, now = () => new Date() }) {
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('S3 storage needs an endpoint, a bucket, an access key id and a secret access key');
  const base = new URL(endpoint);
  const cleanPrefix = String(prefix || '').replace(/^\/+|\/+$/g, '');
  const keyPath = (key) => (cleanPrefix ? `${cleanPrefix}/${key}` : key);

  const target = (key) => {
    const host = forcePathStyle ? base.host : `${bucket}.${base.host}`;
    const basePath = base.pathname.replace(/\/+$/, '');
    const path = forcePathStyle ? `${basePath}/${bucket}/${keyPath(key)}` : `${basePath}/${keyPath(key)}`;
    return { host, path: encodePath(path), url: `${base.protocol}//${host}${encodePath(path)}` };
  };

  async function request(method, key, { body, headers = {} } = {}) {
    const { host, path, url } = target(key);
    const payloadHash = body ? sha256Hex(body) : EMPTY_PAYLOAD_SHA256;
    const signed = signV4({ method, path, headers: { host, 'x-amz-content-sha256': payloadHash, ...headers }, payloadHash, accessKeyId, secretAccessKey, region, amzDate: amzDateOf(now()) });
    const { host: _host, ...send } = signed; // fetch sets Host itself (it is part of what was signed)
    let res;
    try {
      res = await fetchImpl(url, { method, headers: send, body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new StorageError(`storage ${method} failed (${err?.name === 'TimeoutError' ? 'timed out' : 'network error'})`);
    }
    return res;
  }

  const fail = (op, res) => new StorageError(`storage ${op} failed (HTTP ${res.status})`, { status: res.status });

  return {
    name: 's3',

    async put(key, bytes, { ifAbsent = false, contentType = 'image/webp' } = {}) {
      if (typeof key !== 'string' || !WRITE_KEY.test(key)) throw new Error('invalid storage key');
      const headers = { 'content-type': contentType, 'cache-control': 'public, max-age=31536000, immutable' };
      if (ifAbsent) headers['if-none-match'] = '*';
      const res = await request('PUT', key, { body: bytes, headers });
      await res.arrayBuffer().catch(() => {});
      if (res.status === 412) return { created: false };
      if (res.status >= 200 && res.status < 300) return { created: true };
      throw fail('PUT', res);
    },

    async get(key) {
      if (typeof key !== 'string' || !READ_KEY.test(key)) throw new Error('invalid storage key');
      const res = await request('GET', key);
      if (res.status === 404) { await res.arrayBuffer().catch(() => {}); return null; }
      if (!res.ok) { await res.arrayBuffer().catch(() => {}); throw fail('GET', res); }
      return Buffer.from(await res.arrayBuffer());
    },

    async stat(key) {
      if (typeof key !== 'string' || !READ_KEY.test(key)) throw new Error('invalid storage key');
      const res = await request('HEAD', key);
      if (res.status === 404) return null;
      if (!res.ok) throw fail('HEAD', res);
      return { size: Number(res.headers.get('content-length')) };
    },

    async delete(key) {
      if (typeof key !== 'string' || !WRITE_KEY.test(key)) throw new Error('invalid storage key');
      const res = await request('DELETE', key);
      await res.arrayBuffer().catch(() => {});
      if (res.status === 404 || res.ok) return;
      throw fail('DELETE', res);
    },
  };
}
