// Vite plugin that writes dist/sitemap.xml (and the Sitemap line of robots.txt) at build time.
//
// A sitemap needs full addresses, so it is written only when the owner sets VITE_SITE_URL. No domain is guessed.
// It lists the public pages and every publicly visible product, read from the PUBLIC catalogue API (so inactive, hidden and deleted
// products can never appear). The API is read from SITEMAP_API_URL when set, otherwise from the site address itself (the API is
// normally served under the same domain). If the API cannot be read (first deployment, API down, network error), the sitemap is still
// written with the public pages only and the build says so: it never stops the build and never invents product addresses.
import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { siteOrigin, sitemapXml } from '../src/utils/seo.ts';
import { fetchProductSlugs } from '../src/utils/sitemapProducts.ts';

export function sitemapPlugin({ env = process.env, fetchSlugs = fetchProductSlugs } = {}) {
  let outDir = '';
  let origin = null;
  let warn = () => {};
  return {
    name: 'vortex-sitemap',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      origin = siteOrigin(config.env.VITE_SITE_URL);
      warn = (message) => config.logger.warn(message);
      if (!origin) config.logger.warn('VITE_SITE_URL is not set (or not a http(s) URL): no sitemap.xml will be generated.');
    },
    async closeBundle() {
      if (!origin) return;
      const apiBase = siteOrigin(env.SITEMAP_API_URL) ?? origin;
      let slugs = [];
      try {
        slugs = await fetchSlugs(apiBase);
        if (!slugs.length) warn(`sitemap.xml: ${apiBase} lists no products, so only the public pages are included.`);
      } catch (err) {
        warn(`sitemap.xml: product pages were NOT added (${err instanceof Error ? err.message : String(err)}). Only the public pages are included. Set SITEMAP_API_URL to a reachable API to include products.`);
      }
      writeFileSync(resolve(outDir, 'sitemap.xml'), sitemapXml(origin, slugs));
      appendFileSync(resolve(outDir, 'robots.txt'), `\nSitemap: ${origin}/sitemap.xml\n`);
    },
  };
}
