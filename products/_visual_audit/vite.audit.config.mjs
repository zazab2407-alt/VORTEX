// Visual-audit dev server config (does NOT replace client/vite.config.ts): same React plugin, but proxies /api and /uploads to the
// isolated audit API on port 5099 instead of the default port 5000, which belongs to another session.
import { defineConfig } from 'file:///F:/vortex/client/node_modules/vite/dist/node/index.js';
import react from 'file:///F:/vortex/client/node_modules/@vitejs/plugin-react/dist/index.js';

export default defineConfig({
  root: 'F:/vortex/client',
  plugins: [react()],
  server: { port: 5174, strictPort: true, proxy: { '/api': 'http://localhost:5099', '/uploads': 'http://localhost:5099' } },
});

