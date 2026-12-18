import { Children, useEffect, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

/** Rows in one box with a line between them, under what they have in common if they have a title. */
export function Group({ title, children }: { title?: string | undefined; children: ReactNode }) {
  const { colors } = useTheme()
  const rows = Children.toArray(children)
  if (rows.length === 0) return null
  return (
    <View style={styles.group}>
      {title !== undefined && (
        <Txt size="label" tone="dim" accessibilityRole="header">
          {title}
        </Txt>
      )}
      <View style={[styles.box, { backgroundColor: colors.panel, borderColor: colors.line }]}>
        {rows.map((row, i) => (
          <View key={i} style={i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }}>
            {row}
          </View>
        ))}
      </View>
    </View>
  )
}

/** How many show before the rest is asked for, so that what's below isn't pushed out of reach. */
const SHOWN = 5

/** A group that starts with its first few rows. Without any, it isn't there. */
export function FirstFew({ title, children }: { title: string; children: ReactNode[] }) {
  const [showAll, setShowAll] = useState(false)
  if (children.length === 0) return null
  return (
    <Group title={title}>
      {showAll ? children : children.slice(0, SHOWN)}
      {!showAll && children.length > SHOWN && (
        <Pressable accessibilityRole="button" onPress={() => setShowAll(true)} style={({ pressed }) => [styles.more, pressed && { opacity: 0.5 }]}>
          <Txt size="strong">show all {children.length}</Txt>
        </Pressable>
      )}
    </Group>
  )
}

/**
 * One row: a title, a line about it, and something at its end, such as an amount. With `onPress`
 * it's a button. `note` is a line that only shows if it stays for a second.
 */
export function Row({
  title,
  detail,
  note,
  end,
  onPress,
  children,
}: {
  title: string
  detail?: ReactNode
  note?: string | false | undefined
  end?: ReactNode
  onPress?: (() => void) | undefined
  children?: ReactNode
}) {
  const { colors } = useTheme()
  const inside = (
    <>
      <View style={styles.text}>
        <Txt size="strong">{title}</Txt>
        {detail !== undefined && detail !== '' && detail !== null && detail !== false && (
          <Txt size="small" tone="dim">
            {detail}
          </Txt>
        )}
        {note && <Late>{note}</Late>}
        {children}
      </View>
      {end !== undefined && <View style={styles.end}>{end}</View>}
    </>
  )
  if (!onPress) return <View style={styles.row}>{inside}</View>
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.pressed }]}>
      {inside}
    </Pressable>
  )
}

/** A note that only shows if it stays true for a second, so an ordinary save doesn't make it flash. */
export function Late({ children }: { children: string }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 1000)
    return () => clearTimeout(timer)
  }, [])
  return shown ? (
    <Txt size="small" tone="dim">
      {children}
    </Txt>
  ) : null
}

/** How far an amount has come, as a bar. It only repeats what the text beside it says. */
export function Meter({ part, isOver = false }: { part: number; isOver?: boolean }) {
  const { colors } = useTheme()
  const width = `${Math.min(Math.max(part, 0), 1) * 100}%` as const
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.track, { backgroundColor: colors.line }]}>
      <View style={[styles.bar, { width, backgroundColor: isOver ? colors.bad : colors.accent }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, overflow: 'hidden' },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  text: { flex: 1, gap: 2 },
  end: { alignItems: 'flex-end', gap: 2 },
  more: { minHeight: 50, alignItems: 'center', justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 3 },
})
