import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sitemapPlugin } from './scripts/sitemapPlugin.mjs';

/**
 * The public address of the storefront. It lives in this committed file rather than in a .env file, so every build (local or hosted)
 * has it. A value set in the environment (VITE_SITE_URL) still wins, so a custom domain can replace it without editing code.
 */
export const PUBLIC_SITE_URL = 'https://vortex-client-1v29.vercel.app';
process.env.VITE_SITE_URL ||= PUBLIC_SITE_URL;

export default defineConfig(({ command }) => ({
  // Fictional sample policy text is shown by the dev server only; a production build gets "false" and drops it.
  define: { __DEMO_CONTENT__: JSON.stringify(command === 'serve') },
  // sitemap.xml is written at build time, with the site address above (or VITE_SITE_URL when set). See scripts/sitemapPlugin.mjs.
  plugins: [react(), sitemapPlugin()],
  build: {
    rollupOptions: {
      output: {
        // React and the router change rarely, the shop's own code changes often: separate files let a returning visitor keep the
        // framework from their browser cache after a deploy instead of downloading it again.
        manualChunks(id) {
          if (/node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|@remix-run)[\\/]/.test(id)) return 'react';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5000',
      '/uploads': 'http://localhost:5000',
    },
  },
}));
