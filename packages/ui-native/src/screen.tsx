import type { ReactNode } from 'react'
import { RefreshControl, ScrollView, StyleSheet, View, type ViewProps } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from './button.tsx'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

/**
 * A screen that scrolls, in the theme's background, clear of the notch and the home bar. `refresh`
 * adds pull to refresh. `title` is the screen's name, for screens with no navigation bar of their own.
 *
 * It's for reading, not typing: forms go in a `Sheet`. So it stays put when a keyboard opens over it,
 * for iOS' own box or a sheet. Making room for one left the page out of place once it closed.
 */
export function Screen({
  title,
  refresh,
  children,
}: {
  title?: string
  refresh?: { busy: boolean; run: () => void } | undefined
  children: ReactNode
}) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    // With no navigation bar, the scroll view starts under the status bar. iOS only makes room for
    // that itself in some places (a tab's own screen, but not one in a stack), so it isn't left to iOS.
    <View style={[styles.fill, { backgroundColor: colors.base }, title !== undefined && { paddingTop: insets.top }]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.page, { paddingBottom: 32 }]}
        refreshControl={refresh && <RefreshControl refreshing={refresh.busy} onRefresh={refresh.run} tintColor={colors.dim} />}
      >
        {title !== undefined && (
          <Txt size="title" accessibilityRole="header">
            {title}
          </Txt>
        )}
        {children}
      </ScrollView>
    </View>
  )
}

/** A group of rows on a raised surface, under a heading if it has one. */
export function Card({ heading, children, style, ...rest }: ViewProps & { heading?: string }) {
  const { colors } = useTheme()
  return (
    <View style={styles.group}>
      {heading && (
        <Txt size="label" tone="dim" accessibilityRole="header">
          {heading}
        </Txt>
      )}
      <View {...rest} style={[styles.card, { backgroundColor: colors.panel, borderColor: colors.line }, style]}>
        {children}
      </View>
    </View>
  )
}

/** Something to say in place of a screen, with one thing to do about it. */
export function Notice({ title, children, action }: { title: string; children?: ReactNode; action?: { label: string; run: () => void } | undefined }) {
  const { colors } = useTheme()
  return (
    <View style={[styles.fill, styles.notice, { backgroundColor: colors.base }]}>
      <Txt size="title" accessibilityRole="header">
        {title}
      </Txt>
      {children !== undefined && <Txt tone="dim">{children}</Txt>}
      {action && <Button variant="primary" label={action.label} onPress={action.run} />}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { padding: 16, gap: 20 },
  group: { gap: 8 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 12 },
  notice: { justifyContent: 'center', padding: 24, gap: 16 },
})
