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

/** Default metadata for the current route. Render it before the routes, so a page's own effects can refine it. */
export default function Seo() {
  const { pathname } = useLocation();
  useEffect(() => {
    const seo = routeSeo(pathname);
    const origin = siteOrigin(import.meta.env.VITE_SITE_URL) ?? window.location.origin;
    setDescription(seo.description);
    setNoIndex(!seo.index);
    setHeadTag('link[rel="canonical"]', 'link', seo.index ? { rel: 'canonical', href: `${origin}${seo.path}` } : null);
  }, [pathname]);
  return null;
}
