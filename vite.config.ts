import tailwindcss from '@tailwindcss/vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import type { PluginOption } from '@voidzero-dev/vite-plus-core';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  plugins: [svelte(), tailwindcss()] as unknown as PluginOption[],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(import.meta.dirname, 'popup.html'),
        options: resolve(import.meta.dirname, 'options.html'),
        background: resolve(import.meta.dirname, 'src/background.ts'),
      },
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
  lint: {
    ignorePatterns: ['dist/**', 'node_modules/**', '.agents/**', '.history/**'],
    options: {
      typeAware: true,
    },
  },
  fmt: {
    ignorePatterns: [
      'dist/**',
      'node_modules/**',
      '.agents/**',
      '.history/**',
      'CHANGELOG.md',
      'public/manifest.json',
      '.release-please-manifest.json',
    ],
    semi: true,
    singleQuote: true,
  },
});
