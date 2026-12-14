import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { siteOrigin, sitemapXml } from './src/utils/seo';

/** A sitemap needs full addresses, so it is written only when the owner sets VITE_SITE_URL. No domain is guessed. */
function sitemap(): Plugin {
  let outDir = '';
  let origin: string | null = null;
  return {
    name: 'vortex-sitemap',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      origin = siteOrigin(config.env.VITE_SITE_URL);
      if (!origin) config.logger.warn('VITE_SITE_URL is not set (or not a http(s) URL): no sitemap.xml will be generated.');
    },
    closeBundle() {
      if (!origin) return;
      writeFileSync(resolve(outDir, 'sitemap.xml'), sitemapXml(origin));
      appendFileSync(resolve(outDir, 'robots.txt'), `\nSitemap: ${origin}/sitemap.xml\n`);
    },
  };
}

export default defineConfig(({ command }) => ({
  // Fictional sample policy text is shown by the dev server only; a production build gets "false" and drops it.
  define: { __DEMO_CONTENT__: JSON.stringify(command === 'serve') },
  plugins: [react(), sitemap()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5000',
      '/uploads': 'http://localhost:5000',
    },
  },
}));
