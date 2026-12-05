import { productFallbackSrc } from './productFallback';

/**
 * Products whose current photo was checked by eye and matches the product. Only these show their own photo.
 * Every other product shows its own placeholder instead, and its photo file is never rendered, because
 * the photos for those products do not match them (a shoe for a bag, a treadmill for a jacket...).
 * Adding a slug here is a deliberate review decision: check the photo against the product first.
 */
export const APPROVED_PRODUCT_PHOTOS: ReadonlySet<string> = new Set([
  'aura-seamless-sports-bra',
  'flux-high-waist-leggings',
  'elevate-longline-bra',
  'grip-training-gloves',
  'hydra-shaker-bottle',
]);

export function isApprovedPhoto(slug: string | undefined | null): boolean {
  return !!slug && APPROVED_PRODUCT_PHOTOS.has(slug);
}

/**
 * Verified photos served straight from client/public, keyed by product slug. They do not depend on what MongoDB stores,
 * so a product can get its real photo without touching the database. An entry is a deliberate review decision and needs ALL of:
 *   1. the file client/public/images/products/demo/<slug>.webp (the path the server's LOCAL_IMAGE validator accepts),
 *   2. a visual check that the photo shows exactly this product, with no third-party logo and no identifiable stranger,
 *   3. a record with its source and licence in server/src/seed/demoImages.json (file = the same path).
 * `npm run check:images` and the tests fail if any of the three is missing. Empty until a photo has passed all three.
 */
export const VERIFIED_PHOTOS: Readonly<Record<string, string>> = {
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
};

export function verifiedPhoto(slug: string | undefined | null): string | undefined {
  return slug && Object.prototype.hasOwnProperty.call(VERIFIED_PHOTOS, slug) ? VERIFIED_PHOTOS[slug] : undefined;
}

/**
 * The image props for a product. Pass them straight to <Img>.
 *  - Product with a verified photo in VERIFIED_PHOTOS: that photo (whatever the database stores), placeholder as the fallback.
 *  - Approved product: its own stored photo, with its placeholder as the fallback if the photo fails to load.
 *  - Any other product: its placeholder only. The stored photo is never used, so a wrong photo cannot appear.
 * <Img> then shows its plain branded block if even the placeholder is missing, so nothing renders broken.
 */
export function productImage(slug: string | undefined | null, photo: string | undefined | null): { src?: string; fallbackSrc?: string } {
  const placeholder = productFallbackSrc(slug);
  const verified = verifiedPhoto(slug);
  if (verified) return { src: verified, fallbackSrc: placeholder };
  if (isApprovedPhoto(slug)) return { src: photo ?? placeholder, fallbackSrc: placeholder };
  return { src: placeholder };
}
