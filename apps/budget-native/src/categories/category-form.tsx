import { useCategories, useCommands } from '@kit/budget-core/data/hooks'
import type { Category } from '@kit/budget-core/data/rows'
import { Button, Field, Input, Segmented, showToast, Txt, useTheme } from '@kit/ui-native'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { FormEnd } from '../form-end.tsx'
import { issueAt, useSubmit } from '../submit.ts'

/** Adds a category, or edits the one given. `kind` is what a new one starts as. `onSaved` gets it as it was saved. */
export function CategoryForm({
  category,
  kind: startKind = 'expense',
  onSaved,
  onDone,
}: {
  category?: Category | undefined
  kind?: Category['kind'] | undefined
  onSaved?: ((category: Category) => void) | undefined
  onDone: () => void
}) {
  const { colors } = useTheme()
  const { data: categories = [] } = useCategories()
  const { saveCategory, archiveCategory } = useCommands()
  // Whoever asked for the category was told as this opened. Once it's swiped away they've moved on,
  // and handing it over then would put back what their form held at that time.
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  const { submit, busy, issues } = useSubmit((outcome) => {
    if (here.current && 'rows' in outcome && outcome.rows.category) onSaved?.(outcome.rows.category)
    onDone()
  })

  const [name, setName] = useState(category?.name ?? '')
  const [kind, setKind] = useState(category?.kind ?? startKind)
  const [group, setGroup] = useState(category?.group_name ?? '')
  // The groups there are, to pick from instead of typing one the same way again.
  const groups = [...new Set(categories.filter((other) => other.kind === kind).flatMap(({ group_name }) => group_name ?? []))].filter((one) => one !== group.trim())

  return (
    <>
      <Field label="name" error={issueAt(issues, 'name')}>
        <Input accessibilityLabel="name" invalid={issueAt(issues, 'name') !== undefined} autoFocus={!category} autoCorrect={false} value={name} onChangeText={setName} />
      </Field>
      <Segmented
        label="kind"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'expense', label: 'expense' },
          { value: 'income', label: 'income' },
        ]}
      />
      <Field label="group" hint="keeps similar ones together, such as “home”. you can leave it empty." error={issueAt(issues, 'group_name')}>
        <Input accessibilityLabel="group" invalid={issueAt(issues, 'group_name') !== undefined} autoCorrect={false} value={group} onChangeText={setGroup} />
        {groups.length > 0 && (
          <View style={styles.groups}>
            {groups.map((one) => (
              <Pressable
                key={one}
                accessibilityRole="button"
                accessibilityLabel={one}
                onPress={() => setGroup(one)}
                style={({ pressed }) => [styles.chip, { borderColor: colors.line, backgroundColor: pressed ? colors.pressed : colors.raised }]}
              >
                <Txt size="small" numberOfLines={1}>
                  {one}
                </Txt>
              </Pressable>
            ))}
          </View>
        )}
      </Field>
      <FormEnd busy={busy} issues={issues} fields={['name', 'group_name']} onSave={() => void submit(() => saveCategory({ name, kind, group_name: group, color: category?.color }, categories, category))} />
      {category && (
        <Button
          disabled={busy}
          label={category.archived_at === null ? 'archive this category' : 'bring this category back'}
          onPress={() =>
            void submit(async () => {
              const archiving = category.archived_at === null
              const outcome = await archiveCategory(category, archiving)
              if (outcome.status !== 'refused') showToast(archiving ? `${category.name} is archived.` : `${category.name} is back.`)
              return outcome
            })
          }
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  groups: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, maxWidth: '100%', borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, justifyContent: 'center' },
})
