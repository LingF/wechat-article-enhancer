import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

/**
 * 构建 background service worker（ES Module，manifest 中 type: module）。
 * 产物：dist/background.js（单文件，动态 import 全部内联）。
 */
export default defineConfig({
  publicDir: false,
  base: './',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'chrome120',
    sourcemap: false,
    rollupOptions: {
      input: fileURLToPath(new URL('./src/background/index.ts', import.meta.url)),
      output: {
        entryFileNames: 'background.js',
        format: 'es',
        inlineDynamicImports: true,
      },
    },
  },
});