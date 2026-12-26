import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  envPrefix: ['VITE_', 'vite_'],
  plugins: [
    react(),
    VitePWA({
      // "prompt": a new version waits until the user taps reload, so an
      // update never reloads the page in the middle of entering a transaction.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'pwa/apple-touch-icon-180.png'],
      manifest: {
        name: 'budget guy',
        short_name: 'budget guy',
        description: 'local-first budgeting with optional cloud sync',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f9fafb',
        theme_color: '#111827',
        icons: [
          { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/pwa/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        // SPA: serve the app shell for any in-app route while offline.
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Made by the PWA plugin, with no file behind it, which Vitest cannot load on Windows.
    alias: {
      'virtual:pwa-register/react': fileURLToPath(new URL('./src/app/pwa/pwa-register.stub.ts', import.meta.url)),
    },
  },
})
