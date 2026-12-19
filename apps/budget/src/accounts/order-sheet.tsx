import { Sheet } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { useCommands } from '@kit/budget-core/data/hooks'
import type { Account } from '@kit/budget-core/data/rows'
import { FormEnd } from '../form-end.tsx'
import { Icon } from '../icon.tsx'
import { List } from '../list.tsx'
import { useSubmit } from '../submit.ts'

/** Changes the order accounts are listed in. `accounts` is every one in use, as they are now. */
export function OrderSheet({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const { orderAccounts } = useCommands()
  const { submit, busy, issues } = useSubmit(onClose)
  // Only the ids, so that saving goes by each account as it is by then.
  const [ids, setIds] = useState(() => accounts.map(({ id }) => id))
  const [moved, setMoved] = useState('')

  // One that was added on another device meanwhile goes last.
  const added = accounts.filter(({ id }) => !ids.includes(id))
  const ordered = [...ids.flatMap((id) => accounts.find((account) => account.id === id) ?? []), ...added]

  function move(account: Account, to: number) {
    if (to < 0 || to >= ordered.length) return
    const next = ordered.map(({ id }) => id).filter((id) => id !== account.id)
    next.splice(to, 0, account.id)
    setIds(next)
    setMoved(`${account.name} is now ${to + 1} of ${ordered.length}`)
  }

  return (
    <Sheet title="change the order" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit(() => orderAccounts(ordered))
        }}
      >
        <List>
          {ordered.map((account, n) => (
            <li key={account.id} className="flex min-h-14 items-center gap-1 py-1 pr-1 pl-4">
              <span className="min-w-0 flex-1 font-semibold break-words">{account.name}</span>
              {(['up', 'down'] as const).map((way) => {
                const to = way === 'up' ? n - 1 : n + 1
                return (
                  <button
                    key={way}
                    type="button"
                    aria-label={`move ${account.name} ${way}`}
                    // Not `disabled`: at either end of the list, that would drop the focus of whoever moved it there.
                    aria-disabled={to < 0 || to === ordered.length}
                    className="flex size-12 shrink-0 items-center justify-center rounded-xl active:bg-pressed aria-disabled:opacity-30"
                    onClick={() => move(account, to)}
                  >
                    <Icon name={way} />
                  </button>
                )
              })}
            </li>
          ))}
        </List>
        <p role="status" className="sr-only">
          {moved}
        </p>
        <FormEnd busy={busy} issues={issues} fields={[]} />
      </form>
    </Sheet>
  )
}
