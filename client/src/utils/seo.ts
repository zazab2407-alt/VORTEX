/** Page metadata rules. Pure functions: the <Seo> component, the build (sitemap) and the tests all use them. */
export const DEFAULT_DESCRIPTION = 'Shop VORTEX sportswear for training, running and everyday wear.';

/** Public pages that belong in the sitemap. Product pages are public too, but only the database knows their addresses. */
export const PUBLIC_ROUTES: Record<string, string> = {
  '/': DEFAULT_DESCRIPTION,
  '/shop': 'Browse VORTEX sportswear and filter by category, size, colour and price.',
  '/faq': 'Answers to common questions about shopping at VORTEX.',
  '/contact': 'Send a message to the VORTEX team.',
  '/privacy': 'How VORTEX handles your personal information.',
  '/returns': 'Returns information for VORTEX orders.',
  '/credits': 'Attribution for the photographs used on VORTEX.',
};

/** Account, order, purchase and admin pages. Kept out of search engines (listed again in public/robots.txt). */
export const PRIVATE_ROOTS = [
  '/admin', '/account', '/orders', '/cart', '/checkout', '/order-confirmation', '/wishlist', '/track-order',
  '/login', '/register', '/forgot-password', '/reset-password', '/verify-email',
];

const clean = (pathname: string) => pathname.replace(/\/+$/, '') || '/';

export interface RouteSeo { path: string; description: string; index: boolean }

export function routeSeo(pathname: string): RouteSeo {
  const path = clean(pathname);
  const known = Object.prototype.hasOwnProperty.call(PUBLIC_ROUTES, path) ? PUBLIC_ROUTES[path] : undefined;
  const product = /^\/product\/[^/]+$/.test(path);
  // Anything not known to be public (private pages and unknown addresses alike) is not indexed
  return { path, description: known ?? DEFAULT_DESCRIPTION, index: known !== undefined || product };
}

/** A site address is only used when it is a real http(s) URL; the project does not assume a domain. */
export function siteOrigin(value: string | undefined): string | null {
  try {
    const url = new URL((value ?? '').trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch { return null; }
}

/** The public address of a product page. Must match the storefront route /product/:slug. */
export const productPath = (slug: string): string => `/product/${encodeURIComponent(slug)}`;

/** A slug the sitemap may publish: one path segment, nothing that could break out of a URL or an XML element. */
export const isSitemapSlug = (slug: unknown): slug is string => typeof slug === 'string' && slug.length >= 1 && slug.length <= 200 && !/[\s/\\?#%<>"'&]/.test(slug) && slug !== '.' && slug !== '..';

/** The sitemaps.org limit for one file. */
export const SITEMAP_MAX_URLS = 50_000;

const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The static public pages plus one entry per product slug. Slugs come from the PUBLIC product API (active, not deleted), are checked
 * with isSitemapSlug, de-duplicated, and capped at the sitemap limit. With no slugs it is exactly the static sitemap.
 */
export function sitemapXml(origin: string, productSlugs: readonly string[] = []): string {
  const paths = [...Object.keys(PUBLIC_ROUTES)];
  const seen = new Set(paths);
  for (const slug of productSlugs) {
    if (!isSitemapSlug(slug)) continue;
    const path = productPath(slug);
    if (seen.has(path)) continue;
    seen.add(path); paths.push(path);
  }
  const urls = paths.slice(0, SITEMAP_MAX_URLS).map((path) => `  <url><loc>${xmlText(origin + path)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** A description for a product page: one line, short enough for a search result. */
export function shortDescription(text: string | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= 160) return flat || DEFAULT_DESCRIPTION;
  return `${flat.slice(0, 157).replace(/\s+\S*$/, '')}...`;
}
