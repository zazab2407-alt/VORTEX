import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { routeSeo, siteOrigin } from '../utils/seo';

/** Creates the tag on first use, then updates it. `null` removes it. */
export function setHeadTag(selector: string, tag: 'meta' | 'link', attributes: Record<string, string> | null) {
  let el = document.head.querySelector(selector);
  if (!attributes) { el?.remove(); return; }
  if (!el) { el = document.createElement(tag); document.head.appendChild(el); }
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
}

export const setDescription = (content: string) => {
  setHeadTag('meta[name="description"]', 'meta', { name: 'description', content });
  setHeadTag('meta[property="og:description"]', 'meta', { property: 'og:description', content });
};
export const setNoIndex = (noindex: boolean) => setHeadTag('meta[name="robots"]', 'meta', noindex ? { name: 'robots', content: 'noindex' } : null);

/** The default social-preview image: a real file in client/public (a test checks that it exists). */
export const SHARE_IMAGE = '/images/site/hero.webp';

/** Default metadata for the current route. Render it before the routes, so a page's own effects can refine it. */
export default function Seo() {
  const { pathname } = useLocation();
  useEffect(() => {
    const seo = routeSeo(pathname);
    const origin = siteOrigin(import.meta.env.VITE_SITE_URL) ?? window.location.origin;
    setDescription(seo.description);
    setNoIndex(!seo.index);
    setHeadTag('link[rel="canonical"]', 'link', seo.index ? { rel: 'canonical', href: `${origin}${seo.path}` } : null);
    // Social previews need ABSOLUTE urls. index.html only has relative fallbacks, so they are made absolute here from the real origin.
    setHeadTag('meta[property="og:image"]', 'meta', { property: 'og:image', content: `${origin}${SHARE_IMAGE}` });
    setHeadTag('meta[property="og:url"]', 'meta', seo.index ? { property: 'og:url', content: `${origin}${seo.path}` } : null);
  }, [pathname]);
  return null;
}
