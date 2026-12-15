import { missingFiles, privacyPage, pwa, repairScript, securityHeaders } from '@kit/platform/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

const NAME = 'budget guy'
const here = import.meta.dirname

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    securityHeaders(),
    repairScript(NAME),
    missingFiles(),
    privacyPage({
      html: resolve(here, 'src/legal/privacy.html'),
      css: resolve(here, 'src/legal/privacy.css'),
      updated: '14 December 2026',
      contact: loadEnv(mode, here, 'CONTACT_')['CONTACT_EMAIL'],
    }),
    pwa({
      name: NAME,
      description: 'a budget you keep by hand, for every account.',
      // Behind the icon while the app opens.
      background_color: '#111827',
      theme_color: '#111827',
      icons: [
        { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    }),
  ],
}))
