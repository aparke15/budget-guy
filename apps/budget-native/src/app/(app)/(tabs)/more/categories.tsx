import { byGroup } from '@kit/budget-core/categories/groups'
import { useCategories } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Category } from '@kit/budget-core/data/rows'
import { Button, Group, Row, Screen, Txt } from '@kit/ui-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Freshness } from '../../../../freshness.tsx'
import { useOpenSheet } from '../../../../sheets.ts'
import { useRefresh } from '../../../../use-refresh.ts'

/** What money is spent on and where it comes from. */
export default function Categories() {
  const read = useCategories()
  const open = useOpenSheet()
  const [showArchived, setShowArchived] = useState(false)
  const inUse = read.data?.filter((category) => category.archived_at === null) ?? []
  const archived = read.data?.filter((category) => category.archived_at !== null) ?? []
  const list = (some: Shown<Category>[], title?: string) => (
    <Group title={title}>
      {some.map((category) => (
        <Row key={category.id} title={category.name} note={category.waiting && 'not sent yet'} onPress={() => open({ sheet: 'category', category })} />
      ))}
    </Group>
  )

  return (
    <Screen refresh={useRefresh()}>
      <Freshness reads={[read]} />
      {read.data?.length === 0 && <Txt tone="dim">add what you spend on, such as groceries and rent, and where your money comes from.</Txt>}
      {read.data && <Button label="add category" onPress={() => open({ sheet: 'category' })} />}
      {(['expense', 'income'] as const).map((kind) => {
        const some = inUse.filter((category) => category.kind === kind)
        if (some.length === 0) return null
        return (
          <View key={kind} accessibilityLabel={kind === 'expense' ? 'expenses' : 'income'} style={styles.kind}>
            <Txt size="heading" accessibilityRole="header">
              {kind === 'expense' ? 'expenses' : 'income'}
            </Txt>
            {byGroup(some, (category) => category.group_name).map(([group, categories]) => (
              <View key={group ?? ''}>{list(categories, group ?? undefined)}</View>
            ))}
          </View>
        )
      })}
      {archived.length > 0 && (
        <>
          <Button
            variant="ghost"
            size="sm"
            label={`archived (${archived.length})`}
            accessibilityState={{ expanded: showArchived }}
            style={styles.start}
            onPress={() => setShowArchived((shown) => !shown)}
          />
          {showArchived && list(archived)}
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  kind: { gap: 12 },
  start: { alignSelf: 'flex-start' },
})
