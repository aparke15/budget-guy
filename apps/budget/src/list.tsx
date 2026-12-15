import { Button } from '@kit/ui'
import { useId, useState, type ReactNode } from 'react'
import { Amount } from './amount.tsx'
import { Late } from './freshness.tsx'

/** Rows in one box. Each child is an `<li>`. */
export function List({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{children}</ul>
}

/** Some rows, under what they have in common. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h2 id={id} className="text-sm font-semibold text-dim">
        {title}
      </h2>
      <List>{children}</List>
    </section>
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
        <li>
          <Button variant="ghost" className="w-full rounded-none" onClick={() => setShowAll(true)}>
            show all {children.length}
          </Button>
        </li>
      )}
    </Group>
  )
}

/** Money that moved, or will. A tap opens it. `isMove` is for money that only went from one account to another. */
export function EntryRow({
  title,
  detail,
  cents,
  isMove = false,
  waiting,
  onOpen,
}: {
  title: string
  detail: string
  cents: number
  isMove?: boolean
  waiting?: boolean
  onOpen: () => void
}) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 text-left active:bg-pressed">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold break-words">{title}</span>
          <span className="block text-sm break-words text-dim">{detail}</span>
          {waiting && <Late>not sent yet</Late>}
        </span>
        <Amount change={!isMove} cents={cents} className="font-semibold" />
      </button>
    </li>
  )
}
