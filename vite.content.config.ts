import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

/**
 * 构建内容脚本。MV3 内容脚本不能使用 ES Module，
 * 因此单独以 IIFE 单文件输出到 dist/content.js。
 * UI 使用 Shadow DOM，样式通过 `?inline` 内联，不产生独立 css 文件。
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
    cssCodeSplit: false,
    lib: {
      entry: fileURLToPath(new URL('./src/content/index.ts', import.meta.url)),
      name: 'WechatArticleEnhancer',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
});