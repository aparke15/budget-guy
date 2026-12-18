import type { ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

/**
 * What a screen that slides up over the others is made of: its name, a way out, and a form that
 * scrolls clear of the keyboard. The route says that it's a sheet (`presentation: 'modal'`).
 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { colors } = useTheme()
  const { bottom } = useSafeAreaInsets()
  return (
    <View style={[styles.fill, { backgroundColor: colors.base }]}>
      <View style={[styles.head, { borderBottomColor: colors.line }]}>
        <Txt size="heading" accessibilityRole="header" style={styles.title}>
          {title}
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="cancel" onPress={onClose} style={styles.cancel}>
          <Txt size="strong">cancel</Txt>
        </Pressable>
      </View>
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
  cancel: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  body: { padding: 16, gap: 16 },
})
