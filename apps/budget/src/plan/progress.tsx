import { cx } from '@kit/ui'
import type { ReactNode } from 'react'
import { useLedger } from '@kit/budget-core/data/hooks'
import { describe, type Amounts } from '@kit/budget-core/plan/month'

/** How an amount that was planned is going: what's left of it, a bar, and the figures. For inside a row. */
export function Progress({ name, isPast = false, children, ...amounts }: Amounts & { name: string; isPast?: boolean; children?: ReactNode }) {
  const { currency } = useLedger()
  const { progress, rest, isOver } = describe(amounts, currency, isPast)
  return (
    <span className="flex min-h-16 flex-col justify-center gap-1 px-4 py-2">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 font-semibold break-words">{name}</span>
        {rest && <span className={isOver ? 'font-semibold text-negative' : 'text-dim'}>{rest}</span>}
      </span>
      {amounts.planned > 0 && <Meter {...amounts} isOver={isOver} />}
      <span className="text-sm text-dim">{progress}</span>
      {children}
    </span>
  )
}

/** How far an amount has come, as a bar. It only repeats what the text beside it says. */
function Meter({ planned, actual, isOver }: { planned: number; actual: number; isOver: boolean }) {
  const part = Math.min(Math.max(actual / planned, 0), 1)
  return (
    // Gray, because a pale green track with nothing in it looks like a full bar.
    <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-line">
      <span className={cx('block h-full rounded-full', isOver ? 'bg-bad' : 'bg-accent')} style={{ width: `${part * 100}%` }} />
    </span>
  )
}
