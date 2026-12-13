import { productApprovedBaseSrc, productFallbackSrc } from './productFallback';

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
 * A photo the admin uploaded from their computer. The API decodes it, re-encodes it to WebP and stores it ONLY under /uploads/
 * (server/src/services/imageService.js), so this pattern is exactly what a saved upload looks like. The admin's upload and save
 * is the owner's review, so an uploaded photo is shown as it is. Catalogue and licensed photos keep their approval rules.
 */
export const UPLOADED_PHOTO = /^\/uploads\/(?:products\/)?[a-f0-9]{32}\.webp$/;
export function isUploadedPhoto(src: string | undefined | null): boolean {
  return !!src && UPLOADED_PHOTO.test(src);
}

/**
 * A photo stored as an external web address (for example a stock-site link). The storefront never shows one: its
 * licence and approval are not recorded here, so the product's own placeholder is shown instead.
 */
export function isExternalPhoto(src: string | undefined | null): boolean {
  return !!src && /^https?:\/\//i.test(src);
}

/**
 * Verified photos served straight from client/public, keyed by product slug. They do not depend on what MongoDB stores,
 * so a product can get its real photo without touching the database. An entry is a deliberate review decision and needs ALL of:
 *   1. the file client/public/images/products/demo/<slug>.webp (the path the server's LOCAL_IMAGE validator accepts),
 *   2. a visual check that the photo shows exactly this product, with no third-party logo and no identifiable stranger,
 *   3. a record with its source and licence in server/src/seed/demoImages.json (file = the same path).
 * `npm run check:images` and the tests fail if any of the three is missing. This is the PRIMARY photo of the product.
 * The server keeps an identical copy in server/src/seed/verifiedPhotos.js (a test fails if the two drift apart).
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

/**
 * Extra approved photos of a product, shown after its primary photo in the product gallery. Same three requirements as
 * VERIFIED_PHOTOS for each file, and the file name must be the slug plus a descriptive suffix (e.g. `<slug>-back.webp`),
 * never a number (`<slug>2.webp` is a placeholder, not an approved photo). Empty until a product needs more than one photo.
 */
export const VERIFIED_EXTRA_PHOTOS: Readonly<Record<string, readonly string[]>> = {
  // Hydra's primary photo is its approved black fallback photo; the orange one (orange is a catalogue colour) follows it.
  'hydra-shaker-bottle': ['/images/products/demo/hydra-shaker-bottle-orange.webp'],
};

export function verifiedPhoto(slug: string | undefined | null): string | undefined {
  return slug && Object.prototype.hasOwnProperty.call(VERIFIED_PHOTOS, slug) ? VERIFIED_PHOTOS[slug] : undefined;
}

export function verifiedExtras(slug: string | undefined | null): readonly string[] {
  return slug && Object.prototype.hasOwnProperty.call(VERIFIED_EXTRA_PHOTOS, slug) ? VERIFIED_EXTRA_PHOTOS[slug] : [];
}

/**
 * The image props for a product. Pass them straight to <Img>. The first available of:
 *  0. The photo the admin uploaded (a saved /uploads/ image), exactly as saved.
 *  1. The approved photo from VERIFIED_PHOTOS (whatever the database stores).
 *  2. The approved real photo in the fallback folder (status "approved" in fallbackStatus.ts).
 *  3. An approved stored photo (APPROVED_PRODUCT_PHOTOS), with the placeholder as the fallback if it fails to load.
 *  4. Otherwise the product's placeholder. A rejected, pending or unreviewed photo is never shown; the placeholder is.
 * Every product has a placeholder, and <Img> shows its plain branded block only if even that cannot load.
 */
export function productImage(slug: string | undefined | null, photo: string | undefined | null): { src?: string; fallbackSrc?: string } {
  const placeholder = productFallbackSrc(slug);
  if (isUploadedPhoto(photo)) return { src: photo as string, fallbackSrc: placeholder };
  const verified = verifiedPhoto(slug);
  if (verified) return { src: verified, fallbackSrc: placeholder };
  const reviewed = productApprovedBaseSrc(slug);
  if (reviewed) return { src: reviewed, fallbackSrc: placeholder };
  if (isApprovedPhoto(slug)) return { src: photo && !isExternalPhoto(photo) ? photo : placeholder, fallbackSrc: placeholder };
  return { src: placeholder };
}

