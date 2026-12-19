import { Field, Segmented, Sheet } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { useCommands, useLedger } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Account, AccountType, Issue } from '@kit/budget-core/data/rows'
import { todayIn } from '@kit/budget-core/dates'
import { FormEnd } from '../form-end.tsx'
import { parseCents, typedCents } from '@kit/budget-core/money'
import { issueAt, useSubmit } from '../submit.ts'
import { ArchiveAccount } from './archive-account.tsx'
import { ACCOUNT_TYPES, BALANCE_SIDES, type BalanceSide } from '@kit/budget-core/accounts/types'

const refused = (message: string, field: string): Outcome => ({ status: 'refused', issues: [{ code: 'invalid-input', message, path: [field] } satisfies Issue] })

/** Adds an account, or edits the one given. */
export function AccountSheet({ account, onClose }: { account?: Account; onClose: () => void }) {
  const today = todayIn(useLedger().time_zone)
  const { addAccount, saveAccount } = useCommands()
  const { submit, busy, issues } = useSubmit(onClose)

  const [name, setName] = useState(account?.name ?? '')
  const [type, setType] = useState<AccountType>(account?.type ?? 'checking')
  const [limit, setLimit] = useState(account?.credit_limit_cents ? typedCents(account.credit_limit_cents) : '')
  const [balance, setBalance] = useState('')
  const [date, setDate] = useState(today)
  // A credit card usually starts with something owed. Picking the other one stays picked.
  const [picked, setPicked] = useState<BalanceSide | null>(null)
  const side = picked ?? (type === 'credit' ? 'owes' : 'has')

  async function save(): Promise<Outcome> {
    const limitCents = type === 'credit' && limit.trim() ? parseCents(limit) : undefined
    if (limitCents === null) return refused("that isn't an amount.", 'credit_limit_cents')
    const input = { name, type, credit_limit_cents: limitCents }
    if (account) return saveAccount(input, account)

    const cents = balance.trim() ? parseCents(balance) : 0
    if (cents === null) return refused("that isn't an amount.", 'balance')
    if (cents !== 0 && !date) return refused('pick a date for this balance.', 'date')
    return addAccount(input, cents === 0 ? null : { date, amount_cents: side === 'owes' ? -cents : cents })
  }

  return (
    <Sheet title={account ? 'edit account' : 'add account'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit(save)
        }}
      >
        <Field label="name" error={issueAt(issues, 'name')}>
          {(control) => (
            <input {...control} data-autofocus={account ? undefined : true} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          )}
        </Field>
        <Field label="type" error={issueAt(issues, 'type')}>
          {(control) => (
            <select {...control} value={type} onChange={(e) => setType(e.target.value as AccountType)}>
              {Object.entries(ACCOUNT_TYPES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {type === 'credit' && (
          <Field label="credit limit" hint="you can leave this empty." error={issueAt(issues, 'credit_limit_cents')}>
            {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={limit} onChange={(e) => setLimit(e.target.value)} />}
          </Field>
        )}
        {!account && (
          <fieldset className="flex flex-col gap-4 rounded-2xl border border-line p-3">
            <legend className="px-1 text-sm font-semibold text-dim">opening balance</legend>
            <Segmented
              label="is this money you have or owe?"
              value={side}
              onChange={setPicked}
              options={BALANCE_SIDES}
            />
            <Field label="amount" hint="leave this empty to start from zero." error={issueAt(issues, 'balance')}>
              {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={balance} onChange={(e) => setBalance(e.target.value)} />}
            </Field>
            <Field label="as of the start of" hint="add every transaction from this day on." error={issueAt(issues, 'date')}>
              {(control) => <input {...control} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />}
            </Field>
          </fieldset>
        )}
        <FormEnd busy={busy} issues={issues} fields={['name', 'type', 'credit_limit_cents', 'balance', 'date']} />
        {account && <ArchiveAccount account={account} busy={busy} submit={submit} />}
      </form>
    </Sheet>
  )
}
