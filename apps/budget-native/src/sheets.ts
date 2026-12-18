import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account, Balance, Category, Occurrence, RecurringRule, Transaction } from '@kit/budget-core/data/rows'
import { useRouter } from 'expo-router'
import { useCallback } from 'react'
import type { PlanFormProps } from './plan/plan-form.tsx'

/**
 * A form that slides up over the screen, and the record it's about as it was when it was opened: a
 * change that arrives meanwhile isn't overwritten unseen. A route can't carry a record, so the one
 * sheet route (`app/(app)/sheet.tsx`) picks it up from here.
 */
export type SheetRequest =
  | { sheet: 'transaction'; transaction: Transaction }
  | { sheet: 'account'; account?: Shown<Account> }
  | { sheet: 'adjust'; account: Account; balance: Balance & { outdated: boolean } }
  | { sheet: 'order'; accounts: Account[] }
  /** One date a rule falls on, to post or skip, with the rule if this phone has it. */
  | { sheet: 'occurrence'; occurrence: Occurrence; rule: RecurringRule | undefined }
  /** A rule to edit, or a new one for the account. */
  | { sheet: 'rule'; rule?: RecurringRule; accountId?: string }
  /** A category to edit, or a new one of a kind. `onSaved` gets it as it was saved, for whoever asked for it. */
  | { sheet: 'category'; category?: Category; kind?: Category['kind']; onSaved?: (category: Category) => void }
  | ({ sheet: 'plan' } & PlanFormProps)

let asked: SheetRequest | null = null

/** What the sheet that's opening is for. Null if it was opened some other way, with nothing to show. */
export const sheetRequest = (): SheetRequest | null => asked

/** Called when a sheet goes away, so that one opened later by a link doesn't show what this one was for. */
export function forgetSheet(request: SheetRequest | null): void {
  if (asked === request) asked = null
}

/** Opens a sheet. */
export function useOpenSheet(): (request: SheetRequest) => void {
  const router = useRouter()
  return useCallback(
    (request) => {
      asked = request
      router.push('/sheet')
    },
    [router],
  )
}
