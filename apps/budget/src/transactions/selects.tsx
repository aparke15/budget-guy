import type { ControlProps } from '@kit/ui'
import { useState } from 'react'
import { CategorySheet } from '../categories/category-sheet.tsx'
import { byGroup } from '@kit/budget-core/categories/groups'
import { useAccounts, useCategories } from '@kit/budget-core/data/hooks'
import type { Category } from '@kit/budget-core/data/rows'

type SelectProps = { control: ControlProps; value: string; onChange: (id: string) => void }

/** Archived ones aren't offered, except the one that's already picked. */
const offered = <T extends { id: string; archived_at: string | null }>(some: T[] = [], picked: string): T[] =>
  some.filter((one) => one.archived_at === null || one.id === picked)

export function AccountSelect({ control, value, onChange }: SelectProps) {
  const { data } = useAccounts()
  return (
    <select {...control} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>
        pick an account
      </option>
      {offered(data, value).map((account) => (
        <option key={account.id} value={account.id}>
          {account.name}
        </option>
      ))}
    </select>
  )
}

const ADD = 'add'

/**
 * Picks a category, or adds one on the spot. Money coming in can also go to an expense category:
 * that's a refund, and it lowers what was spent.
 */
export function CategorySelect({ control, value, onChange, isIncoming }: SelectProps & { isIncoming: boolean }) {
  const { data } = useCategories()
  const [adding, setAdding] = useState(false)
  const categories = offered(data, value)
  const ofKind = (kind: Category['kind']) => categories.filter((category) => category.kind === kind)
  const options = (some: Category[]) =>
    some.map((category) => (
      <option key={category.id} value={category.id}>
        {category.name}
      </option>
    ))
  const main = ofKind(isIncoming ? 'income' : 'expense')
  const others = ofKind(isIncoming ? 'expense' : 'income').filter((category) => isIncoming || category.id === value)

  return (
    <>
      <select {...control} value={value} onChange={(e) => (e.target.value === ADD ? setAdding(true) : onChange(e.target.value))}>
        <option value="" disabled>
          pick a category
        </option>
        {byGroup(main, (category) => category.group_name).map(([group, some]) =>
          group === null ? (
            options(some)
          ) : (
            <optgroup key={group} label={group}>
              {options(some)}
            </optgroup>
          ),
        )}
        {others.length > 0 && <optgroup label={isIncoming ? 'a refund for' : 'income'}>{options(others)}</optgroup>}
        <option value={ADD}>add a category…</option>
      </select>
      {adding && (
        <CategorySheet kind={isIncoming ? 'income' : 'expense'} onSaved={(category) => onChange(category.id)} onClose={() => setAdding(false)} />
      )}
    </>
  )
}
