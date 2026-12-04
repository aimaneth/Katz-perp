import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(async ({ command }) => {
  const plugins = [react(), tailwindcss()];
  if (command === 'serve') {
    const middlewarePath = path.resolve(import.meta.dirname, 'server', 'apiMiddleware.js');
    const { katzApiVitePlugin } = await import(pathToFileURL(middlewarePath).href);
    plugins.push(katzApiVitePlugin());
  }
  return {
    plugins,
    envDir: '../..',
    optimizeDeps: {
      exclude: ['@katz/sdk', '@katz/mcp']
    },
    build: {
      target: 'es2022',
      sourcemap: false
    }
  };
});
