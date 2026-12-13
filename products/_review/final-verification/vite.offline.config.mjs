// Verification-only Vite config for a REAL API outage: /api is proxied to port 5051, where nothing listens.
// The browser therefore receives a real failure from the proxy (not a page.route injection).
export default {
  root: 'F:/vortex/client',
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: {
    port: 5181,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:5051',
      '/uploads': 'http://localhost:5051',
    },
  },
};
