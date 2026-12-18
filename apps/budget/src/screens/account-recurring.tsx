import { Button } from '@kit/ui'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useAccounts, useRules } from '@kit/budget-core/data/hooks'
import { Freshness } from '../freshness.tsx'
import { RuleList } from '../rules/rule-list.tsx'
import { RuleSheet } from '../rules/rule-sheet.tsx'
import { touches } from '@kit/budget-core/data/schedule'
import { NotFound } from './problems.tsx'
import { Empty, Screen } from './screen.tsx'

/** What happens to one account on a schedule, and where its recurring transactions are added. */
export function AccountRecurring() {
  const { accountId = '' } = useParams()
  const accounts = useAccounts()
  const rules = useRules()
  const [adding, setAdding] = useState(false)
  const account = accounts.data?.find(({ id }) => id === accountId)
  if (accounts.data && !account) return <NotFound />

  const mine = rules.data?.filter((rule) => touches(rule, accountId))
  return (
    <Screen
      title="recurring transactions"
      back={{ to: `/accounts/${accountId}`, label: account?.name ?? 'the account' }}
      action={
        account?.archived_at === null && (
          <Button size="sm" onClick={() => setAdding(true)}>
            add
          </Button>
        )
      }
    >
      {account && <p className="-mt-3 text-sm break-words text-dim">for {account.name}</p>}
      <Freshness reads={[accounts, rules]} />
      {mine?.length === 0 && <Empty>add what happens here again and again, such as pay, rent or a card payment.</Empty>}
      {mine && <RuleList rules={mine} accountId={accountId} />}
      {adding && <RuleSheet accountId={accountId} onClose={() => setAdding(false)} />}
    </Screen>
  )
}
