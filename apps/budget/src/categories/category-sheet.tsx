import { Button, Field, Segmented, Sheet, showToast } from '@kit/ui'
import { useId, useState, type FormEvent } from 'react'
import { useCategories, useCommands } from '@kit/budget-core/data/hooks'
import type { Category } from '@kit/budget-core/data/rows'
import { FormEnd } from '../form-end.tsx'
import { issueAt, useSubmit } from '../submit.ts'

/** Adds a category, or edits the one given. `onSaved` gets it as it was saved. */
export function CategorySheet({
  category,
  kind: startKind = 'expense',
  onSaved,
  onClose,
}: {
  category?: Category
  kind?: Category['kind']
  onSaved?: (category: Category) => void
  onClose: () => void
}) {
  const { data: categories = [] } = useCategories()
  const { saveCategory, archiveCategory } = useCommands()
  const { submit, busy, issues } = useSubmit((outcome) => {
    if ('rows' in outcome && outcome.rows.category) onSaved?.(outcome.rows.category)
    onClose()
  })
  const [name, setName] = useState(category?.name ?? '')
  const [kind, setKind] = useState(category?.kind ?? startKind)
  const [group, setGroup] = useState(category?.group_name ?? '')
  const groupsId = useId()
  const groups = new Set(categories.filter((other) => other.kind === kind).flatMap(({ group_name }) => group_name ?? []))

  return (
    <Sheet title={category ? 'edit category' : 'add category'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          // This sheet can be open over another form, which would otherwise be submitted too.
          event.stopPropagation()
          void submit(() => saveCategory({ name, kind, group_name: group, color: category?.color }, categories, category))
        }}
      >
        <Field label="name" error={issueAt(issues, 'name')}>
          {(control) => (
            <input {...control} data-autofocus={category ? undefined : true} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          )}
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
          {(control) => <input {...control} list={groupsId} autoComplete="off" value={group} onChange={(e) => setGroup(e.target.value)} />}
        </Field>
        <datalist id={groupsId}>
          {[...groups].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <FormEnd busy={busy} issues={issues} fields={['name', 'group_name']} />
        {category && (
          <Button
            disabled={busy}
            onClick={() =>
              void submit(async () => {
                const archiving = category.archived_at === null
                const outcome = await archiveCategory(category, archiving)
                if (outcome.status !== 'refused') showToast(archiving ? `${category.name} is archived.` : `${category.name} is back.`)
                return outcome
              })
            }
          >
            {category.archived_at === null ? 'archive this category' : 'bring this category back'}
          </Button>
        )}
      </form>
    </Sheet>
  )
}
