import type { Entry } from '@kit/budget-core/data/device'
import { useChanges, useLedger, useNames, useRules } from '@kit/budget-core/data/hooks'
import { formatDate, formatMonth, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { Button, Card, showToast, Txt } from '@kit/ui-native'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

const count = (n: number) => (n === 1 ? '1 change' : `${n} changes`)

/**
 * Says when something the person entered is only on this phone, and leads to where it can be dealt
 * with. Shows nothing while changes are going through, which is nearly always.
 */
export function ChangesStatus() {
  const router = useRouter()
  const { waiting, setAside, trouble } = useChanges()
  const stuck = trouble ? waiting.length : 0
  if (setAside.length + stuck === 0) return null
  return (
    <View accessibilityRole="alert">
      <Button label={setAside.length > 0 ? `${count(setAside.length)} couldn't be saved` : `${count(stuck)} waiting to be sent`} onPress={() => router.navigate('/more')} />
    </View>
  )
}

/**
 * What this phone has that the server doesn't. A change the server refused stays here, with why,
 * until the person sends it again or gives it up: nothing is dropped without them.
 */
export function Changes() {
  const { waiting, setAside, trouble, retry, discard } = useChanges()
  const describe = useDescribe()
  return (
    <Card heading="on this phone">
      {setAside.map(({ record, entries }) => (
        <View key={record} style={styles.refused}>
          <Txt size="strong">{describe(entries.at(-1)!)}</Txt>
          {entries[0]!.issues?.map((issue, i) => (
            <Txt key={i} size="small" tone="bad">
              {issue.message}
            </Txt>
          ))}
          <View style={styles.buttons}>
            <Button size="sm" label="try again" style={styles.button} onPress={() => void retry(record).catch(() => showToast("you're offline. try again later."))} />
            <Button size="sm" variant="danger" label="discard" style={styles.button} onPress={() => void discard(record)} />
          </View>
        </View>
      ))}
      {waiting.length > 0 && (
        <View style={styles.waiting}>
          <Txt tone="dim">
            {trouble === 'signed-out' ? 'these are safe on this phone. sign in again to send them.' : 'these are safe on this phone, and go out as soon as there is a connection.'}
          </Txt>
          {waiting.map((entry) => (
            <Txt key={entry.id}>{describe(entry)}</Txt>
          ))}
        </View>
      )}
      {waiting.length + setAside.length === 0 && <Txt tone="dim">everything is saved.</Txt>}
    </Card>
  )
}

/** A change in a few words, such as "coffee shop, -$4.50". The same words as the web app's (apps/budget/src/changes.tsx). */
function useDescribe(): (entry: Entry) => string {
  const { currency, time_zone } = useLedger()
  const rules = useRules().data
  const names = useNames()
  return ({ name, rows }) => {
    const { account, category, recurring_rule: rule, txn, txn_line = [] } = rows
    const skip = rows.occurrence_skip ?? rows.deleted_occurrence_skip
    if (skip) {
      const what = rules?.find(({ id }) => id === skip.rule_id)?.name ?? 'a recurring transaction'
      return [what, formatDate(skip.occurrence_date, todayIn(time_zone)), rows.occurrence_skip ? 'skipped' : 'no longer skipped'].join(', ')
    }
    const [planned, another] = rows.plan ?? []
    if (planned) {
      const month = formatMonth(planned.month, todayIn(time_zone))
      if (another) return `the plan for ${month}, ${rows.plan?.length} amounts`
      return [names.categories.get(planned.category_id) ?? 'a category', `planned for ${month}`, formatCents(planned.planned_cents, currency)].join(', ')
    }
    const what =
      account?.name ?? category?.name ?? rule?.name ?? (txn?.payee || { standard: 'transaction', transfer: 'transfer', opening: 'opening balance', adjustment: 'adjustment' }[txn?.kind ?? 'standard'])
    // A transfer's lines cancel out, so its amount is what arrived.
    const lines = txn?.kind === 'transfer' ? txn_line.filter((line) => line.amount_cents > 0) : txn_line
    const cents = rule?.amount_cents ?? (txn && lines.reduce((sum, line) => sum + line.amount_cents, 0))
    const amount = cents !== undefined && formatCents(cents, currency)
    const done = {
      archive_account: 'archived or brought back',
      archive_category: 'archived or brought back',
      delete_transaction: 'deleted',
      restore_transaction: 'restored',
      stop_rule: 'stopped',
      remove_rule: 'removed',
    }[name]
    return [what, amount, done].filter(Boolean).join(', ')
  }
}

const styles = StyleSheet.create({
  refused: { gap: 6 },
  buttons: { flexDirection: 'row', gap: 8 },
  button: { flex: 1 },
  waiting: { gap: 6 },
})
