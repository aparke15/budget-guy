import { Account } from '@kit/auth'
import type { ThemeController } from '@kit/theme'
import { ThemePicker } from '@kit/theme/picker'
import { LastBackup } from '../backup.tsx'
import { DeleteBudget } from '../delete-budget.tsx'
import { RowLink, Screen } from './screen.tsx'

export function More({ theme }: { theme: ThemeController }) {
  return (
    <Screen title="more">
      <div className="flex flex-col gap-2">
        <RowLink to="/more/categories">categories</RowLink>
        <RowLink to="/more/recurring">recurring transactions</RowLink>
      </div>
      <section aria-labelledby="theme-heading" className="flex flex-col gap-2">
        <h2 id="theme-heading" className="text-sm font-semibold text-dim">
          theme
        </h2>
        <ThemePicker controller={theme} />
      </section>
      <section aria-labelledby="budget-heading" className="flex flex-col gap-2">
        <h2 id="budget-heading" className="text-sm font-semibold text-dim">
          budget
        </h2>
        <LastBackup />
        <DeleteBudget />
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
