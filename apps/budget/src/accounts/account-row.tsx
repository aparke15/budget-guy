import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Amount } from '../amount.tsx'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account, Balance } from '@kit/budget-core/data/rows'
import { Late } from '../freshness.tsx'

/** An account and what's in it, with a line about it under its name. Opens the account. */
export function AccountRow({ account, balance, children }: { account: Shown<Account>; balance: (Balance & { outdated: boolean }) | undefined; children?: ReactNode }) {
  return (
    <li>
      <Link to={`/accounts/${account.id}`} className="flex min-h-16 items-center justify-between gap-3 px-4 py-2 active:bg-pressed">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold break-words">{account.name}</span>
          {children && <span className="block text-sm text-dim">{children}</span>}
        </span>
        <span className="flex flex-col items-end">
          {balance && <Amount cents={balance.current_cents} className="font-semibold" />}
          {account.waiting ? <Late>not sent yet</Late> : balance?.outdated && <Late>missing your latest changes</Late>}
        </span>
      </Link>
    </li>
  )
}
