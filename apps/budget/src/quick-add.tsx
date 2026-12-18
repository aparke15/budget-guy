import { Sheet } from '@kit/ui'
import { Link, useMatch } from 'react-router'
import { useAccounts } from '@kit/budget-core/data/hooks'
import { TransactionSheet } from './transactions/transaction-sheet.tsx'

/** Adds a transaction from anywhere. From an account's page, it starts on that account. */
export function QuickAdd({ onClose }: { onClose: () => void }) {
  const { data: accounts } = useAccounts()
  const match = useMatch('/accounts/:accountId/*')
  if (accounts?.some((account) => account.archived_at === null)) {
    return <TransactionSheet accountId={match?.params.accountId} onClose={onClose} />
  }
  return (
    <Sheet title="add transaction" onClose={onClose}>
      {accounts ? (
        <div className="flex flex-col gap-4">
          <p className="text-dim">a transaction needs an account to go in, and you don&apos;t have one yet.</p>
          <Link to="/accounts" onClick={onClose} className="flex min-h-12 items-center justify-center rounded-xl bg-ink px-4 font-semibold text-on-ink active:bg-ink-pressed">
            go to accounts
          </Link>
        </div>
      ) : (
        <p className="text-dim">this device hasn&apos;t loaded your accounts yet. it will once there&apos;s a connection.</p>
      )}
    </Sheet>
  )
}
