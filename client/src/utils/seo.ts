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

export function sitemapXml(origin: string): string {
  const urls = Object.keys(PUBLIC_ROUTES).map((path) => `  <url><loc>${origin}${path}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** A description for a product page: one line, short enough for a search result. */
export function shortDescription(text: string | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= 160) return flat || DEFAULT_DESCRIPTION;
  return `${flat.slice(0, 157).replace(/\s+\S*$/, '')}...`;
}
