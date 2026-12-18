import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'
import { dismissToast, undoToast, useToast } from './toast.ts'

/**
 * Shows toasts above the tab bar. Render one, over the app's screens. `above` is the height of
 * whatever is at the bottom of the screen: the tab bar's, without the safe area under it.
 */
export function Toaster({ above = 56 }: { above?: number }) {
  const toast = useToast()
  const { colors } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const button = (label: string, run: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={run} style={({ pressed }) => [styles.button, pressed && { backgroundColor: colors.pressed }]}>
      <Text style={[styles.buttonLabel, { color: colors.ink }]}>{label}</Text>
    </Pressable>
  )
  return (
    <View pointerEvents="box-none" style={[styles.region, { bottom: bottom + above + 12 }]}>
      {toast && (
        <View key={toast.id} accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.toast, { backgroundColor: colors.raised, borderColor: colors.line }]}>
          <Txt style={styles.message}>{toast.message}</Txt>
          {toast.undo && button('undo', () => void undoToast(toast))}
          {toast.action && button(toast.action.label, toast.action.run)}
          {toast.pinned && (
            <Pressable accessibilityRole="button" accessibilityLabel="not now" onPress={dismissToast} style={styles.close}>
              <Text style={{ color: colors.dim, fontSize: 17 }}>✕</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  region: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    width: '100%',
    maxWidth: 448,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 8,
    paddingLeft: 16,
    paddingRight: 8,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  message: { flex: 1, paddingVertical: 8 },
  button: { minHeight: 44, borderRadius: 8, paddingHorizontal: 12, justifyContent: 'center' },
  buttonLabel: { fontSize: 17, fontWeight: '700', textDecorationLine: 'underline' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
