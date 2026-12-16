import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

function bitmaeLazyDevApiPlugin() {
  let savedConfig = null;
  let innerPromise = null;
  const loadInner = async () => {
    if (!innerPromise) {
      const middlewarePath = path.resolve(import.meta.dirname, 'server', 'apiMiddleware.js');
      innerPromise = import(pathToFileURL(middlewarePath).href).then(async (m) => {
        const plugin = m.bitmaeApiVitePlugin();
        if (savedConfig) await plugin.configResolved?.(savedConfig);
        return plugin;
      });
    }
    return innerPromise;
  };

  return {
    name: 'bitmae-lazy-dev-api',
    configResolved(config) {
      savedConfig = config;
    },
    async configureServer(server) {
      const inner = await loadInner();
      return inner.configureServer?.(server);
    },
    async configurePreviewServer(server) {
      const inner = await loadInner();
      return inner.configurePreviewServer?.(server);
    }
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    bitmaeLazyDevApiPlugin(),
    nodePolyfills({
      globals: { Buffer: true, process: true, global: true },
      protocolImports: true,
    }),
  ],
  envDir: '../..',
  optimizeDeps: {
    exclude: ['@bitmae/sdk', '@bitmae/mcp']
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('@solana/web3.js') ||
            id.includes('tweetnacl') ||
            id.includes('@solana/kit')
          ) {
            return 'solana-vendor';
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (id.includes('packages/bitmae-sdk') || id.includes('node_modules/@bitmae/sdk')) {
            return 'sdk-vendor';
          }
          if (id.includes('lightweight-charts')) {
            return 'charts-vendor';
          }
          if (id.includes('lucide-react')) {
            return 'icons-vendor';
          }
        },
      },
    },
  }
});
