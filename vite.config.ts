import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: './dist',
  build: {
    outDir: './.cloudflare/client',
    emptyOutDir: true
  },
  environments: {
    worker: { build: { sourcemap: true } }
  },
  plugins: [cloudflare({ viteEnvironment: { name: 'worker' } })]
});
