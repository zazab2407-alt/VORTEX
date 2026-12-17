// Preview of the PRODUCTION build (client/dist) with /api and /uploads proxied to the audit API on 5099.
import { defineConfig } from 'file:///F:/vortex/client/node_modules/vite/dist/node/index.js';
export default defineConfig({
  root: 'F:/vortex/client',
  preview: { port: 5174, strictPort: true, proxy: { '/api': 'http://localhost:5099', '/uploads': 'http://localhost:5099' } },
});
