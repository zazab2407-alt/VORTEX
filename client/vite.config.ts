import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sitemapPlugin } from './scripts/sitemapPlugin.mjs';

export default defineConfig(({ command }) => ({
  // Fictional sample policy text is shown by the dev server only; a production build gets "false" and drops it.
  define: { __DEMO_CONTENT__: JSON.stringify(command === 'serve') },
  // sitemap.xml is written at build time when VITE_SITE_URL is set (see scripts/sitemapPlugin.mjs).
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
