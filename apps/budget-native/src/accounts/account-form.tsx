import { ACCOUNT_TYPES, BALANCE_SIDES, type BalanceSide } from '@kit/budget-core/accounts/types'
import { useCommands, useLedger } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Account, AccountType, Issue } from '@kit/budget-core/data/rows'
import { todayIn } from '@kit/budget-core/dates'
import { parseCents, typedCents } from '@kit/budget-core/money'
import { Card, Field, Input, Segmented, Select } from '@kit/ui-native'
import { useState } from 'react'
import { DateField } from '../date-field.tsx'
import { FormEnd } from '../form-end.tsx'
import { issueAt, useSubmit } from '../submit.ts'
import { ArchiveAccount } from './archive-account.tsx'

const refused = (message: string, field: string): Outcome => ({ status: 'refused', issues: [{ code: 'invalid-input', message, path: [field] } satisfies Issue] })

const TYPES = [{ title: null, choices: Object.entries(ACCOUNT_TYPES).map(([value, label]) => ({ value, label })) }]

/** Adds an account, or edits the one given. */
export function AccountForm({ account, onDone }: { account?: Account | undefined; onDone: () => void }) {
  const today = todayIn(useLedger().time_zone)
  const { addAccount, saveAccount } = useCommands()
  const { submit, busy, issues } = useSubmit(onDone)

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

  const at = (field: string) => issueAt(issues, field)
  return (
    <>
      <Field label="name" error={at('name')}>
        <Input accessibilityLabel="name" invalid={at('name') !== undefined} autoFocus={!account} autoCorrect={false} value={name} onChangeText={setName} />
      </Field>
      <Field label="type" error={at('type')}>
        <Select label="type" placeholder="pick a type" invalid={at('type') !== undefined} value={type} groups={TYPES} onChange={(value) => setType(value as AccountType)} />
      </Field>
      {type === 'credit' && (
        <Field label="credit limit" hint="you can leave this empty." error={at('credit_limit_cents')}>
          <Input accessibilityLabel="credit limit" invalid={at('credit_limit_cents') !== undefined} keyboardType="decimal-pad" value={limit} onChangeText={setLimit} />
        </Field>
      )}
      {!account && (
        <Card heading="opening balance">
          <Segmented label="is this money you have or owe?" value={side} onChange={setPicked} options={BALANCE_SIDES} />
          <Field label="amount" hint="leave this empty to start from zero." error={at('balance')}>
            <Input accessibilityLabel="amount" invalid={at('balance') !== undefined} keyboardType="decimal-pad" value={balance} onChangeText={setBalance} />
          </Field>
          <Field label="as of the start of" hint="add every transaction from this day on." error={at('date')}>
            <DateField label="as of the start of" max={today} value={date} onChange={setDate} />
          </Field>
        </Card>
      )}
      <FormEnd busy={busy} issues={issues} fields={['name', 'type', 'credit_limit_cents', 'balance', 'date']} onSave={() => void submit(save)} />
      {account && <ArchiveAccount account={account} busy={busy} submit={submit} />}
    </>
  )
}
