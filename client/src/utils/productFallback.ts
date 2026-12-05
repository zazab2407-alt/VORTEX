/**
 * Per-product fallback image, shown only when a product's own photo fails to load.
 * One file per product, named after its slug: client/public/images/products/fallback/<slug>.webp
 * (built by server/scripts/build-fallbacks.mjs). It is a branded illustration labelled "Product photo coming soon",
 * never a photograph, so it cannot misrepresent the product. Returns undefined for anything that is not a plain slug.
 */
export function productFallbackSrc(slug: string | undefined | null): string | undefined {
  return slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? `/images/products/fallback/${slug}.webp` : undefined;
}
