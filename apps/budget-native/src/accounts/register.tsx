import { describe } from '@kit/budget-core/accounts/describe'
import { useLedger, useNames, type Read } from '@kit/budget-core/data/hooks'
import type { ShownRegisterRow } from '@kit/budget-core/data/overlay'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { Button, Group, Row, Txt } from '@kit/ui-native'
import { Amount } from '../amount.tsx'
import { useOpenSheet } from '../sheets.ts'

/**
 * An account's transactions up to today, newest first, under their dates. A tap opens one to edit.
 * `outdated` says that the balance after each one is from before this phone's latest changes, so it
 * isn't shown. Later ones are in `ComingUp`.
 */
export function Register({
  accountId,
  register,
  outdated,
}: {
  accountId: string
  register: Read<ShownRegisterRow[]> & { more?: () => void; loadingMore: boolean }
  outdated: boolean
}) {
  const names = useNames()
  const { currency, time_zone } = useLedger()
  const today = todayIn(time_zone)
  const open = useOpenSheet()
  if (!register.data) return null
  if (register.data.length === 0) return <Txt tone="dim">nothing here yet.</Txt>

  const days = new Map<string, ShownRegisterRow[]>()
  for (const row of register.data) {
    const { date } = row.transaction
    if (date <= today) days.set(date, [...(days.get(date) ?? []), row])
  }
  return (
    <>
      {[...days].map(([date, rows]) => (
        <Group key={date} title={formatDate(date, today)}>
          {rows.map((row) => {
            const { transaction } = row
            const { title, detail } = describe(transaction, accountId, names)
            // The balance keeps its place while it's out of date, so the rows don't jump on every save.
            const balance = row.balance_cents !== null && !outdated ? formatCents(row.balance_cents, currency) : row.balance_cents !== null ? ' ' : null
            const under = [transaction.cleared && 'cleared', balance].filter(Boolean).join(balance === ' ' ? '' : ' · ')
            return (
              <Row
                key={transaction.id}
                title={title}
                detail={detail}
                note={transaction.waiting && 'not sent yet'}
                onPress={() => open({ sheet: 'transaction', transaction })}
                end={
                  <>
                    <Amount change cents={row.amount_cents} />
                    {under !== '' && (
                      <Txt amount size="small" tone="dim" accessibilityLabel={[transaction.cleared && 'cleared', balance?.trim() && `balance ${balance}`].filter(Boolean).join(', ')}>
                        {under}
                      </Txt>
                    )}
                  </>
                }
              />
            )
          })}
        </Group>
      ))}
      {register.more && <Button busy={register.loadingMore} label="show older" onPress={register.more} />}
    </>
  )
}
