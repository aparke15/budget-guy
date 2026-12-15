import { Account } from '@kit/auth'
import type { ThemeController } from '@kit/theme'
import { ThemePicker } from '@kit/theme/picker'
import { Screen } from './screen.tsx'

export function More({ theme }: { theme: ThemeController }) {
  return (
    <Screen title="more">
      <section aria-labelledby="theme-heading" className="flex flex-col gap-2">
        <h2 id="theme-heading" className="text-sm font-semibold text-dim">
          theme
        </h2>
        <ThemePicker controller={theme} />
      </section>
      {/* Who is signed in, signing out, and deleting the account. */}
      <Account />
      {/* A page of its own, outside the app. */}
      <a href="/privacy" className="flex min-h-12 items-center underline underline-offset-4">
        privacy policy
      </a>
    </Screen>
  )
}
