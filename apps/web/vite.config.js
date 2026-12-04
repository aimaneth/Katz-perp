import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { katzApiVitePlugin } from './server/apiMiddleware.js';

export default defineConfig({
  plugins: [react(), tailwindcss(), katzApiVitePlugin()],
  envDir: '../..',
  optimizeDeps: {
    exclude: ['@katz/sdk', '@katz/mcp']
  },
  build: {
    target: 'es2022',
    sourcemap: false
  }
});
