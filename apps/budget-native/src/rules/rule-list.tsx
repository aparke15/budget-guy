import { useLedger, useNames } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { RecurringRule } from '@kit/budget-core/data/rows'
import { todayIn } from '@kit/budget-core/dates'
import { describeSchedule, seenFrom } from '@kit/budget-core/rules/describe'
import { Button, Group, Row, Txt } from '@kit/ui-native'
import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { Amount } from '../amount.tsx'
import { useOpenSheet } from '../sheets.ts'

/** Some of the recurring rules, as `accountId` sees them. A tap opens one to edit. */
export function RuleList({ rules, accountId }: { rules: Shown<RecurringRule>[]; accountId: string }) {
  const names = useNames()
  const today = todayIn(useLedger().time_zone)
  const open = useOpenSheet()
  const [showOver, setShowOver] = useState(false)

  const list = (some: Shown<RecurringRule>[]) => (
    <Group>
      {some.map((rule) => {
        const { about, cents } = seenFrom(rule, accountId, names)
        const more = [about, rule.posting === 'auto' && 'added by itself'].filter(Boolean).join(' · ')
        return (
          <Row
            key={rule.id}
            title={rule.name}
            detail={describeSchedule(rule, today)}
            note={rule.waiting && 'not sent yet'}
            end={<Amount change cents={cents} />}
            onPress={() => open({ sheet: 'rule', rule })}
          >
            {more !== '' && (
              <Txt size="small" tone="dim" numberOfLines={1}>
                {more}
              </Txt>
            )}
          </Row>
        )
      })}
    </Group>
  )
  const isOver = (rule: RecurringRule) => rule.end_date !== null && rule.end_date < today
  const going = rules.filter((rule) => !isOver(rule))
  const over = rules.filter(isOver)
  return (
    <>
      {list(going)}
      {over.length > 0 && (
        <>
          <Button variant="ghost" size="sm" label={`ended (${over.length})`} accessibilityState={{ expanded: showOver }} style={styles.start} onPress={() => setShowOver((shown) => !shown)} />
          {showOver && list(over)}
        </>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  start: { alignSelf: 'flex-start' },
})
