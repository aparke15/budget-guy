import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account, Balance } from '@kit/budget-core/data/rows'
import { Late, Row } from '@kit/ui-native'
import type { ReactNode } from 'react'
import { Amount } from './amount.tsx'

/** An account and what's in it, with a line about it under its name. */
export function AccountRow({ account, balance, children }: { account: Shown<Account>; balance: (Balance & { outdated: boolean }) | undefined; children?: ReactNode }) {
  return (
    <Row
      title={account.name}
      detail={children}
      end={
        <>
          {balance && <Amount cents={balance.current_cents} />}
          {account.waiting ? <Late>not sent yet</Late> : balance?.outdated && <Late>missing your latest changes</Late>}
        </>
      }
    />
  )
}
