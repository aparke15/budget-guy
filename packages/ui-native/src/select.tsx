import { useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

export interface Choice {
  value: string
  label: string
}

/** Choices under a heading, or under none. */
export interface ChoiceGroup {
  title: string | null
  choices: Choice[]
}

/** How long iOS takes to slide a sheet away, and a little more. */
const LEAVING_MS = 450

/**
 * Picks one of a list, which opens as a sheet over the screen. `label` names the field, for the
 * sheet's title and for VoiceOver. Nothing picked is ''.
 */
export function Select({
  label,
  value,
  groups,
  placeholder,
  invalid = false,
  action,
  onChange,
}: {
  label: string
  value: string
  groups: ChoiceGroup[]
  placeholder: string
  invalid?: boolean
  /** Something to do instead of picking, such as adding what isn't in the list. It runs once the list has gone. */
  action?: { label: string; run: () => void } | undefined
  onChange: (value: string) => void
}) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const picked = groups.flatMap((group) => group.choices).find((choice) => choice.value === value)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: picked?.label ?? placeholder }}
        // As for `Input`: the label is in the text above it too.
        testID={label}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.control, { backgroundColor: pressed ? colors.pressed : colors.base, borderColor: invalid ? colors.bad : colors.line }]}
      >
        <Text numberOfLines={1} style={[styles.value, { color: picked ? colors.ink : colors.faint }]}>
          {picked?.label ?? placeholder}
        </Text>
        <Text style={{ color: colors.dim, fontSize: 13 }}>▼</Text>
      </Pressable>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        {/* A sheet is a window of its own, so it measures its own edges. */}
        <SafeAreaProvider>
          <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: colors.base }]}>
            <View style={[styles.head, { borderBottomColor: colors.line }]}>
              <Txt size="heading" accessibilityRole="header" style={styles.title}>
                {label}
              </Txt>
              <Pressable accessibilityRole="button" accessibilityLabel="cancel" onPress={() => setOpen(false)} style={styles.cancel}>
                <Txt size="strong">cancel</Txt>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.list}>
              {groups
                .filter((group) => group.choices.length > 0)
                .map((group, i) => (
                  <View key={group.title ?? i} style={styles.group}>
                    {group.title !== null && (
                      <Txt size="label" tone="dim" accessibilityRole="header" style={styles.groupTitle}>
                        {group.title}
                      </Txt>
                    )}
                    {group.choices.map((choice) => {
                      const selected = choice.value === value
                      return (
                        <Pressable
                          key={choice.value}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          accessibilityLabel={choice.label}
                          onPress={() => {
                            setOpen(false)
                            onChange(choice.value)
                          }}
                          style={({ pressed }) => [styles.choice, { borderBottomColor: colors.line }, pressed && { backgroundColor: colors.pressed }]}
                        >
                          <Txt size={selected ? 'strong' : 'body'} style={styles.choiceLabel}>
                            {choice.label}
                          </Txt>
                          {selected && <Txt tone="accent">✓</Txt>}
                        </Pressable>
                      )
                    })}
                  </View>
                ))}
              {action && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  onPress={() => {
                    setOpen(false)
                    // iOS won't open one sheet while another is still on its way out.
                    setTimeout(action.run, LEAVING_MS)
                  }}
                  style={({ pressed }) => [styles.choice, { borderBottomColor: colors.line }, pressed && { backgroundColor: colors.pressed }]}
                >
                  <Txt size="strong" style={styles.choiceLabel}>
                    {action.label}
                  </Txt>
                </Pressable>
              )}
            </ScrollView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  control: { minHeight: 50, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  value: { flex: 1, fontSize: 17 },
  sheet: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1 },
  cancel: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  list: { paddingBottom: 24 },
  group: { paddingTop: 8 },
  groupTitle: { paddingHorizontal: 16, paddingVertical: 8 },
  choice: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  choiceLabel: { flex: 1 },
})
