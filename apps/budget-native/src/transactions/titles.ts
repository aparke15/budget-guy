import type { TxnKind } from '@kit/budget-core/data/rows'

/** What the sheet is called when it edits a transaction of each kind. */
export const TITLES: Record<TxnKind, string> = {
  standard: 'edit transaction',
  transfer: 'edit transfer',
  opening: 'edit opening balance',
  adjustment: 'edit adjustment',
}
