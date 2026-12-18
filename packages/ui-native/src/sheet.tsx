import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

/**
 * What a screen that slides up over the others is made of: its name, a way out, and a form that
 * scrolls clear of the keyboard. The route says that it's a sheet (`presentation: 'modal'`).
 *
 * A long form can put its save button at the top too (`action`), and keep a line in view above
 * what scrolls (`pinned`): the keyboard covers the bottom of a sheet, never its top.
 */
export function Sheet({
  title,
  onClose,
  action,
  pinned,
  children,
}: {
  title: string
  onClose: () => void
  action?: { label: string; busy?: boolean; run: () => void } | undefined
  pinned?: ReactNode
  children: ReactNode
}) {
  const { colors } = useTheme()
  const { bottom } = useSafeAreaInsets()
  return (
    <View style={[styles.fill, { backgroundColor: colors.base }]}>
      <View style={[styles.head, { borderBottomColor: colors.line }]}>
        <Txt size="heading" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {title}
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="cancel" onPress={onClose} style={styles.button}>
          <Txt tone="dim">cancel</Txt>
        </Pressable>
        {action && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            accessibilityState={{ busy: action.busy ?? false, disabled: action.busy ?? false }}
            disabled={action.busy}
            onPress={action.run}
            style={styles.button}
          >
            {action.busy ? <ActivityIndicator color={colors.ink} /> : <Txt size="strong">{action.label}</Txt>}
          </Pressable>
        )}
      </View>
      {pinned !== undefined && <View style={[styles.pinned, { borderBottomColor: colors.line, backgroundColor: colors.panel }]}>{pinned}</View>}
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: bottom + 24 }]}>
        {children}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1 },
  button: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  pinned: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  body: { padding: 16, gap: 16 },
})
