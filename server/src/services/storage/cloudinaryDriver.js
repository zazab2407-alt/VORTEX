import { Readable } from 'node:stream';
import cloudinaryPackage from 'cloudinary';
import { READ_KEY, WRITE_KEY } from './localDriver.js';

const cloudinary = cloudinaryPackage.v2;
const MAX_OBJECT_BYTES = 32 * 1024 * 1024;

const publicIdOf = (key, pattern) => {
  if (typeof key !== 'string' || !pattern.test(key)) throw new Error('invalid storage key');
  return key.slice(0, -'.webp'.length);
};
const isNotFound = (error) => error?.http_code === 404 || error?.statusCode === 404 || error?.error?.http_code === 404;
const safeError = (operation) => Object.assign(new Error(`Cloudinary storage ${operation} failed`), { code: 'CLOUDINARY_STORAGE_ERROR' });

/**
 * Cloudinary-backed implementation of the existing uploads interface. The public app continues to use /uploads/... URLs;
 * the API fetches/serves the same keys, so product, category, order, and email references do not change.
 * `fallback` is read-only compatibility for the old local uploads directory. Writes always go to Cloudinary.
 * `sdk` and `fetchImpl` are injectable so the storage contract can be tested without network access or credentials.
 */
export function createCloudinaryStorage(credentials, { fallback = null, sdk = cloudinary, fetchImpl = fetch } = {}) {
  if (!credentials?.cloudName || !credentials?.apiKey || !credentials?.apiSecret) {
    throw new Error('Cloudinary storage requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET');
  }
  sdk.config({ cloud_name: credentials.cloudName, api_key: credentials.apiKey, api_secret: credentials.apiSecret, secure: true });

  async function remoteStat(key) {
    const publicId = publicIdOf(key, READ_KEY);
    try {
      const resource = await sdk.api.resource(publicId, { resource_type: 'image', type: 'upload' });
      const size = Number(resource?.bytes);
      if (!Number.isFinite(size) || size < 0) throw safeError('metadata lookup');
      return { size };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw safeError('metadata lookup');
    }
  }

  function upload(publicId, bytes, overwrite) {
    return new Promise((resolve, reject) => {
      let stream;
      try {
        stream = sdk.uploader.upload_stream({
          public_id: publicId,
          resource_type: 'image',
          type: 'upload',
          format: 'webp',
          overwrite,
          unique_filename: false,
          use_filename: false,
          invalidate: true,
        }, (error, result) => error ? reject(safeError('upload')) : resolve(result));
      } catch { reject(safeError('upload')); return; }
      Readable.from([bytes]).on('error', () => reject(safeError('upload'))).pipe(stream);
    });
  }

  return {
    name: 'cloudinary',
    root: null,

    async put(key, bytes, { ifAbsent = false } = {}) {
      const publicId = publicIdOf(key, WRITE_KEY);
      if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) throw new Error('storage bytes must be a Buffer or Uint8Array');
      const body = Buffer.from(bytes);
      if (ifAbsent && await remoteStat(key)) return { created: false };
      try {
        await upload(publicId, body, !ifAbsent);
        return { created: true };
      } catch (error) {
        // A second concurrent request may have created this immutable/content-addressed key after the first stat.
        if (ifAbsent && await remoteStat(key)) return { created: false };
        throw error?.code === 'CLOUDINARY_STORAGE_ERROR' ? error : safeError('upload');
      }
    },

    async get(key) {
      const publicId = publicIdOf(key, READ_KEY);
      const url = sdk.url(publicId, { secure: true, resource_type: 'image', type: 'upload', format: 'webp' });
      let response;
      try { response = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' }); }
      catch { throw safeError('read'); }
      if (response.status === 404) return fallback ? fallback.get(key) : null;
      if (!response.ok) throw safeError('read');
      const sizeHeader = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(sizeHeader) && sizeHeader > MAX_OBJECT_BYTES) throw safeError('read');
      let data;
      try { data = Buffer.from(await response.arrayBuffer()); } catch { throw safeError('read'); }
      if (data.length > MAX_OBJECT_BYTES) throw safeError('read');
      return data;
    },

    async stat(key) {
      const remote = await remoteStat(key);
      return remote ?? (fallback ? fallback.stat(key) : null);
    },

    async delete(key) {
      const publicId = publicIdOf(key, WRITE_KEY);
      try {
        const result = await sdk.uploader.destroy(publicId, { resource_type: 'image', type: 'upload', invalidate: true });
        if (!['ok', 'not found'].includes(result?.result)) throw safeError('delete');
      } catch (error) {
        if (!isNotFound(error)) throw safeError('delete');
      }
      if (fallback) await fallback.delete(key);
    },
  };
}
