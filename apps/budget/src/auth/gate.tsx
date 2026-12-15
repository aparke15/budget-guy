import { AuthGate, type Auth } from '@kit/auth'
import type { ThemeController } from '@kit/theme'
import type { ReactNode } from 'react'
import { useScheme } from './scheme.ts'

export const APP_NAME = 'budget guy'

/** Nothing in the app shows or stores anything until someone has signed in. */
export function Gate({
  auth,
  theme,
  googleClientId,
  turnstileSiteKey,
  children,
}: {
  /** Nothing in a build with no Supabase project set. */
  auth: Auth | null
  theme: ThemeController
  googleClientId?: string | undefined
  turnstileSiteKey?: string | undefined
  children: ReactNode
}) {
  const scheme = useScheme(theme)
  return (
    <AuthGate
      auth={auth}
      appName={APP_NAME}
      scheme={scheme}
      googleClientId={googleClientId}
      turnstileSiteKey={turnstileSiteKey}
      // A page of its own, outside the app, so it can be read before signing in.
      privacyHref="/privacy"
    >
      {children}
    </AuthGate>
  )
}
