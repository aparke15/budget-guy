import type { Issue } from '@kit/budget-core/data/rows'
import { Button, Txt } from '@kit/ui-native'
import { View } from 'react-native'

/** The end of every form: what's wrong that isn't about any of its fields, then the button. */
export function FormEnd({ busy, issues, fields, label = 'save', onSave }: { busy: boolean; issues: Issue[]; fields: string[]; label?: string; onSave: () => void }) {
  const rest = issues.filter((issue) => !fields.includes(issue.path?.join() ?? ''))
  return (
    <>
      {rest.length > 0 && (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite">
          {rest.map((issue, i) => (
            <Txt key={i} size="small" tone="bad">
              {issue.message}
            </Txt>
          ))}
        </View>
      )}
      <Button variant="primary" label={label} busy={busy} onPress={onSave} />
    </>
  )
}