/**
 * The ONE rule for a product's primary (cover) image, used by the product card, the gallery's first picture and everything else
 * that shows "the" photo of a product. It looks at the whole photo list, because the first stored entry is often only the seed placeholder
 * while the admin's saved uploads come after it. In order:
 *  1. The cover (first entry) is a saved upload: that upload.
 *  2. The product has a verified or reviewed photo, or an approved stored photo: that photo (a later upload never replaces it as the cover).
 *  3. Otherwise the first saved upload, if any.
 *  4. Otherwise the product's own placeholder.
 */
export function productCover(slug: string | undefined | null, photos: readonly (string | undefined | null)[] | undefined | null): { src?: string; fallbackSrc?: string } {
  const list = photos ?? [];
  const cover = list[0];
  if (isUploadedPhoto(cover) || verifiedPhoto(slug) || productApprovedBaseSrc(slug) || isApprovedPhoto(slug)) return productImage(slug, cover);
  const upload = list.find(isUploadedPhoto);
  return upload ? { src: upload, fallbackSrc: productFallbackSrc(slug) } : productImage(slug, cover);
}

/**
 * Every image of a product's gallery, in display order, each as <Img> props. Its FIRST picture is always productCover(), so the card and the
 * product page agree. Every picture belongs to this product: its own verified/reviewed photo and extras, its approved stored photos,
 * or an upload saved on this product.
 *  - Cover is a saved upload: the saved uploads, in order.
 *  - Verified or reviewed product: that photo first, then its approved extras, then any saved uploads.
 *  - Approved product: one entry per stored photo (uploads shown as uploaded).
 *  - Any other product: its saved uploads, or a single placeholder entry.
 */
export function productGallery(slug: string | undefined | null, photos: readonly (string | undefined | null)[]): { src?: string; fallbackSrc?: string }[] {
  const placeholder = productFallbackSrc(slug);
  const list = photos ?? [];
  const uploads = list.filter(isUploadedPhoto) as string[];
  const own = (srcs: (string | undefined)[]) => [...new Set(srcs.filter((s): s is string => !!s))].map((src) => ({ src, fallbackSrc: placeholder }));
  if (isUploadedPhoto(list[0])) return own(uploads);
  const primary = verifiedPhoto(slug) ?? productApprovedBaseSrc(slug);
  if (primary) return own([primary, ...verifiedExtras(slug), ...uploads]);
  const stored = list.filter((photo) => !!photo && !isExternalPhoto(photo));
  if (isApprovedPhoto(slug) && stored.length) return stored.map((photo) => productImage(slug, photo));
  if (uploads.length) return own(uploads);
  return [productImage(slug, undefined)];
}

/**
 * The picture a product card shows while the mouse is over it: the product's OWN placeholder, selected on its own from the placeholder
 * registry (productFallbackSrc). It is never the second gallery photo and never another product's placeholder. Returns undefined when
 * there is nothing to swap to (no valid slug, or the card is already showing that very placeholder).
 */
export function productHoverPlaceholder(slug: string | undefined | null, shownSrc: string | undefined | null): string | undefined {
  const placeholder = productFallbackSrc(slug);
  return placeholder && placeholder !== shownSrc ? placeholder : undefined;
}

/**
 * What a product card shows while the mouse is over it, chosen for THIS product only:
 *  1. Its own secondary picture: the first picture of productGallery() after the primary one (a saved upload on this product, its approved
 *     extra, or its approved second stored photo). The gallery already enforces the approval rules, so nothing unrelated can appear.
 *     The placeholder and numbered fallback-folder variants are never a "secondary picture".
 *  2. Otherwise its own placeholder (the behaviour of products with no secondary picture).
 *  3. Otherwise nothing: the card keeps showing the primary image.
 */
export function productHoverImage(
  slug: string | undefined | null,
  photos: readonly (string | undefined | null)[] | undefined | null,
  shownSrc: string | undefined | null,
): { src: string; kind: 'secondary' | 'placeholder' } | undefined {
  const placeholder = productFallbackSrc(slug);
  const second = productGallery(slug, photos ?? []).find((g, i) => i > 0 && !!g.src && g.src !== shownSrc && g.src !== placeholder);
  if (second?.src) return { src: second.src, kind: 'secondary' };
  const own = productHoverPlaceholder(slug, shownSrc);
  return own ? { src: own, kind: 'placeholder' } : undefined;
}
