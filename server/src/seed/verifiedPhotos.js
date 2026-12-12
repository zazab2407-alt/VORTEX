// Server copy of the verified-photo registry in client/src/utils/productImage.ts. The two MUST stay identical: the client test
// "verified-photo registry: server copy matches the client" fails when they drift. Used by the order emails so that a product
// with an approved photo shows that photo even if the database still stores an older one.
// Adding a photo: follow the three requirements in client/src/utils/productImage.ts (file, visual check, licence record), then
// add the same entry here.

export const VERIFIED_PHOTOS = Object.freeze({
  'titan-compression-tank': '/images/products/demo/titan-compression-tank.webp',
  'velocity-joggers': '/images/products/demo/velocity-joggers.webp',
  'stealth-windrunner-jacket': '/images/products/demo/stealth-windrunner-jacket.webp',
  'pulse-cropped-hoodie': '/images/products/demo/pulse-cropped-hoodie.webp',
  'vortex-pro-cap': '/images/products/demo/vortex-pro-cap.webp',
  'apex-performance-tee': '/images/products/demo/apex-performance-tee.webp',
  'surge-training-shorts': '/images/products/demo/surge-training-shorts.webp',
  'drift-oversized-tee': '/images/products/demo/drift-oversized-tee.webp',
  'dryline-swim-towel': '/images/products/demo/dryline-swim-towel.webp',
  'ease-mobility-shorts': '/images/products/demo/ease-mobility-shorts.webp',
  'flow-studio-jumpsuit': '/images/products/demo/flow-studio-jumpsuit.webp',
  'lumen-reflective-vest': '/images/products/demo/lumen-reflective-vest.webp',
  'pose-lightweight-joggers': '/images/products/demo/pose-lightweight-joggers.webp',
  'serene-yoga-top': '/images/products/demo/serene-yoga-top.webp',
  'stride-singlet': '/images/products/demo/stride-singlet.webp',
  'trail-runner-belt': '/images/products/demo/trail-runner-belt.webp',
  'stretch-band-set': '/images/products/demo/stretch-band-set.webp',
  'calm-oversized-crewneck': '/images/products/demo/calm-oversized-crewneck.webp',
  'core-duffel-bag': '/images/products/demo/core-duffel-bag.webp',
  'insight-running-socks-3-pack': '/images/products/demo/insight-running-socks-3-pack.webp',
  'zephyr-running-jacket': '/images/products/demo/zephyr-running-jacket.webp',
});

export const VERIFIED_EXTRA_PHOTOS = Object.freeze({
  'hydra-shaker-bottle': Object.freeze(['/images/products/demo/hydra-shaker-bottle-orange.webp']),
});

/** Slugs whose real photo in client/public/images/products/fallback is approved (mirror of the "approved" records in fallbackLedger.json). A test fails if the two drift apart. */
export const REVIEWED_BASE_SLUGS = Object.freeze(['current-swim-shorts', 'hydra-shaker-bottle', 'pace-running-tights']);

/** Slugs whose STORED photo is approved (mirror of APPROVED_PRODUCT_PHOTOS in the client). */
export const APPROVED_STORED_SLUGS = Object.freeze(['aura-seamless-sports-bra', 'flux-high-waist-leggings', 'elevate-longline-bra', 'grip-training-gloves', 'hydra-shaker-bottle']);

/** The approved primary photo of a product slug, or undefined. Never an inherited key such as "constructor". */
export function verifiedPhotoFor(slug) {
  return typeof slug === 'string' && Object.prototype.hasOwnProperty.call(VERIFIED_PHOTOS, slug) ? VERIFIED_PHOTOS[slug] : undefined;
}

/** A photo the admin uploaded and the API saved (see server/src/services/imageService.js). Same pattern as the client's UPLOADED_PHOTO. */
export const UPLOADED_PHOTO = /^\/uploads\/(?:products\/)?[a-f0-9]{32}\.webp$/;

/**
 * The image an order e-mail shows for an order line, following the same rules as the storefront:
 *  0. the admin's saved upload; 1. verified photo; 2. approved real photo in the fallback folder; 3. approved stored photo;
 *  4. otherwise the product's placeholder. A line without a product slug keeps its stored image (legacy lines).
 */
export function emailImageFor(slug, storedImage) {
  if (!slug) return storedImage;
  if (UPLOADED_PHOTO.test(storedImage ?? '')) return storedImage; // the admin's own saved upload (same rule as the storefront)
  const verified = verifiedPhotoFor(slug);
  if (verified) return verified;
  if (REVIEWED_BASE_SLUGS.includes(slug)) return `/images/products/fallback/${slug}.webp`;
  if (APPROVED_STORED_SLUGS.includes(slug)) return storedImage;
  return `/images/products/placeholders/${slug}.webp`;
}
