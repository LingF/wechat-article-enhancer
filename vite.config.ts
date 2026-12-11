import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

/**
 * 构建 options.html（扩展页面，ES Module）。
 * 产物：dist/options.html、dist/assets/*
 */
export default defineConfig({
  root: rootDir,
  base: './',
  publicDir: 'public',
  plugins: [vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: false,
    cssCodeSplit: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        options: fileURLToPath(new URL('./options.html', import.meta.url)),
      },
    },
  },
});