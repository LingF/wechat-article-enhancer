/** e2e 构建：把分享图渲染打成 IIFE，供真实 Chrome 里验证 canvas 与二维码。 */

import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  base: './',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: '.e2e-dist',
    emptyOutDir: false,
    target: 'chrome120',
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL('./src/e2e/share-preview.ts', import.meta.url)),
      name: 'SharePreview',
      formats: ['iife'],
      fileName: () => 'share-preview.js',
    },
  },
});