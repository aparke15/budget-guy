import { Button } from '@kit/ui'
import { useState, type ReactNode } from 'react'
import { CategorySheet } from '../categories/category-sheet.tsx'
import { byGroup } from '../categories/groups.ts'
import { useCategories } from '../data/hooks.ts'
import type { Shown } from '../data/overlay.ts'
import type { Category } from '../data/rows.ts'
import { Freshness, Late } from '../freshness.tsx'
import { Empty, Screen } from './screen.tsx'

/** What money is spent on and where it comes from. */
export function Categories() {
  const read = useCategories()
  const [open, setOpen] = useState<Category | 'new' | null>(null)
  const inUse = read.data?.filter((category) => category.archived_at === null) ?? []
  const archived = read.data?.filter((category) => category.archived_at !== null) ?? []
  const list = (some: Shown<Category>[]) => (
    <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
      {some.map((category) => (
        <li key={category.id}>
          <button
            type="button"
            onClick={() => setOpen(category)}
            className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left active:bg-pressed"
          >
            <span className="min-w-0 font-semibold break-words">{category.name}</span>
            {category.waiting && <Late>not sent yet</Late>}
          </button>
        </li>
      ))}
    </ul>
  )

  return (
    <Screen
      title="categories"
      back={{ to: '/more', label: 'more' }}
      action={
        <Button size="sm" onClick={() => setOpen('new')}>
          add category
        </Button>
      }
    >
      <Freshness reads={[read]} />
      {read.data?.length === 0 && <Empty>add what you spend on, such as groceries and rent, and where your money comes from.</Empty>}
      {(['expense', 'income'] as const).map((kind) => {
        const some = inUse.filter((category) => category.kind === kind)
        if (some.length === 0) return null
        return (
          <Section key={kind} title={kind === 'expense' ? 'expenses' : 'income'}>
            {byGroup(some, (category) => category.group_name).map(([group, categories]) => (
              <div key={group ?? ''} className="flex flex-col gap-1">
                {group && <h3 className="text-sm font-semibold text-dim">{group}</h3>}
                {list(categories)}
              </div>
            ))}
          </Section>
        )
      })}
      {archived.length > 0 && (
        <details>
          <summary className="flex min-h-12 items-center font-semibold text-dim">archived ({archived.length})</summary>
          {list(archived)}
        </details>
      )}
      {open && <CategorySheet category={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </Screen>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  )
}
