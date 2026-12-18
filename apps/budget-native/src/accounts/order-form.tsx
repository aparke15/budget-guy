import { useCommands } from '@kit/budget-core/data/hooks'
import type { Account } from '@kit/budget-core/data/rows'
import { Group, Txt, useTheme } from '@kit/ui-native'
import { useState } from 'react'
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native'
import { FormEnd } from '../form-end.tsx'
import { useSubmit } from '../submit.ts'

/** Changes the order accounts are listed in. `accounts` is every one in use, as they are now. */
export function OrderForm({ accounts, onDone }: { accounts: Account[]; onDone: () => void }) {
  const { colors } = useTheme()
  const { orderAccounts } = useCommands()
  const { submit, busy, issues } = useSubmit(onDone)
  const [ordered, setOrdered] = useState(accounts)

  function move(account: Account, to: number) {
    if (to < 0 || to >= ordered.length) return
    const next = ordered.filter(({ id }) => id !== account.id)
    next.splice(to, 0, account)
    setOrdered(next)
    AccessibilityInfo.announceForAccessibility(`${account.name} is now ${to + 1} of ${ordered.length}`)
  }

  return (
    <>
      <Group>
        {ordered.map((account, n) => (
          <View key={account.id} style={styles.row}>
            <Txt size="strong" style={styles.name}>
              {account.name}
            </Txt>
            {(['up', 'down'] as const).map((way) => {
              const to = way === 'up' ? n - 1 : n + 1
              const isEnd = to < 0 || to === ordered.length
              return (
                <Pressable
                  key={way}
                  accessibilityRole="button"
                  accessibilityLabel={`move ${account.name} ${way}`}
                  // Not `disabled`: at either end of the list, that would drop the focus of whoever moved it there.
                  accessibilityState={{ disabled: isEnd }}
                  onPress={() => move(account, to)}
                  style={({ pressed }) => [styles.move, pressed && !isEnd && { backgroundColor: colors.pressed }, isEnd && styles.end]}
                >
                  <Text style={[styles.arrow, { color: colors.ink }]}>{way === 'up' ? '↑' : '↓'}</Text>
                </Pressable>
              )
            })}
          </View>
        ))}
      </Group>
      <FormEnd busy={busy} issues={issues} fields={[]} onSave={() => void submit(() => orderAccounts(ordered))} />
    </>
  )
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 14, paddingRight: 4, paddingVertical: 4 },
  name: { flex: 1 },
  move: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  end: { opacity: 0.3 },
  arrow: { fontSize: 22, fontWeight: '600' },
})
