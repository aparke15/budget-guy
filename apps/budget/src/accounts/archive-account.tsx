import { Button, showToast } from '@kit/ui'
import { useId, useState } from 'react'
import { useCommands, useLedger, useNames, usePending, useRules } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Account } from '@kit/budget-core/data/rows'
import { nextOn, touches } from '@kit/budget-core/data/schedule'
import { addDays, todayIn } from '@kit/budget-core/dates'
import { describeSchedule, seenFrom } from '@kit/budget-core/rules/describe'

interface Props {
  account: Account
  busy: boolean
  submit: (send: () => Promise<Outcome>) => Promise<void>
}

/**
 * Archives an account, or brings it back. Archiving leaves recurring transactions alone, so if any
 * still fall on the account, it asks what to do with them first.
 */
export function ArchiveAccount({ account, busy, submit }: Props) {
  const { archiveAccount } = useCommands()
  const today = todayIn(useLedger().time_zone)
  const { data: every } = useRules()
  const rules = every?.filter((rule) => touches(rule, account.id) && nextOn(rule, addDays(today, 1)) !== null) ?? []
  const [asking, setAsking] = useState(false)
  const why = useId()
  const isArchived = account.archived_at !== null

  const archive = async (ending: typeof rules) => {
    const outcome = await archiveAccount(account, !isArchived, ending)
    if (outcome.status === 'saved' || outcome.status === 'waiting') {
      showToast(isArchived ? `${account.name} is back.` : ending.length > 0 ? `${account.name} is archived, and its recurring transactions have ended.` : `${account.name} is archived.`)
    }
    return outcome
  }

  // Not knowing what still uses the account isn't the same as nothing using it: archiving then would
  // leave recurring transactions running without having asked.
  if (!isArchived && !every) {
    return (
      <div className="flex flex-col gap-2">
        <Button disabled aria-describedby={why}>
          archive this account
        </Button>
        <p id={why} className="text-sm text-dim">
          this device hasn&apos;t loaded your recurring transactions yet, so the account can&apos;t be archived until it has. it will once there&apos;s a
          connection.
        </p>
      </div>
    )
  }
  if (asking && rules.length > 0) {
    return <Question account={account} busy={busy} rules={rules} today={today} onArchive={(ending) => void submit(() => archive(ending))} onCancel={() => setAsking(false)} />
  }
  return (
    <Button disabled={busy} onClick={() => (isArchived || rules.length === 0 ? void submit(() => archive([])) : setAsking(true))}>
      {isArchived ? 'bring this account back' : 'archive this account'}
    </Button>
  )
}

type Rules = NonNullable<ReturnType<typeof useRules>['data']>

function Question({
  account,
  busy,
  rules,
  today,
  onArchive,
  onCancel,
}: {
  account: Account
  busy: boolean
  rules: Rules
  today: string
  onArchive: (ending: Rules) => void
  onCancel: () => void
}) {
  const names = useNames()
  const { data: pending = [] } = usePending()
  const isDue = pending.some((occurrence) => touches(occurrence, account.id) && occurrence.occurrence_date <= today)
  const isUnstarted = (rule: Rules[number]) => rule.start_date > today
  const isOne = rules.length === 1
  return (
    <div role="group" aria-label={`archive ${account.name}?`} className="flex flex-col gap-3 rounded-2xl border border-line p-3">
      <p>
        {isOne ? '1 recurring transaction still uses' : `${rules.length} recurring transactions still use`} this account. archiving it doesn&apos;t stop{' '}
        {isOne ? 'it' : 'them'}.
      </p>
      <ul className="flex flex-col gap-2">
        {rules.map((rule) => (
          <li key={rule.id}>
            <span className="block font-semibold break-words">{rule.name}</span>
            <span className="block text-sm break-words text-dim">{[describeSchedule(rule, today), seenFrom(rule, account.id, names).about].filter(Boolean).join(' · ')}</span>
            {isUnstarted(rule) && <span className="block text-sm">it hasn&apos;t started, so stopping it removes it for good.</span>}
          </li>
        ))}
      </ul>
      {isDue && <p className="text-sm text-dim">what&apos;s already due stays either way, for you to post or skip.</p>}
      <div className="flex flex-col gap-2">
        <Button disabled={busy} onClick={() => onArchive(rules)}>
          {rules.every(isUnstarted) ? 'remove' : 'stop'} {isOne ? 'it' : 'them'} and archive
        </Button>
        <Button disabled={busy} onClick={() => onArchive([])}>
          archive and leave {isOne ? 'it' : 'them'} running
        </Button>
        <Button autoFocus disabled={busy} onClick={onCancel}>
          don&apos;t archive
        </Button>
      </div>
    </div>
  )
}
