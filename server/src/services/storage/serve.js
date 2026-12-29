import crypto from 'node:crypto';
import express from 'express';

const NAME = /^[a-f0-9]{32}\.webp$/;

/**
 * What answers GET /uploads/... .
 * - Local storage: the folder is served directly (static files, a week of browser caching), exactly as before.
 * - Remote storage (S3-compatible bucket, kept private): the API reads the picture from the bucket and sends it, with the same address,
 *   the same one-week cache and an ETag so a browser or CDN revalidates cheaply. Put a CDN in front of /uploads for heavy traffic.
 * Only names of the exact shape the server generates are ever looked up: nothing a visitor types can address another object.
 * A missing picture falls through (404); a storage outage becomes a generic 500 through the normal error handler.
 */
export function createUploadsMiddleware(storage) {
  if (storage.name === 'local') return express.static(storage.root, { maxAge: '7d', index: false });

  const router = express.Router();
  const send = (keyOf) => async (req, res, next) => {
    try {
      if (!NAME.test(req.params.name)) return next();
      const bytes = await storage.get(keyOf(req.params.name));
      if (!bytes) return next();
      const etag = `"${crypto.createHash('sha1').update(bytes).digest('hex')}"`;
      res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=604800', ETag: etag });
      if (req.headers['if-none-match'] === etag) return res.status(304).end();
      return res.send(bytes);
    } catch (err) { return next(err); }
  };
  router.get('/products/:name', send((n) => `products/${n}`));
  router.get('/:name', send((n) => n)); // pictures from before the products/ folder existed
  return router;
}
