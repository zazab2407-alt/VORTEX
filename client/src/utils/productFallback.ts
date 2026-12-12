import { FALLBACK_STATUS } from '../data/fallbackStatus';

/**
 * How a product's images are chosen (see also utils/productImage.ts):
 *  1. A real photo that is approved (its status in client/src/data/fallbackStatus.ts is "approved") is shown.
 *  2. Otherwise the product's PLACEHOLDER is shown: client/public/images/products/placeholders/<slug>.webp.
 *     Every product always has one. A rejected, pending, unreviewed or missing real photo never leaves a blank block.
 *  3. A numbered copy such as <slug>2.webp is never a product photo.
 *
 * The status file is generated from server/src/seed/fallbackLedger.json: run `npm run sync:fallback` after reviewing a change.
 */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const hasStatus = (slug: string) => Object.prototype.hasOwnProperty.call(FALLBACK_STATUS, slug);

/** The product's placeholder. Available for every valid slug. */
export function productFallbackSrc(slug: string | undefined | null): string | undefined {
  return slug && SLUG.test(slug) ? `/images/products/placeholders/${slug}.webp` : undefined;
}

/** The product's own real photo from the fallback folder, only when it has been approved. Otherwise undefined. */
export function productApprovedBaseSrc(slug: string | undefined | null): string | undefined {
  if (!slug || !SLUG.test(slug)) return undefined;
  return hasStatus(slug) && FALLBACK_STATUS[slug] === 'approved' ? `/images/products/fallback/${slug}.webp` : undefined;
}
