/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'favicon-32.png',
        'icons/icon.svg',
        'icons/favicon.svg',
        'icons/apple-touch-icon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
      ],
      manifest: {
        name: 'Wavdeck',
        short_name: 'Wavdeck',
        description: 'Personal offline-first local music library and player.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0A0B0E',
        theme_color: '#0A0B0E',
        categories: ['music', 'entertainment'],
        icons: [
          {
            src: '/icons/icon-192.png?v=4',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png?v=4',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable-512.png?v=4',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache app shell + ONLY the bundled CC0 demo pack under /demo/.
        // Arbitrary user audio files are NEVER cached by Workbox (they live in IndexedDB).
        globPatterns: [
          '**/*.{js,css,html,svg,png,ico,woff,woff2,ttf,webmanifest}',
          'demo/*.m4a',
          'demo/*.json',
        ],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/manifest$/, /^\/audio\//, /^\/sync\//],
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // IMPORTANT: No runtime caching for audio blobs, blob: URLs, or IndexedDB.
        runtimeCaching: [],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  worker: {
    format: 'es',
  },
  build: {
    target: ['es2022', 'safari16'],
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/tests/**/*.test.ts', 'src/tests/**/*.test.tsx'],
  },
});
