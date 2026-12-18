import { useState, type ReactNode } from 'react'
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

/**
 * A labelled control: `<Field label="name"><Input ... /></Field>`. An error takes the place of the
 * hint, and is read out when it appears.
 */
export function Field({ label, hint, error, children }: { label: string; hint?: string | undefined; error?: string | undefined; children: ReactNode }) {
  const note = error ?? hint
  return (
    <View style={styles.field}>
      <Txt size="label" tone="dim">
        {label}
      </Txt>
      {children}
      {note && (
        <Txt size="small" tone={error ? 'bad' : 'dim'} accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion={error ? 'polite' : 'none'}>
          {note}
        </Txt>
      )}
    </View>
  )
}

/**
 * A line of text to type. Give it the field's label as `accessibilityLabel`, and `invalid` when the
 * field has an error. The label is its `testID` too, unless it's given one: the same words are in
 * the text above it, and a test has to be able to tell the two apart.
 */
export function Input({ invalid = false, style, onFocus, onBlur, ...rest }: TextInputProps & { invalid?: boolean }) {
  const { colors, scheme } = useTheme()
  const [focused, setFocused] = useState(false)
  return (
    <TextInput
      placeholderTextColor={colors.faint}
      selectionColor={colors.accent}
      keyboardAppearance={scheme}
      testID={rest.accessibilityLabel}
      {...rest}
      onFocus={(event) => {
        setFocused(true)
        onFocus?.(event)
      }}
      onBlur={(event) => {
        setFocused(false)
        onBlur?.(event)
      }}
      style={[
        styles.input,
        { color: colors.ink, backgroundColor: colors.base, borderColor: invalid ? colors.bad : focused ? colors.ink : colors.line },
        // A field with an error keeps its red border while focused, so it gets thicker to show the focus.
        invalid && focused && { borderWidth: 2 },
        style,
      ]}
    />
  )
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: { minHeight: 50, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17 },
})
