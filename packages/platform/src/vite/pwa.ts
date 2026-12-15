import type { Plugin } from 'vite'
import { VitePWA, type ManifestOptions } from 'vite-plugin-pwa'
import { MISSING_FILE_PAGE } from './missing-files.ts'

/**
 * An installable app that opens offline. A new version waits until the person accepts it (see
 * `watchForUpdates` in @kit/platform/client), so an update never reloads the page mid-entry.
 */
export function pwa(manifest: Partial<ManifestOptions> & Pick<ManifestOptions, 'name' | 'description' | 'icons'>): Plugin[] {
  return VitePWA({
    registerType: 'prompt',
    manifest: {
      short_name: manifest.name,
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#000000',
      theme_color: '#000000',
      ...manifest,
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      globIgnores: [`**/${MISSING_FILE_PAGE}`],
      // Any page of the app opens offline. Files and the privacy page are never answered with it.
      navigateFallback: '/index.html',
      navigateFallbackDenylist: [/^\/privacy\b/, /^[^?]*\.\w+(\?|$)/],
      cleanupOutdatedCaches: true,
    },
  })
}
