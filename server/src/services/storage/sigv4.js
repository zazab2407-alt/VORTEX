// AWS Signature Version 4 for S3-compatible object storage (AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, MinIO...).
// Pure functions on node:crypto: no SDK, no network. Verified against AWS's published "get-vanilla" test vector (see tests/storageS3.test.mjs).
import crypto from 'node:crypto';

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
export const EMPTY_PAYLOAD_SHA256 = sha256Hex('');
export { sha256Hex };

/** URI-encodes each path segment once (S3 does not double-encode) and keeps the slashes. */
export const encodePath = (p) => p.split('/').map((s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');

/** `20150830T123600Z` for a Date (or the current time). */
export const amzDateOf = (d = new Date()) => d.toISOString().replace(/[:-]|\.\d{3}/g, '');

/**
 * Returns the headers to send (the given ones, plus `x-amz-date` and `authorization`), names in lower case.
 * `headers` must already hold `host`; every header passed in is signed.
 */
export function signV4({ method, path, query = '', headers, payloadHash, accessKeyId, secretAccessKey, region, service = 's3', amzDate = amzDateOf() }) {
  const lower = {};
  for (const [k, v] of Object.entries({ ...headers, 'x-amz-date': amzDate })) lower[k.toLowerCase()] = String(v).trim().replace(/\s+/g, ' ');
  const names = Object.keys(lower).sort();
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [method, path, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  return { ...lower, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}
