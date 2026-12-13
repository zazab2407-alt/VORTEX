// Verification-only Vite config: runs the SAME client source on port 5180 and proxies /api and /uploads to the verification API
// on port 5050 (vortex_test_browser). Does not modify client/vite.config.ts.
export default {
  root: 'F:/vortex/client',
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:5050',
      '/uploads': 'http://localhost:5050',
    },
  },
};
