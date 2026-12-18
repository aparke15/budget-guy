import { Link } from 'react-router'
import { useAccounts, useRules } from '@kit/budget-core/data/hooks'
import { Freshness } from '../freshness.tsx'
import { RuleList } from '../rules/rule-list.tsx'
import { Empty, Screen } from './screen.tsx'

/** Every recurring transaction, under the account it belongs to. They're added from there (docs/adr/0004). */
export function Recurring() {
  const accounts = useAccounts()
  const rules = useRules()
  return (
    <Screen title="recurring transactions" back={{ to: '/more', label: 'more' }}>
      <Freshness reads={[accounts, rules]} />
      {rules.data?.length === 0 && (
        <Empty>
          a recurring transaction belongs to an account.{' '}
          <Link to="/accounts" className="text-ink underline underline-offset-4">
            open one
          </Link>{' '}
          to add its pay, rent or card payments.
        </Empty>
      )}
      {accounts.data?.map((account) => {
        const mine = rules.data?.filter((rule) => rule.account_id === account.id) ?? []
        if (mine.length === 0) return null
        return (
          <section key={account.id} aria-label={account.name} className="flex flex-col gap-2">
            <h2 className="min-w-0 text-lg font-bold break-words">
              <Link to={`/accounts/${account.id}/recurring`} className="flex min-h-11 items-center underline underline-offset-4">
                {account.name}
              </Link>
            </h2>
            <RuleList rules={mine} accountId={account.id} />
          </section>
        )
      })}
    </Screen>
  )
}
