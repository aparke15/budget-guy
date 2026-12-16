import { missingFiles, privacyPage, pwa, repairScript, securityHeaders } from '@kit/platform/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

const NAME = 'budget guy'
const here = import.meta.dirname

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, ['VITE_', 'CONTACT_'])
  const given = (name: string) => env[name]?.trim() || undefined
  // Without a project there is no sign-in, so nothing it would load is allowed either.
  const supabaseUrl = given('VITE_SUPABASE_URL')
  const signIn = supabaseUrl !== undefined && given('VITE_SUPABASE_ANON_KEY') !== undefined

  return {
    plugins: [
      react(),
      tailwindcss(),
      securityHeaders({
        supabaseUrl,
        googleSignIn: signIn && given('VITE_GOOGLE_CLIENT_ID') !== undefined,
        turnstile: signIn && given('VITE_TURNSTILE_SITE_KEY') !== undefined,
      }),
      repairScript(NAME),
      missingFiles(),
      privacyPage({
        html: resolve(here, 'src/legal/privacy.html'),
        css: resolve(here, 'src/legal/privacy.css'),
        updated: '16 December 2026',
        contact: given('CONTACT_EMAIL'),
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
  }
})
