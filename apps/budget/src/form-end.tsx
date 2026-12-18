import { Button } from '@kit/ui'
import type { Issue } from '@kit/budget-core/data/rows'

/** The end of every form: what's wrong that isn't about any of its fields, then the button. */
export function FormEnd({ busy, issues, fields, label = 'save' }: { busy: boolean; issues: Issue[]; fields: string[]; label?: string }) {
  const rest = issues.filter((issue) => !fields.includes(issue.path?.join() ?? ''))
  return (
    <>
      {rest.length > 0 && (
        <div role="alert" className="text-sm text-bad">
          {rest.map((issue, i) => (
            <p key={i}>{issue.message}</p>
          ))}
        </div>
      )}
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? 'saving…' : label}
      </Button>
    </>
  )
}
