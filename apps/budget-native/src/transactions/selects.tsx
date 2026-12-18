import { byGroup } from '@kit/budget-core/categories/groups'
import { useAccounts, useCategories } from '@kit/budget-core/data/hooks'
import type { Category } from '@kit/budget-core/data/rows'
import { Select, type Choice } from '@kit/ui-native'
import { useOpenSheet } from '../sheets.ts'

type SelectProps = { label: string; value: string; invalid?: boolean; onChange: (id: string) => void }

/** Archived ones aren't offered, except the one that's already picked. */
const offered = <T extends { id: string; archived_at: string | null }>(some: T[] = [], picked: string): T[] =>
  some.filter((one) => one.archived_at === null || one.id === picked)

const choices = (some: { id: string; name: string }[]): Choice[] => some.map(({ id, name }) => ({ value: id, label: name }))

export function AccountSelect({ label, value, invalid = false, onChange }: SelectProps) {
  const { data } = useAccounts()
  return <Select label={label} placeholder="pick an account" value={value} invalid={invalid} groups={[{ title: null, choices: choices(offered(data, value)) }]} onChange={onChange} />
}

/**
 * Picks a category, or adds one on the spot. Money coming in can also go to an expense category: that's a refund, and it
 * lowers what was spent.
 */
export function CategorySelect({ label, value, invalid = false, onChange, isIncoming }: SelectProps & { isIncoming: boolean }) {
  const { data } = useCategories()
  const open = useOpenSheet()
  const categories = offered(data, value)
  const ofKind = (kind: Category['kind']) => categories.filter((category) => category.kind === kind)
  const main = ofKind(isIncoming ? 'income' : 'expense')
  const others = ofKind(isIncoming ? 'expense' : 'income').filter((category) => isIncoming || category.id === value)
  return (
    <Select
      label={label}
      placeholder="pick a category"
      value={value}
      invalid={invalid}
      groups={[
        ...byGroup(main, (category) => category.group_name).map(([title, some]) => ({ title, choices: choices(some) })),
        { title: isIncoming ? 'a refund for' : 'income', choices: choices(others) },
      ]}
      action={{ label: 'add a category…', run: () => open({ sheet: 'category', kind: isIncoming ? 'income' : 'expense', onSaved: (category) => onChange(category.id) }) }}
      onChange={onChange}
    />
  )
}
